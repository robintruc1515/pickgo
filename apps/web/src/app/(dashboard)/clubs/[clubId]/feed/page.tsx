import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';
import { StoriesBar } from '@/components/social/stories-bar';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { ClubLiveBanner } from '@/components/club-live/club-live-banner';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';

export default async function ClubFeedPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [{ data: membership }, hero] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, functional_role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    loadClubHeroData(clubId),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    functionalRole: membership?.functional_role,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!hero.club || !access.canEnterClub) {
    redirect(isPlatformAdmin ? `/clubs/${clubId}` : '/dashboard');
  }
  const isStaff = access.isActualSocialStaff;

  return (
    <div className="max-w-3xl -mx-3 sm:mx-auto space-y-0">
      {access.isSystemSuperAdminMode && (
        <div className="px-3 sm:px-0">
          <SuperAdminSystemBanner
            clubId={clubId}
            clubName={hero.club.name}
            bypassEnabled={superAdminClubBypassEnabled}
          />
        </div>
      )}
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

      <div className="px-3 pb-2.5 sm:px-0">
        <ClubLiveBanner clubId={clubId} />
      </div>

      <ZaloFeedPanel
        clubId={clubId}
        isStaff={isStaff}
        topSlot={<StoriesBar clubId={clubId} />}
      />
    </div>
  );
}
