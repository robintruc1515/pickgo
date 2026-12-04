import { setVapidDetails, sendNotification } from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface LockScreenPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  priority?: 'urgent' | 'normal';
  renotify?: boolean;
  icon?: string;
  badge?: string;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

let vapidConfigured = false;

export function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@pickgo.app';
  if (!publicKey || !privateKey) {
    return false;
  }
  try {
    setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
    return true;
  } catch (err) {
    console.error('Failed to configure VAPID:', err);
    return false;
  }
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface SendPushDeps {
  adminClient?: SupabaseClient | null;
  sendFn?: (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ) => Promise<unknown>;
  isVapidReady?: () => boolean;
}

export async function sendPushToUsers(
  userIds: string[],
  payload: LockScreenPushPayload,
  deps?: SendPushDeps,
): Promise<{ success: boolean; sentCount: number; deactivatedCount: number; total: number; error?: string }> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { success: false, sentCount: 0, deactivatedCount: 0, total: 0, error: 'No target users' };
  }

  const vapidReady = deps?.isVapidReady ? deps.isVapidReady() : ensureVapidConfigured();
  if (!vapidReady) {
    return { success: false, sentCount: 0, deactivatedCount: 0, total: 0, error: 'VAPID keys not configured' };
  }

  const admin = deps?.adminClient !== undefined ? deps.adminClient : getSupabaseAdminClient();
  if (!admin) {
    return { success: false, sentCount: 0, deactivatedCount: 0, total: 0, error: 'Supabase admin client not configured' };
  }

  const { data: subs, error } = await admin
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth')
    .in('user_id', uniqueIds)
    .eq('is_active', true);

  if (error || !subs || subs.length === 0) {
    return {
      success: false,
      sentCount: 0,
      deactivatedCount: 0,
      total: 0,
      error: error?.message || 'No active subscriptions',
    };
  }

  const sendFn =
    deps?.sendFn ??
    ((sub: { endpoint: string; keys: { p256dh: string; auth: string } }, body: string) =>
      sendNotification(sub, body));

  const bodyJson = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/notifications',
    tag: payload.tag,
    priority: payload.priority || 'normal',
    renotify: Boolean(payload.renotify),
    icon: payload.icon || '/icons/icon-192x192.png',
    badge: payload.badge || '/icons/icon-192x192.png',
    data: { url: payload.url || '/notifications' },
  });

  let sentCount = 0;
  let deactivatedCount = 0;

  await Promise.allSettled(
    (subs as PushSubscriptionRow[]).map(async (sub) => {
      try {
        await sendFn(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          bodyJson,
        );
        sentCount += 1;
        await admin
          .from('push_subscriptions')
          .update({ last_used_at: new Date().toISOString() })
          .eq('id', sub.id);
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          deactivatedCount += 1;
          await admin
            .from('push_subscriptions')
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq('id', sub.id);
        }
        throw err;
      }
    }),
  );

  return {
    success: sentCount > 0,
    sentCount,
    deactivatedCount,
    total: subs.length,
  };
}
