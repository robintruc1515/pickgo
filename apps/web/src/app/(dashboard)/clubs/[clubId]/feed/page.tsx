import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';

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
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link
          href={`/clubs/${clubId}`}
          className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900 min-h-[48px] px-2"
        >
          <ArrowLeft className="w-4 h-4" />
          Quay lại {club.name}
        </Link>
        <Link
          href={`/clubs/${clubId}/chat`}
          className="inline-flex items-center justify-center rounded-xl border px-4 min-h-[48px] text-sm font-medium bg-white hover:bg-gray-50"
        >
          Mở Chat nhóm
        </Link>
      </div>

      <ZaloFeedPanel clubId={clubId} isStaff={isStaff} />
    </div>
  );
}
