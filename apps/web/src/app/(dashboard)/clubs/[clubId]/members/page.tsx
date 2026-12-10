import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import {
  ClubMembersManager,
  type ManagedGuest,
  type ManagedMember,
} from '@/components/clubs/club-members-manager';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';

export default async function ClubMembersPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const { data: guestRows } = await supabase
    .from('players')
    .select('id, name, gender, skill_tier, created_at')
    .eq('club_id', clubId)
    .is('profile_id', null)
    .eq('is_archived', false)
    .order('created_at', { ascending: false });

  const [{ data: club }, { data: membership }, { data: rows }] = await Promise.all([
    supabase.from('clubs').select('id, name').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_members')
      .select('user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url, gender)')
      .eq('club_id', clubId)
      .in('status', ['active', 'pending', 'blocked'])
      .order('joined_at', { ascending: true }),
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
  const privatePhoneMap = new Map<string, string>();
  if (isStaff) {
    const { data: contacts } = await supabase.rpc('get_club_member_private_contacts', {
      p_club_id: clubId,
    });
    for (const c of contacts ?? []) {
      if (c.phone_number) privatePhoneMap.set(c.user_id, c.phone_number);
    }
  }

  const memberUserIds = (rows ?? []).map((r) => r.user_id).filter(Boolean);
  const frameMap = await fetchActiveFramesByUserIds(supabase, memberUserIds);

  const initialMembers: ManagedMember[] = (rows ?? []).map((r) => {
    const p = r.profiles as unknown as {
      display_name: string | null;
      name: string;
      avatar_url: string | null;
      gender: 'male' | 'female' | 'other' | null;
    } | null;
    return {
      user_id: r.user_id,
      role: r.role,
      status: r.status as ManagedMember['status'],
      blocked_reason: r.blocked_reason,
      joined_at: r.joined_at,
      display_name: p?.display_name || p?.name || 'Thành viên',
      avatar_url: p?.avatar_url ?? null,
      active_frame: frameMap.get(r.user_id) ?? null,
      gender: p?.gender ?? null,
      phone_number: isStaff ? (privatePhoneMap.get(r.user_id) ?? null) : null,
    };
  });

  return (
    <>
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <ClubMembersManager
        clubId={clubId}
        clubName={club.name}
        myUserId={user.id}
        myRole={access.effectiveRole}
        isPlatformAdmin={isPlatformAdmin}
        initialMembers={initialMembers}
        initialGuests={(guestRows ?? []) as ManagedGuest[]}
      />
    </>
  );
}
