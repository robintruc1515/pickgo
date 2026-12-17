import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  runPartnerDraw,
  type DrawMode,
  type PartnerDrawPlayer,
  type PartnerFixedPair,
  type RevealPace,
  type UnbalancedStrategy,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';
import type { PublicDrawRoomState } from '@/lib/draw/types';

export const runtime = 'nodejs';

const VALID_MODES = new Set<DrawMode>(['mixed_random', 'open_random', 'balanced_tier']);
const VALID_PACES = new Set<RevealPace>(['dramatic_9_5s', 'fast_5s']);
const VALID_STRATEGIES = new Set<UnbalancedStrategy>([
  'strict',
  'reserve',
  'same_gender_fallback',
]);

function generateSecureSeed(): string {
  const year = new Date().getFullYear();
  const hex = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `PG-${year}-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

function mapEngineErrorToVietnamese(rawMessage: string): { status: number; message: string } {
  if (rawMessage.includes('REDRAW_REASON_REQUIRED')) {
    return {
      status: 400,
      message: 'Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để lưu Nhật ký BTC.',
    };
  }
  if (rawMessage.includes('DRAW_UNBALANCED_GENDER')) {
    return {
      status: 400,
      message:
        'Số lượng Nam và Nữ đang chênh lệch. Vui lòng chọn chế độ "Cho dư vào Dự bị" hoặc "Ghép cùng giới cho phần dư".',
    };
  }
  if (rawMessage.includes('DRAW_BLACKLIST_DEADLOCK')) {
    return {
      status: 409,
      message:
        'Không thể ghép cặp hợp lệ do xung đột danh sách cấm ghép Top 3 mùa trước. Hãy nới lỏng cặp miễn trừ hoặc tắt lọc Top 3.',
    };
  }
  if (rawMessage.includes('DRAW_FIXED_PAIR_CONFLICT')) {
    return {
      status: 400,
      message: 'Có VĐV xuất hiện trong nhiều hơn 1 cặp cố định. Vui lòng kiểm tra lại danh sách cặp khóa.',
    };
  }
  if (rawMessage.includes('DRAW_NOT_ENOUGH_PLAYERS')) {
    return {
      status: 400,
      message: 'Cần tối thiểu 2 VĐV hợp lệ để tiến hành bốc thăm chọn Partner.',
    };
  }
  if (rawMessage.includes('FORBIDDEN_CLUB_STAFF_ONLY')) {
    return {
      status: 403,
      message: 'Chỉ Ban Tổ Chức hoặc Quản trị CLB mới có quyền thực hiện bốc thăm.',
    };
  }
  if (rawMessage.includes('UNAUTHORIZED')) {
    return {
      status: 401,
      message: 'Vui lòng đăng nhập tài khoản BTC trước khi bốc thăm.',
    };
  }
  return { status: 400, message: rawMessage || 'Không thể thực hiện bốc thăm.' };
}

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId } = await context.params;
    if (!eventId) {
      return NextResponse.json({ error: 'Thiếu mã nội dung thi đấu (eventId).' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Vui lòng đăng nhập để bốc thăm.' }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      drawMode?: string;
      revealPace?: string;
      unbalancedStrategy?: string;
      fixedPairs?: PartnerFixedPair[];
      redrawReason?: string | null;
      enforceBlacklist?: boolean;
      rngSeed?: string | null;
      playerIds?: string[];
    };

    const drawMode = (body.drawMode || 'mixed_random') as DrawMode;
    if (!VALID_MODES.has(drawMode)) {
      return NextResponse.json({ error: 'Chế độ bốc thăm không hợp lệ.' }, { status: 400 });
    }

    const revealPace = (body.revealPace || 'dramatic_9_5s') as RevealPace;
    if (!VALID_PACES.has(revealPace)) {
      return NextResponse.json(
        { error: 'Nhịp độ quay chỉ hỗ trợ dramatic_9_5s (9.5s) hoặc fast_5s (5s).' },
        { status: 400 },
      );
    }

    const unbalancedStrategy = (body.unbalancedStrategy || 'reserve') as UnbalancedStrategy;
    if (!VALID_STRATEGIES.has(unbalancedStrategy)) {
      return NextResponse.json({ error: 'Chiến lược xử lý chênh lệch Nam/Nữ không hợp lệ.' }, { status: 400 });
    }

    // Load Zero-PII room state via RPC
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: roomData, error: roomError } = await (supabase as any).rpc(
      'get_public_draw_room_state',
      { p_event_id: eventId },
    );

    if (roomError || !roomData) {
      return NextResponse.json(
        { error: roomError?.message || 'Không tìm thấy nội dung thi đấu.' },
        { status: 404 },
      );
    }

    const roomState = roomData as PublicDrawRoomState;

    // Authorize manager / club staff / Super Admin explicitly before computing
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [{ data: canManage }, { data: isPlatAdmin }, { data: profileRow }] = await Promise.all([
      (supabase as any).rpc('is_tournament_manager', {
        p_tournament_id: roomState.event.tournament_id,
      }),
      (supabase as any).rpc('is_platform_admin'),
      supabase.from('profiles').select('is_platform_admin').eq('id', user.id).maybeSingle(),
    ]);
    const isSuperAdmin = Boolean(isPlatAdmin) || Boolean(profileRow?.is_platform_admin);
    let isAuthorized = Boolean(canManage) || isSuperAdmin;
    if (!isAuthorized && roomState.event.club_id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: isStaff } = await (supabase as any).rpc('is_club_staff', {
        p_club_id: roomState.event.club_id,
      });
      isAuthorized = Boolean(isStaff);
    }

    if (!isAuthorized) {
      return NextResponse.json(
        { error: 'Chỉ BTC giải đấu hoặc Quản trị CLB mới có quyền bấm quay bốc thăm.' },
        { status: 403 },
      );
    }

    // Check redraw reason upfront if prior draw already revealed/published (waived for Super Admin)
    const hasPriorReveal =
      roomState.draw !== null &&
      (roomState.draw.reveal_status === 'revealing' || roomState.draw.reveal_status === 'published');
    const cleanReason = typeof body.redrawReason === 'string' ? body.redrawReason.trim() : '';
    if (hasPriorReveal && !isSuperAdmin && cleanReason.length < 5) {
      return NextResponse.json(
        {
          error: 'Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để lưu Nhật ký BTC.',
          code: 'REDRAW_REASON_REQUIRED',
        },
        { status: 400 },
      );
    }
    const effectiveRedrawReason =
      cleanReason.length > 0
        ? cleanReason
        : hasPriorReveal && isSuperAdmin
          ? 'Super Admin bốc thăm lại'
          : null;

    // Filter players if caller provided an explicit subset
    const selectedIdSet =
      Array.isArray(body.playerIds) && body.playerIds.length > 0 ? new Set(body.playerIds) : null;

    const rawPlayers = selectedIdSet
      ? roomState.players.filter((p) => selectedIdSet.has(p.player_id))
      : roomState.players;

    const enginePlayers: PartnerDrawPlayer[] = rawPlayers.map((p) => ({
      id: p.player_id,
      userId: p.user_id,
      displayName: p.display_name,
      gender: p.gender ?? null,
      avatarUrl: p.avatar_url ?? null,
      skillTier: p.skill_tier ?? 'intermediate',
      pvnaRating: p.pvna_rating ?? null,
      activeFrameKey: p.active_frame_key ?? null,
    }));

    const fixedPairs: PartnerFixedPair[] = Array.isArray(body.fixedPairs)
      ? body.fixedPairs.filter((fp) => fp && fp.playerAId && fp.playerBId)
      : roomState.fixed_pairs ?? [];

    // Load active Top-3 blacklist pairs if enforced
    const enforceBlacklist =
      typeof body.enforceBlacklist === 'boolean'
        ? body.enforceBlacklist
        : Boolean(roomState.event.draw_rules?.enforce_blacklist);

    const blacklistedPairs: Array<[string, string]> = [];
    if (enforceBlacklist && roomState.event.club_id) {
      let blQuery = supabase
        .from('club_pair_blacklists')
        .select('player_a_id, player_b_id, series_key')
        .eq('club_id', roomState.event.club_id)
        .eq('status', 'active');

      const seriesKey = roomState.event.draw_rules?.blacklist_series_key;
      if (seriesKey) {
        blQuery = blQuery.eq('series_key', seriesKey);
      }

      const { data: blRows } = await blQuery;
      if (Array.isArray(blRows)) {
        for (const row of blRows as Array<{ player_a_id?: string | null; player_b_id?: string | null }>) {
          if (row.player_a_id && row.player_b_id) {
            blacklistedPairs.push([row.player_a_id, row.player_b_id]);
          }
        }
      }
    }

    const rngSeed =
      typeof body.rngSeed === 'string' && body.rngSeed.trim().length > 0
        ? body.rngSeed.trim()
        : generateSecureSeed();

    const drawResult = runPartnerDraw({
      players: enginePlayers,
      fixedPairs,
      mode: drawMode,
      rngSeed,
      unbalancedStrategy,
      blacklistedPairs,
      enforceBlacklist,
    });

    const snapshotPayload = {
      algorithmVersion: drawResult.algorithmVersion,
      mode: drawResult.mode,
      rngSeed: drawResult.rngSeed,
      teams: drawResult.teams,
      fixedPairs,
      reservePlayers: drawResult.reservePlayers,
      candidatePoolByPlayerId: drawResult.candidatePoolByPlayerId,
    };

    // Atomically commit snapshot on Supabase (server-authoritative source of truth)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: committed, error: commitError } = await (supabase as any).rpc(
      'commit_live_draw_snapshot',
      {
        p_event_id: eventId,
        p_draw_mode: drawMode,
        p_reveal_pace: revealPace,
        p_rng_seed: rngSeed,
        p_snapshot: snapshotPayload,
        p_redraw_reason: effectiveRedrawReason,
      },
    );

    if (commitError) {
      const mapped = mapEngineErrorToVietnamese(commitError.message || '');
      return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    }

    return NextResponse.json({
      ok: true,
      draw: committed,
      result: drawResult,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const mapped = mapEngineErrorToVietnamese(rawMsg);
    return NextResponse.json({ error: mapped.message }, { status: mapped.status });
  }
}
