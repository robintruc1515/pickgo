import { NextResponse } from 'next/server';
import { dispatchNotificationWebhook } from '@/lib/server/push-dispatch';

export const runtime = 'nodejs';
export const preferredRegion = 'sin1';

/**
 * Unified Supabase Database Webhook target for `public.user_notifications` (INSERT).
 * Note: Any legacy `/api/push/mention` or `club_mentions` webhook should be disabled
 * so `@mention` does not trigger duplicate lock-screen pushes.
 */
export async function POST(req: Request) {
  try {
    const providedSecret = req.headers.get('x-webhook-secret');
    const rawBody = await req.json().catch(() => null);
    const result = await dispatchNotificationWebhook(rawBody, providedSecret);
    return NextResponse.json(result.body, { status: result.status });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
