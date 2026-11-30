import { notFound, redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { DmRoomClient } from '@/components/social/dm-room-client';

export default async function DmRoomPage({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const user = await getServerUser();
  if (!user) redirect('/login');

  const { threadId } = await params;
  const supabase = await createClient();

  const { data: thread } = await supabase
    .from('dm_threads')
    .select('id, user_a_id, user_b_id, status, initiated_by')
    .eq('id', threadId)
    .maybeSingle();

  if (!thread || (thread.user_a_id !== user.id && thread.user_b_id !== user.id)) {
    notFound();
  }

  const otherId = thread.user_a_id === user.id ? thread.user_b_id : thread.user_a_id;
  const { data: otherProf } = await supabase
    .from('profiles')
    .select('id, display_name, full_name, name, avatar_url')
    .eq('id', otherId)
    .maybeSingle();

  return (
    <DmRoomClient
      threadId={thread.id}
      currentUserId={user.id}
      otherUser={{
        id: otherId,
        name: otherProf?.display_name || otherProf?.full_name || otherProf?.name || 'VĐV PickGo',
        avatar_url: otherProf?.avatar_url ?? null,
      }}
      initialStatus={thread.status}
      initiatedBy={thread.initiated_by}
    />
  );
}
