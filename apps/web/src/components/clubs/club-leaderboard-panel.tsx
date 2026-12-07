'use client';

import { useCallback, useEffect, useState } from 'react';
import { Award, Loader2, RefreshCw, Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';
import { UserProfileLink } from '@/components/UserProfileLink';
import { GhostPlayerSheet, type GhostPlayerSummary } from '@/components/social/ghost-player-sheet';

interface LeaderboardEntry {
  id: string;
  user_id: string | null;
  display_name: string;
  rank_position: number;
  club_points: number;
  attendance_count: number;
  matches_played: number;
  matches_won: number;
}

interface ClubLeaderboardPanelProps {
  clubId: string;
  isStaff: boolean;
}

type PeriodType = 'all_time' | 'monthly' | 'season';

const PERIODS: Array<{ key: PeriodType; label: string }> = [
  { key: 'all_time', label: 'Toàn thời gian' },
  { key: 'monthly', label: 'Tháng này' },
  { key: 'season', label: 'Theo mùa' },
];

export function ClubLeaderboardPanel({ clubId, isStaff }: ClubLeaderboardPanelProps) {
  const supabase = createClient();
  const [period, setPeriod] = useState<PeriodType>('all_time');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [avatarByUserId, setAvatarByUserId] = useState<Record<string, string | null>>({});
  const [frameByUserId, setFrameByUserId] = useState<Map<string, AvatarFrameInfo>>(() => new Map());
  const [periodLabel, setPeriodLabel] = useState<string>('Toàn thời gian');
  const [loading, setLoading] = useState(true);
  const [rebuilding, setRebuilding] = useState(false);
  const [ghostPlayer, setGhostPlayer] = useState<GhostPlayerSummary | null>(null);

  const loadLeaderboard = useCallback(async (p: PeriodType) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/clubs/${clubId}/leaderboard?period=${p}`);
      if (res.ok) {
        const json = (await res.json()) as {
          period?: { label?: string } | null;
          entries?: LeaderboardEntry[];
        };
        const list = json.entries ?? [];
        setPeriodLabel(json.period?.label ?? PERIODS.find((x) => x.key === p)?.label ?? p);
        setEntries(list);
        const userIds = Array.from(
          new Set(list.map((e) => e.user_id).filter((id): id is string => Boolean(id))),
        );
        if (userIds.length > 0) {
          const [{ data: profs }, frames] = await Promise.all([
            supabase.from('profiles').select('id, avatar_url').in('id', userIds),
            fetchActiveFramesByUserIds(supabase, userIds),
          ]);
          const nextAvatars: Record<string, string | null> = {};
          for (const pr of profs ?? []) {
            nextAvatars[pr.id] = pr.avatar_url ?? null;
          }
          setAvatarByUserId(nextAvatars);
          setFrameByUserId(frames);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [clubId]);

  useEffect(() => {
    void loadLeaderboard(period);
  }, [period, loadLeaderboard]);

  const handleRebuild = async () => {
    setRebuilding(true);
    await supabase.rpc('rebuild_club_leaderboard', {
      p_club_id: clubId,
      p_period_type: period,
    });
    await loadLeaderboard(period);
    setRebuilding(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPeriod(p.key)}
              className={cn(
                'rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors',
                period === p.key
                  ? 'bg-[#0F3D2E] text-white'
                  : 'border border-[#E5E7EB] bg-white text-[#475569] hover:border-[#0F3D2E]/30',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        {isStaff && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rebuilding}
            onClick={handleRebuild}
            className="rounded-xl border-[#E5E7EB] text-xs font-bold text-[#0F3D2E]"
          >
            {rebuilding ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            Đồng bộ BXH ({periodLabel})
          </Button>
        )}
      </div>

      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-[#64748B]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F3D2E]" />
            Đang tải bảng xếp hạng CLB...
          </div>
        ) : entries.length === 0 ? (
          <div className="py-8 text-center">
            <Trophy className="mx-auto mb-2 h-8 w-8 text-[#C9A227]" />
            <p className="text-sm font-bold text-[#0F172A]">Chưa có dữ liệu BXH riêng của CLB</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Điểm danh buổi tập hoặc hoàn thành trận đấu thuộc CLB để tích lũy điểm BXH CLB.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {entries.map((entry) => {
              const inner = (
                <div className="flex items-center justify-between gap-3 py-3 w-full text-left">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black',
                        entry.rank_position === 1
                          ? 'bg-[#FEF3C7] text-[#92400E]'
                          : entry.rank_position === 2
                            ? 'bg-slate-200 text-slate-700'
                            : entry.rank_position === 3
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      #{entry.rank_position}
                    </div>
                    <div className="p-0.5 overflow-visible shrink-0">
                      <AvatarWithFrame
                        src={entry.user_id ? avatarByUserId[entry.user_id] : null}
                        name={entry.display_name}
                        size="sm"
                        frame={entry.user_id ? (frameByUserId.get(entry.user_id) ?? null) : null}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#0F172A] hover:underline">{entry.display_name}</p>
                      <p className="text-[11px] text-[#64748B]">
                        {entry.attendance_count} buổi • {entry.matches_won}/{entry.matches_played} trận thắng
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-extrabold text-[#0F3D2E]">
                    <Award className="h-3.5 w-3.5 text-[#C9A227]" />
                    {entry.club_points} đ
                  </div>
                </div>
              );

              return entry.user_id ? (
                <UserProfileLink key={entry.id} userId={entry.user_id} className="block">
                  {inner}
                </UserProfileLink>
              ) : (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() =>
                    setGhostPlayer({
                      name: entry.display_name,
                      matchesPlayed: entry.matches_played,
                      matchesWon: entry.matches_won,
                      clubPoints: entry.club_points,
                    })
                  }
                  className="block w-full cursor-pointer hover:bg-slate-50/70"
                >
                  {inner}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <GhostPlayerSheet player={ghostPlayer} onClose={() => setGhostPlayer(null)} />
    </div>
  );
}
