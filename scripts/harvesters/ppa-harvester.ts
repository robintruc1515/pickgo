import { pathToFileURL } from 'node:url';
import {
  BROWSER_UA,
  getCliFlag,
  isOfficialSafeHttps,
  maybeSaveJsonOutput,
  normalizeNameAscii,
  postHarvestBatch,
  printSummaryTable,
  type HarvestBatch,
  type HarvestedEntry,
  type IngestSummary,
} from './shared';

const PPA_TARGETS: Array<{
  category: string;
  gender: 'M' | 'F';
  division: 'singles' | 'doubles' | 'mixed';
}> = [
  { category: 'singles_men', gender: 'M', division: 'singles' },
  { category: 'doubles_men', gender: 'M', division: 'doubles' },
  { category: 'singles_women', gender: 'F', division: 'singles' },
  { category: 'doubles_women', gender: 'F', division: 'doubles' },
  { category: 'mixed_doubles', gender: 'M', division: 'mixed' },
];

const COUNTRY_NAME_TO_ISO: Record<string, string> = {
  usa: 'US',
  'united states': 'US',
  vietnam: 'VN',
  'viet nam': 'VN',
  australia: 'AU',
  canada: 'CA',
  japan: 'JP',
  korea: 'KR',
  'south korea': 'KR',
  china: 'CN',
  taiwan: 'TW',
  'chinese taipei': 'TW',
  'hong kong': 'HK',
  malaysia: 'MY',
  india: 'IN',
  thailand: 'TH',
  indonesia: 'ID',
  philippines: 'PH',
  singapore: 'SG',
  argentina: 'AR',
  brazil: 'BR',
  france: 'FR',
  spain: 'ES',
  germany: 'DE',
  italy: 'IT',
  uk: 'GB',
  england: 'GB',
  'united kingdom': 'GB',
  romania: 'RO',
  bolivia: 'BO',
};

const FLAG_NAME_TO_ISO: Array<[RegExp, string]> = [
  [/viet\s*nam|vietnam/i, 'VN'],
  [/united[_ -]?states|usa|america/i, 'US'],
  [/hong[_ -]?kong/i, 'HK'],
  [/australia/i, 'AU'],
  [/argentina/i, 'AR'],
  [/bolivia/i, 'BO'],
  [/canada/i, 'CA'],
  [/india/i, 'IN'],
  [/malaysia/i, 'MY'],
  [/romania|\brou\b/i, 'RO'],
  [/south[_ -]?korea|korea/i, 'KR'],
  [/japan/i, 'JP'],
  [/taiwan|chinese[_ -]?taipei/i, 'TW'],
  [/thailand/i, 'TH'],
  [/indonesia/i, 'ID'],
  [/philippines/i, 'PH'],
  [/singapore/i, 'SG'],
  [/spain/i, 'ES'],
  [/france/i, 'FR'],
  [/brazil/i, 'BR'],
  [/united[_ -]?kingdom|great[_ -]?britain|england/i, 'GB'],
  [/germany/i, 'DE'],
  [/italy/i, 'IT'],
  [/chile/i, 'CL'],
  [/colombia/i, 'CO'],
  [/mexico/i, 'MX'],
  [/china/i, 'CN'],
  [/new[_ -]?zealand/i, 'NZ'],
  [/poland/i, 'PL'],
  [/sweden/i, 'SE'],
  [/netherlands/i, 'NL'],
  [/portugal/i, 'PT'],
  [/hungary/i, 'HU'],
  [/czech/i, 'CZ'],
  [/switzerland/i, 'CH'],
  [/austria/i, 'AT'],
  [/peru/i, 'PE'],
  [/ecuador/i, 'EC'],
  [/israel/i, 'IL'],
];

const ISO3_TO_ISO2: Record<string, string> = {
  ROU: 'RO',
  USA: 'US',
  VNM: 'VN',
  AUS: 'AU',
  CAN: 'CA',
  IND: 'IN',
  MYS: 'MY',
  JPN: 'JP',
  KOR: 'KR',
  TWN: 'TW',
  THA: 'TH',
  IDN: 'ID',
  PHL: 'PH',
  SGP: 'SG',
  CHN: 'CN',
  HKG: 'HK',
  ARG: 'AR',
  BOL: 'BO',
  BRA: 'BR',
  FRA: 'FR',
  ESP: 'ES',
  DEU: 'DE',
  ITA: 'IT',
  GBR: 'GB',
  NZL: 'NZ',
};

function inferCountryCode(raw: Record<string, unknown>, fallback = 'US'): string {
  const direct = String(raw.country_code ?? raw.countryCode ?? raw.nationality ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(direct)) return direct;
  if (/^[A-Z]{3}$/.test(direct) && ISO3_TO_ISO2[direct]) return ISO3_TO_ISO2[direct]!;
  const flagUrl = String(raw.flag_img ?? raw.flag ?? raw.flag_url ?? raw.country_flag ?? '');
  const m2 = /\/([a-z]{2})\.(?:svg|png|webp)(?:\?|$)/i.exec(flagUrl);
  if (m2) return m2[1]!.toUpperCase();
  const m3 = /\/([a-z]{3})\.(?:svg|png|webp)(?:\?|$)/i.exec(flagUrl);
  if (m3 && ISO3_TO_ISO2[m3[1]!.toUpperCase()]) return ISO3_TO_ISO2[m3[1]!.toUpperCase()]!;
  for (const [pattern, iso] of FLAG_NAME_TO_ISO) {
    if (pattern.test(flagUrl)) return iso;
  }
  const cName = String(raw.country ?? raw.country_name ?? '').trim().toLowerCase();
  if (cName && COUNTRY_NAME_TO_ISO[cName]) return COUNTRY_NAME_TO_ISO[cName]!;
  return fallback;
}

function parsePpaWpRows(rows: Array<Record<string, unknown>>): HarvestedEntry[] {
  const out: HarvestedEntry[] = [];
  for (const row of rows) {
    const first = String(row.first_name ?? '').trim();
    const last = String(row.last_name ?? '').trim();
    const playerName = String(
      row.full_name ?? row.player_name ?? row.name ?? row.title ?? `${first} ${last}`,
    ).trim();
    const rawPoints = String(
      row.points ?? row.score ?? row.ranking_points ?? row.total_points ?? '',
    ).replace(/[^\d.]/g, '');
    const points = Number(rawPoints);
    if (!playerName || !Number.isFinite(points) || points <= 0) continue;

    const countryCode = inferCountryCode(row, 'US');
    const clubOrRegion =
      String(row.country_name ?? row.country ?? row.location ?? '').trim() || null;
    const slug = typeof row.slug === 'string' ? row.slug.trim() : '';
    const profileUrl =
      isOfficialSafeHttps(row.profile_url ?? row.link ?? row.permalink) ??
      (slug ? `https://www.ppatour.com/athletes/${slug}/` : null);
    const avatarUrl = isOfficialSafeHttps(row.image ?? row.avatar ?? row.photo ?? row.headshot);
    const tournamentsPlayed = Number(row.tournaments_played ?? row.events_played ?? 0);

    out.push({
      rank: Number(row.ranking ?? 0) || 0,
      player_name: playerName,
      country_code: countryCode,
      club_or_region: clubOrRegion,
      score_value: Math.round(points),
      profile_url: profileUrl,
      avatar_url: avatarUrl,
      extra_meta: {
        tournaments_played: Number.isFinite(tournamentsPlayed) && tournamentsPlayed > 0
          ? tournamentsPlayed
          : null,
        tied_rank: Number(row.ranking ?? 0) || null,
      },
    });
  }
  return out;
}

function extractBalancedJsonObject(src: string, startIdx: number): string | null {
  if (src[startIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(startIdx, i + 1);
    }
  }
  return null;
}

async function harvestPpaWorldOverall(maxRank = 200): Promise<HarvestBatch[]> {
  const batches: HarvestBatch[] = [];
  try {
    const res = await fetch('https://www.ppatour.com/rankings/', {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return batches;
    const html = await res.text();
    const scriptRegex = /<script>self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = scriptRegex.exec(html)) !== null) {
      const rawChunk = m[1] ?? '';
      if (!rawChunk.includes('divisions')) continue;
      let decoded = '';
      try {
        decoded = JSON.parse(`"${rawChunk}"`) as string;
      } catch {
        continue;
      }
      const divIdx = decoded.indexOf('{"divisions":');
      if (divIdx < 0) continue;
      const jsonText = extractBalancedJsonObject(decoded, divIdx);
      if (!jsonText) continue;

      const parsed = JSON.parse(jsonText) as {
        divisions?: Array<{
          key?: string;
          entries?: Array<Record<string, unknown>>;
        }>;
      };
      for (const div of parsed.divisions ?? []) {
        const cat =
          div.key === 'men'
            ? 'overall_men'
            : div.key === 'women'
              ? 'overall_women'
              : null;
        if (!cat || !Array.isArray(div.entries)) continue;
        const entries: HarvestedEntry[] = [];
        const seen = new Set<string>();
        for (const item of div.entries) {
          if (entries.length >= maxRank) break;
          const name = String(item.name ?? '').trim();
          const norm = normalizeNameAscii(name);
          const pts = Number(item.points ?? 0);
          if (!name || !norm || seen.has(norm) || !Number.isFinite(pts) || pts <= 0) continue;
          seen.add(norm);
          const rawProfile = typeof item.profileUrl === 'string' ? item.profileUrl : '';
          const profileUrl = rawProfile
            ? rawProfile.startsWith('http')
              ? rawProfile
              : `https://www.ppatour.com${rawProfile}`
            : 'https://www.ppatour.com/rankings/';
          entries.push({
            rank: entries.length + 1,
            player_name: name,
            country_code: String(item.countryCode || 'US').toUpperCase().slice(0, 2),
            club_or_region: String(item.country || '').trim() || null,
            score_value: Math.round(pts),
            profile_url: profileUrl,
            avatar_url: isOfficialSafeHttps(item.image),
            extra_meta: { gender: cat === 'overall_men' ? 'male' : 'female' },
          });
        }
        if (entries.length >= 3) {
          batches.push({
            source_key: 'ppa_world',
            category_key: cat,
            source_url: 'https://www.ppatour.com/rankings/',
            entries,
            note: `PPA World Overall Harvester (${entries.length} VĐV)`,
            mirror_official_avatars: true,
          });
        }
      }
      if (batches.length > 0) break;
    }
  } catch (err) {
    console.warn('[ppa] overall RSC error:', (err as Error).message);
  }
  return batches;
}

export async function harvestPpa(maxRank = 300): Promise<HarvestBatch[]> {
  const cap = Math.max(50, Math.min(maxRank, 500));
  const pageSize = 50;
  const totalPages = Math.ceil(cap / pageSize);
  const batches: HarvestBatch[] = [];

  // 1. Overall men/women from ppatour.com RSC
  const overall = await harvestPpaWorldOverall(cap);
  batches.push(...overall);

  // 2. Divisions from PPA WP-JSON API (feeds both ppa_asia and ppa_world)
  for (const target of PPA_TARGETS) {
    const collected: HarvestedEntry[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= totalPages; page++) {
      const apiUrl = `https://www.ppatour-asia.com/wp-json/player-rankings/v1/list?gender=${target.gender}&division_type=${target.division}&ranking_type=rank&page=${page}&page_size=${pageSize}`;
      try {
        const res = await fetch(apiUrl, {
          headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) break;
        const json = (await res.json()) as {
          rankings?: Array<Record<string, unknown>>;
          data?: { rankings?: Array<Record<string, unknown>>; total_rankings?: number } | Array<Record<string, unknown>>;
        };
        const rows = Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json?.data?.rankings)
            ? json.data.rankings
            : Array.isArray(json?.rankings)
              ? json.rankings
              : [];
        if (rows.length === 0) break;

        const parsed = parsePpaWpRows(rows);
        for (const item of parsed) {
          const norm = normalizeNameAscii(item.player_name);
          if (!norm || seen.has(norm)) continue;
          seen.add(norm);
          collected.push({
            ...item,
            rank: collected.length + 1,
            extra_meta: {
              ...(item.extra_meta ?? {}),
              gender: target.division === 'mixed' ? 'unknown' : target.gender === 'M' ? 'male' : 'female',
            },
          });
        }
        if (rows.length < pageSize) break;
      } catch (err) {
        console.warn(`[ppa] ${target.category} page ${page} error:`, (err as Error).message);
        break;
      }
    }

    if (collected.length >= 3) {
      const sliced = collected.slice(0, cap);
      batches.push({
        source_key: 'ppa_asia',
        category_key: target.category,
        source_url: 'https://www.ppatour-asia.com/rankings/',
        entries: sliced,
        note: `PPA Tour Harvester (${sliced.length} VĐV thật)`,
        mirror_official_avatars: true,
      });
      batches.push({
        source_key: 'ppa_world',
        category_key: target.category,
        source_url: 'https://www.ppatour.com/rankings/',
        entries: sliced,
        note: `PPA World Division Harvester (${sliced.length} VĐV thật)`,
        mirror_official_avatars: false,
      });
    }
  }

  return batches;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const maxRank = Number(getCliFlag('max') || process.env.HARVEST_MAX_RANK || '300');
  harvestPpa(maxRank)
    .then(async (batches) => {
      await maybeSaveJsonOutput(batches);
      const summaries: IngestSummary[] = [];
      for (const batch of batches) {
        summaries.push(await postHarvestBatch(batch));
      }
      printSummaryTable(summaries);
    })
    .catch((err) => {
      console.error('[ppa-harvester] fatal:', err);
      process.exit(1);
    });
}
