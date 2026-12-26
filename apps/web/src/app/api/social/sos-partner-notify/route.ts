import { NextResponse } from 'next/server';
import { getServerUser } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type NotifyKind =
  | 'sos_response'
  | 'sos_accepted'
  | 'partner_invite'
  | 'partner_accepted';

const COPY: Record<NotifyKind, { title: string; fallbackBody: string; defaultUrl: string }> = {
  sos_response: {
    title: '🆘 Có người xin vào slot thiếu chân!',
    fallbackBody: 'Vào mục Thiếu chân gấp trên Khám phá để duyệt ngay.',
    defaultUrl: '/explore?tab=sos',
  },
  sos_accepted: {
    title: '✅ Bạn đã được duyệt vào slot!',
    fallbackBody: 'Mở tin nhắn để hẹn sân cùng chủ kèo nhé.',
    defaultUrl: '/explore?tab=sos',
  },
  partner_invite: {
    title: '🤝 Lời mời ghép cặp đánh giải!',
    fallbackBody: 'Có VĐV muốn đánh đôi cùng bạn trong giải sắp tới.',
    defaultUrl: '/tournaments',
  },
  partner_accepted: {
    title: '🎉 Đã đồng ý ghép cặp!',
    fallbackBody: 'Vào điền phiếu đăng ký thi đấu ngay trước khi chốt sổ.',
    defaultUrl: '/tournaments',
  },
};

export async function POST(request: Request) {
  try {
    const user = await getServerUser();
    if (!user) {
      return NextResponse.json({ error: 'AUTH_REQUIRED' }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      kind?: string;
      targetUserId?: string;
      body?: string;
      url?: string;
      tag?: string;
    };

    const kind = body.kind as NotifyKind;
    const targetUserId = String(body.targetUserId ?? '').trim();
    if (!kind || !COPY[kind] || !UUID_RE.test(targetUserId)) {
      return NextResponse.json({ error: 'INVALID_PAYLOAD' }, { status: 400 });
    }
    if (targetUserId === user.id) {
      return NextResponse.json({ ok: true, skipped: 'SELF_TARGET' });
    }

    const rate = checkRateLimit(`sos-partner-notify:${user.id}:${kind}`, 20, 60_000);
    if (!rate.allowed) {
      return rateLimitExceededResponse(rate.retryAfterSec);
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: true, skipped: 'ADMIN_CLIENT_UNAVAILABLE' });
    }

    const safeUrl =
      typeof body.url === 'string' && body.url.startsWith('/') && !body.url.startsWith('//')
        ? body.url.slice(0, 240)
        : COPY[kind].defaultUrl;
    const safeBody =
      typeof body.body === 'string' && body.body.trim()
        ? body.body.trim().slice(0, 180)
        : COPY[kind].fallbackBody;

    const pushRes = await sendPushToUsers(
      [targetUserId],
      {
        title: COPY[kind].title,
        body: safeBody,
        url: safeUrl,
        tag: typeof body.tag === 'string' ? body.tag.slice(0, 64) : `${kind}-${targetUserId.slice(0, 8)}`,
        priority: kind.startsWith('sos_') ? 'urgent' : 'normal',
      },
      { adminClient: admin },
    );

    return NextResponse.json({
      ok: true,
      sentCount: pushRes.sentCount,
      total: pushRes.total,
    });
  } catch (err) {
    console.error('[api/social/sos-partner-notify] error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'PUSH_FAILED' }, { status: 500 });
  }
}
