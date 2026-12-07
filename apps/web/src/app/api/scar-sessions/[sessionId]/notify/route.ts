import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import {
  resolveScarNotifyRecipients,
  sanitizeSummaryText,
  type ScarNotifyEventKind,
} from '@/lib/server/security-validators';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const { sessionId } = await context.params;
    if (!sessionId) {
      return NextResponse.json({ error: 'Thiếu sessionId.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`scar-notify:${user.id}`, 25, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    // Verify access via RLS helper RPC
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: canAccess } = await (supabase as any).rpc('can_access_scar_session', {
      p_session_id: sessionId,
    });
    if (!canAccess) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      eventKind?: ScarNotifyEventKind;
      matchId?: string;
      targetUserIds?: string[];
      perUserAmountVnd?: Record<string, number>;
      perUserScars?: Record<string, number>;
      summaryText?: string;
    };

    const allowed = new Set<ScarNotifyEventKind>(['invited', 'pending_confirm', 'settled']);
    if (!body.eventKind || !allowed.has(body.eventKind)) {
      return NextResponse.json({ error: 'INVALID_EVENT_KIND' }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: true, skipped: 'admin_not_configured' });
    }

    const [{ data: session }, { data: actorProf }, { data: sessionParts }] = await Promise.all([
      admin
        .from('scar_sessions')
        .select('id, club_id, title, location, created_by')
        .eq('id', sessionId)
        .maybeSingle(),
      admin
        .from('profiles')
        .select('display_name, name, full_name')
        .eq('id', user.id)
        .maybeSingle(),
      admin
        .from('scar_session_participants')
        .select('player_id, total_scars, amount_due_vnd, rsvp_status, players!inner(profile_id)')
        .eq('session_id', sessionId),
    ]);

    if (!session) {
      return NextResponse.json({ error: 'SCAR_SESSION_NOT_FOUND' }, { status: 404 });
    }

    const actorName =
      actorProf?.display_name || actorProf?.name || actorProf?.full_name || 'Thành viên PickGo';
    const venueLabel = session.location ? ` tại ${session.location}` : '';
    const targetUrl = `/scar-sessions/${sessionId}`;

    const safeSummary = sanitizeSummaryText(body.summaryText, 240);
    let recipientIds: string[] = [];

    if (body.targetUserIds && body.targetUserIds.length > 0) {
      recipientIds = resolveScarNotifyRecipients({
        actorUserId: user.id,
        eventKind: body.eventKind,
        sessionParticipants: (sessionParts ?? []) as Array<{
          rsvp_status?: string | null;
          players?: { profile_id?: string | null } | null;
        }>,
        targetUserIds: body.targetUserIds,
      });
    } else if (body.eventKind === 'pending_confirm' && body.matchId) {
      const { data: matchRow } = await admin
        .from('scar_matches')
        .select('id, winner_side')
        .eq('id', body.matchId)
        .eq('session_id', sessionId)
        .maybeSingle();

      if (!matchRow) {
        return NextResponse.json({ error: 'SCAR_MATCH_NOT_FOUND' }, { status: 404 });
      }

      const { data: matchParts } = await admin
        .from('scar_match_participants')
        .select('side, players!inner(profile_id)')
        .eq('scar_match_id', body.matchId);

      recipientIds = resolveScarNotifyRecipients({
        actorUserId: user.id,
        eventKind: body.eventKind,
        sessionParticipants: (sessionParts ?? []) as Array<{
          rsvp_status?: string | null;
          players?: { profile_id?: string | null } | null;
        }>,
        hasMatchId: true,
        matchFound: true,
        matchWinnerSide: matchRow.winner_side,
        matchParticipants: (matchParts ?? []) as Array<{
          side: string;
          players?: { profile_id?: string | null } | null;
        }>,
      });
    } else {
      recipientIds = resolveScarNotifyRecipients({
        actorUserId: user.id,
        eventKind: body.eventKind,
        sessionParticipants: (sessionParts ?? []) as Array<{
          rsvp_status?: string | null;
          players?: { profile_id?: string | null } | null;
        }>,
      });
    }

    if (recipientIds.length === 0) {
      return NextResponse.json({ ok: true, targetUsers: 0 });
    }

    const nowIso = new Date().toISOString();
    const rowsToInsert = recipientIds.map((uid) => {
      const partRow = ((sessionParts ?? []) as Array<{
        amount_due_vnd?: number;
        total_scars?: number;
        players?: { profile_id?: string | null } | null;
      }>).find((r) => r.players?.profile_id === uid);

      const rawOverrideAmount = body.perUserAmountVnd?.[uid];
      const safeOverrideAmount =
        typeof rawOverrideAmount === 'number' && Number.isFinite(rawOverrideAmount) && rawOverrideAmount >= 0
          ? rawOverrideAmount
          : undefined;

      const rawOverrideScars = body.perUserScars?.[uid];
      const safeOverrideScars =
        typeof rawOverrideScars === 'number' && Number.isFinite(rawOverrideScars) && rawOverrideScars >= 0
          ? rawOverrideScars
          : undefined;

      const amountVnd =
        typeof partRow?.amount_due_vnd === 'number'
          ? partRow.amount_due_vnd
          : (safeOverrideAmount ?? 0);

      const scars =
        typeof partRow?.total_scars === 'number'
          ? partRow.total_scars
          : (safeOverrideScars ?? 0);

      let title = `⚔️ Giao lưu Kiếm Sẹo`;
      let message = safeSummary || `${actorName} mời bạn Giao lưu Kiếm Sẹo${venueLabel}.`;

      if (body.eventKind === 'invited') {
        title = `⚔️ ${actorName} mời bạn Gạ Kèo Kiếm Sẹo`;
        message = `${session.title}${venueLabel} — Giao lưu Kiếm Sẹo, chia chi phí sân bóng theo trận.`;
      } else if (body.eventKind === 'pending_confirm') {
        title = `⏳ Chờ xác nhận tỷ số Kiếm Sẹo`;
        message =
          safeSummary ||
          `${actorName} vừa gửi tỷ số tại ${session.title}. Chạm để xác nhận ngay!`;
      } else if (body.eventKind === 'settled') {
        title = `💰 Chốt chi phí sân: ${session.title}`;
        message =
          amountVnd > 0
            ? `Sổ Sẹo của bạn: ${scars} sẹo • Chi phí sân cần đóng: ${Math.round(amountVnd).toLocaleString('vi-VN')}đ.`
            : `Buổi ${session.title} đã chốt sổ: ${scars} sẹo — Bạn được miễn phí sân (0đ)!`;
      }

      return {
        uid,
        row: {
          recipient_user_id: uid,
          actor_user_id: user.id,
          club_id: session.club_id,
          type: 'tournament_invite',
          category: 'social',
          entity_type: 'scar_sessions',
          entity_id: sessionId,
          group_key: `scar-session:${sessionId}:${body.eventKind}`,
          title,
          body: message,
          target_url: targetUrl,
          push_dispatched_at: nowIso,
          metadata: {
            scar_session_id: sessionId,
            event_kind: body.eventKind,
          },
        },
        push: {
          title,
          body: message,
        },
      };
    });

    const { error: insertErr } = await admin
      .from('user_notifications')
      .insert(rowsToInsert.map((item) => item.row));

    let pushSent = 0;
    if (body.eventKind === 'settled') {
      // Send personalized per-user push amounts
      await Promise.allSettled(
        rowsToInsert.map(async (item) => {
          const res = await sendPushToUsers([item.uid], {
            title: item.push.title,
            body: item.push.body,
            url: targetUrl,
            tag: `pickgo-scar-${sessionId}`,
            priority: 'normal',
          });
          pushSent += res.sentCount;
        }),
      );
    } else {
      const sample = rowsToInsert[0]?.push;
      if (sample) {
        try {
          const res = await sendPushToUsers(recipientIds, {
            title: sample.title,
            body: sample.body,
            url: targetUrl,
            tag: `pickgo-scar-${sessionId}`,
            priority: body.eventKind === 'pending_confirm' ? 'urgent' : 'normal',
          });
          pushSent = res.sentCount;
        } catch {
          // Non-blocking push fallback
        }
      }
    }

    return NextResponse.json({
      ok: true,
      targetUsers: recipientIds.length,
      notifiedInApp: insertErr ? 0 : rowsToInsert.length,
      pushSent,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'INTERNAL_SCAR_NOTIFY_ERROR' },
      { status: 500 },
    );
  }
}
