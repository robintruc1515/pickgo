import type { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizeRankingPlayerName,
  validateRankingSnapshotGuardrail,
  type ExternalRankingCategoryKey,
  type ExternalRankingEntryInput,
  type ExternalRankingMetricType,
} from '@tournament-os/engine';
import { extractRankingsWithGemini } from './ai-parser';
import {
  fetchProfileAvatarUrl,
  isSafeExternalImageUrl,
  mirrorProPlayerAvatarToStorage,
  slugifyProPlayerKey,
} from './avatar-sync';
import type { ExternalRankingSourceRow, SyncSourceResult } from './types';

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function stripHtmlToStructuredLines(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  // Preserve HTML table cell boundaries cleanly with tabs & newlines
  const tableNormalized = withoutScripts
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/(p|div|li|section|article|h\d)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeBasicHtmlEntities(tableNormalized)
    .replace(/[ \f\v]+\t[ \f\v]+/g, '\t')
    .replace(/\t+/g, '\t')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function extractFirstSafeUrl(fragment: string, pattern: RegExp, baseUrl: string): string | null {
  const m = pattern.exec(fragment);
  const raw = m?.[1]?.trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return null;
  try {
    const resolved = new URL(decodeBasicHtmlEntities(raw), baseUrl).toString();
    return isSafeExternalImageUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function tryExtractHtmlTableEntries(
  html: string,
  metricType: ExternalRankingMetricType,
  defaultCountry: string,
  sourceUrl: string,
): Array<ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }> {
  const rows: Array<
    ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
  > = [];
  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];

  for (const tr of trMatches) {
    const tdMatches = tr.match(/<td[\s\S]*?<\/td>/gi);
    if (!tdMatches || tdMatches.length < 2) continue;
    const cells = tdMatches.map((td) =>
      decodeBasicHtmlEntities(td.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim(),
    );

    const rankMatch = cells[0]?.match(/^#?(\d+)$/);
    if (!rankMatch) continue;
    const rank = Number(rankMatch[1]);

    // Find score cell from the right
    let scoreValue: number | null = null;
    let scoreColIdx = -1;
    for (let i = cells.length - 1; i >= 1; i--) {
      const cleaned = cells[i]!.replace(/,/g, metricType === 'points' ? '' : '.').replace(/[^\d.]/g, '');
      if (cleaned && /^\d+(\.\d+)?$/.test(cleaned)) {
        scoreValue = Number(cleaned);
        scoreColIdx = i;
        break;
      }
    }
    if (scoreValue === null || scoreColIdx <= 1) continue;

    const playerName = cells[1]!;
    if (!playerName || playerName.length < 2) continue;

    const profileUrl = extractFirstSafeUrl(tr, /<a[^>]+href=["']([^"']+)["']/i, sourceUrl);
    const imgUrl = extractFirstSafeUrl(
      tr,
      /<img[^>]+(?:src|data-src)=["']([^"']+)["']/i,
      sourceUrl,
    );
    const avatarUrl =
      imgUrl && !/logo|flag|icon|sprite|placeholder/i.test(imgUrl) ? imgUrl : null;

    let countryCode = defaultCountry.toUpperCase();
    let clubOrRegion: string | null = null;
    for (let c = 2; c < scoreColIdx; c++) {
      const val = cells[c]!;
      if (/^[A-Z]{2}$/.test(val)) {
        countryCode = val;
      } else if (val && !clubOrRegion) {
        clubOrRegion = val;
      }
    }

    rows.push({
      rank,
      player_name: playerName,
      player_name_normalized: normalizeRankingPlayerName(playerName),
      country_code: countryCode,
      club_or_region: clubOrRegion,
      score_value:
        metricType === 'rating' ? Math.round(scoreValue * 1000) / 1000 : Math.round(scoreValue),
      profile_url: profileUrl,
      avatar_url: avatarUrl,
    });
  }

  return rows;
}

export async function fetchUrlTextForRankings(url: string): Promise<{
  ok: boolean;
  status: number;
  contentType: string;
  body: string;
  error?: string;
}> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'PickGo-RankingsSync/1.0 (+https://www.pickgo.live/rankings)',
        Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    });
    const body = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        contentType: res.headers.get('content-type') || '',
        body,
        error: `Nguồn trả HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      body,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      contentType: '',
      body: '',
      error: err instanceof Error ? err.message : 'Lỗi kết nối tới nguồn bảng xếp hạng',
    };
  }
}

export function getTodayVietnamDateIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '12';
  const d = parts.find((p) => p.type === 'day')?.value ?? '19';
  return `${y}-${m}-${d}`;
}

export async function recordExternalRankingSyncFailure(
  adminClient: SupabaseClient,
  sourceKey: string,
  errorMessage: string,
): Promise<void> {
  await adminClient
    .from('external_ranking_sources')
    .update({
      last_status: 'failed',
      last_error: errorMessage.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq('source_key', sourceKey);
}

/**
 * Fetches and validates an external ranking source, publishing a new snapshot ONLY when
 * all guardrails pass. On any failure, preserves the currently published snapshot intact.
 */
export async function syncExternalRankingSource(
  adminClient: SupabaseClient,
  source: ExternalRankingSourceRow,
  syncTrigger: 'cron' | 'manual_sync' = 'cron',
): Promise<SyncSourceResult> {
  const targetCategory: ExternalRankingCategoryKey =
    source.supported_categories[0] ?? 'doubles_men';
  const defaultCountry = source.region_scope === 'vietnam' ? 'VN' : 'US';

  try {
    const fetched = await fetchUrlTextForRankings(source.source_url);
    if (!fetched.ok) {
      const errMsg = fetched.error || `Không tải được dữ liệu từ ${source.source_url}`;
      await recordExternalRankingSyncFailure(adminClient, source.source_key, errMsg);
      return {
        source_key: source.source_key,
        display_name: source.display_name,
        ok: false,
        error: errMsg,
      };
    }

    // Check login wall / SPA shell with no tabular ranking data
    const stripped = stripHtmlToStructuredLines(fetched.body);
    let entries = tryExtractHtmlTableEntries(
      fetched.body,
      source.metric_type,
      defaultCountry,
      source.source_url,
    );
    let asOfDate = getTodayVietnamDateIso();

    if (entries.length < 3) {
      const aiExtracted = await extractRankingsWithGemini({
        rawContent: stripped,
        sourceName: source.display_name,
        categoryKey: targetCategory,
        metricType: source.metric_type,
        defaultCountry,
        sourceUrl: source.source_url,
      });
      entries = aiExtracted.entries;
      if (aiExtracted.asOfDate) {
        asOfDate = aiExtracted.asOfDate;
      }
    }

    const { data: prevSnap } = await adminClient
      .from('external_ranking_snapshots')
      .select('entries_count')
      .eq('source_key', source.source_key)
      .eq('category_key', targetCategory)
      .eq('status', 'published')
      .order('as_of_date', { ascending: false })
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const prevCount = (prevSnap as { entries_count?: number } | null)?.entries_count ?? 0;
    const guardrail = validateRankingSnapshotGuardrail(
      entries,
      prevCount,
      source.metric_type,
    );

    if (!guardrail.valid) {
      const reason =
        entries.length === 0
          ? `Nguồn ${source.display_name} yêu cầu đăng nhập hoặc render client-side — giữ nguyên bản đã công bố. Hỗ trợ cập nhật qua Nhập nhanh CSV/Link.`
          : guardrail.errors.join(' ');
      await recordExternalRankingSyncFailure(adminClient, source.source_key, reason);
      return {
        source_key: source.source_key,
        display_name: source.display_name,
        ok: false,
        error: reason,
      };
    }

    // Best-effort headshot mirroring for top 15 entries (never fails snapshot publish)
    const mirrorBudget = 15;
    let mirroredAttempts = 0;
    for (const entry of entries) {
      if (mirroredAttempts >= mirrorBudget) break;
      const directAvatar = entry.avatar_url?.trim();
      const profileUrl = entry.profile_url?.trim();
      if (!directAvatar && !profileUrl) continue;

      // Skip overwriting if canonical directory already locked or hydrated an avatar
      const { data: existingPro } = await adminClient
        .from('external_pro_players')
        .select('avatar_url, avatar_locked')
        .or(`name_normalized.eq.${entry.player_name_normalized},aliases.cs.{${entry.player_name_normalized}}`)
        .limit(1)
        .maybeSingle();

      const proRow = existingPro as { avatar_url?: string | null; avatar_locked?: boolean } | null;
      if (proRow?.avatar_locked || proRow?.avatar_url) continue;

      mirroredAttempts += 1;
      const candidateImg =
        directAvatar && isSafeExternalImageUrl(directAvatar)
          ? directAvatar
          : profileUrl
            ? await fetchProfileAvatarUrl(profileUrl)
            : null;
      if (!candidateImg) continue;

      const mirrored = await mirrorProPlayerAvatarToStorage(
        adminClient,
        candidateImg,
        slugifyProPlayerKey(entry.player_name_normalized),
      );
      if (mirrored.ok && mirrored.publicUrl) {
        entry.avatar_url = mirrored.publicUrl;
      }
    }

    const { error: pubError } = await adminClient.rpc('publish_external_ranking_snapshot', {
      p_source_key: source.source_key,
      p_category_key: targetCategory,
      p_as_of_date: asOfDate,
      p_source_url: source.source_url,
      p_entries: entries,
      p_sync_trigger: syncTrigger,
      p_note: `Đồng bộ tự động (${syncTrigger})`,
    });

    if (pubError) {
      await recordExternalRankingSyncFailure(adminClient, source.source_key, pubError.message);
      return {
        source_key: source.source_key,
        display_name: source.display_name,
        ok: false,
        error: pubError.message,
      };
    }

    return {
      source_key: source.source_key,
      display_name: source.display_name,
      ok: true,
      category_key: targetCategory,
      entries_count: entries.length,
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Lỗi không xác định khi đồng bộ';
    await recordExternalRankingSyncFailure(adminClient, source.source_key, errMsg);
    return {
      source_key: source.source_key,
      display_name: source.display_name,
      ok: false,
      error: errMsg,
    };
  }
}
