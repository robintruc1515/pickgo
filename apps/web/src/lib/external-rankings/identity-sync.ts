import type { SupabaseClient } from '@supabase/supabase-js';
import {
  generateVietnameseNameAliases,
  hasVietnameseDiacritics,
  matchVietnameseToInternationalPlayer,
  pickPreferredVnCanonicalName,
  type VnIdentityPlayerRecord,
} from '@tournament-os/engine';
import type {
  AmbiguousIdentitySuggestion,
  IdentitySyncResponse,
  MergedIdentityPair,
} from './types';

interface RawProRow {
  id: string;
  canonical_name: string;
  name_normalized: string;
  international_name: string | null;
  aliases: string[] | null;
  country_code: string;
  gender: 'male' | 'female' | 'unknown' | null;
  avatar_url: string | null;
  avatar_source: string | null;
  avatar_locked: boolean;
  vn_province_code: string | null;
  vn_region_code: string | null;
}

function getAvatarPriority(source: string | null | undefined, locked?: boolean): number {
  if (locked) return 100;
  switch (source) {
    case 'admin_upload':
    case 'admin_url':
      return 90;
    case 'ppa_official':
    case 'ppa_directory':
      return 80;
    case 'dupr_official':
      return 75;
    case 'sportix_official':
      return 55;
    case 'web_ai_discovery':
    case 'wikipedia':
    case 'profile_og':
      return 50;
    case 'pvna_official':
      return 20;
    default:
      return source ? 10 : 0;
  }
}

/**
 * Runs Safe VN <-> International pro player identity reconciliation:
 * 1. Cleans any stray Vietnam province tags on non-VN records.
 * 2. Finds all `country_code = 'VN'` profiles and merges ONLY unambiguous `exact`/`high` pairs
 *    via atomic `merge_external_pro_players` RPC.
 * 3. Returns `ambiguous_suggestions` for >= 2 candidates so Super Admin can approve manually.
 * 4. Enriches `aliases` with generated VN <-> International ordering variants for future syncs.
 */
export async function runVnInternationalIdentitySync(
  adminClient: SupabaseClient,
): Promise<IdentitySyncResponse> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = adminClient as any;

  // 1. Clean any mistaken non-VN province/region tags
  const [{ data: cleanedPros }, { data: cleanedEntries }] = await Promise.all([
    db
      .from('external_pro_players')
      .update({ vn_province_code: null, vn_region_code: null, updated_at: new Date().toISOString() })
      .neq('country_code', 'VN')
      .or('vn_province_code.not.is.null,vn_region_code.not.is.null')
      .select('id'),
    db
      .from('external_ranking_entries')
      .update({ vn_province_code: null, vn_region_code: null })
      .neq('country_code', 'VN')
      .or('vn_province_code.not.is.null,vn_region_code.not.is.null')
      .select('id'),
  ]);
  const fixedNonVnGeoCount =
    (Array.isArray(cleanedPros) ? cleanedPros.length : 0) +
    (Array.isArray(cleanedEntries) ? cleanedEntries.length : 0);

  // 2. Load strictly VN-nationality pro players (zero foreign false-merge guarantee)
  const { data: rawVnRows, error: loadErr } = await db
    .from('external_pro_players')
    .select(
      'id, canonical_name, name_normalized, international_name, aliases, country_code, gender, avatar_url, avatar_source, avatar_locked, vn_province_code, vn_region_code',
    )
    .eq('country_code', 'VN')
    .order('canonical_name', { ascending: true });

  if (loadErr || !Array.isArray(rawVnRows)) {
    throw new Error(loadErr?.message || 'Không tải được danh sách VĐV VN.');
  }

  // Filter out profiles whose published entries are ONLY explicitly non-VN (defense in depth)
  const { data: entryCountryRows } = await db
    .from('external_ranking_entries')
    .select('pro_player_id, country_code, external_ranking_snapshots!inner(status)')
    .eq('external_ranking_snapshots.status', 'published')
    .not('pro_player_id', 'is', null);

  const countryByPro = new Map<string, Set<string>>();
  for (const row of (entryCountryRows ?? []) as Array<{
    pro_player_id: string | null;
    country_code: string | null;
  }>) {
    if (!row.pro_player_id) continue;
    const set = countryByPro.get(row.pro_player_id) ?? new Set<string>();
    set.add((row.country_code || '').toUpperCase());
    countryByPro.set(row.pro_player_id, set);
  }

  const vnPros = (rawVnRows as RawProRow[]).filter((p) => {
    const seenCountries = countryByPro.get(p.id);
    if (!seenCountries || seenCountries.size === 0) return true;
    // Must have at least one VN entry (guards against mis-tagged foreign players like Kenta Miyoshi/Jason Taylor)
    return seenCountries.has('VN');
  });

  // Sort candidates so full Vietnamese names with diacritics are processed as primaries first
  const sortedPros = [...vnPros].sort((a, b) => {
    const aDia = hasVietnameseDiacritics(a.canonical_name) ? 1 : 0;
    const bDia = hasVietnameseDiacritics(b.canonical_name) ? 1 : 0;
    if (aDia !== bDia) return bDia - aDia;
    const aTokens = a.name_normalized.split(/\s+/).filter(Boolean).length;
    const bTokens = b.name_normalized.split(/\s+/).filter(Boolean).length;
    if (aTokens !== bTokens) return bTokens - aTokens;
    return (
      getAvatarPriority(b.avatar_source, b.avatar_locked) -
      getAvatarPriority(a.avatar_source, a.avatar_locked)
    );
  });

  const removedIds = new Set<string>();
  const rowById = new Map<string, RawProRow>(sortedPros.map((r) => [r.id, r]));
  const mergedPairs: MergedIdentityPair[] = [];
  const ambiguousSuggestions: AmbiguousIdentitySuggestion[] = [];
  const seenAmbiguousKeys = new Set<string>();

  for (const cand of sortedPros) {
    if (removedIds.has(cand.id)) continue;
    const activePool: VnIdentityPlayerRecord[] = sortedPros
      .filter((r) => r.id !== cand.id && !removedIds.has(r.id))
      .map((r) => ({
        id: r.id,
        canonical_name: r.canonical_name,
        name_normalized: r.name_normalized,
        aliases: r.aliases ?? [],
        country_code: 'VN',
        gender: r.gender ?? 'unknown',
      }));

    const match = matchVietnameseToInternationalPlayer(
      {
        id: cand.id,
        canonical_name: cand.canonical_name,
        name_normalized: cand.name_normalized,
        aliases: cand.aliases ?? [],
        country_code: 'VN',
        gender: cand.gender ?? 'unknown',
      },
      activePool,
    );

    if ((match.confidence === 'exact' || match.confidence === 'high') && match.matchedPlayerId) {
      const other = rowById.get(match.matchedPlayerId);
      if (!other || removedIds.has(other.id)) continue;

      const { canonicalName } = pickPreferredVnCanonicalName(
        cand.canonical_name,
        other.canonical_name,
      );
      const primary =
        canonicalName === other.canonical_name && canonicalName !== cand.canonical_name
          ? other
          : cand;
      const duplicate = primary.id === cand.id ? other : cand;

      const { data: mergedRes, error: mergeErr } = await db.rpc('merge_external_pro_players', {
        p_primary_id: primary.id,
        p_duplicate_id: duplicate.id,
      });

      if (!mergeErr && mergedRes) {
        removedIds.add(duplicate.id);
        mergedPairs.push({
          primary_id: primary.id,
          duplicate_id: duplicate.id,
          canonical_name: (mergedRes as { canonical_name?: string }).canonical_name ?? primary.canonical_name,
          international_name:
            (mergedRes as { international_name?: string | null }).international_name ??
            duplicate.canonical_name,
          confidence: match.confidence,
          reason: match.reason,
          avatar_source: (mergedRes as { avatar_source?: string | null }).avatar_source ?? null,
          reassigned_entries: Number(
            (mergedRes as { reassigned_entries?: number }).reassigned_entries ?? 0,
          ),
        });
      }
    } else if (match.confidence === 'ambiguous' && match.candidates.length >= 2) {
      const key = `${cand.id}:${[...match.candidates].sort().join(',')}`;
      if (!seenAmbiguousKeys.has(key)) {
        seenAmbiguousKeys.add(key);
        ambiguousSuggestions.push({
          candidate_id: cand.id,
          candidate_name: cand.canonical_name,
          candidate_country: cand.country_code,
          reason: match.reason,
          options: match.candidates
            .map((cid) => rowById.get(cid))
            .filter((r): r is RawProRow => Boolean(r) && !removedIds.has(r!.id))
            .map((r) => ({
              id: r.id,
              canonical_name: r.canonical_name,
              vn_province_code: r.vn_province_code,
              avatar_url: r.avatar_url,
            })),
        });
      }
    }
  }

  // 3. Enrich aliases on surviving VN players for instant future matching
  let aliasesEnrichedCount = 0;
  for (const row of sortedPros) {
    if (removedIds.has(row.id)) continue;
    const generated = generateVietnameseNameAliases(row.canonical_name);
    if (generated.length <= 1) continue;
    const currentSet = new Set<string>(row.aliases ?? []);
    const mergedSet = new Set<string>(currentSet);
    for (const al of generated) mergedSet.add(al);
    if (mergedSet.size > currentSet.size) {
      const { error: updErr } = await db
        .from('external_pro_players')
        .update({
          aliases: Array.from(mergedSet),
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      if (!updErr) aliasesEnrichedCount += 1;
    }
  }

  return {
    ok: true,
    merged_pairs: mergedPairs,
    ambiguous_suggestions: ambiguousSuggestions,
    fixed_non_vn_geo_count: fixedNonVnGeoCount,
    aliases_enriched_count: aliasesEnrichedCount,
  };
}
