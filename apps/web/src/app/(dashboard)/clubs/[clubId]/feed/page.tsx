import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';
import { StoriesBar } from '@/components/social/stories-bar';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';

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

  const [{ data: membership }, hero] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, functional_role')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    loadClubHeroData(clubId),
  ]);

  if (!hero.club || !membership) redirect('/dashboard');
  const isStaff =
    ['owner', 'admin', 'staff'].includes(membership.role) ||
    ['owner', 'admin', 'organizer', 'moderator'].includes(membership.functional_role);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <ClubHeroWall
        clubId={clubId}
        clubName={hero.club.name}
        motto={hero.club.motto}
        coverSignedUrl={hero.coverSignedUrl}
        memberCount={hero.memberCount}
        banners={hero.banners}
        activeTab="feed"
        isStaff={isStaff}
      />

      <StoriesBar clubId={clubId} />
      <ZaloFeedPanel clubId={clubId} isStaff={isStaff} />
    </div>
  );
}
