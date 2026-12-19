import { NextResponse } from 'next/server';
import { auditAndCleanBadAvatars } from '@/lib/external-rankings/avatar-discovery';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const preferredRegion = 'sin1';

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
          error: 'Chỉ Super Admin mới được phép quét & gỡ ảnh minh họa lỗi.',
        },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      batch_size?: number;
      offset?: number;
      dry_run?: boolean;
    };

    const client = getSupabaseAdminClient() ?? supabase;
    const result = await auditAndCleanBadAvatars(client, {
      batch_size: typeof body.batch_size === 'number' ? body.batch_size : 12,
      offset: typeof body.offset === 'number' ? body.offset : 0,
      dry_run: Boolean(body.dry_run),
    });

    if (!body.dry_run) {
      safeRevalidateTag(RANKINGS_CACHE_TAG);
    }
    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi kiểm duyệt ảnh VĐV.',
      },
      { status: 500 },
    );
  }
}
