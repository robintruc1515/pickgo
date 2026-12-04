'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, CupSoda, Handshake, Swords, Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { WaterH2HStatsPayload } from '@/lib/water/types';

interface H2HRecentMatch {
  match_id: string;
  tournament_name: string | null;
  completed_at: string | null;
  i_won?: boolean;
  won_by_me?: boolean;
}

interface H2HSummary {
  h2h_matches: number;
  my_wins: number;
  target_wins: number;
  coop_matches: number;
  coop_wins: number;
  recent_h2h: H2HRecentMatch[];
}

export function MemberH2HCard({
  targetUserId,
  targetName,
  expandSignal = 0,
}: {
  targetUserId: string;
  targetName: string;
  expandSignal?: number;
}) {
  const supabase = createClient();
  const [h2h, setH2H] = useState<H2HSummary | null>(null);
  const [waterStats, setWaterStats] = useState<WaterH2HStatsPayload | null>(null);
  const [mode, setMode] = useState<'tournament' | 'water'>('tournament');
  const [isExpanded, setIsExpanded] = useState(false);
  const [showAllMatches, setShowAllMatches] = useState(false);

  useEffect(() => {
    if (expandSignal > 0) {
      setIsExpanded(true);
    }
  }, [expandSignal]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const [tourneyRes, waterRes] = await Promise.all([
        supabase.rpc('get_player_h2h_summary', {
          p_target_user_id: targetUserId,
        }),
        (supabase as unknown as {
          rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
        }).rpc('get_water_h2h_and_player_stats', {
          p_target_user_id: targetUserId,
          p_target_player_id: null,
          p_club_id: null,
        }),
      ]);
      if (!mounted) return;
      if (tourneyRes.data) {
        setH2H(tourneyRes.data as unknown as H2HSummary);
      }
      if (waterRes.data) {
        setWaterStats(waterRes.data as unknown as WaterH2HStatsPayload);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [supabase, targetUserId]);

  if (!h2h && !waterStats) return null;

  const tH2h: H2HSummary = h2h ?? {
    h2h_matches: 0,
    my_wins: 0,
    target_wins: 0,
    coop_matches: 0,
    coop_wins: 0,
    recent_h2h: [],
  };

  const coopWinRate =
    tH2h.coop_matches > 0 ? Math.round((tH2h.coop_wins / tH2h.coop_matches) * 100) : 0;
  const hasTourneyHistory = tH2h.h2h_matches > 0 || tH2h.coop_matches > 0;

  const wH2h = waterStats?.h2h ?? {
    h2h_matches: 0,
    my_wins: 0,
    target_wins: 0,
    coop_matches: 0,
    coop_wins: 0,
    recent_h2h: [],
  };
  const waterCoopWinRate =
    wH2h.coop_matches > 0 ? Math.round((wH2h.coop_wins / wH2h.coop_matches) * 100) : 0;
  const hasWaterHistory = wH2h.h2h_matches > 0 || wH2h.coop_matches > 0;

  const summaryPill =
    mode === 'water' || (!hasTourneyHistory && hasWaterHistory)
      ? hasWaterHistory
        ? [
            wH2h.h2h_matches > 0 ? `Kèo nước ${wH2h.my_wins}–${wH2h.target_wins}` : null,
            wH2h.coop_matches > 0 ? `Cùng cặp ${waterCoopWinRate}%` : null,
          ]
            .filter(Boolean)
            .join(' • ')
        : 'Chưa có kèo nước chung'
      : hasTourneyHistory
        ? [
            tH2h.h2h_matches > 0 ? `H2H ${tH2h.my_wins}–${tH2h.target_wins}` : null,
            tH2h.coop_matches > 0 ? `Cùng cặp ${coopWinRate}%` : null,
          ]
            .filter(Boolean)
            .join(' • ')
        : 'Chưa có trận chung';

  const recentTourneyMatches = showAllMatches
    ? tH2h.recent_h2h
    : tH2h.recent_h2h.slice(0, 3);
  const recentWaterMatches = showAllMatches
    ? wH2h.recent_h2h
    : wH2h.recent_h2h.slice(0, 3);

  return (
    <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        aria-expanded={isExpanded}
        className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-50/70 transition"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0F172A]">
            <Swords className="h-4 w-4 shrink-0 text-[#C81E3A]" />
            <span>Đối đầu &amp; Đồng đội</span>
          </span>
          <span className="inline-flex items-center rounded-full border border-[#C9A227]/40 bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E] truncate">
            {summaryPill}
          </span>
        </div>

        <span className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-1 text-xs font-bold text-[#0F3D2E]">
          <span>{isExpanded ? 'Thu gọn' : 'Mở rộng'}</span>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4 shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" />
          )}
        </span>
      </button>

      {isExpanded && (
        <div className="px-4 pb-4 pt-2.5 space-y-3 border-t border-slate-100">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
            <button
              type="button"
              onClick={() => {
                setMode('tournament');
                setShowAllMatches(false);
              }}
              className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                mode === 'tournament'
                  ? 'bg-white text-[#0F3D2E] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Trophy className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>Giải đấu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('water');
                setShowAllMatches(false);
              }}
              className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                mode === 'water'
                  ? 'bg-white text-[#0F3D2E] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CupSoda className="h-3.5 w-3.5 text-amber-600" />
              <span>Kèo nước</span>
            </button>
          </div>

          {mode === 'tournament' ? (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Đối đầu trực tiếp
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-[#0F172A]">
                    {tH2h.my_wins} – {tH2h.target_wins}
                  </p>
                  <p className="text-xs text-slate-500">
                    Bạn vs {targetName} ({tH2h.h2h_matches} trận)
                  </p>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1">
                    <Handshake className="h-3.5 w-3.5 text-[#165B43]" />
                    Đồng đội ăn ý
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-[#0F3D2E]">
                    {tH2h.coop_wins}/{tH2h.coop_matches} trận
                  </p>
                  <p className="text-xs text-[#165B43]">
                    Tỷ lệ thắng cùng cặp: {coopWinRate}%
                  </p>
                </div>
              </div>

              {tH2h.recent_h2h.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Các lần đối đầu gần nhất
                  </p>
                  {recentTourneyMatches.map((m) => {
                    const iWon = Boolean(m.i_won ?? m.won_by_me);
                    return (
                      <div
                        key={m.match_id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs"
                      >
                        <span className="truncate text-slate-700 font-medium">
                          {m.tournament_name || 'Giải đấu PickGo'}
                        </span>
                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            iWon
                              ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
                              : 'bg-rose-50 text-[#C81E3A] border-rose-200'
                          }`}
                        >
                          {iWon ? 'Bạn thắng' : `${targetName} thắng`}
                        </span>
                      </div>
                    );
                  })}

                  {tH2h.recent_h2h.length > 3 && (
                    <div className="flex items-center justify-between gap-2 pt-1.5">
                      <button
                        type="button"
                        onClick={() => setShowAllMatches((v) => !v)}
                        className="min-h-[40px] rounded-xl px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] transition"
                      >
                        {showAllMatches
                          ? 'Ẩn bớt'
                          : `Xem thêm (${tH2h.recent_h2h.length - 3} trận)`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsExpanded(false)}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 transition"
                      >
                        <span>Thu gọn khối</span>
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900/80">
                    Đối đầu Kèo Nước
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-[#0F172A]">
                    {wH2h.my_wins} – {wH2h.target_wins}
                  </p>
                  <p className="text-xs text-slate-600">
                    Bạn vs {targetName} ({wH2h.h2h_matches} kèo)
                  </p>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1">
                    <Handshake className="h-3.5 w-3.5 text-[#165B43]" />
                    Cùng cặp Kèo Nước
                  </p>
                  <p className="mt-1 text-lg font-extrabold text-[#0F3D2E]">
                    {wH2h.coop_wins}/{wH2h.coop_matches} kèo
                  </p>
                  <p className="text-xs text-[#165B43]">
                    Tỷ lệ thắng cùng cặp: {waterCoopWinRate}%
                  </p>
                </div>
              </div>

              {waterStats && (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-center">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Số kèo giao lưu
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-[#0F172A]">
                      {waterStats.stats.played}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Được mời nước
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-[#0F3D2E]">
                      {waterStats.stats.drinks_won} phần
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Đã mời lại
                    </p>
                    <p className="mt-0.5 text-sm font-extrabold text-amber-700">
                      {waterStats.stats.drinks_treated} kèo
                    </p>
                  </div>
                </div>
              )}

              {wH2h.recent_h2h.length > 0 ? (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Kèo nước đối đầu gần nhất
                  </p>
                  {recentWaterMatches.map((m) => {
                    const lastSet = m.sets?.[m.sets.length - 1];
                    const scoreStr = lastSet ? `${lastSet.score_a}-${lastSet.score_b}` : '';
                    return (
                      <div
                        key={m.match_id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-slate-700 font-medium">
                            {m.court_label || 'Kèo nước giao lưu'}
                            {scoreStr ? ` • ${scoreStr}` : ''}
                          </p>
                          {m.drink_label && (
                            <p className="truncate text-[11px] text-slate-500">
                              {m.drink_label}
                            </p>
                          )}
                        </div>
                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            m.i_won
                              ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
                              : 'bg-rose-50 text-[#C81E3A] border-rose-200'
                          }`}
                        >
                          {m.i_won ? 'Bạn thắng' : `${targetName} thắng`}
                        </span>
                      </div>
                    );
                  })}

                  {wH2h.recent_h2h.length > 3 && (
                    <div className="flex items-center justify-between gap-2 pt-1.5">
                      <button
                        type="button"
                        onClick={() => setShowAllMatches((v) => !v)}
                        className="min-h-[40px] rounded-xl px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] transition"
                      >
                        {showAllMatches
                          ? 'Ẩn bớt'
                          : `Xem thêm (${wH2h.recent_h2h.length - 3} kèo)`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsExpanded(false)}
                        className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 transition"
                      >
                        <span>Thu gọn khối</span>
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-center text-xs text-slate-500">
                  Bạn và {targetName} chưa có trận Kèo Nước đối đầu trực tiếp nào.
                </p>
              )}

              <p className="text-[11px] text-slate-500 italic">
                Dữ liệu Kèo Nước tách riêng — không ảnh hưởng BXH Giải đấu &amp; PickGo Rating.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
