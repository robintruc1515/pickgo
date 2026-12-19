import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runAutoAvatarDiscoveryBatch } from '@/lib/external-rankings/avatar-discovery';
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

async function resolveAuthorizedClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient; trigger: 'cron' | 'manual' }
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
      error: 'Chỉ Super Admin mới được phép chạy Cron tự động phủ ảnh VĐV.',
    };
  }

  return {
    ok: true,
    client: getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient),
    trigger: 'manual',
  };
}

async function handleAvatarCron(request: Request) {
  try {
    const auth = await resolveAuthorizedClient(request);
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, error: auth.error },
        { status: auth.status },
      );
    }

    // Fast exit check (<50ms) when zero unlocked players need scanning
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: pendingCheck } = await (auth.client as any)
      .from('external_pro_players')
      .select('id')
      .is('avatar_url', null)
      .eq('avatar_locked', false)
      .or(`avatar_next_retry_at.is.null,avatar_next_retry_at.lte.${new Date().toISOString()}`)
      .limit(1);

    if (!Array.isArray(pendingCheck) || pendingCheck.length === 0) {
      return NextResponse.json({
        ok: true,
        trigger: auth.trigger,
        processed: 0,
        updated: 0,
        not_found: 0,
        remaining_missing_count: 0,
        has_more: false,
        message: 'Tất cả VĐV đủ điều kiện đều đã có ảnh hoặc đang chờ lịch thử lại.',
      });
    }

    const result = await runAutoAvatarDiscoveryBatch(auth.client, {
      batch_size: 8,
      max_rank: 50,
      region_scope: 'all',
      include_not_found_retry: false,
    });

    if ((result as { updated?: number }).updated) {
      safeRevalidateTag(RANKINGS_CACHE_TAG);
    }
    return NextResponse.json({
      ok: true,
      trigger: auth.trigger,
      ...result,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi Cron tự động phủ ảnh VĐV.',
      },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handleAvatarCron(request);
}

export async function POST(request: Request) {
  return handleAvatarCron(request);
}
