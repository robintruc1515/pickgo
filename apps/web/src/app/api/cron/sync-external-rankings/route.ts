import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalRankingCategoryKey } from '@tournament-os/engine';
import { syncExternalRankingSource } from '@/lib/external-rankings/fetcher';
import { runVnInternationalIdentitySync } from '@/lib/external-rankings/identity-sync';
import type {
  ExternalRankingSourceRow,
  SyncSourceResult,
} from '@/lib/external-rankings/types';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const preferredRegion = 'sin1';

function verifyBearerCronSecret(authHeader: string | null): boolean {
  const expected = (process.env.CRON_SECRET ?? '').trim();
  if (!expected || !authHeader) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() ?? '';
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function resolveAuthorizedSyncClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient; syncTrigger: 'cron' | 'manual_sync' }
  | { ok: false; status: number; code: string; error: string }
> {
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const expectedSecret = (process.env.CRON_SECRET ?? '').trim();
    if (!expectedSecret) {
      return {
        ok: false,
        status: 503,
        code: 'CRON_SECRET_NOT_CONFIGURED',
        error: 'Máy chủ chưa cấu hình biến môi trường CRON_SECRET.',
      };
    }
    if (!verifyBearerCronSecret(authHeader)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_CRON_SECRET',
        error: 'Mã CRON_SECRET không khớp với cấu hình máy chủ.',
      };
    }
    const adminClient = getSupabaseAdminClient();
    if (!adminClient) {
      return {
        ok: false,
        status: 503,
        code: 'SERVICE_ROLE_NOT_CONFIGURED',
        error: 'Thiếu cấu hình SUPABASE_SERVICE_ROLE_KEY trên máy chủ.',
      };
    }
    return { ok: true, client: adminClient, syncTrigger: 'cron' };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Chưa xác thực CRON_SECRET hoặc phiên Super Admin.',
    };
  }

  const { data: isAdmin } = await (
    supabase as unknown as {
      rpc: (fn: string) => Promise<{ data: unknown }>;
    }
  ).rpc('is_platform_admin');

  if (isAdmin !== true) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY',
      error: 'Chỉ Super Admin mới được phép đồng bộ BXH tham chiếu.',
    };
  }

  const adminOrSessionClient =
    getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient);
  return { ok: true, client: adminOrSessionClient, syncTrigger: 'manual_sync' };
}

async function handleSync(request: Request) {
  try {
    const auth = await resolveAuthorizedSyncClient(request);
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, error: auth.error },
        { status: auth.status },
      );
    }

    const url = new URL(request.url);
    const sourceKeyFilter = url.searchParams.get('source_key')?.trim() || null;
    const categoryKeyParam = url.searchParams.get('category_key')?.trim() || null;
    const pageFromParam = Number(url.searchParams.get('page_from') || '');
    const pageToParam = Number(url.searchParams.get('page_to') || '');
    const rankFromParam = Number(url.searchParams.get('rank_from') || '');
    const rankToParam = Number(url.searchParams.get('rank_to') || '');
    const mergeParam = url.searchParams.get('merge_with_current');

    let bodyOptions: {
      source_key?: string;
      category_key?: ExternalRankingCategoryKey;
      page_from?: number;
      page_to?: number;
      rank_from?: number;
      rank_to?: number;
      merge_with_current?: boolean;
    } = {};
    if (request.method === 'POST') {
      bodyOptions = (await request.json().catch(() => ({}))) as typeof bodyOptions;
    }

    const effectiveSourceKey = bodyOptions.source_key?.trim() || sourceKeyFilter;
    const effectiveCategoryKey = (bodyOptions.category_key?.trim() ||
      categoryKeyParam ||
      null) as ExternalRankingCategoryKey | null;

    const effectivePageFrom =
      Number.isFinite(bodyOptions.page_from) && (bodyOptions.page_from ?? 0) >= 1
        ? bodyOptions.page_from
        : Number.isFinite(pageFromParam) && pageFromParam >= 1
          ? pageFromParam
          : undefined;
    const effectivePageTo =
      Number.isFinite(bodyOptions.page_to) && (bodyOptions.page_to ?? 0) >= 1
        ? bodyOptions.page_to
        : Number.isFinite(pageToParam) && pageToParam >= 1
          ? pageToParam
          : undefined;

    const effectiveRankFrom: number =
      Number.isFinite(bodyOptions.rank_from) && (bodyOptions.rank_from ?? 0) >= 1
        ? bodyOptions.rank_from!
        : Number.isFinite(rankFromParam) && rankFromParam >= 1
          ? rankFromParam
          : effectivePageFrom
            ? (Math.floor(effectivePageFrom) - 1) * 50 + 1
            : 1;

    const defaultRankTo =
      auth.syncTrigger === 'cron'
        ? 100
        : effectiveCategoryKey
          ? 500
          : 300;
    const effectiveRankTo: number =
      Number.isFinite(bodyOptions.rank_to) && (bodyOptions.rank_to ?? 0) >= 1
        ? bodyOptions.rank_to!
        : Number.isFinite(rankToParam) && rankToParam >= 1
          ? rankToParam
          : effectivePageTo
            ? Math.floor(effectivePageTo) * 50
            : defaultRankTo;

    // Default to merge-safe updates for daily cron, chunked runs, and partial refreshes
    const explicitMerge =
      typeof bodyOptions.merge_with_current === 'boolean'
        ? bodyOptions.merge_with_current
        : mergeParam === '1'
          ? true
          : mergeParam === '0'
            ? false
            : null;
    const effectiveMerge =
      explicitMerge !== null
        ? explicitMerge
        : auth.syncTrigger === 'cron' || effectiveRankFrom > 1 || effectiveRankTo < 500;

    const syncOptions = {
      category_key: effectiveCategoryKey,
      page_from: effectivePageFrom,
      page_to: effectivePageTo,
      rank_from: effectiveRankFrom,
      rank_to: effectiveRankTo,
      merge_with_current: effectiveMerge,
    };

    let query = auth.client
      .from('external_ranking_sources')
      .select('*')
      .eq('is_active', true)
      .order('display_order', { ascending: true });

    if (effectiveSourceKey) {
      query = query.eq('source_key', effectiveSourceKey);
    }

    const { data: sources, error: fetchErr } = await query;
    if (fetchErr) {
      return NextResponse.json(
        { ok: false, code: 'QUERY_ERROR', error: fetchErr.message },
        { status: 500 },
      );
    }

    const sourceList = (sources ?? []) as ExternalRankingSourceRow[];
    const results: SyncSourceResult[] = [];

    for (const src of sourceList) {
      try {
        const res = await syncExternalRankingSource(
          auth.client,
          src,
          auth.syncTrigger,
          syncOptions,
        );
        results.push(res);
      } catch (err: unknown) {
        results.push({
          source_key: src.source_key,
          display_name: src.display_name,
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi không xác định',
        });
      }
    }

    const manualCount = results.filter((r) => r.manual_required).length;
    const successCount = results.filter((r) => r.ok && !r.manual_required).length;
    const failedCount = results.filter((r) => !r.ok).length;
    if (successCount > 0) {
      await runVnInternationalIdentitySync(auth.client).catch(() => null);
      safeRevalidateTag(RANKINGS_CACHE_TAG);
    }
    return NextResponse.json({
      ok: true,
      total: results.length,
      success_count: successCount,
      manual_count: manualCount,
      failed_count: failedCount,
      results,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        code: 'INTERNAL_ERROR',
        error: err instanceof Error ? err.message : 'Lỗi máy chủ',
      },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handleSync(request);
}

export async function POST(request: Request) {
  return handleSync(request);
}
