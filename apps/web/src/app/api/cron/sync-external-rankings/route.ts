import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { syncExternalRankingSource } from '@/lib/external-rankings/fetcher';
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
    const rankFromParam = Number(url.searchParams.get('rank_from') || '');
    const rankToParam = Number(url.searchParams.get('rank_to') || '');
    const mergeParam = url.searchParams.get('merge_with_current') === '1';

    let bodyOptions: { rank_from?: number; rank_to?: number; merge_with_current?: boolean } = {};
    if (request.method === 'POST') {
      bodyOptions = (await request.json().catch(() => ({}))) as typeof bodyOptions;
    }

    const syncOptions = {
      rank_from:
        Number.isFinite(bodyOptions.rank_from) && (bodyOptions.rank_from ?? 0) >= 1
          ? bodyOptions.rank_from
          : Number.isFinite(rankFromParam) && rankFromParam >= 1
            ? rankFromParam
            : 1,
      rank_to:
        Number.isFinite(bodyOptions.rank_to) && (bodyOptions.rank_to ?? 0) >= 1
          ? bodyOptions.rank_to
          : Number.isFinite(rankToParam) && rankToParam >= 1
            ? rankToParam
            : 100,
      merge_with_current: Boolean(bodyOptions.merge_with_current) || mergeParam,
    };

    let query = auth.client
      .from('external_ranking_sources')
      .select('*')
      .eq('is_active', true)
      .order('display_order', { ascending: true });

    if (sourceKeyFilter) {
      query = query.eq('source_key', sourceKeyFilter);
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
