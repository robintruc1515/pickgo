import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ clubId: string }> },
) {
  try {
    const { clubId } = await context.params;
    if (!clubId || !UUID_RE.test(clubId)) {
      return NextResponse.json({ error: 'INVALID_CLUB_ID' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const [{ data: isHost }, { data: hasVenueFeature }] = await Promise.all([
      db.rpc('is_club_venue_host', { p_club_id: clubId }),
      db.rpc('has_club_feature', { p_club_id: clubId, p_feature_key: 'venue_court_management' }),
    ]);
    if (isHost !== true) {
      return NextResponse.json({ error: 'FORBIDDEN_CLUB_HOST_ONLY' }, { status: 403 });
    }
    if (hasVenueFeature !== true) {
      return NextResponse.json(
        {
          ok: false,
          code: 'FEATURE_REQUIRES_PRO',
          error: 'FEATURE_REQUIRES_PRO',
          message: 'Tính năng Cụm Sân & Điều Hành Xé Vé chỉ dành cho CLB Trả phí (Pro).',
        },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      sessionId?: string;
      courtName?: string;
      matchupLabel?: string;
      publicSlug?: string;
      entryIds?: string[];
    };

    const entryIds = Array.isArray(body.entryIds)
      ? body.entryIds.filter((id) => typeof id === 'string' && UUID_RE.test(id))
      : [];

    if (entryIds.length === 0) {
      return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: false, skipped: 'ADMIN_CLIENT_UNAVAILABLE' });
    }

    const [{ data: club }, { data: entries }] = await Promise.all([
      admin.from('clubs').select('name').eq('id', clubId).maybeSingle(),
      admin
        .from('social_session_entries')
        .select('user_id')
        .eq('club_id', clubId)
        .in('id', entryIds)
        .not('user_id', 'is', null),
    ]);

    const userIds = Array.from(
      new Set(
        ((entries ?? []) as Array<{ user_id: string | null }>)
          .map((e) => e.user_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    if (userIds.length === 0) {
      return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
    }

    const courtName = String(body.courtName || 'Sân').trim();
    const clubName = String(club?.name || 'CLB PickGo').trim();
    const matchupLabel = String(body.matchupLabel || 'Lượt đánh mới').trim();
    const targetUrl = body.publicSlug ? `/social/${body.publicSlug}` : `/clubs/${clubId}/courts`;

    const pushRes = await sendPushToUsers(
      userIds,
      {
        title: `📣 Mời bạn ra ${courtName}`,
        body: `Xé vé ${clubName} — ${matchupLabel}`,
        url: targetUrl,
        tag: `social-callout-${body.sessionId || clubId}-${Date.now()}`,
        priority: 'urgent',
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
    console.error('[api/clubs/social/notify] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'PUSH_FAILED' }, { status: 500 });
  }
}
