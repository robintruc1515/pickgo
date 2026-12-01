import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/supabase/server';
import { NotificationBell } from '@/components/notifications/notification-bell';

export default async function NotificationsPage() {
  const user = await getServerUser();
  if (!user) {
    redirect('/login');
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <NotificationBell userId={user.id} mode="page" />
    </div>
  );
}
