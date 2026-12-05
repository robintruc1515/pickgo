import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/supabase/server';
import { VisitorTrophyProfile } from '@/components/social/visitor-trophy-profile';

export const dynamic = 'force-dynamic';

export default async function GlobalMemberProfilePage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const user = await getServerUser();
  if (!user) redirect('/login');

  const { userId } = await params;
  if (userId === user.id) {
    redirect('/profile');
  }

  return <VisitorTrophyProfile targetUserId={userId} backHref="/feed" backLabel="Quay lại" />;
}
