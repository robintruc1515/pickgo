import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';
import { runVnInternationalIdentitySync } from '@/lib/external-rankings/identity-sync';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';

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

async function resolveClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient }
  | { ok: false; status: number; error: string }
> {
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    if (!verifyBearerCronSecret(authHeader)) {
      return { ok: false, status: 401, error: 'CRON_SECRET không hợp lệ.' };
    }
    const admin = getSupabaseAdminClient();
    if (!admin) {
      return { ok: false, status: 503, error: 'Thiếu SUPABASE_SERVICE_ROLE_KEY trên máy chủ.' };
    }
    return { ok: true, client: admin };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, status: 401, error: 'Vui lòng đăng nhập Super Admin.' };
  }

  const { data: isAdmin } = await (
    supabase as unknown as { rpc: (fn: string) => Promise<{ data: unknown }> }
  ).rpc('is_platform_admin');

  if (isAdmin !== true) {
    return { ok: false, status: 403, error: 'Chỉ Super Admin mới được phép đồng bộ định danh VĐV.' };
  }

  return {
    ok: true,
    client: getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient),
  };
}

export async function POST(request: Request) {
  try {
    const auth = await resolveClient(request);
    if (!auth.ok) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
    }

    const result = await runVnInternationalIdentitySync(auth.client);
    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json(result);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi đồng bộ định danh VĐV.',
      },
      { status: 500 },
    );
  }
}
