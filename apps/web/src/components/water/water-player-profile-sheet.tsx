'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Shield, Swords, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { formatWaterTimeLabel, type WaterH2HStatsPayload } from '@/lib/water/types';

export interface WaterPlayerProfileSheetProps {
  open: boolean;
  clubId: string;
  clubName: string;
  targetPlayerId: string | null;
  targetNameHint?: string;
  onClose: () => void;
}

export function WaterPlayerProfileSheet({
  open,
  clubId,
  clubName,
  targetPlayerId,
  targetNameHint = 'VĐV',
  onClose,
}: WaterPlayerProfileSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(false);
  const [payload, setPayload] = useState<WaterH2HStatsPayload | null>(null);

  useEffect(() => {
    if (!open || !targetPlayerId) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data } = await (supabase as any).rpc('get_water_h2h_and_player_stats', {
          p_target_user_id: null,
          p_target_player_id: targetPlayerId,
          p_club_id: clubId,
        });
        if (active && data) {
          setPayload(data as WaterH2HStatsPayload);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [open, targetPlayerId, clubId, supabase]);

  if (!open || !targetPlayerId) return null;

  const displayName = payload?.target_name || targetNameHint;
  const stats = payload?.stats ?? {
    played: 0,
    wins: 0,
    losses: 0,
    win_rate: 0,
    drinks_won: 0,
    drinks_treated: 0,
    ref_matches: 0,
  };
  const h2h = payload?.h2h;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ Kèo Nước của ${displayName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Nordic Pine Header */}
        <div className="flex shrink-0 items-center justify-between bg-gradient-to-r from-[#0F3D2E] to-[#165B43] p-4 text-white">
          <div className="flex min-w-0 items-center gap-3">
            <AvatarWithFrame src={payload?.target_avatar} name={displayName} size="md" />
            <div className="min-w-0">
              <h3 className="truncate text-base font-extrabold leading-tight">{displayName}</h3>
              <p className="mt-0.5 truncate text-xs text-emerald-100/90">
                Hồ sơ Kèo Nước • {clubName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 pb-[max(1.2rem,env(safe-area-inset-bottom))]">
          {/* Explicit Isolation Notice */}
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Shield className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
            <span>
              Dữ liệu tách riêng — <strong>không ảnh hưởng BXH Giải đấu &amp; PickGo Rating</strong>.
            </span>
          </div>

          {loading && !payload ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Đang tải sổ kèo nước...
            </div>
          ) : (
            <>
              {/* 4 Key Stats */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl border border-emerald-200/80 bg-[#ECFDF5]/60 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Trận đấu &amp; Tỷ lệ thắng</p>
                  <p className="mt-0.5 text-lg font-extrabold tabular-nums text-[#0F3D2E]">
                    {stats.played} trận • {stats.win_rate}%
                  </p>
                </div>
                <div className="rounded-2xl border border-[#C9A227]/40 bg-[#FEF3C7]/70 p-3">
                  <p className="text-[11px] font-semibold text-amber-900">🏆 Số ly đã săn</p>
                  <p className="mt-0.5 text-lg font-extrabold tabular-nums text-amber-950">
                    {stats.drinks_won} phần
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">🥤 Đã mời anh em</p>
                  <p className="mt-0.5 text-lg font-extrabold tabular-nums text-slate-800">
                    {stats.drinks_treated} phần
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">⚖️ Bắt Trọng tài</p>
                  <p className="mt-0.5 text-lg font-extrabold tabular-nums text-slate-800">
                    {stats.ref_matches} trận
                  </p>
                </div>
              </div>

              {/* H2H vs Viewer (if shared matches exist) */}
              {h2h && (h2h.h2h_matches > 0 || h2h.coop_matches > 0) && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/40 px-3.5 py-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#0F3D2E]">
                    <Swords className="h-4 w-4 text-[#C81E3A]" />
                    Với bạn:
                  </span>
                  <div className="flex items-center gap-2 font-bold">
                    {h2h.h2h_matches > 0 && (
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-800 shadow-2xs">
                        Đối đầu {h2h.my_wins}–{h2h.target_wins}
                      </span>
                    )}
                    {h2h.coop_matches > 0 && (
                      <span className="rounded-full bg-[#0F3D2E] px-2.5 py-0.5 text-white">
                        Cùng cặp {h2h.coop_wins}/{h2h.coop_matches}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Recent 5 Water Matches */}
              <div className="space-y-2">
                <p className="text-xs font-extrabold text-slate-700">
                  Kèo nước gần nhất
                </p>
                {payload?.recent_matches && payload.recent_matches.length > 0 ? (
                  <div className="space-y-2">
                    {payload.recent_matches.map((m) => {
                      const s0 = m.sets?.[0] ?? { score_a: 0, score_b: 0 };
                      const badge =
                        m.target_role === 'win'
                          ? { text: 'Thắng', cls: 'bg-[#ECFDF5] text-[#0F3D2E]' }
                          : m.target_role === 'loss'
                            ? { text: 'Mời nước', cls: 'bg-amber-100 text-amber-900' }
                            : { text: 'Trọng tài', cls: 'bg-slate-100 text-slate-700' };
                      return (
                        <div
                          key={m.match_id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-bold text-slate-800">
                              {m.team_a_names} vs {m.team_b_names}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {formatWaterTimeLabel(m.played_at)} • {m.drink_label}
                            </p>
                          </div>
                          <div className="shrink-0 space-y-1 text-right">
                            <p className="font-extrabold tabular-nums text-[#0F3D2E]">
                              {s0.score_a} – {s0.score_b}
                            </p>
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                            >
                              {badge.text}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="py-4 text-center text-xs text-slate-400">
                    Chưa có trận kèo nước nào hoàn tất.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
