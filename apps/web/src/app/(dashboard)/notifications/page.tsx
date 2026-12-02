import { redirect } from 'next/navigation';
import { getCachedAuthUser } from '@/lib/supabase/server-cache';
import { NotificationBell } from '@/components/notifications/notification-bell';

export default async function NotificationsPage() {
  const user = await getCachedAuthUser();
  if (!user) {
    redirect('/login');
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-6 lg:pb-0">
      <NotificationBell userId={user.id} mode="page" />
    </div>
  );
}
