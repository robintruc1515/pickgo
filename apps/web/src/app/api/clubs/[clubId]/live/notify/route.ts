import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ clubId: string }> },
) {
  try {
    const { clubId } = await context.params;
    if (!clubId) {
      return NextResponse.json({ error: 'Thiếu clubId.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`club-live-notify:${user.id}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: isMember } = await (supabase as any).rpc('is_club_member', {
      p_club_id: clubId,
    });
    if (!isMember) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = (await req.json().catch(() => ({}))) as { roomId?: string };
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    if (!roomId) {
      return NextResponse.json({ error: 'Thiếu roomId.' }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: true, skipped: 'admin_not_configured' });
    }

    const [{ data: club }, { data: room }, { data: hostProfile }, { data: members }] =
      await Promise.all([
        admin.from('clubs').select('id, name, slug').eq('id', clubId).maybeSingle(),
        admin
          .from('club_live_rooms')
          .select('id, club_id, host_user_id, title, external_tournament_name, status')
          .eq('id', roomId)
          .maybeSingle(),
        admin
          .from('profiles')
          .select('display_name, full_name, name')
          .eq('id', user.id)
          .maybeSingle(),
        admin
          .from('club_members')
          .select('user_id')
          .eq('club_id', clubId)
          .eq('status', 'active'),
      ]);

    if (!club || !room || room.club_id !== clubId) {
      return NextResponse.json({ error: 'FORBIDDEN_CROSS_CLUB_LIVE_ROOM' }, { status: 403 });
    }

    if (room.host_user_id !== user.id) {
      return NextResponse.json({ error: 'ONLY_HOST_CAN_NOTIFY' }, { status: 403 });
    }

    const recipientIds = Array.from(
      new Set(
        (members ?? [])
          .map((m) => m.user_id)
          .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0 && uid !== user.id),
      ),
    );

    if (recipientIds.length === 0) {
      return NextResponse.json({ ok: true, targetUsers: 0, pushSent: 0 });
    }

    const hostName =
      hostProfile?.display_name ||
      hostProfile?.full_name ||
      hostProfile?.name ||
      'Thành viên CLB';
    const extSuffix = room.external_tournament_name?.trim()
      ? ` (${room.external_tournament_name.trim()})`
      : '';
    const title = `🔴 ${hostName} đang phát Live!`;
    const messageBody = `${room.title}${extSuffix} — Vào cổ vũ anh em ngay!`;
    const clubSegment = club.slug || club.id;
    const targetUrl = `/clubs/${clubSegment}/live/${room.id}`;

    const rows = recipientIds.map((uid) => ({
      recipient_user_id: uid,
      actor_user_id: user.id,
      club_id: clubId,
      type: 'club_announcement',
      category: 'club',
      entity_type: 'club_live_rooms',
      entity_id: room.id,
      group_key: `club-live:${room.id}`,
      title,
      body: messageBody,
      target_url: targetUrl,
      metadata: {
        club_live_room_id: room.id,
        club_name: club.name,
        external_tournament_name: room.external_tournament_name ?? null,
      },
    }));

    const { error: insertErr } = await admin.from('user_notifications').insert(rows);

    let pushSent = 0;
    try {
      const pushRes = await sendPushToUsers(recipientIds, {
        title,
        body: messageBody,
        url: targetUrl,
        tag: `pickgo-club-live-${room.id}`,
        priority: 'urgent',
      });
      pushSent = pushRes.sentCount;
    } catch {
      // Non-blocking push fallback
    }

    return NextResponse.json({
      ok: true,
      targetUsers: recipientIds.length,
      notifiedInApp: insertErr ? 0 : rows.length,
      pushSent,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'INTERNAL_CLUB_LIVE_NOTIFY_ERROR' },
      { status: 500 },
    );
  }
}
