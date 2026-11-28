import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubMemoriesTab } from '@/components/clubs/club-memories-tab';

export default async function ClubMemoriesPage({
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
      <div className="zalo-header-gradient rounded-2xl p-4 text-white shadow-sm space-y-3">
        <div>
          <p className="text-xs text-blue-100 font-medium">{club.name}</p>
          <h1 className="text-xl font-bold tracking-tight">Tường nhà CLB</h1>
        </div>
        <div className="grid grid-cols-2 gap-2 bg-white/15 p-1 rounded-xl">
          <Link
            href={`/clubs/${clubId}/feed`}
            className="min-h-[44px] rounded-lg text-white/90 hover:bg-white/10 font-medium text-sm flex items-center justify-center"
          >
            Bảng tin CLB
          </Link>
          <Link
            href={`/clubs/${clubId}/memories`}
            className="min-h-[44px] rounded-lg bg-white text-[#0068FF] font-semibold text-sm flex items-center justify-center shadow-sm"
          >
            Bảo tàng Kỷ niệm
          </Link>
        </div>
      </div>

      <ClubMemoriesTab clubId={clubId} isStaff={isStaff} currentUserId={user.id} />
    </div>
  );
}
