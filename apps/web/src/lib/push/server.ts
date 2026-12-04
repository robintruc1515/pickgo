import { sendPushToUsers } from '@/lib/server/web-push';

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
  payload: PushNotificationPayload,
) {
  return sendPushToUsers([userId], {
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
    icon: payload.icon,
    badge: payload.badge,
  });
}
