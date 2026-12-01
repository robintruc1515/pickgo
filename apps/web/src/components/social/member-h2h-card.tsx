'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Handshake, Swords } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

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
}: {
  targetUserId: string;
  targetName: string;
}) {
  const supabase = createClient();
  const [h2h, setH2H] = useState<H2HSummary | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showAllMatches, setShowAllMatches] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const { data } = await supabase.rpc('get_player_h2h_summary', {
        p_target_user_id: targetUserId,
      });
      if (mounted && data) {
        setH2H(data as unknown as H2HSummary);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [supabase, targetUserId]);

  if (!h2h) return null;

  const coopWinRate =
    h2h.coop_matches > 0 ? Math.round((h2h.coop_wins / h2h.coop_matches) * 100) : 0;
  const hasSharedHistory = h2h.h2h_matches > 0 || h2h.coop_matches > 0;

  const summaryPill = hasSharedHistory
    ? [
        h2h.h2h_matches > 0 ? `H2H ${h2h.my_wins}–${h2h.target_wins}` : null,
        h2h.coop_matches > 0 ? `Cùng cặp ${coopWinRate}%` : null,
      ]
        .filter(Boolean)
        .join(' • ')
    : 'Chưa có trận chung';

  const recentMatches = showAllMatches
    ? h2h.recent_h2h
    : h2h.recent_h2h.slice(0, 3);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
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
        <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-100">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Đối đầu trực tiếp
              </p>
              <p className="mt-1 text-lg font-extrabold text-[#0F172A]">
                {h2h.my_wins} – {h2h.target_wins}
              </p>
              <p className="text-xs text-slate-500">
                Bạn vs {targetName} ({h2h.h2h_matches} trận)
              </p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1">
                <Handshake className="h-3.5 w-3.5 text-[#165B43]" />
                Đồng đội ăn ý
              </p>
              <p className="mt-1 text-lg font-extrabold text-[#0F3D2E]">
                {h2h.coop_wins}/{h2h.coop_matches} trận
              </p>
              <p className="text-xs text-[#165B43]">
                Tỷ lệ thắng cùng cặp: {coopWinRate}%
              </p>
            </div>
          </div>

          {h2h.recent_h2h.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Các lần đối đầu gần nhất
              </p>
              {recentMatches.map((m) => {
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

              {h2h.recent_h2h.length > 3 && (
                <div className="flex items-center justify-between gap-2 pt-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAllMatches((v) => !v)}
                    className="min-h-[40px] rounded-xl px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] transition"
                  >
                    {showAllMatches
                      ? 'Ẩn bớt'
                      : `Xem thêm (${h2h.recent_h2h.length - 3} trận)`}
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
        </div>
      )}
    </div>
  );
}
