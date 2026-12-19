import { redirect } from 'next/navigation';
import { getCachedAuthUser } from '@/lib/supabase/server-cache';
import { NotificationBell } from '@/components/notifications/notification-bell';

export const preferredRegion = 'sin1';

export default async function NotificationsPage() {
  const user = await getCachedAuthUser();
  if (!user) {
    redirect('/login?reauth=1');
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      <NotificationBell userId={user.id} mode="page" />
    </div>
  );
}
