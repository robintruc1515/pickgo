import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import type { PublicDrawRoomState } from '@/lib/draw/types';

export const runtime = 'nodejs';

export async function POST(
  _req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId } = await context.params;
    if (!eventId) {
      return NextResponse.json({ error: 'Thiếu mã nội dung thi đấu.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: roomData, error: roomError } = await (supabase as any).rpc(
      'get_public_draw_room_state',
      { p_event_id: eventId },
    );

    if (roomError || !roomData) {
      return NextResponse.json({ error: 'Không tìm thấy nội dung thi đấu.' }, { status: 404 });
    }

    const roomState = roomData as PublicDrawRoomState;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: canManage } = await (supabase as any).rpc('is_tournament_manager', {
      p_tournament_id: roomState.event.tournament_id,
    });
    let isAuthorized = Boolean(canManage);
    if (!isAuthorized && roomState.event.club_id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: isStaff } = await (supabase as any).rpc('is_club_staff', {
        p_club_id: roomState.event.club_id,
      });
      isAuthorized = Boolean(isStaff);
    }

    if (!isAuthorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const recipientIds = Array.from(
      new Set(
        roomState.players
          .map((p) => p.user_id)
          .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0 && uid !== user.id),
      ),
    );

    const targetUrl = `/live/${roomState.event.tournament_slug}?draw=1`;
    const title = '🎲 Phòng bốc thăm Partner đã mở!';
    const body = `${roomState.event.tournament_name} (${roomState.event.event_name}) — Cầm điện thoại vào phòng ngay để chờ quay tên đồng đội.`;

    let notifiedInApp = 0;
    let pushSent = 0;

    if (recipientIds.length > 0) {
      // 1. Insert in-app notifications non-blockingly via admin client if available
      const admin = getSupabaseAdminClient();
      if (admin) {
        const rows = recipientIds.map((uid) => ({
          recipient_user_id: uid,
          actor_user_id: user.id,
          club_id: roomState.event.club_id,
          type: 'tournament_invite',
          category: 'tournament',
          entity_type: 'draws',
          entity_id: roomState.draw?.id ?? roomState.event.event_id,
          group_key: `live-draw-lobby:${eventId}`,
          title,
          body,
          target_url: targetUrl,
          metadata: {
            event_id: eventId,
            tournament_slug: roomState.event.tournament_slug,
            draw_version: roomState.draw?.version ?? 1,
          },
        }));

        const { error: insertErr } = await admin.from('user_notifications').insert(rows);
        if (!insertErr) {
          notifiedInApp = rows.length;
        }
      }

      // 2. Dispatch Web Push non-blockingly (gracefully no-ops if VAPID/admin unconfigured)
      try {
        const pushRes = await sendPushToUsers(recipientIds, {
          title,
          body,
          url: targetUrl,
          tag: `pickgo-live-draw-${eventId}`,
          priority: 'urgent',
          renotify: true,
        });
        pushSent = pushRes.sentCount;
      } catch {
        // Non-blocking: lobby opening should never fail due to push delivery issues
      }
    }

    return NextResponse.json({
      ok: true,
      targetUsers: recipientIds.length,
      notifiedInApp,
      pushSent,
      targetUrl,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
