'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Trophy,
  Medal,
  Crown,
  Award,
  Swords,
  Sparkles,
  CheckCircle2,
  Flame,
  Image as ImageIcon,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { computePassLevel, resolveRankFromXp, type RankBranch } from '@tournament-os/engine';
import { cn } from '@/lib/utils';
import {
  BADGE_GROUP_LABELS,
  BADGE_RARITY_META,
  type BadgeGroup,
  type BadgeRarity,
} from '@/lib/club-badges';

export interface TrophyItem {
  id: string;
  tournament_id: string;
  tournament_name: string;
  category_name: string;
  placement: number;
  team_name: string;
  player_ids: string[];
  season_label: string | null;
  awarded_at: string;
}

export interface HallLegendRow {
  player_id: string;
  player_name: string;
  gold_count: number;
  silver_count: number;
  bronze_count: number;
  matches_won: number;
  matches_played: number;
  win_rate: number;
  badge_count: number;
}

export interface ClubBadgeCatalogItem {
  id: string;
  code: string;
  name: string;
  icon: string;
  description: string | null;
  badge_group: string;
  rarity: string;
  unlocked_count: number;
  is_mine: boolean;
}

export interface RankLeaderRow {
  profile_id: string;
  display_name: string;
  branch: RankBranch;
  total_xp: number;
  current_level: number;
}

export interface HallMemoryPreview {
  id: string;
  caption: string | null;
  category: string | null;
  signedUrl: string | null;
}

export interface HallRecordItem {
  id: string;
  title: string;
  holder_name: string;
  metric_value: string;
}

export type HallWallKey = 'all' | 'champions' | 'legends' | 'rank' | 'achievement' | 'memory' | 'club';

export interface RankPassSummary {
  seasonName: string;
  maxLevel: number;
  passXp: number;
}

export interface ClubChallengeItem {
  id: string;
  title: string;
  description: string | null;
  target_value: number;
  current_value: number;
  reward_pass_xp: number;
}

interface HallOfFamePanelProps {
  clubId: string;
  initialWall?: HallWallKey;
  trophies: TrophyItem[];
  legends: HallLegendRow[];
  badges?: ClubBadgeCatalogItem[];
  rankLeaders?: RankLeaderRow[];
  memoryPreviews?: HallMemoryPreview[];
  clubRecords?: HallRecordItem[];
  rankPass?: RankPassSummary | null;
  challenges?: ClubChallengeItem[];
}

const WALL_TABS: Array<{ key: HallWallKey; label: string }> = [
  { key: 'all', label: '6 Bức tường' },
  { key: 'champions', label: '🏆 Champions' },
  { key: 'legends', label: '👑 Legends' },
  { key: 'rank', label: '🎖️ Rank Core' },
  { key: 'achievement', label: '✨ Danh hiệu' },
  { key: 'memory', label: '📸 Kỷ niệm' },
  { key: 'club', label: '🏛️ Kỷ lục CLB' },
];

const RANK_BRANCH_LABELS: Record<RankBranch, string> = {
  competitive: 'Competitive',
  activity: 'Activity',
  contribution: 'Contribution',
  collector: 'Collector',
};

export function formatSeasonPillLabel(seasonLabel: string): string {
  const trimmed = seasonLabel.trim();
  if (!trimmed) return '';
  if (/^mùa\b/i.test(trimmed)) return trimmed;
  return `Mùa ${trimmed}`;
}

export function HallOfFamePanel({
  clubId,
  initialWall = 'all',
  trophies,
  legends,
  badges = [],
  rankLeaders = [],
  memoryPreviews = [],
  clubRecords = [],
  rankPass = null,
  challenges = [],
}: HallOfFamePanelProps) {
  const router = useRouter();
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [activeWall, setActiveWall] = useState<HallWallKey>(initialWall);
  const [selectedSeason, setSelectedSeason] = useState<string>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [selectedBranch, setSelectedBranch] = useState<RankBranch>(() => {
    if (rankLeaders.some((r) => r.branch === 'competitive')) return 'competitive';
    return rankLeaders[0]?.branch ?? 'competitive';
  });

  const seasons = useMemo(() => {
    const set = new Set<string>();
    for (const t of trophies) {
      if (t.season_label) set.add(t.season_label);
    }
    return ['all', ...Array.from(set).sort((a, b) => b.localeCompare(a, 'vi', { numeric: true }))];
  }, [trophies]);

  const filteredTrophies = useMemo(() => {
    if (selectedSeason === 'all') return trophies;
    return trophies.filter((t) => t.season_label === selectedSeason);
  }, [trophies, selectedSeason]);

  const groupedByTournament = useMemo(() => {
    const map = new Map<
      string,
      { tournament_name: string; season_label: string | null; items: TrophyItem[] }
    >();
    for (const t of filteredTrophies) {
      if (!map.has(t.tournament_id)) {
        map.set(t.tournament_id, {
          tournament_name: t.tournament_name,
          season_label: t.season_label,
          items: [],
        });
      }
      map.get(t.tournament_id)!.items.push(t);
    }
    return Array.from(map.entries());
  }, [filteredTrophies]);

  const showWall = (key: Exclude<HallWallKey, 'all'>) =>
    activeWall === 'all' || activeWall === key;

  const branchRankLeaders = useMemo(
    () =>
      rankLeaders
        .filter((r) => r.branch === selectedBranch)
        .sort((a, b) => b.total_xp - a.total_xp)
        .slice(0, 15),
    [rankLeaders, selectedBranch],
  );

  return (
    <div className="space-y-4">
      {/* 6 Walls Switcher */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {WALL_TABS.map((w) => (
          <button
            key={w.key}
            type="button"
            onClick={() => setActiveWall(w.key)}
            className={cn(
              'min-h-[38px] px-3 rounded-full text-xs font-semibold shrink-0 transition border',
              activeWall === w.key
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
            )}
          >
            {w.label}
          </button>
        ))}
      </div>

      {/* WALL 1: Champions (Tủ Cúp CLB) */}
      {showWall('champions') && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Champions Wall — Tủ Cúp CLB</h2>
                <p className="text-[11px] text-slate-500">100% đồng bộ từ kết quả giải đã chốt</p>
              </div>
            </div>

            {seasons.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {seasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSelectedSeason(s)}
                    className={cn(
                      'min-h-[36px] px-2.5 rounded-full text-xs font-semibold transition shrink-0',
                      selectedSeason === s
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                    )}
                  >
                    {s === 'all' ? 'Tất cả' : formatSeasonPillLabel(s)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {groupedByTournament.length === 0 ? (
            <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-5 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700">Chưa có cúp nào được ghi nhận</p>
              <p className="text-xs text-slate-500">
                Khi BTC chốt giải (trạng thái Hoàn thành), Cúp Vô địch & Podium sẽ tự động hiển thị tại đây.
              </p>
              <Link
                href={`/clubs/${clubId}/tournaments`}
                className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] text-white text-xs font-semibold"
              >
                Xem Giải đấu CLB
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {groupedByTournament.map(([tourId, group]) => (
                <div key={tourId} className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 truncate">
                      🏆 {group.tournament_name}
                    </h3>
                    {group.season_label && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#0F3D2E] shrink-0">
                        {group.season_label}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {group.items
                      .slice()
                      .sort((a, b) => a.placement - b.placement)
                      .map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-100 px-3 py-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-base shrink-0">
                              {item.placement === 1 ? '🥇' : item.placement === 2 ? '🥈' : '🥉'}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {item.team_name}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {item.category_name}
                              </p>
                            </div>
                          </div>
                          <span
                            className={cn(
                              'text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0',
                              item.placement === 1
                                ? 'bg-amber-100 text-amber-800'
                                : item.placement === 2
                                  ? 'bg-slate-200 text-slate-700'
                                  : 'bg-orange-100 text-orange-800',
                            )}
                          >
                            {item.placement === 1 ? 'Vô địch' : item.placement === 2 ? 'Á quân' : 'Hạng Ba'}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* WALL 2: Legends (Bảng vàng VĐV) */}
      {showWall('legends') && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Legends Wall — Bảng vàng VĐV</h2>
                <p className="text-[11px] text-slate-500">
                  Tổng hợp từ Tủ Cúp & Thống kê trận đấu xác nhận
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => startRefreshTransition(() => router.refresh())}
                disabled={isRefreshing}
                aria-label="Làm mới bảng vàng VĐV"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', isRefreshing && 'animate-spin')} />
                <span className="hidden sm:inline">Làm mới</span>
              </button>
              <Link
                href={`/clubs/${clubId}/stats`}
                className="text-xs font-semibold text-[#0F3D2E] min-h-[36px] inline-flex items-center px-1.5"
              >
                Xem BXH
              </Link>
            </div>
          </div>

          {legends.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              Chưa có dữ liệu thi đấu xác nhận cho VĐV trong CLB.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {legends.map((l, idx) => (
                <div key={l.player_id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        'w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0',
                        idx === 0
                          ? 'bg-amber-400 text-white'
                          : idx === 1
                            ? 'bg-slate-400 text-white'
                            : idx === 2
                              ? 'bg-orange-400 text-white'
                              : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{l.player_name}</p>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-0.5">
                          <Swords className="w-3 h-3 text-emerald-600" />
                          {l.matches_won}/{l.matches_played} trận ({l.win_rate}%)
                        </span>
                        {l.badge_count > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[#0F3D2E]">
                            <Award className="w-3 h-3" /> {l.badge_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-bold shrink-0">
                    {l.gold_count > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                        🥇{l.gold_count}
                      </span>
                    )}
                    {l.silver_count > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        🥈{l.silver_count}
                      </span>
                    )}
                    {l.bronze_count > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700">
                        🥉{l.bronze_count}
                      </span>
                    )}
                    {l.gold_count === 0 && l.silver_count === 0 && l.bronze_count === 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-400">
                        <Medal className="w-3.5 h-3.5" /> —
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* WALL 3: Rank Wall (PickGo Rank v1.0 — 4 Branches x 50 Levels) */}
      {showWall('rank') && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Rank Wall — PickGo Rank (50 Cấp)</h2>
              <p className="text-[11px] text-slate-500">
                4 nhánh độc lập (Rookie V → Legend I) • Tách biệt với PVNA / trình độ CLB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(Object.keys(RANK_BRANCH_LABELS) as RankBranch[]).map((branch) => (
              <button
                key={branch}
                type="button"
                onClick={() => setSelectedBranch(branch)}
                className={cn(
                  'min-h-[34px] px-3 rounded-full text-xs font-semibold shrink-0 transition',
                  selectedBranch === branch
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                )}
              >
                {RANK_BRANCH_LABELS[branch]}
              </button>
            ))}
          </div>

          {branchRankLeaders.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              Chưa có dữ liệu Rank XP ở nhánh {RANK_BRANCH_LABELS[selectedBranch]}. Tham gia trận đấu hoặc điểm danh sân để tích lũy XP!
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {branchRankLeaders.map((rl, idx) => {
                const info = resolveRankFromXp(rl.total_xp);
                return (
                  <div key={`${rl.profile_id}-${rl.branch}`} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{rl.display_name}</p>
                        <p className="text-[11px] text-slate-500">
                          Lv.{info.level} • {info.label}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-bold text-emerald-700 shrink-0">
                      {rl.total_xp} XP
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* WALL 4: Achievement Wall (6 Groups / 4 Rarities) */}
      {showWall('achievement') && badges.length > 0 && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Achievement Wall — Danh hiệu</h2>
              <p className="text-[11px] text-slate-500">
                6 nhóm thành tích • 4 cấp độ hiếm (Phổ thông → Huyền thoại)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedGroup('all')}
              className={cn(
                'min-h-[36px] px-3 rounded-full text-xs font-semibold shrink-0 transition',
                selectedGroup === 'all'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
              )}
            >
              Tất cả ({badges.length})
            </button>
            {(Object.keys(BADGE_GROUP_LABELS) as BadgeGroup[]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setSelectedGroup(g)}
                className={cn(
                  'min-h-[36px] px-3 rounded-full text-xs font-semibold shrink-0 transition',
                  selectedGroup === g
                    ? 'bg-[#0F3D2E] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                )}
              >
                {BADGE_GROUP_LABELS[g]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {badges
              .filter((b) => selectedGroup === 'all' || b.badge_group === selectedGroup)
              .map((b) => {
                const rarityMeta =
                  BADGE_RARITY_META[(b.rarity as BadgeRarity) || 'common'] ??
                  BADGE_RARITY_META.common;
                const groupLabel =
                  BADGE_GROUP_LABELS[(b.badge_group as BadgeGroup) || 'community'] ?? 'Cộng đồng';
                return (
                  <div
                    key={b.id}
                    className={cn(
                      'rounded-xl border p-3 flex items-start gap-3 transition',
                      rarityMeta.cardClass,
                    )}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-xl shrink-0 shadow-2xs">
                      {b.icon}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-xs font-bold text-slate-900 truncate">{b.name}</p>
                        <span
                          className={cn(
                            'text-[10px] font-semibold px-1.5 py-0.5 rounded-full border shrink-0',
                            rarityMeta.badgeClass,
                          )}
                        >
                          {rarityMeta.label}
                        </span>
                      </div>
                      {b.description && (
                        <p className="text-[11px] text-slate-600 line-clamp-2">{b.description}</p>
                      )}
                      <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                        <span>{groupLabel}</span>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          {b.is_mine && (
                            <span className="inline-flex items-center gap-0.5 text-emerald-600 mr-1">
                              <CheckCircle2 className="w-3 h-3" /> Đã đạt
                            </span>
                          )}
                          {b.unlocked_count} VĐV đạt
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* WALL 5: Memory Wall */}
      {showWall('memory') && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center shrink-0">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Memory Wall — Khoảnh khắc Vàng</h2>
                <p className="text-[11px] text-slate-500">Ảnh Podium & Highlight từ Bảo tàng Kỷ niệm</p>
              </div>
            </div>
            <Link
              href={`/clubs/${clubId}/memories`}
              className="text-xs font-semibold text-[#0F3D2E] min-h-[36px] inline-flex items-center"
            >
              Mở Bảo tàng
            </Link>
          </div>

          {memoryPreviews.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              Chưa có ảnh kỷ niệm nổi bật nào trong Bảo tàng CLB.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {memoryPreviews.map((m) => (
                <Link
                  key={m.id}
                  href={`/clubs/${clubId}/memories`}
                  className="aspect-square rounded-xl overflow-hidden bg-slate-100 border"
                >
                  {m.signedUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={m.signedUrl}
                      alt={m.caption || 'Kỷ niệm CLB'}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* WALL 6: Club Wall (Records & Honors) */}
      {showWall('club') && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Club Wall — Kỷ lục & Dấu ấn CLB</h2>
              <p className="text-[11px] text-slate-500">Các cột mốc lịch sử được CLB xác nhận</p>
            </div>
          </div>

          {clubRecords.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">
              Chưa có kỷ lục CLB nào được ghi nhận. Ban Tổ Chức có thể cập nhật từ các mùa giải.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {clubRecords.map((rec) => (
                <div key={rec.id} className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">{rec.title}</p>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">{rec.holder_name}</p>
                  <p className="text-xs font-semibold text-[#0F3D2E] mt-0.5">{rec.metric_value}</p>
                </div>
              ))}
            </div>
          )}

          {/* Rank Pass (30 cấp Free Track) & Thử thách CLB */}
          {rankPass && (
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">🎟️ {rankPass.seasonName}</span>
                <span className="font-bold text-[#0F3D2E]">
                  Cấp {computePassLevel(rankPass.passXp, rankPass.maxLevel).level}/{rankPass.maxLevel} • {rankPass.passXp} Pass XP
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#0F3D2E] to-[#165B43] transition-all"
                  style={{
                    width: `${computePassLevel(rankPass.passXp, rankPass.maxLevel).currentLevelXp}%`,
                  }}
                />
              </div>
              <p className="text-[10px] text-slate-500">
                Pass XP tách biệt tuyệt đối với Rank XP và PVNA/trình độ — chỉ mở khóa khung thẻ & danh hiệu thẩm mỹ miễn phí.
              </p>
            </div>
          )}

          {challenges.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
              <p className="text-xs font-bold text-slate-800">🎯 Thử thách CLB đang diễn ra</p>
              {challenges.map((ch) => (
                <div key={ch.id} className="rounded-xl bg-[#ECFDF5]/60 border border-[#0F3D2E]/15 p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">{ch.title}</p>
                    <p className="text-[11px] text-slate-500">
                      Tiến độ: {ch.current_value}/{ch.target_value}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#0F3D2E] text-white text-[10px] font-bold shrink-0">
                    +{ch.reward_pass_xp} Pass XP
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
