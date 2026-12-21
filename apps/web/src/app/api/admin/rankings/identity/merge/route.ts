import { NextResponse } from 'next/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Vui lòng đăng nhập Super Admin.' },
        { status: 401 },
      );
    }

    const { data: isAdmin } = await (
      supabase as unknown as { rpc: (fn: string) => Promise<{ data: unknown }> }
    ).rpc('is_platform_admin');

    if (isAdmin !== true) {
      return NextResponse.json(
        { ok: false, error: 'Chỉ Super Admin mới được phép gộp hồ sơ VĐV.' },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      primary_id?: string;
      duplicate_id?: string;
    };
    const primaryId = (body.primary_id ?? '').trim();
    const duplicateId = (body.duplicate_id ?? '').trim();

    if (!UUID_REGEX.test(primaryId) || !UUID_REGEX.test(duplicateId) || primaryId === duplicateId) {
      return NextResponse.json(
        { ok: false, error: 'ID hai hồ sơ VĐV cần gộp không hợp lệ.' },
        { status: 400 },
      );
    }

    const client = getSupabaseAdminClient() ?? supabase;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (client as any).rpc('merge_external_pro_players', {
      p_primary_id: primaryId,
      p_duplicate_id: duplicateId,
    });

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json({ ok: true, merged: data });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi gộp hồ sơ VĐV.',
      },
      { status: 500 },
    );
  }
}
