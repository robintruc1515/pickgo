import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/supabase/server';
import { DmInboxClient } from '@/components/social/dm-inbox-client';

export default async function DmInboxPage() {
  const user = await getServerUser();
  if (!user) redirect('/login');

  return <DmInboxClient currentUserId={user.id} />;
}
