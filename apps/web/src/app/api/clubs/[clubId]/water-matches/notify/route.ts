import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';

type NotifyEventKind = 'created' | 'pending_confirm' | 'completed' | 'settled';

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

    const rl = checkRateLimit(`water-notify:${user.id}`, 20, 60_000);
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

    const body = (await req.json().catch(() => ({}))) as {
      matchId?: string;
      eventKind?: NotifyEventKind;
      courtLabel?: string;
      summaryText?: string;
    };

    if (!body.matchId || !body.eventKind) {
      return NextResponse.json({ error: 'Thiếu thông tin kèo nước.' }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: true, skipped: 'admin_not_configured' });
    }

    const [{ data: club }, { data: matchRow }, { data: parts }] = await Promise.all([
      admin.from('clubs').select('name').eq('id', clubId).maybeSingle(),
      admin.from('water_matches').select('id, club_id').eq('id', body.matchId).maybeSingle(),
      admin
        .from('water_match_participants')
        .select('player_id, role, players!inner(profile_id)')
        .eq('water_match_id', body.matchId),
    ]);

    if (!matchRow || matchRow.club_id !== clubId) {
      return NextResponse.json({ error: 'FORBIDDEN_CROSS_CLUB_MATCH' }, { status: 403 });
    }

    const allowedEvents = new Set<NotifyEventKind>([
      'created',
      'pending_confirm',
      'completed',
      'settled',
    ]);
    if (!allowedEvents.has(body.eventKind)) {
      return NextResponse.json({ error: 'INVALID_EVENT_KIND' }, { status: 400 });
    }

    const clubName = club?.name ?? 'PickGo CLB';
    const recipientIds = Array.from(
      new Set(
        ((parts ?? []) as Array<{ players?: { profile_id?: string | null } | null }>)
          .map((row) => row.players?.profile_id)
          .filter((uid): uid is string => typeof uid === 'string' && uid.length > 0 && uid !== user.id),
      ),
    );

    if (recipientIds.length === 0) {
      return NextResponse.json({ ok: true, targetUsers: 0 });
    }

    const court = (body.courtLabel || 'Sân CLB').slice(0, 60);
    const customSummary = body.summaryText ? body.summaryText.slice(0, 240) : null;
    const copyMap: Record<NotifyEventKind, { title: string; message: string }> = {
      created: {
        title: `🥤 Kèo nước mới tại ${court}`,
        message: customSummary || `${clubName} vừa mở ván giao lưu mời nước mới. Vào xem ngay!`,
      },
      pending_confirm: {
        title: `⏳ Chờ xác nhận tỷ số (${court})`,
        message: customSummary || 'Đội bạn vừa gửi tỷ số giao lưu Kèo Nước. Chạm để xác nhận ngay!',
      },
      completed: {
        title: `🎁 Phiếu mời nước mới (${court})`,
        message: customSummary || 'Trận giao lưu đã chốt! Vào xem phiếu mời nước và tick nhận nước.',
      },
      settled: {
        title: `✅ Đã mời đủ nước (${court})`,
        message: customSummary || 'Cả nhóm đã hoàn tất kèo mời nước và cập nhật BXH Vui CLB!',
      },
    };

    const copy = copyMap[body.eventKind] ?? copyMap.created;
    const targetUrl = `/clubs/${clubId}/water-matches?matchId=${body.matchId}`;

    const rows = recipientIds.map((uid) => ({
      recipient_user_id: uid,
      actor_user_id: user.id,
      club_id: clubId,
      type: 'club_announcement',
      category: 'club',
      entity_type: 'water_matches',
      entity_id: body.matchId,
      group_key: `water-match:${body.matchId}:${body.eventKind}`,
      title: copy.title,
      body: copy.message,
      target_url: targetUrl,
      metadata: {
        water_match_id: body.matchId,
        event_kind: body.eventKind,
      },
    }));

    const { error: insertErr } = await admin.from('user_notifications').insert(rows);
    let pushSent = 0;
    try {
      const pushRes = await sendPushToUsers(recipientIds, {
        title: copy.title,
        body: copy.message,
        url: targetUrl,
        tag: `pickgo-water-${body.matchId}`,
        priority: body.eventKind === 'pending_confirm' ? 'urgent' : 'normal',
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
      { ok: false, error: 'INTERNAL_NOTIFY_ERROR' },
      { status: 500 },
    );
  }
}
