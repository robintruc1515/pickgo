import { NextResponse } from 'next/server';
import {
  computeRankingDeltas,
  getVietnamProvinceByCode,
  mergeRankingEntryPages,
  parseRawRankingTable,
  resolveVietnamProvince,
  validateRankingSnapshotGuardrail,
  type ExternalRankingCategoryKey,
  type ExternalRankingEntryInput,
  type ExternalRankingPreviousEntry,
} from '@tournament-os/engine';
import { extractRankingsWithGemini } from '@/lib/external-rankings/ai-parser';
import {
  fetchUrlTextForRankings,
  getTodayVietnamDateIso,
  stripHtmlToStructuredLines,
} from '@/lib/external-rankings/fetcher';
import type { ExternalRankingSourceRow } from '@/lib/external-rankings/types';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

interface QuickImportBody {
  source_key?: string;
  category_key?: ExternalRankingCategoryKey;
  as_of_date?: string;
  source_url?: string;
  raw_text?: string;
  fetch_url?: string;
  mode?: 'preview' | 'publish';
  import_strategy?: 'replace' | 'merge_with_current';
  allow_shrink_override?: boolean;
  default_vn_province_code?: string | null;
  note?: string;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { ok: false, code: 'UNAUTHORIZED', error: 'Vui lòng đăng nhập Super Admin.' },
        { status: 401 },
      );
    }

    const { data: isAdmin } = await (
      supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown }>;
      }
    ).rpc('is_platform_admin');

    if (isAdmin !== true) {
      return NextResponse.json(
        {
          ok: false,
          code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY',
          error: 'Chỉ Super Admin mới được phép nhập hoặc công bố bảng xếp hạng.',
        },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as QuickImportBody;
    const sourceKey = (body.source_key ?? '').trim();
    const categoryKey = (body.category_key ?? '').trim() as ExternalRankingCategoryKey;
    const mode = body.mode === 'publish' ? 'publish' : 'preview';

    if (!sourceKey || !categoryKey) {
      return NextResponse.json(
        { ok: false, error: 'Thiếu mã nguồn hoặc nội dung xếp hạng.' },
        { status: 400 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: sourceData, error: srcErr } = await (supabase as any)
      .from('external_ranking_sources')
      .select('*')
      .eq('source_key', sourceKey)
      .maybeSingle();

    if (srcErr || !sourceData) {
      return NextResponse.json(
        { ok: false, error: 'Không tìm thấy nguồn xếp hạng đã chọn.' },
        { status: 404 },
      );
    }

    const source = sourceData as unknown as ExternalRankingSourceRow;
    const defaultCountry = source.region_scope === 'vietnam' ? 'VN' : 'US';
    const targetTopN = Math.max(10, Math.min(source.target_top_n ?? 500, 1000));
    const defaultVnProvince = getVietnamProvinceByCode(body.default_vn_province_code ?? null);
    const importStrategy =
      body.import_strategy === 'merge_with_current' ? 'merge_with_current' : 'replace';
    let rawContent = (body.raw_text ?? '').trim();
    const effectiveUrl = (body.source_url || body.fetch_url || source.source_url).trim();

    if (!rawContent && body.fetch_url?.trim()) {
      const fetched = await fetchUrlTextForRankings(body.fetch_url.trim());
      if (!fetched.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: fetched.error || 'Không tải được trang web từ đường dẫn đã nhập.',
          },
          { status: 422 },
        );
      }
      rawContent = stripHtmlToStructuredLines(fetched.body);
    }

    if (!rawContent) {
      return NextResponse.json(
        { ok: false, error: 'Vui lòng dán nội dung bảng hoặc nhập đường dẫn URL nguồn.' },
        { status: 400 },
      );
    }

    // Fast path for large structured CSV/TSV (e.g. 500 rows) to avoid slow AI timeouts
    const deterministic = parseRawRankingTable(rawContent, source.metric_type, defaultCountry);
    const extracted =
      deterministic.entries.length >= 10
        ? {
            asOfDate: null as string | null,
            entries: deterministic.entries,
            usedAi: false,
            warnings: deterministic.warnings,
          }
        : await extractRankingsWithGemini({
            rawContent,
            sourceName: source.display_name,
            categoryKey,
            metricType: source.metric_type,
            defaultCountry,
            sourceUrl: effectiveUrl,
            targetTopN,
          });

    // Apply VN province resolution + optional default province fallback
    const enrichedIncoming: ExternalRankingEntryInput[] = extracted.entries.map((entry) => {
      if (entry.vn_province_code) return entry;
      const fromText =
        defaultCountry === 'VN' || entry.country_code === 'VN'
          ? resolveVietnamProvince(entry.club_or_region)
          : null;
      if (fromText) {
        return {
          ...entry,
          vn_province_code: fromText.provinceCode,
          vn_region_code: fromText.regionCode,
        };
      }
      if (defaultVnProvince) {
        return {
          ...entry,
          vn_province_code: defaultVnProvince.code,
          vn_region_code: defaultVnProvince.regionCode,
          club_or_region: entry.club_or_region || defaultVnProvince.name,
        };
      }
      return entry;
    });

    // Read full published snapshot directly (up to 500 rows, never truncated to 100)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: latestSnap } = await (supabase as any)
      .from('external_ranking_snapshots')
      .select('id')
      .eq('source_key', sourceKey)
      .eq('category_key', categoryKey)
      .eq('status', 'published')
      .order('as_of_date', { ascending: false })
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let currentRows: Array<
      ExternalRankingPreviousEntry & {
        club_or_region?: string | null;
        profile_url?: string | null;
        avatar_url?: string | null;
        vn_province_code?: string | null;
        vn_region_code?: 'north' | 'central' | 'south' | null;
      }
    > = [];

    if (latestSnap?.id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: fullRows } = await (supabase as any)
        .from('external_ranking_entries')
        .select(
          'rank, player_name, player_name_normalized, country_code, club_or_region, score_value, profile_url, avatar_url, vn_province_code, vn_region_code',
        )
        .eq('snapshot_id', latestSnap.id)
        .order('rank', { ascending: true })
        .limit(targetTopN);
      if (Array.isArray(fullRows)) currentRows = fullRows;
    }

    const prevEntries = currentRows.map((e) => ({
      rank: e.rank,
      player_name: e.player_name,
      player_name_normalized: e.player_name_normalized,
      country_code: e.country_code,
      score_value: Number(e.score_value),
    }));

    const baseForMerge: ExternalRankingEntryInput[] = currentRows.map((e) => ({
      rank: e.rank,
      player_name: e.player_name,
      country_code: e.country_code,
      club_or_region: e.club_or_region ?? null,
      score_value: Number(e.score_value),
      profile_url: e.profile_url ?? null,
      avatar_url: e.avatar_url ?? null,
      vn_province_code: e.vn_province_code ?? null,
      vn_region_code: e.vn_region_code ?? null,
    }));

    const incomingRankSet = new Set(enrichedIncoming.map((e) => e.rank));
    const finalEntries =
      importStrategy === 'merge_with_current' && baseForMerge.length > 0
        ? mergeRankingEntryPages(baseForMerge, enrichedIncoming, targetTopN)
        : enrichedIncoming;

    const guardrail = validateRankingSnapshotGuardrail(
      finalEntries,
      prevEntries.length,
      source.metric_type,
      {
        targetTopN,
        allowShrinkOverride: body.allow_shrink_override === true,
      },
    );

    const previewEntries = computeRankingDeltas(finalEntries, prevEntries);
    const effectiveDate =
      body.as_of_date && /^\d{4}-\d{2}-\d{2}$/.test(body.as_of_date.trim())
        ? body.as_of_date.trim()
        : extracted.asOfDate || getTodayVietnamDateIso();

    if (mode === 'preview') {
      return NextResponse.json({
        ok: true,
        valid: guardrail.valid,
        errors: guardrail.errors,
        warnings: [...guardrail.warnings, ...extracted.warnings],
        warning_codes: guardrail.warning_codes ?? [],
        parsed_count: previewEntries.length,
        incoming_count: extracted.entries.length,
        previous_count: prevEntries.length,
        target_top_n: targetTopN,
        import_strategy: importStrategy,
        merged_incoming_ranks: Array.from(incomingRankSet),
        as_of_date: effectiveDate,
        used_ai: extracted.usedAi,
        entries_preview: previewEntries,
      });
    }

    if (!guardrail.valid) {
      return NextResponse.json(
        {
          ok: false,
          valid: false,
          errors: guardrail.errors,
          error: guardrail.errors.join(' '),
        },
        { status: 422 },
      );
    }

    const { data: published, error: pubError } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc('publish_external_ranking_snapshot', {
      p_source_key: sourceKey,
      p_category_key: categoryKey,
      p_as_of_date: effectiveDate,
      p_source_url: effectiveUrl,
      p_entries: finalEntries,
      p_sync_trigger: 'manual_import',
      p_note:
        body.note?.trim() ||
        (importStrategy === 'merge_with_current'
          ? `Super Admin ghép trang bổ sung (${previewEntries.length}/${targetTopN})`
          : 'Super Admin nhập nhanh qua /admin'),
    });

    if (pubError) {
      return NextResponse.json(
        { ok: false, error: pubError.message },
        { status: 500 },
      );
    }

    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json({
      ok: true,
      published,
      entries_count: previewEntries.length,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý bảng xếp hạng',
      },
      { status: 500 },
    );
  }
}
