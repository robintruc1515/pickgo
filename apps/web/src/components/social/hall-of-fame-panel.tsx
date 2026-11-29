'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Trophy, Medal, Crown, Award, Swords, Sparkles, CheckCircle2, Flame } from 'lucide-react';
import { computeActivityLevel } from '@tournament-os/engine';
import { cn } from '@/lib/utils';
import {
  BADGE_GROUP_LABELS,
  BADGE_RARITY_META,
  type BadgeGroup,
  type BadgeRarity,
} from '@/lib/club-badges';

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

export interface ActivityPointLeaderRow {
  user_id: string;
  display_name: string;
  total_points: number;
  current_level: number;
}

interface HallOfFamePanelProps {
  clubId: string;
  trophies: TrophyItem[];
  legends: HallLegendRow[];
  badges?: ClubBadgeCatalogItem[];
  activityLeaders?: ActivityPointLeaderRow[];
}

export function HallOfFamePanel({
  clubId,
  trophies,
  legends,
  badges = [],
  activityLeaders = [],
}: HallOfFamePanelProps) {
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const seasons = useMemo(() => {
    const set = new Set<string>();
    for (const t of trophies) {
      if (t.season_label) set.add(t.season_label);
    }
    return ['all', ...Array.from(set).sort((a, b) => b.localeCompare(a))];
  }, [trophies]);

  const [selectedSeason, setSelectedSeason] = useState<string>('all');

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

  return (
    <div className="space-y-4">
      {/* 1. Tủ Cúp CLB */}
      <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Tủ Cúp CLB</h2>
              <p className="text-[11px] text-slate-500">
                100% đồng bộ từ kết quả giải đã chốt
              </p>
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
                      ? 'bg-[#0068FF] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                  )}
                >
                  {s === 'all' ? 'Tất cả' : `Mùa ${s}`}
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
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-[#0068FF] text-white text-xs font-semibold"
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
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#0068FF] shrink-0">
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

      {/* 2. Bảng vàng VĐV (Hall of Fame Legends) */}
      <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#0068FF] flex items-center justify-center shrink-0">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Bảng vàng VĐV</h2>
              <p className="text-[11px] text-slate-500">
                Tổng hợp từ Tủ Cúp & Thống kê trận đấu xác nhận
              </p>
            </div>
          </div>
          <Link
            href={`/clubs/${clubId}/stats`}
            className="text-xs font-semibold text-[#0068FF] min-h-[36px] inline-flex items-center"
          >
            Xem BXH đầy đủ
          </Link>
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
                        <span className="inline-flex items-center gap-0.5 text-[#0068FF]">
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

      {/* 3. Bộ sưu tập Danh hiệu (6 nhóm / 4 độ hiếm) */}
      {badges.length > 0 && (
        <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Bộ sưu tập Danh hiệu</h2>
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
                  ? 'bg-[#0068FF] text-white'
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
                    ? 'bg-[#0068FF] text-white'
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

      {/* 4. Bảng xếp hạng Điểm Hoạt động CLB (Độc lập với DUPR / skill_tier) */}
      <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">Năng lượng Cộng đồng CLB</h2>
            <p className="text-[11px] text-slate-500">
              Điểm từ điểm danh sân, chia sẻ kỷ niệm & bài viết — độc lập hoàn toàn với trình độ DUPR
            </p>
          </div>
        </div>

        {activityLeaders.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">
            Chưa có điểm hoạt động nào. Đăng bài, Story hoặc Điểm danh lịch sân để tích điểm ngay!
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {activityLeaders.map((al, idx) => {
              const lvl = computeActivityLevel(al.total_points);
              return (
                <div key={al.user_id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {al.display_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Lv.{lvl.level} • {lvl.title}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
                      {al.total_points} đ
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
