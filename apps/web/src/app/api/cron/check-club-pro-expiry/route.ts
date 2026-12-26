import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { runClubProExpiryReminderSweep } from '@/lib/billing/pro-expiry-reminders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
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
  | { ok: false; status: number; code: string; error: string }
> {
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    if (!verifyBearerCronSecret(authHeader)) {
      return { ok: false, status: 401, code: 'INVALID_CRON_SECRET', error: 'Sai CRON_SECRET.' };
    }
    const admin = getSupabaseAdminClient();
    if (!admin) {
      return { ok: false, status: 503, code: 'SERVICE_ROLE_MISSING', error: 'Thiếu SUPABASE_SERVICE_ROLE_KEY.' };
    }
    return { ok: true, client: admin };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Chưa xác thực.' };
  }
  const { data: isAdmin } = await (supabase as unknown as { rpc: (fn: string) => Promise<{ data: unknown }> }).rpc('is_platform_admin');
  if (isAdmin !== true) {
    return { ok: false, status: 403, code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY', error: 'Chỉ Super Admin được chạy.' };
  }
  const admin = getSupabaseAdminClient();
  return { ok: true, client: admin ?? (supabase as unknown as SupabaseClient) };
}

async function handle(request: Request) {
  try {
    const auth = await resolveClient(request);
    if (!auth.ok) {
      return NextResponse.json({ ok: false, code: auth.code, error: auth.error }, { status: auth.status });
    }
    const summary = await runClubProExpiryReminderSweep(auth.client);
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Lỗi quét nhắc hết hạn Pro.' },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
