import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runAutoAvatarDiscoveryBatch } from '@/lib/external-rankings/avatar-discovery';
import { syncExternalRankingSource } from '@/lib/external-rankings/fetcher';
import type {
  AvatarSyncResult,
  ExternalRankingSourceRow,
  SyncSourceResult,
} from '@/lib/external-rankings/types';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';
import {
  runClubProExpiryReminderSweep,
  type ProExpiryReminderResult,
} from '@/lib/billing/pro-expiry-reminders';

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

async function resolveAuthorizedClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient; trigger: 'cron' | 'manual_sync' }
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
    return { ok: true, client: adminClient, trigger: 'cron' };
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
      error: 'Chỉ Super Admin mới được phép chạy tác vụ Cron hằng ngày.',
    };
  }

  return {
    ok: true,
    client: getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient),
    trigger: 'manual_sync',
  };
}

function getVietnamWeekdayShort(): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
  }).format(new Date());
}

/**
 * Hobby-compatible daily cron orchestrator (runs once daily at 00:00? No: 23:00 UTC = 06:00 VN):
 *   1. On Mondays & Thursdays (or ?force_rankings=1), syncs active external ranking sources.
 *   2. Every day, checks unlocked pro players missing portraits and processes a batch of 6.
 */
async function handleDailyCron(request: Request) {
  try {
    const auth = await resolveAuthorizedClient(request);
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, error: auth.error },
        { status: auth.status },
      );
    }

    const url = new URL(request.url);
    const forceRankings = url.searchParams.get('force_rankings') === '1';
    const vnWeekday = getVietnamWeekdayShort();
    const shouldSyncRankings = forceRankings || vnWeekday === 'Mon' || vnWeekday === 'Thu';

    let rankingsSummary: {
      total: number;
      success_count: number;
      manual_count: number;
      failed_count: number;
      results: SyncSourceResult[];
    } | null = null;

    if (shouldSyncRankings) {
      const { data: sources } = await auth.client
        .from('external_ranking_sources')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true });

      const sourceList = (sources ?? []) as ExternalRankingSourceRow[];
      const results: SyncSourceResult[] = [];
      for (const src of sourceList) {
        try {
          const res = await syncExternalRankingSource(auth.client, src, auth.trigger, {
            rank_from: 1,
            rank_to: 100,
            merge_with_current: true,
          });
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
      rankingsSummary = {
        total: results.length,
        success_count: results.filter((r) => r.ok && !r.manual_required).length,
        manual_count: results.filter((r) => r.manual_required).length,
        failed_count: results.filter((r) => !r.ok).length,
        results,
      };
      if (rankingsSummary.success_count > 0) {
        safeRevalidateTag(RANKINGS_CACHE_TAG);
      }
    }

    // Fast pending check before running auto-avatar discovery batch
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: pendingCheck } = await (auth.client as any)
      .from('external_pro_players')
      .select('id')
      .is('avatar_url', null)
      .eq('avatar_locked', false)
      .or(`avatar_next_retry_at.is.null,avatar_next_retry_at.lte.${new Date().toISOString()}`)
      .limit(1);

    let avatarsSummary: AvatarSyncResult | { skipped: true; message: string };
    if (!Array.isArray(pendingCheck) || pendingCheck.length === 0) {
      avatarsSummary = {
        skipped: true,
        message: 'Tất cả VĐV đủ điều kiện đều đã có ảnh hoặc đang chờ lịch thử lại.',
      };
    } else {
      avatarsSummary = await runAutoAvatarDiscoveryBatch(auth.client, {
        batch_size: 6,
        max_rank: 50,
        region_scope: 'all',
        include_not_found_retry: false,
      });
    }

    let proExpirySummary: ProExpiryReminderResult | { skipped: true; error: string };
    try {
      proExpirySummary = await runClubProExpiryReminderSweep(auth.client);
    } catch (err) {
      proExpirySummary = {
        skipped: true,
        error: err instanceof Error ? err.message : 'Lỗi nhắc hết hạn Pro.',
      };
    }

    return NextResponse.json({
      ok: true,
      vn_weekday: vnWeekday,
      rankings_ran: shouldSyncRankings,
      rankings_summary: rankingsSummary,
      avatars_summary: avatarsSummary,
      pro_expiry_summary: proExpirySummary,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        code: 'INTERNAL_ERROR',
        error: err instanceof Error ? err.message : 'Lỗi Cron hằng ngày.',
      },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handleDailyCron(request);
}

export async function POST(request: Request) {
  return handleDailyCron(request);
}
