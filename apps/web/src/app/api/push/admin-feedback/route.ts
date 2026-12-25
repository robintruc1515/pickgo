import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as { feedbackId?: string };
    const feedbackId = String(body.feedbackId ?? '').trim();
    if (!UUID_RE.test(feedbackId)) {
      return NextResponse.json({ error: 'INVALID_FEEDBACK_ID' }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: false, skipped: 'ADMIN_CLIENT_UNAVAILABLE' });
    }

    const { data: fb, error: fbErr } = await admin
      .from('app_feedback')
      .select('id, user_id, type, title, category')
      .eq('id', feedbackId)
      .maybeSingle();

    if (fbErr || !fb) {
      return NextResponse.json({ error: 'FEEDBACK_NOT_FOUND' }, { status: 404 });
    }

    // Strict ownership verification to prevent forged push spam
    if (fb.user_id !== user.id) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const [{ data: senderProfile }, { data: admins }] = await Promise.all([
      admin
        .from('profiles')
        .select('display_name, full_name')
        .eq('id', user.id)
        .maybeSingle(),
      admin
        .from('profiles')
        .select('id')
        .eq('is_platform_admin', true)
        .or('is_suspended.is.null,is_suspended.eq.false')
        .neq('id', user.id),
    ]);

    const adminIds = (admins ?? []).map((a) => String(a.id)).filter(Boolean);
    if (adminIds.length === 0) {
      return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
    }

    const senderName =
      senderProfile?.display_name?.trim() ||
      senderProfile?.full_name?.trim() ||
      'Thành viên PickGo';

    const title = fb.type === 'bug' ? '🐛 Báo lỗi PickGo' : '💡 Góp ý PickGo mới';
    const pushBody = `${senderName}: ${String(fb.title ?? '').slice(0, 120)}`;
    const url = `/admin?tab=feedback&id=${feedbackId}`;

    const pushRes = await sendPushToUsers(
      adminIds,
      {
        title,
        body: pushBody,
        url,
        tag: `admin-feedback-${feedbackId}`,
        priority: fb.type === 'bug' ? 'urgent' : 'normal',
        renotify: true,
      },
      { adminClient: admin },
    );

    return NextResponse.json({
      ok: true,
      sentCount: pushRes.sentCount,
      deactivatedCount: pushRes.deactivatedCount,
      total: pushRes.total,
    });
  } catch (err) {
    console.error('[api/push/admin-feedback] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'PUSH_DISPATCH_FAILED' }, { status: 500 });
  }
}
