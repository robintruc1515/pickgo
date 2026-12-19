import { NextResponse } from 'next/server';
import {
  discoverAndMirrorProPlayerAvatar,
  type ProPlayerForDiscovery,
} from '@/lib/external-rankings/avatar-discovery';
import {
  mirrorProPlayerAvatarToStorage,
  slugifyProPlayerKey,
} from '@/lib/external-rankings/avatar-sync';
import type { AvatarCandidateItem, ExternalAvatarSource } from '@/lib/external-rankings/types';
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
          error: 'Chỉ Super Admin mới được phép đổi ảnh VĐV chuyên nghiệp.',
        },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as { pro_player_id?: string };
    const proPlayerId = (body.pro_player_id ?? '').trim();
    if (!proPlayerId) {
      return NextResponse.json(
        { ok: false, error: 'Thiếu ID VĐV.' },
        { status: 400 },
      );
    }

    const client = getSupabaseAdminClient() ?? supabase;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: playerRow, error: fetchErr } = await (client as any)
      .from('external_pro_players')
      .select(
        'id, canonical_name, name_normalized, aliases, country_code, avatar_url, avatar_storage_path, avatar_source, avatar_locked, avatar_candidates, avatar_attempt_count, profile_links',
      )
      .eq('id', proPlayerId)
      .maybeSingle();

    if (fetchErr || !playerRow) {
      return NextResponse.json(
        { ok: false, error: 'Không tìm thấy VĐV trong danh bạ.' },
        { status: 404 },
      );
    }

    const player = playerRow as ProPlayerForDiscovery & {
      avatar_storage_path?: string | null;
      avatar_source?: ExternalAvatarSource | null;
    };

    if (player.avatar_locked) {
      return NextResponse.json(
        {
          ok: false,
          code: 'AVATAR_LOCKED',
          error: 'Ảnh đang bị khóa — mở khóa trước khi đổi ảnh khác.',
        },
        { status: 409 },
      );
    }

    const currentUrl = (player.avatar_url ?? '').trim();
    const candidates = Array.isArray(player.avatar_candidates) ? player.avatar_candidates : [];

    // Identify currently active candidate raw URL to mark as rejected
    const currentBaseStorage = currentUrl.split('?')[0] ?? '';
    const rejectedCandidates = new Set<string>(
      candidates.filter((c) => c?.rejected && c.url).map((c) => c.url.trim()),
    );
    const activeMatchedCandidate = candidates.find(
      (c) =>
        !c.rejected &&
        (c.url === currentUrl ||
          (currentBaseStorage && currentUrl.includes('external-rankings/avatars/') && c.source === player.avatar_source)),
    );
    const rejectedUrlToRecord = activeMatchedCandidate?.url ?? null;
    if (rejectedUrlToRecord) rejectedCandidates.add(rejectedUrlToRecord);
    if (currentUrl) rejectedCandidates.add(currentUrl);

    // 1. Try next un-rejected candidate stored in avatar_candidates
    const unrejectedPool: AvatarCandidateItem[] = candidates.filter(
      (c) => c?.url && !c.rejected && !rejectedCandidates.has(c.url.trim()),
    );

    let nextPublicUrl: string | null = null;
    let nextStoragePath: string | null = null;
    let nextSource: ExternalAvatarSource = 'web_ai_discovery';

    for (const cand of unrejectedPool) {
      const mirrored = await mirrorProPlayerAvatarToStorage(
        client,
        cand.url,
        slugifyProPlayerKey(player.name_normalized, player.id),
      );
      if (mirrored.ok && mirrored.publicUrl) {
        nextPublicUrl = mirrored.publicUrl;
        nextStoragePath = mirrored.storagePath ?? null;
        nextSource = cand.source;
        break;
      }
    }

    // 2. If saved candidates are exhausted, run fresh discovery excluding current & rejected URLs
    if (!nextPublicUrl) {
      const fresh = await discoverAndMirrorProPlayerAvatar(client, player, {
        excludeUrls: [...rejectedCandidates],
        dryRun: true,
      });

      if (fresh.status === 'found' && fresh.avatar_url) {
        nextPublicUrl = fresh.avatar_url;
        nextStoragePath = fresh.storage_path ?? null;
        nextSource = fresh.avatar_source ?? 'web_ai_discovery';

        // Persist newly discovered candidates alongside rejected state before RPC
        const mergedWithRejected = fresh.candidates.map((c) =>
          rejectedUrlToRecord && c.url === rejectedUrlToRecord ? { ...c, rejected: true } : c,
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (client as any)
          .from('external_pro_players')
          .update({ avatar_candidates: mergedWithRejected })
          .eq('id', player.id)
          .eq('avatar_locked', false);
      }
    }

    if (!nextPublicUrl) {
      return NextResponse.json(
        {
          ok: false,
          code: 'NO_MORE_CANDIDATES',
          error: 'Không còn ứng viên ảnh khác khả dụng cho VĐV này.',
        },
        { status: 404 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: updatedPlayer, error: rpcErr } = await (client as any).rpc(
      'admin_cycle_pro_player_avatar',
      {
        p_pro_player_id: player.id,
        p_next_avatar_url: nextPublicUrl,
        p_next_storage_path: nextStoragePath,
        p_next_source: nextSource,
        p_rejected_url: rejectedUrlToRecord,
      },
    );

    if (rpcErr) {
      return NextResponse.json(
        { ok: false, error: rpcErr.message || 'Không thể cập nhật ảnh thay thế.' },
        { status: 500 },
      );
    }

    const updatedRow = (updatedPlayer ?? {}) as { avatar_candidates?: AvatarCandidateItem[] };
    const remainingCandidates = (updatedRow.avatar_candidates ?? []).filter(
      (c) => !c.rejected && c.url !== nextPublicUrl,
    ).length;

    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json({
      ok: true,
      player: updatedPlayer,
      avatar_url: nextPublicUrl,
      avatar_source: nextSource,
      remaining_candidates: remainingCandidates,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi đổi ảnh VĐV.',
      },
      { status: 500 },
    );
  }
}
