import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ZaloChatList } from '@/components/social/zalo-chat-list';
import { ZaloChatRoom } from '@/components/social/zalo-chat-room';

export default async function ClubChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ channel?: string }>;
}) {
  const { clubId } = await params;
  const { channel } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const [{ data: club }, { data: membership }, { data: channels }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_chat_channels')
      .select('id, name, channel_type')
      .eq('club_id', clubId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true }),
  ]);

  if (!club || !membership) redirect('/dashboard');
  const isStaff = ['owner', 'admin', 'staff'].includes(membership.role);
  const channelList = channels ?? [];
  const selectedChannelId = channel || channelList[0]?.id || '';

  return (
    <div className="max-w-5xl mx-auto">
      {/* Mobile: Hiện Danh sách Tin nhắn nếu chưa chọn ?channel=, hoặc Phòng chat toàn màn hình nếu đã chọn ?channel= */}
      <div className="lg:hidden">
        {channel ? (
          <ZaloChatRoom
            clubId={clubId}
            isStaff={isStaff}
            initialChannels={channelList}
            initialChannelId={channel}
            backHref={`/clubs/${clubId}/chat`}
          />
        ) : (
          <ZaloChatList
            clubId={clubId}
            clubName={club.name}
            isStaff={isStaff}
            activeChannelId={selectedChannelId}
          />
        )}
      </div>

      {/* Desktop: Split-view 2 cột gọn gàng */}
      <div className="hidden lg:grid lg:grid-cols-[320px_1fr] lg:gap-4 lg:items-start">
        <ZaloChatList
          clubId={clubId}
          clubName={club.name}
          isStaff={isStaff}
          activeChannelId={selectedChannelId}
        />
        <ZaloChatRoom
          clubId={clubId}
          isStaff={isStaff}
          initialChannels={channelList}
          initialChannelId={selectedChannelId}
        />
      </div>
    </div>
  );
}
