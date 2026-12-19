import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getPublicAppUrl } from '@/lib/app-url';
import { runNewsBotCrawl } from '@/lib/news-bot/crawler-runner';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { NEWS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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

async function resolveAuthorizedCrawlerClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient; authMode: 'cron_secret' | 'super_admin' }
  | { ok: false; status: number; code: string; error: string }
> {
  // 1. Check Bearer CRON_SECRET header (GitHub Actions Cron / Vercel Cron / Coolify Cron)
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const expectedSecret = (process.env.CRON_SECRET ?? '').trim();
    if (!expectedSecret) {
      return {
        ok: false,
        status: 503,
        code: 'CRON_SECRET_NOT_CONFIGURED',
        error:
          'Máy chủ chưa cấu hình biến môi trường CRON_SECRET. Hãy thêm CRON_SECRET vào Vercel Environment Variables và deploy lại.',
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
        error: 'Thiếu cấu hình SUPABASE_SERVICE_ROLE_KEY trên máy chủ để chạy Cron tự động.',
      };
    }
    return { ok: true, client: adminClient, authMode: 'cron_secret' };
  }

  // 2. Check authenticated Super Admin session (manual trigger from /admin)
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
      code: 'FORBIDDEN',
      error: 'Chỉ Super Admin mới được phép kích hoạt quét tin.',
    };
  }

  const adminOrSessionClient =
    getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient);
  return { ok: true, client: adminOrSessionClient, authMode: 'super_admin' };
}

async function handleCrawlRequest(request: Request) {
  try {
    const auth = await resolveAuthorizedCrawlerClient(request);
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, error: auth.error },
        { status: auth.status },
      );
    }

    const stats = await runNewsBotCrawl(auth.client, {
      maxNewItems: 15,
      publicAppUrl: getPublicAppUrl(),
    });

    safeRevalidateTag(NEWS_CACHE_TAG);
    return NextResponse.json({
      ok: true,
      auth_mode: auth.authMode,
      ...stats,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi quét tin PickGo News Bot.';
    console.error('[api/cron/news-bot] failed:', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handleCrawlRequest(request);
}

export async function POST(request: Request) {
  return handleCrawlRequest(request);
}
