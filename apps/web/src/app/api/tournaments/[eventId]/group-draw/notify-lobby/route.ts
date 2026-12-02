import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';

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

    const { data: cat } = await supabase
      .from('categories')
      .select('id, name, tournament_id, tournaments(slug, club_id)')
      .eq('id', eventId)
      .single();

    if (!cat) {
      return NextResponse.json({ error: 'Không tìm thấy nội dung thi đấu.' }, { status: 404 });
    }

    const tournament = cat.tournaments as unknown as {
      slug: string | null;
      club_id: string | null;
    } | null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: canManage } = await (supabase as any).rpc('is_tournament_manager', {
      p_tournament_id: cat.tournament_id,
    });
    let isAuthorized = Boolean(canManage);
    if (!isAuthorized && tournament?.club_id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: isStaff } = await (supabase as any).rpc('is_club_staff', {
        p_club_id: tournament.club_id,
      });
      isAuthorized = Boolean(isStaff);
    }
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data: teamRows } = await supabase
      .from('teams')
      .select('id, team_players(players(profile_id))')
      .eq('category_id', eventId)
      .eq('withdrawn', false);

    const recipientSet = new Set<string>();
    for (const t of teamRows ?? []) {
      const members = ((t as unknown as { team_players?: unknown[] }).team_players ?? []) as Array<{
        players: { profile_id: string | null } | null;
      }>;
      for (const m of members) {
        const uid = m.players?.profile_id;
        if (uid && uid !== user.id) recipientSet.add(uid);
      }
    }

    const recipientIds = Array.from(recipientSet);
    if (recipientIds.length === 0) {
      return NextResponse.json({ notified: 0, pushSent: 0 });
    }

    const targetUrl = `/live/${tournament?.slug ?? cat.tournament_id}?tab=bracket&groupDraw=1`;
    const title = '🏆 Phòng bốc thăm Chia bảng đã mở!';
    const body = `Nội dung ${cat.name} chuẩn bị quay chia bảng. Vào app ngay để xem đội bạn rơi vào bảng nào!`;

    try {
      const admin = getSupabaseAdminClient();
      if (admin) {
        await admin.from('user_notifications').insert(
          recipientIds.map((uid) => ({
            user_id: uid,
            club_id: tournament?.club_id ?? null,
            type: 'group_draw_lobby',
            title,
            body,
            link_url: targetUrl,
            metadata: { event_id: eventId },
          })),
        );
      }
    } catch {
      // Non-blocking notification insert
    }

    let pushSent = 0;
    try {
      const pushRes = await sendPushToUsers(recipientIds, {
        title,
        body,
        url: targetUrl,
      });
      pushSent = pushRes.sentCount ?? 0;
    } catch {
      // Non-blocking when VAPID not configured
    }

    return NextResponse.json({ notified: recipientIds.length, pushSent });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi gửi thông báo phòng bốc thăm.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
