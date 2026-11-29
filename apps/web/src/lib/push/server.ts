import { setVapidDetails, sendNotification } from 'web-push';
import { createClient } from '@/lib/supabase/server';

const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:admin@pickgo.app';

if (vapidPublicKey && vapidPrivateKey) {
  try {
    setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  } catch (err) {
    console.error('Failed to configure web-push VAPID details:', err);
  }
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
}

export async function sendPushToUser(
  userId: string,
  payload: PushNotificationPayload
) {
  if (!vapidPublicKey || !vapidPrivateKey) {
    return { success: false, error: 'VAPID keys not configured on server' };
  }

  const supabase = await createClient();
  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId);

  if (error || !subs || subs.length === 0) {
    return { success: false, sentCount: 0, error: error?.message || 'No subscriptions found' };
  }

  const results = await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          JSON.stringify({
            title: payload.title,
            body: payload.body,
            data: { url: payload.url || '/' },
            tag: payload.tag,
            icon: payload.icon || '/icon-192.png',
            badge: payload.badge || '/icon-192.png',
          })
        );
        return { id: sub.id, ok: true };
      } catch (err: any) {
        // If 410 Gone or 404 Not Found, subscription is expired - delete it
        if (err.statusCode === 410 || err.statusCode === 404) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
        }
        throw err;
      }
    })
  );

  const successful = results.filter((r) => r.status === 'fulfilled').length;
  return { success: successful > 0, sentCount: successful, total: subs.length };
}
