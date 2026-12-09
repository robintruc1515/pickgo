import { NextResponse } from 'next/server';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { sendPushToUser } from '@/lib/push/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import { sanitizeInternalPushUrl } from '@/lib/server/security-validators';

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const caller = await getServerUser();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { eventId: tournamentId } = await context.params;
    const rl = checkRateLimit(`court-reassign-push:${caller.id}`, 30, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const supabase = await createClient();
    const rpcClient = supabase as unknown as {
      rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: boolean | null }>;
    };
    const [{ data: isManager }, { data: isPlatformAdmin }] = await Promise.all([
      rpcClient.rpc('is_tournament_scorer_or_manager', {
        p_tournament_id: tournamentId,
      }),
      rpcClient.rpc('is_platform_admin'),
    ]);

    if (!isManager && !isPlatformAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      userIds?: unknown;
      oldCourtName?: string | null;
      newCourtName?: string | null;
      matchLabel?: string | null;
      tournamentSlug?: string | null;
      swapped?: boolean;
    };

    const userIds = Array.isArray(body.userIds)
      ? Array.from(
          new Set(
            body.userIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .slice(0, 24),
          ),
        )
      : [];

    if (userIds.length === 0) {
      return NextResponse.json({ sent: 0 });
    }

    const oldCourt = typeof body.oldCourtName === 'string' ? body.oldCourtName.trim() : '';
    const newCourt = typeof body.newCourtName === 'string' ? body.newCourtName.trim() : '';
    const matchLabel = typeof body.matchLabel === 'string' ? body.matchLabel.trim() : '';

    const title = body.swapped ? '⇄ Hoán đổi sân thi đấu' : '⇄ Chuyển sân thi đấu';
    const routeText =
      oldCourt && newCourt
        ? `từ ${oldCourt} sang ${newCourt}`
        : newCourt
          ? `sang ${newCourt}`
          : 'sang sân mới';
    const message = matchLabel
      ? `Trận ${matchLabel} chuyển ${routeText}.`
      : `Trận của bạn chuyển ${routeText}.`;

    const rawUrl =
      typeof body.tournamentSlug === 'string' && body.tournamentSlug.trim()
        ? `/live/${body.tournamentSlug.trim()}?tab=live`
        : `/tournaments/${tournamentId}`;
    const urlCheck = sanitizeInternalPushUrl(rawUrl, `/tournaments/${tournamentId}`);
    const targetUrl = urlCheck.valid ? urlCheck.url : `/tournaments/${tournamentId}`;

    let sent = 0;
    await Promise.all(
      userIds.map(async (uid) => {
        const res = await sendPushToUser(uid, {
          title,
          body: message,
          url: targetUrl,
          tag: `court-reassign-${tournamentId}`,
        }).catch(() => ({ sentCount: 0 }));
        sent += res?.sentCount ?? 0;
      }),
    );

    return NextResponse.json({ sent, recipients: userIds.length });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
