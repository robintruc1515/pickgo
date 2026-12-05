import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { WaterMatchesHub } from '@/components/water/water-matches-hub';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import type {
  ClubWaterPlayerOption,
  WaterActivityOption,
  WaterMatchView,
} from '@/lib/water/types';

export default async function ClubWaterMatchesPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ activityId?: string; create?: string; matchId?: string }>;
}) {
  const [{ clubId }, { activityId, create, matchId }] = await Promise.all([
    params,
    searchParams,
  ]);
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const [{ data: playerRows }, { data: actRows }, { data: matchRows }] = await Promise.all([
    supabase
      .from('players')
      .select('id, name, gender, profile_id')
      .eq('club_id', clubId)
      .order('name', { ascending: true }),
    supabase
      .from('club_activities')
      .select('id, title, start_at, venue_name')
      .eq('club_id', clubId)
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .order('start_at', { ascending: false })
      .limit(20),
    db
      .from('water_matches')
      .select(
        '*, water_match_participants(id, water_match_id, player_id, role, treat_received_at, treat_received_by)',
      )
      .eq('club_id', clubId)
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .order('played_at', { ascending: false })
      .limit(120),
  ]);

  const profileIds = Array.from(
    new Set(
      (playerRows ?? [])
        .map((p) => p.profile_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [{ data: profRows }, { data: frameRows }] = await Promise.all([
    profileIds.length > 0
      ? supabase
          .from('profiles')
          .select('id, display_name, name, avatar_url')
          .in('id', profileIds)
      : Promise.resolve({ data: [] }),
    profileIds.length > 0
      ? supabase
          .from('player_active_frame')
          .select('user_id, asset_key')
          .in('user_id', profileIds)
      : Promise.resolve({ data: [] }),
  ]);

  const profMap = new Map((profRows ?? []).map((pr) => [pr.id, pr]));
  const frameMap = new Map((frameRows ?? []).map((fr) => [fr.user_id, fr.asset_key]));

  const initialPlayers: ClubWaterPlayerOption[] = (playerRows ?? []).map((p) => {
    const pr = p.profile_id ? profMap.get(p.profile_id) : null;
    return {
      id: p.id,
      userId: p.profile_id ?? null,
      displayName: pr?.display_name?.trim() || pr?.name?.trim() || p.name,
      gender: p.gender ?? null,
      avatarUrl: pr?.avatar_url ?? null,
      activeFrameKey: p.profile_id ? frameMap.get(p.profile_id) ?? null : null,
      isGhost: !p.profile_id,
    };
  });

  const currentUserPlayerIds = initialPlayers
    .filter((p) => p.userId === user.id)
    .map((p) => p.id);

  const playerLookup = new Map(initialPlayers.map((p) => [p.id, p]));
  const activities: WaterActivityOption[] = (actRows ?? []) as WaterActivityOption[];
  const actLookup = new Map(activities.map((a) => [a.id, a.title]));

  const initialMatches: WaterMatchView[] = ((matchRows ?? []) as Array<Record<string, unknown>>).map(
    (row) => {
      const base = row as unknown as WaterMatchView & {
        water_match_participants?: Array<{
          id: string;
          water_match_id: string;
          player_id: string;
          role: 'team_a' | 'team_b' | 'referee';
          treat_received_at: string | null;
          treat_received_by: string | null;
        }>;
      };
      return {
        ...base,
        activity_title: base.activity_id ? actLookup.get(base.activity_id) ?? null : null,
        participants: (base.water_match_participants ?? []).map((pt) => {
          const info = playerLookup.get(pt.player_id);
          return {
            ...pt,
            user_id: info?.userId ?? null,
            display_name: info?.displayName ?? 'VĐV CLB',
            avatar_url: info?.avatarUrl ?? null,
            active_frame_key: info?.activeFrameKey ?? null,
          };
        }),
      };
    },
  );

  return (
    <>
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={club.id}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <WaterMatchesHub
        clubId={club.id}
        clubName={club.name}
        currentUserId={user.id}
        currentUserPlayerIds={currentUserPlayerIds}
        isStaff={isStaff}
        initialPlayers={initialPlayers}
        initialActivities={activities}
        initialMatches={initialMatches}
        initialActivityId={activityId ?? null}
        initialOpenCreate={create === '1' || create === 'true'}
        initialHighlightMatchId={matchId ?? null}
      />
    </>
  );
}
