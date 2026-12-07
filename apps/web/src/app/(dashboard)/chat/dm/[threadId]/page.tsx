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
  const [{ data: otherProf }, { data: otherFrameRow }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, display_name, full_name, name, avatar_url')
      .eq('id', otherId)
      .maybeSingle(),
    supabase
      .from('player_active_frame')
      .select('asset_key, prestige_asset_definitions(asset_key, name, rarity, asset_url)')
      .eq('user_id', otherId)
      .maybeSingle(),
  ]);

  const frameDef = (
    otherFrameRow as unknown as {
      prestige_asset_definitions?: {
        asset_key?: string | null;
        name?: string | null;
        rarity?: string | null;
        asset_url?: string | null;
      } | null;
    } | null
  )?.prestige_asset_definitions;

  return (
    <DmRoomClient
      threadId={thread.id}
      currentUserId={user.id}
      otherUser={{
        id: otherId,
        name: otherProf?.display_name || otherProf?.full_name || otherProf?.name || 'VĐV PickGo',
        avatar_url: otherProf?.avatar_url ?? null,
        active_frame: otherFrameRow
          ? {
              key: frameDef?.asset_key ?? otherFrameRow.asset_key,
              name: frameDef?.name ?? null,
              rarity: frameDef?.rarity ?? null,
              asset_url: frameDef?.asset_url ?? null,
            }
          : null,
      }}
      initialStatus={thread.status}
      initiatedBy={thread.initiated_by}
    />
  );
}
