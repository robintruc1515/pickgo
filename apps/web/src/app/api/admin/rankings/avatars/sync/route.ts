import { NextResponse } from 'next/server';
import type { ExternalRankingRegionScope } from '@tournament-os/engine';
import { syncMissingProPlayerAvatars } from '@/lib/external-rankings/avatar-sync';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';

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
          error: 'Chỉ Super Admin mới được phép quét ảnh VĐV chuyên nghiệp.',
        },
        { status: 403 },
      );
    }

    const storageAndRpcClient = getSupabaseAdminClient() ?? supabase;

    const body = (await request.json().catch(() => ({}))) as {
      limit?: number;
      region_scope?: ExternalRankingRegionScope;
    };

    const result = await syncMissingProPlayerAvatars(storageAndRpcClient, {
      limit: typeof body.limit === 'number' ? body.limit : 20,
      region_scope: body.region_scope,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi quét ảnh VĐV.',
      },
      { status: 500 },
    );
  }
}
