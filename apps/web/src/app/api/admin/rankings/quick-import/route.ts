import { NextResponse } from 'next/server';
import {
  computeRankingDeltas,
  validateRankingSnapshotGuardrail,
  type ExternalRankingCategoryKey,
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

    const extracted = await extractRankingsWithGemini({
      rawContent,
      sourceName: source.display_name,
      categoryKey,
      metricType: source.metric_type,
      defaultCountry,
      sourceUrl: effectiveUrl,
    });

    const { data: currentPublic } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown }>;
      }
    ).rpc('get_public_external_ranking', {
      p_source_key: sourceKey,
      p_category_key: categoryKey,
      p_search: null,
      p_limit: 200,
      p_offset: 0,
    });

    const prevEntries = (
      (currentPublic as { entries?: ExternalRankingPreviousEntry[] } | null)?.entries ?? []
    ).map((e) => ({
      rank: e.rank,
      player_name: e.player_name,
      player_name_normalized: e.player_name_normalized,
      country_code: e.country_code,
      score_value: Number(e.score_value),
    }));

    const guardrail = validateRankingSnapshotGuardrail(
      extracted.entries,
      prevEntries.length,
      source.metric_type,
    );

    const previewEntries = computeRankingDeltas(extracted.entries, prevEntries);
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
        parsed_count: previewEntries.length,
        previous_count: prevEntries.length,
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
      p_entries: extracted.entries,
      p_sync_trigger: 'manual_import',
      p_note: body.note?.trim() || 'Super Admin nhập nhanh qua /admin',
    });

    if (pubError) {
      return NextResponse.json(
        { ok: false, error: pubError.message },
        { status: 500 },
      );
    }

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
