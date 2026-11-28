import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';
import { StoriesBar } from '@/components/social/stories-bar';

export default async function ClubFeedPage({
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

  const [{ data: club }, { data: membership }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);

  if (!club || !membership) redirect('/dashboard');
  const isStaff = ['owner', 'admin', 'staff'].includes(membership.role);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {/* Header Zalo Blue + Sub-tabs Tường nhà */}
      <div className="zalo-header-gradient rounded-2xl p-4 text-white shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-blue-100 font-medium">{club.name}</p>
            <h1 className="text-xl font-bold tracking-tight">Tường nhà CLB</h1>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 bg-white/15 p-1 rounded-xl">
          <Link
            href={`/clubs/${clubId}/feed`}
            className="min-h-[44px] rounded-lg bg-white text-[#0068FF] font-semibold text-sm flex items-center justify-center shadow-sm"
          >
            Bảng tin CLB
          </Link>
          <Link
            href={`/clubs/${clubId}/memories`}
            className="min-h-[44px] rounded-lg text-white/90 hover:bg-white/10 font-medium text-sm flex items-center justify-center"
          >
            Bảo tàng Kỷ niệm
          </Link>
        </div>
      </div>

      <StoriesBar clubId={clubId} />
      <ZaloFeedPanel clubId={clubId} isStaff={isStaff} />
    </div>
  );
}
