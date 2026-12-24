import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ClubMemoriesTab } from '@/components/clubs/club-memories-tab';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';
import { loadClubEffectiveEntitlements } from '@/lib/clubs/load-club-entitlements';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';

export default async function ClubMemoriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ album?: string; photo?: string }>;
}) {
  const [{ clubId }, { album: initialAlbumId, photo: initialPhotoId }] = await Promise.all([
    params,
    searchParams,
  ]);
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [{ data: membership }, hero, clubEntitlements] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, functional_role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    loadClubHeroData(clubId),
    loadClubEffectiveEntitlements(clubId),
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
    <div className="w-full md:max-w-3xl md:mx-auto space-y-0 md:space-y-4">
      {access.isSystemSuperAdminMode && (
        <div className="px-3 pt-2 md:p-0">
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
        activeTab="memories"
        isStaff={isStaff}
      />

      <div className="px-3 pt-3 md:p-0">
        <ClubFeatureGate
          clubId={clubId}
          feature="memory_vault_extended"
          initialEntitlements={clubEntitlements}
          allowReadOnlyHistory={true}
          historyButtonLabel="Xem lại ảnh kỷ niệm cũ"
        >
          <ClubMemoriesTab
            clubId={clubId}
            clubName={hero.club.name}
            isStaff={isStaff || isPlatformAdmin}
            currentUserId={user.id}
            initialAlbumId={initialAlbumId ?? null}
            initialPhotoId={initialPhotoId ?? null}
          />
        </ClubFeatureGate>
      </div>
    </div>
  );
}
