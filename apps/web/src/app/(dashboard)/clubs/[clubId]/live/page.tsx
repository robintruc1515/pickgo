import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import { ClubLiveHubClient } from '@/components/club-live/club-live-hub-client';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';
import { loadClubEffectiveEntitlements } from '@/lib/clubs/load-club-entitlements';
import { normalizeClubLiveScoreboard, type ClubLiveRoomItem } from '@/lib/club-live';

export const dynamic = 'force-dynamic';

export default async function ClubLiveHubPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ create?: string }>;
}) {
  const [{ clubId: clubParam }, { create: rawCreate }, supabase, ctx] = await Promise.all([
    params,
    searchParams,
    createClient(),
    getCachedUserContext(),
  ]);

  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const baseClubQuery = supabase
    .from('clubs')
    .select('id, name, slug')
    .is('deleted_at', null);

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseClubQuery.eq('id', clubParam.trim())
      : baseClubQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  if (!club) {
    notFound();
  }

  const [{ data: membership }, { data: activeMembersRows }, { data: rawRooms }, clubEntitlements] =
    await Promise.all([
      supabase
        .from('club_members')
        .select('role, status')
        .eq('club_id', club.id)
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('club_members')
        .select('user_id, profiles!club_members_user_id_fkey(display_name, full_name, name)')
        .eq('club_id', club.id)
        .eq('status', 'active')
        .order('joined_at', { ascending: true }),
      supabase
        .from('club_live_rooms')
        .select('*')
        .eq('club_id', club.id)
        .order('started_at', { ascending: false })
        .limit(30),
      loadClubEffectiveEntitlements(club.id),
    ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!access.canEnterClub) {
    redirect('/dashboard');
  }

  const members = (activeMembersRows ?? []).map((m) => {
    const p = m.profiles as unknown as {
      display_name?: string | null;
      full_name?: string | null;
      name?: string | null;
    } | null;
    return {
      userId: m.user_id,
      name: p?.display_name || p?.full_name || p?.name || 'Thành viên CLB',
    };
  });

  const nameMap = new Map(members.map((m) => [m.userId, m.name]));

  const initialRooms: ClubLiveRoomItem[] = (rawRooms ?? []).map((r) => ({
    ...r,
    stream_source_type: r.stream_source_type as ClubLiveRoomItem['stream_source_type'],
    status: r.status as ClubLiveRoomItem['status'],
    scoreboard_state: normalizeClubLiveScoreboard(r.scoreboard_state),
    host_name: nameMap.get(r.host_user_id) ?? 'Thành viên CLB',
    co_scorer_name: r.co_scorer_user_id
      ? (nameMap.get(r.co_scorer_user_id) ?? null)
      : null,
  }));

  return (
    <div className="w-full md:max-w-3xl md:mx-auto p-3 md:p-0">
      <ClubFeatureGate
        clubId={club.id}
        feature="club_live_rooms"
        initialEntitlements={clubEntitlements}
        allowReadOnlyHistory={initialRooms.length > 0}
        historyButtonLabel="Xem các phòng Live cũ"
      >
        <ClubLiveHubClient
          clubId={club.id}
          clubName={club.name}
          clubPathSegment={club.slug || club.id}
          currentUserId={user.id}
          initialRooms={initialRooms}
          members={members}
          initialCreateOpen={rawCreate === '1' || rawCreate === 'true'}
        />
      </ClubFeatureGate>
    </div>
  );
}
