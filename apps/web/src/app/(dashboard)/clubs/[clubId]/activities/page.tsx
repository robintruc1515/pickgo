import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ClubActivitiesTab } from '@/components/clubs/club-activities-tab';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';

export default async function ClubActivitiesPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [{ data: club }, { data: membership }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!club || !access.canEnterClub) {
    redirect(isPlatformAdmin ? `/clubs/${clubId}` : '/dashboard');
  }
  const isStaff = access.isActualClubStaff;

  return (
    <>
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <ClubActivitiesTab
        clubId={clubId}
        clubName={club.name}
        isStaff={isStaff}
        currentUserId={user.id}
      />
    </>
  );
}
