import { NextResponse } from 'next/server';
import type { ExternalRankingRegionScope } from '@tournament-os/engine';
import {
  discoverAndMirrorProPlayerAvatar,
  runAutoAvatarDiscoveryBatch,
  type ProPlayerForDiscovery,
} from '@/lib/external-rankings/avatar-discovery';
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
          error: 'Chỉ Super Admin mới được phép quét ảnh VĐV chuyên nghiệp.',
        },
        { status: 403 },
      );
    }

    const storageAndRpcClient = getSupabaseAdminClient() ?? supabase;

    const body = (await request.json().catch(() => ({}))) as {
      batch_size?: number;
      limit?: number;
      region_scope?: ExternalRankingRegionScope | 'all';
      max_rank?: number;
      include_not_found_retry?: boolean;
      pro_player_id?: string;
    };

    // Single-player on-demand discovery mode
    if (body.pro_player_id && typeof body.pro_player_id === 'string') {
      const targetId = body.pro_player_id.trim();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: row, error: fetchErr } = await (storageAndRpcClient as any)
        .from('external_pro_players')
        .select(
          'id, canonical_name, name_normalized, aliases, country_code, avatar_url, avatar_locked, avatar_candidates, avatar_attempt_count, profile_links',
        )
        .eq('id', targetId)
        .maybeSingle();

      if (fetchErr || !row) {
        return NextResponse.json(
          { ok: false, error: 'Không tìm thấy VĐV trong danh bạ.' },
          { status: 404 },
        );
      }

      const single = await discoverAndMirrorProPlayerAvatar(
        storageAndRpcClient,
        row as ProPlayerForDiscovery,
      );
      if (single.status === 'found') {
        safeRevalidateTag(RANKINGS_CACHE_TAG);
      }
      return NextResponse.json({
        ok: true,
        processed: 1,
        updated: single.status === 'found' ? 1 : 0,
        not_found: single.status === 'not_found' ? 1 : 0,
        skipped: single.status === 'skipped_locked' ? 1 : 0,
        failed: 0,
        remaining_missing_count: 0,
        has_more: false,
        next_cursor_offset: 0,
        items: [
          {
            pro_player_id: targetId,
            canonical_name: (row as ProPlayerForDiscovery).canonical_name,
            status:
              single.status === 'found'
                ? 'updated'
                : single.status === 'skipped_locked'
                  ? 'skipped'
                  : 'not_found',
            avatar_url: single.avatar_url ?? null,
            avatar_source: single.avatar_source ?? null,
            reason: single.reason,
          },
        ],
        details: [],
      });
    }

    const rawBatchSize =
      typeof body.batch_size === 'number'
        ? body.batch_size
        : typeof body.limit === 'number'
          ? body.limit
          : 6;

    const result = await runAutoAvatarDiscoveryBatch(storageAndRpcClient, {
      batch_size: Math.max(1, Math.min(rawBatchSize, 8)),
      region_scope: body.region_scope ?? 'all',
      max_rank: typeof body.max_rank === 'number' ? body.max_rank : 50,
      include_not_found_retry: Boolean(body.include_not_found_retry),
    });

    if ((result as { updated?: number }).updated) {
      safeRevalidateTag(RANKINGS_CACHE_TAG);
    }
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
