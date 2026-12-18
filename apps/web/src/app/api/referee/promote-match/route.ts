import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import {
  buildPromotePushPayloads,
  type PromotePushRpcResult,
} from '@/lib/tournaments/promote-match-notify';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      targetType?: unknown;
      targetId?: unknown;
      reason?: unknown;
      alsoCallCourt?: unknown;
      reset?: unknown;
      token?: unknown;
      pin?: unknown;
    };

    const targetType =
      body.targetType === 'team_sub_match' || body.targetType === 'match'
        ? body.targetType
        : null;
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason : null;
    const alsoCallCourt = Boolean(body.alsoCallCourt);
    const reset = Boolean(body.reset);
    const token = typeof body.token === 'string' && body.token.trim() ? body.token.trim() : null;
    const pin = typeof body.pin === 'string' && body.pin.trim() ? body.pin.trim() : null;

    if (!targetType || !targetId) {
      return NextResponse.json(
        { ok: false, error: 'INVALID_PROMOTE_TARGET' },
        { status: 400 },
      );
    }

    const rateKey = `referee-promote:${token ?? 'session'}:${targetId}`;
    const rl = checkRateLimit(rateKey, 30, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('referee_promote_court_match', {
      p_target_type: targetType,
      p_target_id: targetId,
      p_reason: reason,
      p_also_call_court: alsoCallCourt,
      p_reset: reset,
      p_token: token,
      p_pin: pin,
    });

    if (error) {
      const msg = error.message || 'PROMOTE_FAILED';
      const status = msg.includes('FORBIDDEN')
        ? 403
        : msg.includes('TEAM_BUSY_ON_ANOTHER_COURT')
          ? 409
          : 400;
      return NextResponse.json({ ok: false, error: msg }, { status });
    }

    if (reset) {
      return NextResponse.json({
        ok: true,
        reset: true,
        result: data,
      });
    }

    const rpcResult = (data ?? {}) as PromotePushRpcResult;
    const batches = buildPromotePushPayloads(rpcResult);

    let pushSentPlayers = 0;
    let pushSentOrganizers = 0;

    if (batches.playerBatch.userIds.length > 0) {
      try {
        const res = await sendPushToUsers(batches.playerBatch.userIds, batches.playerBatch.payload);
        pushSentPlayers = res.sentCount ?? 0;
      } catch (err) {
        console.error('[referee/promote-match] Player Web Push error:', err);
      }
    }

    if (batches.organizerBatch.userIds.length > 0) {
      try {
        const res = await sendPushToUsers(
          batches.organizerBatch.userIds,
          batches.organizerBatch.payload,
        );
        pushSentOrganizers = res.sentCount ?? 0;
      } catch (err) {
        console.error('[referee/promote-match] Organizer Web Push error:', err);
      }
    }

    return NextResponse.json({
      ok: true,
      reset: false,
      notifiedPlayersCount: batches.playerBatch.userIds.length,
      notifiedOrganizersCount: batches.organizerBatch.userIds.length,
      unlinkedPlayersCount: batches.unlinkedPlayersCount,
      pushSentPlayers,
      pushSentOrganizers,
      result: data,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
