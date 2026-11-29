import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';
import {
  HallOfFamePanel,
  type ActivityPointLeaderRow,
  type ClubBadgeCatalogItem,
  type HallLegendRow,
  type TrophyItem,
} from '@/components/social/hall-of-fame-panel';

export default async function ClubHallOfFamePage({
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

  const [{ data: membership }, hero, { data: trophyRows }, { data: careerRows }, { data: badgeRows }, { data: playerRows }, { data: catalogRows }, { data: gamificationRows }, { data: memberProfiles }] =
    await Promise.all([
      supabase
        .from('club_members')
        .select('role, functional_role')
        .eq('club_id', clubId)
        .eq('user_id', user.id)
        .maybeSingle(),
      loadClubHeroData(clubId),
      supabase
        .from('club_trophies')
        .select('id, tournament_id, placement, team_name, player_ids, season_label, awarded_at, tournaments(name), categories(name)')
        .eq('club_id', clubId)
        .order('awarded_at', { ascending: false })
        .limit(60),
      supabase
        .from('v_player_career_stats')
        .select('player_id, player_name, matches_won, matches_played, win_rate')
        .eq('club_id', clubId)
        .limit(60),
      supabase
        .from('player_badges')
        .select('player_id, badge_id')
        .eq('club_id', clubId),
      supabase
        .from('players')
        .select('id, name, profile_id')
        .eq('club_id', clubId),
      supabase
        .from('club_badges')
        .select('id, code, name, icon, description, badge_group, rarity')
        .eq('club_id', clubId)
        .order('is_system', { ascending: false }),
      supabase
        .from('club_member_gamification')
        .select('user_id, total_points, current_level')
        .eq('club_id', clubId)
        .order('total_points', { ascending: false })
        .limit(15),
      supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name')
        .eq('club_id', clubId),
    ]);

  if (!hero.club || !membership) redirect('/dashboard');

  let finalCatalog = catalogRows ?? [];
  if (finalCatalog.length < 12) {
    await supabase.rpc('seed_default_club_badges', { p_club_id: clubId });
    const { data: reseeded } = await supabase
      .from('club_badges')
      .select('id, code, name, icon, description, badge_group, rarity')
      .eq('club_id', clubId)
      .order('is_system', { ascending: false });
    finalCatalog = reseeded ?? finalCatalog;
  }
  const isStaff =
    ['owner', 'admin', 'staff'].includes(membership.role) ||
    ['owner', 'admin', 'organizer', 'moderator'].includes(membership.functional_role);

  const trophies: TrophyItem[] = (trophyRows ?? []).map((t) => {
    const tour = t.tournaments as unknown as { name: string } | null;
    const cat = t.categories as unknown as { name: string } | null;
    return {
      id: t.id,
      tournament_id: t.tournament_id,
      tournament_name: tour?.name ?? 'Giải đấu CLB',
      category_name: cat?.name ?? 'Nội dung CLB',
      placement: t.placement,
      team_name: t.team_name,
      player_ids: t.player_ids ?? [],
      season_label: t.season_label,
      awarded_at: t.awarded_at,
    };
  });

  const playerNameMap = new Map((playerRows ?? []).map((p) => [p.id, p.name]));
  const badgeCountMap = new Map<string, number>();
  for (const b of badgeRows ?? []) {
    badgeCountMap.set(b.player_id, (badgeCountMap.get(b.player_id) ?? 0) + 1);
  }

  const legendMap = new Map<string, HallLegendRow>();
  const ensureLegend = (pid: string, name?: string) => {
    if (!legendMap.has(pid)) {
      legendMap.set(pid, {
        player_id: pid,
        player_name: name || playerNameMap.get(pid) || 'VĐV CLB',
        gold_count: 0,
        silver_count: 0,
        bronze_count: 0,
        matches_won: 0,
        matches_played: 0,
        win_rate: 0,
        badge_count: badgeCountMap.get(pid) ?? 0,
      });
    }
    return legendMap.get(pid)!;
  };

  for (const c of careerRows ?? []) {
    const row = ensureLegend(c.player_id, c.player_name);
    row.matches_won = c.matches_won ?? 0;
    row.matches_played = c.matches_played ?? 0;
    row.win_rate = c.win_rate ?? 0;
  }

  for (const t of trophies) {
    for (const pid of t.player_ids) {
      const row = ensureLegend(pid);
      if (t.placement === 1) row.gold_count += 1;
      else if (t.placement === 2) row.silver_count += 1;
      else if (t.placement === 3) row.bronze_count += 1;
    }
  }

  const legends = Array.from(legendMap.values())
    .sort((a, b) => {
      const scoreA = a.gold_count * 100 + a.silver_count * 40 + a.bronze_count * 20 + a.matches_won;
      const scoreB = b.gold_count * 100 + b.silver_count * 40 + b.bronze_count * 20 + b.matches_won;
      return scoreB - scoreA;
    })
    .slice(0, 20);

  const myPlayerIds = new Set(
    (playerRows ?? []).filter((p) => p.profile_id === user.id).map((p) => p.id),
  );
  const badgeUnlockCounts = new Map<string, number>();
  const myUnlockedBadges = new Set<string>();
  for (const b of badgeRows ?? []) {
    badgeUnlockCounts.set(b.badge_id, (badgeUnlockCounts.get(b.badge_id) ?? 0) + 1);
    if (myPlayerIds.has(b.player_id)) myUnlockedBadges.add(b.badge_id);
  }

  const badges: ClubBadgeCatalogItem[] = finalCatalog.map((cb) => ({
    id: cb.id,
    code: cb.code,
    name: cb.name,
    icon: cb.icon,
    description: cb.description,
    badge_group: cb.badge_group,
    rarity: cb.rarity,
    unlocked_count: badgeUnlockCounts.get(cb.id) ?? 0,
    is_mine: myUnlockedBadges.has(cb.id),
  }));

  const memberNameMap = new Map(
    (memberProfiles ?? []).map((m) => [m.user_id, m.display_name || 'Thành viên']),
  );
  const activityLeaders: ActivityPointLeaderRow[] = (gamificationRows ?? []).map((g) => ({
    user_id: g.user_id,
    display_name: memberNameMap.get(g.user_id) || 'Thành viên CLB',
    total_points: g.total_points,
    current_level: g.current_level,
  }));

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <ClubHeroWall
        clubId={clubId}
        clubName={hero.club.name}
        motto={hero.club.motto}
        coverSignedUrl={hero.coverSignedUrl}
        memberCount={hero.memberCount}
        banners={hero.banners}
        activeTab="hall-of-fame"
        isStaff={isStaff}
      />

      <HallOfFamePanel
        clubId={clubId}
        trophies={trophies}
        legends={legends}
        badges={badges}
        activityLeaders={activityLeaders}
      />
    </div>
  );
}
