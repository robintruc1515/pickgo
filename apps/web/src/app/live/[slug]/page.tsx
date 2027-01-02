import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  computeStandings,
  parseScoringRules,
  type Match as EngineMatch,
  type UUID,
} from '@tournament-os/engine';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { LivePortalClient } from '@/components/live/live-portal-client';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import type { TournamentPhotoAlbumSummary } from '@/lib/drive-photos/types';
import { ChampionVoteWidget } from '@/components/live/champion-vote-widget';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';

export const preferredRegion = 'sin1';

const getLiveTournamentBySlug = cache(async (slug: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('tournaments')
    .select(
      'id, club_id, organizer_name, name, slug, status, start_date, end_date, start_time, location, venue_name, venue_address, venue_maps_url, venue_changed_at, previous_location, venue_change_note, logo_url, player_score_mode, charter_text, charter_updated_at, clubs!tournaments_club_id_fkey(name, logo_url)',
    )
    .eq('slug', slug)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const t = await getLiveTournamentBySlug(slug);

  const title = t?.name ? `Live: ${t.name}` : 'Live Scoreboard Pickleball';
  const club = (t?.clubs as unknown as { name: string } | null)?.name ?? 'PickGo';
  const ogUrl = `/api/og?title=${encodeURIComponent(title)}&club=${encodeURIComponent(club)}&subtitle=${encodeURIComponent(t?.location || 'Tỷ số trực tiếp & BXH')}`;

  return {
    title,
    openGraph: {
      title,
      description: `Theo dõi tỷ số trực tiếp và BXH giải ${t?.name ?? 'Pickleball'}`,
      images: [{ url: ogUrl, width: 1200, height: 630 }],
    },
  };
}

function resolveInitialTab(
  rawTab: string | undefined,
  tournamentStatus: string,
): 'live' | 'standings' | 'schedule' | 'charter' | 'photos' {
  if (rawTab === 'photos') return 'photos';
  if (rawTab === 'charter') return 'charter';
  if (rawTab === 'standings') return 'standings';
  if (rawTab === 'matches' || rawTab === 'schedule') return 'schedule';
  if (rawTab === 'live') return 'live';
  return tournamentStatus === 'completed' ? 'standings' : 'live';
}

export default async function LivePortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string; draw?: string; view?: string; photo?: string }>;
}) {
  const [{ slug }, { tab: rawTab, draw: rawDraw, view: rawView, photo: rawPhoto }] = await Promise.all([
    params,
    searchParams,
  ]);
  const [supabase, user, tournament] = await Promise.all([
    createClient(),
    getServerUser(),
    getLiveTournamentBySlug(slug),
  ]);

  if (!tournament) {
    notFound();
  }

  const [
    { data: categories },
    { data: courts },
    { data: teams },
    { data: matches },
    { data: sponsors },
    { data: clubSeasonRows },
    { data: rawSnapshots },
    { data: rawTeamSubMatches },
    { data: isPlatformAdminRes },
    { data: rawPhotoAlbums },
  ] = await Promise.all([
    supabase
      .from('categories')
      .select('id, name, type, format, team_size, team_battle_config, club_battle_config, rotation_config, ranking_rules, group_count, advancing_per_group, scoring_rules')
      .eq('tournament_id', tournament.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('courts')
      .select(
        'id, name, display_order, is_active, status, show_on_live_when_maintenance, maintenance_note, livestream_url, livestream_platform',
      )
      .eq('tournament_id', tournament.id)
      .order('display_order', { ascending: true }),
    supabase
      .from('teams')
      .select('id, category_id, name, dress_code_note, seed, withdrawn')
      .eq('tournament_id', tournament.id),
    supabase
      .from('matches')
      .select(
        'id, category_id, group_id, round, match_index, team1_id, team2_id, team_a_player_ids, team_b_player_ids, team_a_slot_labels, team_b_slot_labels, court_label, winner_id, status, court_id, scheduled_time, walkover, live_court_state, lineup_state, standings_points_a, standings_points_b, resolved_by_dreambreaker, resolution_note, bracket_meta, draft_score_a, draft_score_b, draft_sets, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at, game_scores(game_number, team1_score, team2_score)',
      )
      .eq('tournament_id', tournament.id)
      .order('scheduled_time', { ascending: true, nullsFirst: false })
      .order('round', { ascending: true })
      .order('match_index', { ascending: true }),
    supabase
      .from('tournament_sponsors')
      .select('id, name, tier, logo_url')
      .eq('tournament_id', tournament.id)
      .order('display_order', { ascending: true }),
    tournament.club_id
      ? supabase
          .from('tournaments')
          .select('id, name, slug, start_date, status')
          .eq('club_id', tournament.club_id)
          .is('deleted_at', null)
          .in('status', ['completed', 'in_progress', 'registration'])
          .order('start_date', { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] }),
    supabase
      .from('standings_snapshots')
      .select('category_id, version, finalized_at')
      .eq('tournament_id', tournament.id)
      .order('version', { ascending: false }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('team_sub_matches')
      .select(
        'id, parent_match_id, event_id, slot_order, sub_code, sub_label, category_type, is_tiebreaker, team_a_player_ids, team_b_player_ids, court_id, scheduled_at, schedule_slot_code, calling_started_at, status, score_a, score_b, winner_side, live_state, substitution_logs, version, draft_score_a, draft_score_b, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at',
      )
      .eq('tournament_id', tournament.id)
      .order('scheduled_at', { ascending: true, nullsFirst: false })
      .order('slot_order', { ascending: true }),
    user
      ? (supabase as unknown as {
          rpc: (fn: string) => Promise<{ data: boolean | null; error: { message: string } | null }>;
        }).rpc('is_platform_admin')
      : Promise.resolve({ data: false, error: null }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('tournament_photo_albums')
      .select(
        'id, tournament_id, title, description, photographer_name, photographer_url, drive_folder_id, drive_folder_url, cover_photo_id, cover_thumbnail_url, source_mode, sync_status, sync_error, last_scanned_at, last_synced_at, total_files_found, synced_count, failed_count, subfolders, is_published, sort_order, created_at',
      )
      .eq('tournament_id', tournament.id)
      .eq('is_published', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false }),
  ]);
  const isPlatformAdmin = Boolean(isPlatformAdminRes);

  const categoryIds = (categories ?? []).map((c) => c.id);
  const teamIds = (teams ?? []).map((t) => t.id);

  const hasRp8Cat = (categories ?? []).some(
    (c) => (c.format as string | undefined) === 'random_partner_8',
  );

  const [groupsRes, rosterRes, profileRes, membershipRes, rp8RegRes] = await Promise.all([
    categoryIds.length > 0
      ? supabase
          .from('groups')
          .select('id, category_id, name, group_teams(team_id)')
          .in('category_id', categoryIds)
          .order('display_order', { ascending: true })
      : Promise.resolve({ data: [] }),
    teamIds.length > 0
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('team_roster')
          .select('team_id, player_id, profile_id, player_name, gender, role')
          .in('team_id', teamIds)
          .eq('is_active', true)
      : Promise.resolve({ data: [] }),
    user
      ? supabase
          .from('profiles')
          .select('display_name, full_name, name, avatar_url')
          .eq('id', user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    user
      ? supabase
          .from('club_members')
          .select('club_id')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    hasRp8Cat
      ? supabase
          .from('registrations')
          .select('id, category_id, player_id, player_name, gender, status, created_at')
          .eq('tournament_id', tournament.id)
          .eq('status', 'approved')
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
  ]);

  const activeClubId =
    (membershipRes.data as { club_id?: string | null } | null)?.club_id ??
    tournament.club_id ??
    null;
  const userProfile = profileRes.data as {
    display_name?: string | null;
    full_name?: string | null;
    name?: string | null;
    avatar_url?: string | null;
  } | null;
  const userAvatar = userProfile?.avatar_url ?? null;
  const userName = user
    ? userProfile?.display_name ||
      userProfile?.full_name ||
      userProfile?.name ||
      user.email ||
      null
    : null;

  const groupsData = (groupsRes.data ?? []).map((g) => ({
    id: g.id,
    category_id: g.category_id,
    name: g.name,
    teamIds: ((g.group_teams as unknown as Array<{ team_id: string }>) ?? []).map(
      (gt) => gt.team_id,
    ),
  }));

  const rosterData = (
    (rosterRes.data ?? []) as Array<{
      team_id: string;
      player_id: string | null;
      profile_id: string | null;
      player_name: string;
      gender?: string | null;
      role?: string | null;
    }>
  ).map((r) => ({
    team_id: r.team_id,
    player_id: r.player_id,
    profile_id: r.profile_id,
    player_name: r.player_name,
    gender: r.gender ?? null,
    role: r.role ?? 'member',
  }));

  const clubRow = tournament.clubs as unknown as {
    name?: string | null;
    logo_url?: string | null;
  } | null;
  const clubName =
    clubRow?.name?.trim() ||
    (tournament as unknown as { organizer_name?: string | null }).organizer_name?.trim() ||
    'Giải đấu PickGo';

  const latestSnapshotByCat = new Map<
    string,
    { category_id: string; version: number; finalized_at: string }
  >();
  for (const snap of rawSnapshots ?? []) {
    if (!latestSnapshotByCat.has(snap.category_id)) {
      latestSnapshotByCat.set(snap.category_id, {
        category_id: snap.category_id,
        version: snap.version,
        finalized_at: snap.finalized_at,
      });
    }
  }
  const standingsSnapshots = Array.from(latestSnapshotByCat.values());

  const formattedMatches = (matches ?? []).map((m) => ({
    id: m.id,
    category_id: m.category_id,
    group_id: m.group_id,
    round: m.round,
    match_index: m.match_index,
    team1_id: m.team1_id,
    team2_id: m.team2_id,
    team_a_player_ids: (m as unknown as { team_a_player_ids?: string[] | null }).team_a_player_ids ?? null,
    team_b_player_ids: (m as unknown as { team_b_player_ids?: string[] | null }).team_b_player_ids ?? null,
    team_a_slot_labels: (m as unknown as { team_a_slot_labels?: string[] | null }).team_a_slot_labels ?? null,
    team_b_slot_labels: (m as unknown as { team_b_slot_labels?: string[] | null }).team_b_slot_labels ?? null,
    court_label: (m as unknown as { court_label?: string | null }).court_label ?? null,
    winner_id: m.winner_id,
    status: m.status,
    court_id: m.court_id,
    scheduled_time: m.scheduled_time,
    walkover: m.walkover,
    live_court_state: (m as unknown as { live_court_state?: unknown }).live_court_state ?? null,
    lineup_state:
      (m as unknown as { lineup_state?: Record<string, unknown> | null }).lineup_state ?? null,
    standings_points_a:
      (m as unknown as { standings_points_a?: number | null }).standings_points_a ?? null,
    standings_points_b:
      (m as unknown as { standings_points_b?: number | null }).standings_points_b ?? null,
    resolved_by_dreambreaker: Boolean(
      (m as unknown as { resolved_by_dreambreaker?: boolean }).resolved_by_dreambreaker,
    ),
    resolution_note: (m as unknown as { resolution_note?: string | null }).resolution_note ?? null,
    bracket_meta:
      (m as unknown as { bracket_meta?: Record<string, unknown> | null }).bracket_meta ?? null,
    draft_score_a:
      (m as unknown as { draft_score_a?: number | null }).draft_score_a ?? null,
    draft_score_b:
      (m as unknown as { draft_score_b?: number | null }).draft_score_b ?? null,
    draft_note: (m as unknown as { draft_note?: string | null }).draft_note ?? null,
    draft_updated_at:
      (m as unknown as { draft_updated_at?: string | null }).draft_updated_at ?? null,
    queue_priority:
      (m as unknown as { queue_priority?: number | null }).queue_priority ?? null,
    promotion_reason:
      (m as unknown as { promotion_reason?: string | null }).promotion_reason ?? null,
    promoted_at:
      (m as unknown as { promoted_at?: string | null }).promoted_at ?? null,
    scores: (
      (m.game_scores as unknown as Array<{
        game_number: number;
        team1_score: number;
        team2_score: number;
      }>) ?? []
    ).sort((a, b) => a.game_number - b.game_number),
  }));

  const clubSeasons = (clubSeasonRows ?? []).map((s) => {
    const m = s.name.match(/Mùa\s*(\d+)/i);
    return {
      id: s.id,
      name: s.name,
      shortLabel: m ? `Mùa ${m[1]}` : s.name,
      slug: s.slug,
      startDate: s.start_date,
      status: s.status,
    };
  });

  const lastCompleted = formattedMatches.filter((m) => m.winner_id).slice(-1)[0];

  let computedChampionTeamId: string | null = lastCompleted?.winner_id ?? null;
  const primaryCat = (categories ?? [])[0];
  if (primaryCat && primaryCat.format === 'round_robin') {
    const catTeams = (teams ?? []).filter((t) => t.category_id === primaryCat.id);
    const catGroup =
      groupsData.find((g) => g.category_id === primaryCat.id) ??
      (catTeams.length > 0
        ? {
            id: `${primaryCat.id}-overall`,
            category_id: primaryCat.id,
            name: 'Bảng xếp hạng chung cuộc',
            teamIds: catTeams.map((t) => t.id),
          }
        : null);

    if (catGroup && catGroup.teamIds.length > 0) {
      const rules = parseScoringRules(
        primaryCat.scoring_rules && typeof primaryCat.scoring_rules === 'object'
          ? (primaryCat.scoring_rules as Record<string, unknown>)
          : null,
      );
      const engineMatches: EngineMatch[] = formattedMatches
        .filter((m) => m.category_id === primaryCat.id)
        .map((m) => ({
          id: m.id as UUID,
          categoryId: m.category_id as UUID,
          tournamentId: tournament.id as UUID,
          groupId: (m.group_id ?? catGroup.id) as UUID,
          bracketPosition: null,
          round: m.round,
          matchIndex: m.match_index,
          team1Id: (m.team1_id as UUID) ?? null,
          team2Id: (m.team2_id as UUID) ?? null,
          winnerId: (m.winner_id as UUID) ?? null,
          loserId: null,
          status: m.status as EngineMatch['status'],
          scores: m.scores.map((s) => ({
            game: s.game_number,
            team1Score: s.team1_score,
            team2Score: s.team2_score,
          })),
          courtId: (m.court_id as UUID) ?? null,
          scheduledTime: m.scheduled_time,
          startedAt: null,
          completedAt: null,
          walkover: m.walkover,
          walkoverWinnerId: null,
          feederMatch1Id: null,
          feederMatch2Id: null,
          feederMatch1Slot: 'winner',
          feederMatch2Slot: 'winner',
        }));
      const rrRes = computeStandings(
        engineMatches,
        catGroup.id as UUID,
        catGroup.teamIds as UUID[],
        rules,
      );
      if (rrRes.standings.length > 0 && rrRes.standings[0].played > 0) {
        computedChampionTeamId = rrRes.standings[0].teamId;
      }
    }
  }

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] space-y-6 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-10">
      <InAppBrowserGuard />
      <LivePortalClient
        tournament={{
          id: tournament.id,
          clubId: tournament.club_id ?? null,
          name: tournament.name,
          slug: tournament.slug,
          status: tournament.status,
          startDate: tournament.start_date,
          startTime: (tournament as unknown as { start_time?: string | null }).start_time ?? null,
          location: tournament.location,
          venueName: (tournament as unknown as { venue_name?: string | null }).venue_name ?? null,
          venueAddress: (tournament as unknown as { venue_address?: string | null }).venue_address ?? null,
          venueMapsUrl:
            (tournament as unknown as { venue_maps_url?: string | null }).venue_maps_url ?? null,
          venueChangedAt:
            (tournament as unknown as { venue_changed_at?: string | null }).venue_changed_at ?? null,
          previousLocation:
            (tournament as unknown as { previous_location?: string | null }).previous_location ?? null,
          venueChangeNote:
            (tournament as unknown as { venue_change_note?: string | null }).venue_change_note ??
            null,
          clubName,
          logoUrl: tournament.logo_url ?? null,
          clubLogoUrl: (tournament.clubs as unknown as { name?: string; logo_url?: string | null } | null)?.logo_url ?? null,
          playerScoreMode: tournament.player_score_mode ?? 'director_only',
          charterText: (tournament as unknown as { charter_text?: string | null }).charter_text ?? null,
          charterUpdatedAt:
            (tournament as unknown as { charter_updated_at?: string | null }).charter_updated_at ??
            null,
        }}
        initialTab={resolveInitialTab(rawTab, tournament.status)}
        currentUserId={user?.id ?? null}
        isPlatformAdmin={isPlatformAdmin}
        bottomNavUser={{
          activeClubId,
          userId: user?.id ?? null,
          userAvatar,
          userName,
        }}
        initialDrawOpen={rawDraw === '1' || rawDraw === 'true' || rawView === 'draw-tv'}
        initialDrawTvMode={rawView === 'draw-tv'}
        clubSeasons={clubSeasons}
        categories={categories ?? []}
        courts={courts ?? []}
        teams={teams ?? []}
        roster={rosterData}
        groups={groupsData}
        initialMatches={formattedMatches}
        initialSubMatches={(rawTeamSubMatches ?? []) as TeamBattleSubMatchRow[]}
        initialRegistrations={
          (rp8RegRes.data ?? []).map((r) => ({
            id: r.id,
            category_id: r.category_id,
            player_id: r.player_id ?? null,
            player_name: r.player_name,
            gender: r.gender ?? null,
            phone: null,
            partner_name: null,
            bill_image_url: null,
            status: r.status,
            notes: null,
            created_at: r.created_at,
          }))
        }
        standingsSnapshots={standingsSnapshots}
        photoAlbums={(rawPhotoAlbums ?? []) as TournamentPhotoAlbumSummary[]}
        initialPhotoId={rawPhoto ?? null}
      />

      <div className="max-w-6xl mx-auto px-4 space-y-6">
        {sponsors && sponsors.length > 0 && (
          <div className="rounded-xl border bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-3">
              Nhà tài trợ đồng hành
            </p>
            <div className="flex flex-wrap gap-3">
              {sponsors.map((sp) => (
                <div
                  key={sp.id}
                  className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-sm font-semibold text-amber-900"
                >
                  {sp.name}{' '}
                  <span className="text-xs font-normal text-amber-700">({sp.tier})</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <ChampionVoteWidget
          tournamentId={tournament.id}
          tournamentStatus={tournament.status}
          votingLocksAt={null}
          teams={(teams ?? []).map((t) => ({ id: t.id, name: t.name }))}
          championTeamId={computedChampionTeamId}
        />
      </div>
      <PwaInstallGuide offsetForBottomNav={Boolean(user)} />
    </div>
  );
}
