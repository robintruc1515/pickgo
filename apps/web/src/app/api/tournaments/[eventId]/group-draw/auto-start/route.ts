import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdminClient } from '@supabase/supabase-js';
import type { CeremonyOrderMode, GroupDrawRevealPace, GroupDrawRule } from '@tournament-os/engine';
import {
  broadcastGroupDrawRoomEvent,
  executeGroupDrawOnServer,
  type GroupDrawServerConfig,
} from '@/lib/draw/execute-group-draw-server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ClaimedAutoStartRow {
  claimed: boolean;
  draw_id?: string;
  tournament_id?: string;
  event_id?: string;
  draw_scope?: string;
  group_draw_rule?: GroupDrawRule | null;
  reveal_pace?: GroupDrawRevealPace | null;
  ceremony_duration_seconds?: number | null;
  config_snapshot?: {
    groupCount?: number;
    advancePerGroup?: number;
    hasThirdPlace?: boolean;
    seededTeamIds?: string[];
    ceremonyOrderMode?: CeremonyOrderMode;
    ceremonyDurationSeconds?: number;
  } | null;
  auto_start_config?: {
    draw_scope?: string;
    group_draw_rule?: GroupDrawRule;
    group_count?: number;
    advance_per_group?: number;
    has_third_place?: boolean;
    seeded_team_ids?: string[];
    reveal_pace?: GroupDrawRevealPace;
    ceremony_duration_seconds?: number;
    ceremony_order_mode?: CeremonyOrderMode;
    redraw_reason?: string | null;
  } | null;
  auto_start_authorized_by?: string | null;
  scheduled_start_at?: string | null;
}

function getClientIpKey(req: Request, eventId: string): string {
  const fwd = req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip') ?? 'local';
  const ip = fwd.split(',')[0]?.trim() || 'local';
  return `group-draw-auto-start:${eventId}:${ip}`;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await context.params;
  if (!eventId) {
    return NextResponse.json({ triggered: false, reason: 'missing_event_id' }, { status: 400 });
  }

  const rl = checkRateLimit(getClientIpKey(req, eventId), 30, 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json(
      { triggered: false, reason: 'server_misconfigured' },
      { status: 500 },
    );
  }

  const supabaseAdmin = createSupabaseAdminClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Step 1: Atomic DB lock with FOR UPDATE SKIP LOCKED (no client input trusted)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: claimData, error: claimErr } = await (supabaseAdmin as any).rpc(
    'claim_due_auto_start_draw',
    { p_event_id: eventId },
  );

  const claimed = claimData as ClaimedAutoStartRow | null;
  if (claimErr || !claimed?.claimed || !claimed.draw_id || !claimed.tournament_id) {
    return NextResponse.json(
      { triggered: false, reason: 'already_started_or_not_due' },
      { status: 200 },
    );
  }

  const releaseAutoStartAndNotify = async (errorMessage: string) => {
    await supabaseAdmin
      .from('draws')
      .update({
        auto_start_claimed_at: null,
        auto_start_on_countdown: false,
      })
      .eq('id', claimed.draw_id!)
      .eq('reveal_status', 'lobby');

    await broadcastGroupDrawRoomEvent(eventId, 'draw_auto_start_failed', {
      draw_id: claimed.draw_id,
      event_id: eventId,
      error: errorMessage,
    });
  };

  try {
    // Step 2: Re-verify authorizing BTC / Club Staff / Super Admin directly from DB
    const actorId = claimed.auto_start_authorized_by ?? null;
    if (!actorId) {
      await releaseAutoStartAndNotify('Thiếu tài khoản BTC ủy quyền quay tự động.');
      return NextResponse.json(
        { triggered: false, reason: 'actor_unauthorized' },
        { status: 200 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: actorCheckData, error: actorErr } = await (supabaseAdmin as any).rpc(
      'verify_draw_auto_start_actor',
      {
        p_actor_id: actorId,
        p_tournament_id: claimed.tournament_id,
      },
    );

    const actorCheck = actorCheckData as {
      authorized?: boolean;
      is_platform_admin?: boolean;
    } | null;

    if (actorErr || !actorCheck?.authorized) {
      await releaseAutoStartAndNotify('Tài khoản cài hẹn giờ không còn quyền điều hành giải đấu.');
      return NextResponse.json(
        { triggered: false, reason: 'actor_unauthorized' },
        { status: 200 },
      );
    }

    const isPlatformAdmin = Boolean(actorCheck.is_platform_admin);

    // Step 3: Build config strictly from stored DB snapshot (ignore request body completely)
    const ac = claimed.auto_start_config ?? {};
    const cs = claimed.config_snapshot ?? {};
    const serverConfig: GroupDrawServerConfig = {
      rule: ac.group_draw_rule ?? claimed.group_draw_rule ?? 'open_random',
      revealPace: ac.reveal_pace ?? claimed.reveal_pace ?? 'dramatic_9_5s',
      groupCount:
        typeof ac.group_count === 'number'
          ? ac.group_count
          : typeof cs.groupCount === 'number'
            ? cs.groupCount
            : undefined,
      advancePerGroup:
        typeof ac.advance_per_group === 'number'
          ? ac.advance_per_group
          : typeof cs.advancePerGroup === 'number'
            ? cs.advancePerGroup
            : undefined,
      hasThirdPlace:
        typeof ac.has_third_place === 'boolean'
          ? ac.has_third_place
          : typeof cs.hasThirdPlace === 'boolean'
            ? cs.hasThirdPlace
            : true,
      seededTeamIds: Array.isArray(ac.seeded_team_ids)
        ? ac.seeded_team_ids
        : Array.isArray(cs.seededTeamIds)
          ? cs.seededTeamIds
          : [],
      ceremonyOrderMode: ac.ceremony_order_mode ?? cs.ceremonyOrderMode ?? 'random_pot',
      ceremonyDurationSeconds:
        typeof ac.ceremony_duration_seconds === 'number'
          ? ac.ceremony_duration_seconds
          : typeof cs.ceremonyDurationSeconds === 'number'
            ? cs.ceremonyDurationSeconds
            : typeof claimed.ceremony_duration_seconds === 'number'
              ? claimed.ceremony_duration_seconds
              : 600,
      reason: ac.redraw_reason ?? null,
    };

    // Step 4: Execute draw + Zero-Spoiler Realtime Broadcast
    const result = await executeGroupDrawOnServer({
      supabaseAdmin,
      eventId,
      actorUserId: actorId,
      isPlatformAdmin,
      config: serverConfig,
      isAutoTriggered: true,
    });

    return NextResponse.json({
      triggered: true,
      drawId: result.drawId,
      versionNumber: result.versionNumber,
      revealPace: result.revealPace,
      revealStartedAt: result.revealStartedAt,
    });
  } catch (err) {
    const friendlyMsg =
      err instanceof Error
        ? err.message
        : 'Không thể tự động khởi chạy vòng quay chia bảng.';
    await releaseAutoStartAndNotify(friendlyMsg);
    return NextResponse.json(
      {
        triggered: false,
        reason: 'execution_failed',
        error: friendlyMsg,
      },
      { status: 200 },
    );
  }
}
