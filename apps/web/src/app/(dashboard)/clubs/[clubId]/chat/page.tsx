import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { ZaloChatRoom } from '@/components/social/zalo-chat-room';

export default async function ClubChatPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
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
      .order('created_at', { ascending: true }),
  ]);

  if (!club || !membership) redirect('/dashboard');
  const isStaff = ['owner', 'admin', 'staff'].includes(membership.role);

  return (
    <div className="max-w-4xl mx-auto p-3 sm:p-6 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Link
          href={`/clubs/${clubId}`}
          className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900 min-h-[48px] px-2"
        >
          <ArrowLeft className="w-4 h-4" />
          {club.name}
        </Link>
        <Link
          href={`/clubs/${clubId}/feed`}
          className="inline-flex items-center justify-center rounded-xl border px-4 min-h-[48px] text-sm font-medium bg-white hover:bg-gray-50"
        >
          Bảng tin CLB
        </Link>
      </div>

      <ZaloChatRoom clubId={clubId} isStaff={isStaff} initialChannels={channels ?? []} />
    </div>
  );
}
