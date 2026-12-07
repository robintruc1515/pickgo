import { NextResponse } from 'next/server';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { sendPushToUser } from '@/lib/push/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import { sanitizeInternalPushUrl } from '@/lib/server/security-validators';

export async function POST(req: Request) {
  try {
    const caller = await getServerUser();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`push-notify:${caller.id}`, 30, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const body = (await req.json().catch(() => ({}))) as {
      userId?: string;
      title?: string;
      message?: string;
      url?: string;
      tag?: string;
    };
    const { userId, title, message, url, tag } = body;

    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 120) : '';
    const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 300) : '';

    if (!userId || !cleanTitle || !cleanMessage) {
      return NextResponse.json(
        { error: 'userId, title, and message are required' },
        { status: 400 },
      );
    }

    // SEC-08: Block external / protocol-relative / javascript: URLs in Web Push notifications
    const urlCheck = sanitizeInternalPushUrl(url, '/notifications');
    if (!urlCheck.valid) {
      return NextResponse.json(
        { error: 'INVALID_TARGET_URL' },
        { status: 400 },
      );
    }

    if (userId !== caller.id) {
      const supabase = await createClient();
      const { data: isPlatformAdmin } = await (
        supabase as unknown as {
          rpc: (fn: string) => Promise<{ data: boolean | null }>;
        }
      ).rpc('is_platform_admin');

      let authorized = Boolean(isPlatformAdmin);

      if (!authorized) {
        const { data: staffRows } = await supabase
          .from('club_members')
          .select('club_id')
          .eq('user_id', caller.id)
          .eq('status', 'active')
          .in('role', ['owner', 'admin']);

        const staffClubIds = (staffRows ?? []).map((r) => r.club_id);
        if (staffClubIds.length > 0) {
          const { data: sharedMember } = await supabase
            .from('club_members')
            .select('id')
            .in('club_id', staffClubIds)
            .eq('user_id', userId)
            .eq('status', 'active')
            .limit(1)
            .maybeSingle();

          authorized = Boolean(sharedMember);
        }
      }

      if (!authorized) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    const cleanTag = typeof tag === 'string' ? tag.trim().slice(0, 80) : undefined;

    const result = await sendPushToUser(userId, {
      title: cleanTitle,
      body: cleanMessage,
      url: urlCheck.url,
      tag: cleanTag,
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
