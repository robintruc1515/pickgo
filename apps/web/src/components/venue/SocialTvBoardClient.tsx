'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Clock, Tv } from 'lucide-react';
import {
  doesRatingFitCourt,
  formatCourtTierRangeVi,
  formatRatingBandLabel,
  formatRatingValue,
  SKILL_TIER_META,
  suggestAutoFillAllFreeCourts,
  type SkillTierNumber,
  type SocialCourtConfig,
  type SocialDivisionMode,
  type SocialMatchingMode,
  type SocialQueueEntry,
  type SocialRatingSystem,
  type SocialRecentMatch,
  type SocialRotationRule,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';

export interface PublicSocialBoardPayload {
  found: boolean;
  venue_feature_enabled?: boolean;
  club?: {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    location_label: string | null;
    is_venue_owner?: boolean;
  };
  session?: {
    id: string;
    club_id: string;
    title: string;
    session_date: string;
    start_time: string;
    end_time: string;
    max_players: number;
    member_fee: number;
    guest_fee: number;
    allow_public_dropin: boolean;
    public_slug: string;
    matching_mode: SocialMatchingMode;
    rotation_rule: SocialRotationRule;
    target_score: number;
    division_mode?: SocialDivisionMode;
    rating_system?: SocialRatingSystem;
    rating_tolerance?: number;
    rating_max_spread?: number;
    status: string;
  };
  payment_channel?: {
    channel_type: string;
    bank_name?: string | null;
    decoded_bank_bin?: string | null;
    decoded_account_no?: string | null;
    account_name?: string | null;
    qr_image_url?: string | null;
  } | null;
  courts?: SocialCourtConfig[];
  entries?: SocialQueueEntry[];
  matches?: SocialRecentMatch[];
  canteen_items?: Array<{
    id: string;
    name: string;
    category: 'drink' | 'electrolyte' | 'coffee_tea' | 'snack' | 'gear';
    price_vnd: number;
    unit_label: string;
    image_url?: string | null;
    is_available: boolean;
  }>;
  recent_orders?: Array<{
    id: string;
    entry_id: string | null;
    ordered_by_user_id: string | null;
    customer_name: string;
    delivery_location_label: string;
    total_amount_vnd: number;
    status: 'pending' | 'preparing' | 'delivering' | 'delivered' | 'cancelled';
    payment_status: 'unpaid' | 'paid' | 'waived';
    created_at: string;
    items: Array<{
      item_name_snapshot: string;
      unit_price_vnd: number;
      quantity: number;
      line_total_vnd: number;
    }>;
  }>;
}

export function SocialTvBoardClient({
  initialBoard,
  sessionId,
}: {
  initialBoard: PublicSocialBoardPayload;
  sessionId: string;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [board, setBoard] = useState<PublicSocialBoardPayload>(initialBoard);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any).rpc('get_public_social_session_board', {
      p_session_id: sessionId,
    });
    if (data?.found) {
      setBoard(data as PublicSocialBoardPayload);
    }
  }, [supabase, sessionId]);

  useRealtimeResync(`social-tv-${sessionId}`, refresh, [
    { event: '*', table: 'social_court_matches', filter: `session_id=eq.${sessionId}` },
    { event: '*', table: 'social_session_entries', filter: `session_id=eq.${sessionId}` },
    { event: '*', table: 'social_sessions', filter: `id=eq.${sessionId}` },
  ]);

  if (!board.found || !board.session || !board.club) {
    return (
      <div className="min-h-screen bg-[#0A2A1F] text-white flex items-center justify-center p-6">
        <p className="text-lg font-bold">Không tìm thấy bảng TV của ca Xé vé này.</p>
      </div>
    );
  }

  if (board.venue_feature_enabled === false) {
    return (
      <div className="min-h-screen bg-[#0A2A1F] text-white flex items-center justify-center p-6">
        <div className="max-w-md rounded-3xl border border-[#C9A227]/40 bg-[#0F3D2E] p-8 text-center space-y-3">
          <div className="text-4xl">🔒</div>
          <h1 className="text-xl font-extrabold text-[#FDE68A]">
            Bảng TV Xé vé Social tạm khóa
          </h1>
          <p className="text-sm text-emerald-100/90">
            Tính năng Cụm Sân &amp; Điều Hành Xé Vé chỉ dành cho CLB Trả phí (Pro). Vui lòng liên hệ
            Admin PickGo để kích hoạt hoặc gia hạn gói Pro cho <strong>{board.club.name}</strong>.
          </p>
        </div>
      </div>
    );
  }

  const courts = board.courts ?? [];
  const entries = board.entries ?? [];
  const matches = board.matches ?? [];
  const entryMap = new Map(entries.map((e) => [e.id, e]));
  const waitingEntries = entries.filter((e) => e.checkin_status === 'checked_in');
  const activeMatchByCourt = new Map<string, SocialRecentMatch>();
  for (const m of matches) {
    if (m.status === 'calling' || m.status === 'playing') {
      activeMatchByCourt.set(m.court_id, m);
    }
  }

  const isRatingMode = board.session.division_mode === 'rating_scale';
  const upNext = suggestAutoFillAllFreeCourts(
    courts,
    waitingEntries,
    matches,
    board.session.matching_mode,
    board.session.rotation_rule,
    nowMs,
    {
      divisionMode: board.session.division_mode ?? 'paddle_tier',
      ratingTolerance: Number(board.session.rating_tolerance ?? 0.15),
      ratingMaxSpread: Number(board.session.rating_max_spread ?? 0.6),
    },
  );

  const handleExitTv = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(board.club?.id ? `/clubs/${board.club.id}/courts` : '/clubs');
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#0A2A1F] text-white p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5">
      {/* Header */}
      <header className="flex items-center justify-between gap-4 border-b border-white/15 pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleExitTv}
            aria-label="Thoát chế độ TV"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/10 text-white hover:bg-white/20 transition"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="w-12 h-12 rounded-2xl bg-[#C9A227] text-[#0F172A] flex items-center justify-center shrink-0">
            <Tv className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wider text-[#FDE68A]">
              {board.club.name} • LIVE SOCIAL BOARD
            </p>
            <h1 className="text-xl sm:text-2xl font-extrabold truncate">
              {board.session.title}
            </h1>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-sm font-bold text-emerald-200 tabular-nums">
            {waitingEntries.length} VĐV đang chờ
          </div>
          <div className="text-xs text-emerald-100/70">
            {board.session.start_time.slice(0, 5)} – {board.session.end_time.slice(0, 5)}
          </div>
        </div>
      </header>

      {/* 2 Columns: Active Courts | Up Next & Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Active Courts */}
        <section className="lg:col-span-7 space-y-3">
          <h2 className="text-base font-extrabold text-[#FDE68A] uppercase tracking-wide">
            🏓 Các sân đang đấu
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {courts.map((court) => {
              const match = activeMatchByCourt.get(court.id);
              const elapsedMin = match
                ? Math.max(0, Math.floor((nowMs - Date.parse(match.started_at)) / 60_000))
                : 0;
              return (
                <div
                  key={court.id}
                  className="rounded-3xl bg-[#0F3D2E] border-2 border-[#C9A227]/40 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-lg font-extrabold">{court.name}</span>
                    <span className="px-2.5 py-1 rounded-full bg-white/15 text-[11px] font-bold text-[#FDE68A] tabular-nums">
                      {isRatingMode
                        ? `🎯 ${formatRatingBandLabel(court.min_rating, court.max_rating, court.rating_band_label)}`
                        : formatCourtTierRangeVi(
                            court.min_skill_tier,
                            court.max_skill_tier,
                            court.override_label,
                          )}
                    </span>
                  </div>

                  {match ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-black/20 rounded-2xl p-3">
                        <div className="space-y-1.5">
                          {match.team_a_entry_ids.map((eid) => {
                            const p = entryMap.get(eid);
                            return (
                              <div key={eid} className="text-sm font-extrabold truncate">
                                {isRatingMode ? (
                                  <span className="mr-1 rounded bg-[#C9A227]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#FDE68A] tabular-nums">
                                    {formatRatingValue(p?.rating_value)}
                                  </span>
                                ) : (
                                  <span>{SKILL_TIER_META[p?.skill_tier ?? 2].emoji} </span>
                                )}
                                {p?.display_name ?? 'VĐV'}
                              </div>
                            );
                          })}
                        </div>
                        <div className="text-center">
                          <div className="text-xs font-extrabold text-[#C9A227]">VS</div>
                          <div className="text-[11px] text-emerald-200 tabular-nums inline-flex items-center gap-0.5">
                            <Clock className="w-3 h-3" /> {elapsedMin}p
                          </div>
                        </div>
                        <div className="space-y-1.5 text-right">
                          {match.team_b_entry_ids.map((eid) => {
                            const p = entryMap.get(eid);
                            return (
                              <div key={eid} className="text-sm font-extrabold truncate">
                                {p?.display_name ?? 'VĐV'}{' '}
                                {isRatingMode ? (
                                  <span className="ml-1 rounded bg-[#C9A227]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#FDE68A] tabular-nums">
                                    {formatRatingValue(p?.rating_value)}
                                  </span>
                                ) : (
                                  SKILL_TIER_META[p?.skill_tier ?? 2].emoji
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-black/15 p-4 text-center text-sm text-emerald-100/70">
                      {court.status === 'maintenance' ? 'Đang bảo trì' : 'Sân trống — chuẩn bị gọi lượt'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Up Next & Queue by 4 Tiers */}
        <section className="lg:col-span-5 space-y-4">
          <div className="rounded-3xl bg-[#165B43]/60 border border-white/15 p-4 space-y-2.5">
            <h2 className="text-base font-extrabold text-[#FDE68A] uppercase tracking-wide">
              📣 Lượt sắp gọi (Up Next)
            </h2>
            {upNext.length === 0 ? (
              <p className="text-sm text-emerald-100/75">Đang chờ đủ VĐV hoặc sân trống...</p>
            ) : (
              upNext.map((s) => {
                const court = courts.find((c) => c.id === s.courtId);
                return (
                  <div key={s.courtId} className="rounded-2xl bg-black/25 p-3 space-y-1">
                    <div className="text-xs font-extrabold text-[#C9A227]">
                      {court?.name ?? 'Sân'}
                    </div>
                    <div className="text-sm font-bold">
                      {s.teamA.map((p) => p.display_name).join(' & ')}{' '}
                      <span className="text-[#C9A227]">vs</span>{' '}
                      {s.teamB.map((p) => p.display_name).join(' & ')}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="rounded-3xl bg-[#0F3D2E] border border-white/15 p-4 space-y-3">
            <h2 className="text-base font-extrabold text-white">
              {isRatingMode ? 'Hàng chờ theo Khung Điểm' : 'Hàng chờ theo Bậc Vợt'}
            </h2>
            {isRatingMode ? (
              (() => {
                const seen = new Set<string>();
                const bands: Array<{ label: string; min: number | null; max: number | null }> = [];
                for (const c of courts) {
                  const lbl = formatRatingBandLabel(c.min_rating, c.max_rating, c.rating_band_label);
                  if (seen.has(lbl)) continue;
                  seen.add(lbl);
                  bands.push({ label: lbl, min: c.min_rating ?? null, max: c.max_rating ?? null });
                }
                const unrated = waitingEntries.filter((e) => e.rating_value == null);
                return (
                  <>
                    {bands.map((b) => {
                      const list = waitingEntries.filter((e) =>
                        b.min == null && b.max == null
                          ? true
                          : doesRatingFitCourt(e.rating_value, b.min, b.max, 0),
                      );
                      if (list.length === 0) return null;
                      return (
                        <div key={b.label} className="space-y-1">
                          <div className="text-xs font-extrabold text-[#FDE68A] tabular-nums">
                            🎯 {b.label} ({list.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {list.map((e) => (
                              <span
                                key={e.id}
                                className="px-2.5 py-1 rounded-full bg-white/10 text-xs font-semibold tabular-nums"
                              >
                                {e.display_name} ({formatRatingValue(e.rating_value)} • {e.games_played}t)
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {unrated.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-xs font-extrabold text-emerald-200">
                          Chưa có điểm ({unrated.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {unrated.map((e) => (
                            <span
                              key={e.id}
                              className="px-2.5 py-1 rounded-full bg-white/10 text-xs font-semibold tabular-nums"
                            >
                              {e.display_name} ({e.games_played}t)
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()
            ) : (
              ([1, 2, 3, 4] as SkillTierNumber[]).map((t) => {
                const tm = SKILL_TIER_META[t];
                const list = waitingEntries.filter((e) => e.skill_tier === t);
                if (list.length === 0) return null;
                return (
                  <div key={t} className="space-y-1">
                    <div className="text-xs font-extrabold text-[#FDE68A]">
                      {tm.emoji} {tm.name} ({list.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.map((e) => (
                        <span
                          key={e.id}
                          className="px-2.5 py-1 rounded-full bg-white/10 text-xs font-semibold tabular-nums"
                        >
                          {e.display_name} ({e.games_played}t)
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
