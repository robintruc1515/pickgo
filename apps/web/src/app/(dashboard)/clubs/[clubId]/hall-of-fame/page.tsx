import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { isDirectMediaPath, resolveMediaUrl } from '@/lib/media/storage-adapter';
import type { RankBranch } from '@tournament-os/engine';
import { ClubHeroWall } from '@/components/social/club-hero-wall';
import { loadClubHeroData } from '@/components/social/load-club-hero-data';
import { ClubAwardsManager } from '@/components/social/club-awards-manager';
import { ClubTitlesPanel } from '@/components/social/club-titles-panel';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';
import { loadClubEffectiveEntitlements } from '@/lib/clubs/load-club-entitlements';
import {
  HallOfFamePanel,
  type ClubBadgeCatalogItem,
  type HallLegendRow,
  type HallMemoryPreview,
  type HallRecordItem,
  type HallWallKey,
  type RankLeaderRow,
  type TrophyItem,
} from '@/components/social/hall-of-fame-panel';

export default async function ClubHallOfFamePage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ wall?: string }>;
}) {
  const { clubId } = await params;
  const { wall } = await searchParams;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [
    { data: membership },
    hero,
    { data: trophyRows },
    { data: legendsPodiumRows, error: legendsPodiumError },
    { data: careerRows },
    { data: badgeRows },
    { data: playerRows },
    { data: catalogRows },
    { data: rankRows },
    { data: memberProfiles },
    { data: memoryRows },
    { data: recordRows },
    { data: passSeason },
    { data: challengeRows },
    clubEntitlements,
  ] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, functional_role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    loadClubHeroData(clubId),
    supabase
      .from('club_trophies')
      .select('id, tournament_id, placement, team_name, player_ids, season_label, awarded_at, tournaments!inner(name, status), categories(name)')
      .eq('club_id', clubId)
      .eq('tournaments.status', 'completed')
      .order('awarded_at', { ascending: false })
      .limit(500),
    supabase.rpc('get_club_legends_podiums', { p_club_id: clubId }),
    supabase
      .from('v_player_career_stats')
      .select('player_id, player_name, matches_won, matches_played, win_rate')
      .eq('club_id', clubId)
      .order('matches_won', { ascending: false })
      .order('matches_played', { ascending: false })
      .limit(200),
    supabase.from('player_badges').select('player_id, badge_id').eq('club_id', clubId),
    supabase.from('players').select('id, name, profile_id').eq('club_id', clubId),
    supabase
      .from('club_badges')
      .select('id, code, name, icon, description, badge_group, rarity')
      .eq('club_id', clubId)
      .order('is_system', { ascending: false }),
    supabase
      .from('member_ranks')
      .select('profile_id, branch, total_xp, current_level')
      .eq('club_id', clubId)
      .eq('scope', 'season')
      .order('total_xp', { ascending: false })
      .limit(60),
    supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name')
      .eq('club_id', clubId),
    supabase
      .from('memory_photos')
      .select('id, storage_path, caption, category')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false })
      .limit(6),
    supabase
      .from('hall_records')
      .select('id, title, holder_name, metric_value')
      .eq('club_id', clubId)
      .order('recorded_at', { ascending: false })
      .limit(12),
    supabase
      .from('rank_pass_seasons')
      .select('id, name, max_level')
      .eq('status', 'active')
      .order('start_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('club_challenges')
      .select('id, title, description, target_value, current_value, reward_pass_xp')
      .eq('club_id', clubId)
      .eq('status', 'active')
      .limit(6),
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

  let finalCatalog = catalogRows ?? [];
  if (finalCatalog.length < 12 && access.isActualActiveMember) {
    await supabase.rpc('seed_default_club_badges', { p_club_id: clubId });
    const { data: reseeded } = await supabase
      .from('club_badges')
      .select('id, code, name, icon, description, badge_group, rarity')
      .eq('club_id', clubId)
      .order('is_system', { ascending: false });
    finalCatalog = reseeded ?? finalCatalog;
  }

  const isStaff = access.isActualSocialStaff;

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

  if (!legendsPodiumError && Array.isArray(legendsPodiumRows)) {
    for (const lp of legendsPodiumRows) {
      if (!lp.player_id) continue;
      const row = ensureLegend(lp.player_id);
      row.gold_count = lp.gold_count ?? 0;
      row.silver_count = lp.silver_count ?? 0;
      row.bronze_count = lp.bronze_count ?? 0;
    }
  } else {
    for (const t of trophies) {
      for (const pid of t.player_ids) {
        const row = ensureLegend(pid);
        if (t.placement === 1) row.gold_count += 1;
        else if (t.placement === 2) row.silver_count += 1;
        else if (t.placement === 3) row.bronze_count += 1;
      }
    }
  }

  const legends = Array.from(legendMap.values())
    .sort((a, b) => {
      const scoreA = a.gold_count * 100 + a.silver_count * 40 + a.bronze_count * 20 + a.matches_won;
      const scoreB = b.gold_count * 100 + b.silver_count * 40 + b.bronze_count * 20 + b.matches_won;
      return scoreB - scoreA;
    })
    .slice(0, 30);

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
  const rankLeaders: RankLeaderRow[] = (rankRows ?? []).map((r) => ({
    profile_id: r.profile_id,
    display_name: memberNameMap.get(r.profile_id) || 'Thành viên CLB',
    branch: r.branch as RankBranch,
    total_xp: r.total_xp,
    current_level: r.current_level,
  }));

  const memPaths = (memoryRows ?? []).map((m) => m.storage_path).filter(Boolean);
  const signedMap = new Map<string, string>();
  const legacyMemPaths: string[] = [];
  for (const p of memPaths) {
    if (isDirectMediaPath(p)) {
      const url = resolveMediaUrl(p, 'club-media');
      if (url) signedMap.set(p, url);
    } else {
      legacyMemPaths.push(p);
    }
  }
  if (legacyMemPaths.length > 0) {
    const { data: signedList } = await supabase.storage
      .from('club-media')
      .createSignedUrls(legacyMemPaths, 3600);
    for (const s of signedList ?? []) {
      if (s.path && s.signedUrl) signedMap.set(s.path, s.signedUrl);
    }
  }
  const memoryPreviews: HallMemoryPreview[] = (memoryRows ?? []).map((m) => ({
    id: m.id,
    caption: m.caption,
    category: m.category,
    signedUrl: signedMap.get(m.storage_path) ?? null,
  }));

  const clubRecords: HallRecordItem[] = (recordRows ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    holder_name: r.holder_name,
    metric_value: r.metric_value,
  }));

  const validWalls: HallWallKey[] = ['all', 'champions', 'legends', 'rank', 'achievement', 'memory', 'club'];
  const initialWall: HallWallKey = validWalls.includes(wall as HallWallKey)
    ? (wall as HallWallKey)
    : 'all';

  let rankPassSummary = null;
  if (passSeason) {
    const { data: passProg } = await supabase
      .from('rank_pass_progress')
      .select('pass_xp')
      .eq('pass_season_id', passSeason.id)
      .eq('profile_id', user.id)
      .maybeSingle();
    rankPassSummary = {
      seasonName: passSeason.name,
      maxLevel: passSeason.max_level,
      passXp: passProg?.pass_xp ?? 0,
    };
  }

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
        activeTab="hall-of-fame"
        isStaff={isStaff}
      />

      <div className="px-3 pt-3 space-y-4 md:p-0">
        <HallOfFamePanel
          clubId={clubId}
          initialWall={initialWall}
          trophies={trophies}
          legends={legends}
          badges={badges}
          rankLeaders={rankLeaders}
          memoryPreviews={memoryPreviews}
          clubRecords={clubRecords}
          rankPass={rankPassSummary}
          challenges={challengeRows ?? []}
        />

        <ClubFeatureGate
          clubId={clubId}
          feature="awards_titles_custom"
          initialEntitlements={clubEntitlements}
          allowReadOnlyHistory={true}
        >
          <div className="space-y-4">
            <ClubAwardsManager clubId={clubId} isStaff={isStaff} />
            <ClubTitlesPanel clubId={clubId} isStaff={isStaff} />
          </div>
        </ClubFeatureGate>
      </div>
    </div>
  );
}
