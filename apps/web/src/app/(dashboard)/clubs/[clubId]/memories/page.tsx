import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ClubMemoriesTab } from '@/components/clubs/club-memories-tab';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';

export default async function ClubMemoriesPage({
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
    <div className="max-w-3xl mx-auto space-y-4">
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={hero.club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <ClubHeroWall
        clubId={clubId}
        clubName={hero.club.name}
        motto={hero.club.motto}
        coverSignedUrl={hero.coverSignedUrl}
        memberCount={hero.memberCount}
        banners={hero.banners}
        activeTab="memories"
        isStaff={isStaff}
      />

      <ClubMemoriesTab clubId={clubId} isStaff={isStaff} currentUserId={user.id} />
    </div>
  );
}
