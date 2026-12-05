'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  resolveOverlayPosition,
  resolveOverlayScale,
  type OverlayPosition,
} from '@/lib/livestream-embed';

export interface OverlaySetScore {
  game_number: number;
  set_number?: number;
  team1_score: number;
  team2_score: number;
  score_a?: number;
  score_b?: number;
}

export interface OverlayLiveCourtState {
  serving_side?: 'a' | 'b';
  serving_team?: 'a' | 'b';
  server_number?: 1 | 2 | number;
  callout_text?: string;
  call_text?: string;
}

export interface OverlayMatchData {
  match_id: string;
  status: string;
  round?: number | null;
  match_index?: number | null;
  round_label?: string | null;
  event_name?: string | null;
  team_a_name: string;
  team_b_name: string;
  team_a_players?: string[];
  team_b_players?: string[];
  sets?: OverlaySetScore[];
  live_court_state?: OverlayLiveCourtState | null;
  scoring_rules?: Record<string, unknown> | null;
  livestream_url?: string | null;
  livestream_platform?: string | null;
  updated_at?: string | null;
}

export interface OverlayStatePayload {
  found: boolean;
  court_id?: string | null;
  court_name?: string | null;
  match_id?: string | null;
  livestream_url?: string | null;
  livestream_platform?: string | null;
  tournament_id?: string | null;
  tournament_name?: string | null;
  tournament_slug?: string | null;
  tournament_logo_url?: string | null;
  club_name?: string | null;
  active_match: OverlayMatchData | null;
}

function getPositionClasses(pos: OverlayPosition): { wrapper: string; origin: string } {
  switch (pos) {
    case 'tl':
      return { wrapper: 'top-4 left-4 sm:top-6 sm:left-6', origin: 'top left' };
    case 'tr':
      return { wrapper: 'top-4 right-4 sm:top-6 sm:right-6', origin: 'top right' };
    case 'br':
      return { wrapper: 'bottom-4 right-4 sm:bottom-6 sm:right-6', origin: 'bottom right' };
    case 'bl':
    default:
      return { wrapper: 'bottom-4 left-4 sm:bottom-6 sm:left-6', origin: 'bottom left' };
  }
}

export function ScoreboardOverlayBug({
  mode,
  targetId,
  initialData,
  pos = 'bl',
  scale = 1,
}: {
  mode: 'court' | 'match';
  targetId: string;
  initialData: OverlayStatePayload | null;
  pos?: OverlayPosition;
  scale?: number;
}) {
  const supabase = useMemo(() => createClient(), []);
  const instanceIdRef = useRef<string>(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const [data, setData] = useState<OverlayStatePayload | null>(initialData);
  const [matchTransitionKey, setMatchTransitionKey] = useState<string>(
    initialData?.active_match?.match_id ?? 'idle',
  );
  const [isVisibleFade, setIsVisibleFade] = useState(true);

  useEffect(() => {
    setData(initialData);
  }, [initialData]);

  const refetchOverlayState = useCallback(async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const client = supabase as any;
      const rpcName =
        mode === 'court' ? 'get_court_overlay_state' : 'get_match_overlay_state';
      const rpcArgs =
        mode === 'court' ? { p_court_id: targetId } : { p_match_id: targetId };

      const { data: nextPayload, error } = await client.rpc(rpcName, rpcArgs);
      if (!error && nextPayload && typeof nextPayload === 'object') {
        const typed = nextPayload as OverlayStatePayload;
        setData(typed);
        const nextMatchKey = typed.active_match?.match_id ?? 'idle';
        setMatchTransitionKey((prevKey) => {
          if (prevKey !== nextMatchKey) {
            setIsVisibleFade(false);
            setTimeout(() => setIsVisibleFade(true), 40);
          }
          return nextMatchKey;
        });
      }
    } catch {
      // Non-fatal: keep last known scoreboard state visible on transient network blips
    }
  }, [supabase, mode, targetId]);

  useRealtimeResync(`overlay-resync-${mode}-${targetId}`, refetchOverlayState);

  useEffect(() => {
    let isActive = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const channelName = `overlay-live-${mode}-${targetId}-${instanceIdRef.current}`;

    const scheduleRefetch = () => {
      if (!isActive) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (isActive) {
          void refetchOverlayState();
        }
      }, 60);
    };

    const matchFilter =
      mode === 'court' ? `court_id=eq.${targetId}` : `id=eq.${targetId}`;

    let channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'matches',
          filter: matchFilter,
        },
        scheduleRefetch,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_scores',
        },
        scheduleRefetch,
      );

    if (mode === 'court') {
      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'courts',
          filter: `id=eq.${targetId}`,
        },
        scheduleRefetch,
      );
    }

    channel.subscribe();

    return () => {
      isActive = false;
      if (debounceTimer) clearTimeout(debounceTimer);
      void supabase.removeChannel(channel);
    };
  }, [supabase, mode, targetId, refetchOverlayState]);

  const clampedScale = resolveOverlayScale(scale);
  const positionStyles = getPositionClasses(resolveOverlayPosition(pos));

  if (!data || !data.found) {
    return (
      <div
        className={`fixed ${positionStyles.wrapper} z-50`}
        style={{
          transform: `scale(${clampedScale})`,
          transformOrigin: positionStyles.origin,
        }}
      >
        <div className="rounded-xl border-2 border-[#C9A227] bg-[#0F3D2E]/95 px-4 py-2 text-xs font-bold text-white shadow-2xl">
          🏓 PickGo Overlay • Không tìm thấy {mode === 'court' ? 'sân' : 'trận đấu'}
        </div>
      </div>
    );
  }

  const activeMatch = data.active_match;
  const resolvedLogoUrl = resolveMediaUrl(data.tournament_logo_url ?? null);
  const courtLabel = data.court_name?.trim() || 'Sân chính';
  const tournamentLabel = data.tournament_name?.trim() || 'PickGo Live';

  if (!activeMatch) {
    return (
      <div
        data-testid="overlay-idle-bar"
        className={`fixed ${positionStyles.wrapper} z-50 max-w-[calc(100vw-2rem)] transition-opacity duration-300 ${
          isVisibleFade ? 'opacity-100' : 'opacity-60'
        }`}
        style={{
          transform: `scale(${clampedScale})`,
          transformOrigin: positionStyles.origin,
        }}
      >
        <div className="inline-flex items-center gap-2.5 rounded-xl border-2 border-[#C9A227]/90 bg-[#0F3D2E]/92 px-3.5 py-2 text-xs font-bold text-white shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-sm">
          {resolvedLogoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={resolvedLogoUrl}
              alt={tournamentLabel}
              className="w-5 h-5 rounded-md object-cover border border-[#C9A227]/60 shrink-0"
            />
          ) : (
            <span className="text-sm leading-none shrink-0">🏓</span>
          )}
          <span className="truncate max-w-[420px]">
            {tournamentLabel} • <span className="text-[#FDE68A]">{courtLabel}</span> — Đang chờ trận tiếp theo
          </span>
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#C9A227] shrink-0">
            pickgo.live
          </span>
        </div>
      </div>
    );
  }

  const sets = Array.isArray(activeMatch.sets) ? activeMatch.sets : [];
  const previousSets = sets.length > 1 ? sets.slice(0, -1) : [];
  const currentSet: OverlaySetScore =
    sets.length > 0
      ? sets[sets.length - 1]
      : { game_number: 1, team1_score: 0, team2_score: 0, score_a: 0, score_b: 0 };

  const currentScoreA = currentSet.team1_score ?? currentSet.score_a ?? 0;
  const currentScoreB = currentSet.team2_score ?? currentSet.score_b ?? 0;

  const liveState = activeMatch.live_court_state ?? null;
  const servingSide = liveState?.serving_team ?? liveState?.serving_side ?? null;
  const serverNumber =
    liveState?.server_number === 1 || liveState?.server_number === 2
      ? liveState.server_number
      : null;

  const statusMeta =
    activeMatch.status === 'in_progress'
      ? { label: 'LIVE', dot: true, badgeClass: 'bg-[#C81E3A] text-white border-[#FCA5A5]/40' }
      : activeMatch.status === 'calling'
        ? { label: 'GỌI SÂN', dot: true, badgeClass: 'bg-amber-500 text-[#071D15] border-amber-300' }
        : activeMatch.status === 'completed' || activeMatch.status === 'walkover'
          ? { label: 'KẾT THÚC', dot: false, badgeClass: 'bg-slate-700 text-slate-100 border-slate-500' }
          : { label: 'CHUẨN BỊ', dot: false, badgeClass: 'bg-[#165B43] text-[#FDE68A] border-[#C9A227]/50' };

  return (
    <div
      key={matchTransitionKey}
      data-testid="overlay-scoreboard-bug"
      data-match-id={activeMatch.match_id}
      className={`fixed ${positionStyles.wrapper} z-50 transition-all duration-300 ${
        isVisibleFade ? 'opacity-100 translate-y-0' : 'opacity-40 translate-y-1'
      }`}
      style={{
        transform: `scale(${clampedScale})`,
        transformOrigin: positionStyles.origin,
      }}
    >
      <div className="w-[332px] sm:w-[376px] overflow-hidden rounded-2xl border-2 border-[#C9A227] bg-[#0F3D2E]/95 text-white shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-sm">
        {/* Top Broadcast Bar */}
        <div className="flex items-center justify-between gap-2 bg-[#071D15]/90 px-3 py-1.5 border-b border-[#C9A227]/45">
          <div className="flex items-center gap-1.5 min-w-0">
            {resolvedLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolvedLogoUrl}
                alt={tournamentLabel}
                className="w-4 h-4 rounded object-cover border border-[#C9A227]/50 shrink-0"
              />
            ) : (
              <Trophy className="w-3.5 h-3.5 text-[#C9A227] shrink-0" />
            )}
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#FDE68A] truncate">
              {courtLabel}
            </span>
            <span className="text-white/40 text-[10px]">•</span>
            <span className="text-[11px] font-semibold text-emerald-100/90 truncate">
              {activeMatch.round_label || activeMatch.event_name || tournamentLabel}
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tracking-wider uppercase shrink-0 ${statusMeta.badgeClass}`}
          >
            {statusMeta.dot && (
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
            )}
            <span>{statusMeta.label}</span>
          </span>
        </div>

        {/* Team Rows */}
        <div className="divide-y divide-white/10">
          {/* Team A */}
          <div
            data-testid="overlay-team-a-row"
            className={`flex items-center justify-between gap-2.5 px-3 py-2 transition-colors ${
              servingSide === 'a' ? 'bg-white/[0.06]' : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span
                data-serving={servingSide === 'a' ? 'true' : 'false'}
                className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all ${
                  servingSide === 'a'
                    ? 'bg-[#C9A227] shadow-[0_0_10px_#C9A227] scale-110'
                    : 'bg-white/15'
                }`}
              />
              <span className="text-[14px] sm:text-[15px] font-extrabold tracking-tight text-white truncate drop-shadow-xs">
                {activeMatch.team_a_name}
              </span>
              {servingSide === 'a' && serverNumber !== null && (
                <span className="shrink-0 rounded bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-black text-[#071D15] tabular-nums leading-none">
                  {serverNumber}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
              {previousSets.map((s) => (
                <span
                  key={`a-set-${s.game_number}`}
                  className="w-6 h-7 rounded-md bg-black/30 border border-white/10 flex items-center justify-center text-xs font-bold text-emerald-200/80"
                >
                  {s.team1_score ?? s.score_a ?? 0}
                </span>
              ))}
              <span
                data-testid="overlay-score-a"
                className="min-w-[38px] h-9 px-2 rounded-lg bg-[#165B43] border border-[#C9A227]/70 flex items-center justify-center text-[22px] font-black text-white shadow-inner"
              >
                {currentScoreA}
              </span>
            </div>
          </div>

          {/* Team B */}
          <div
            data-testid="overlay-team-b-row"
            className={`flex items-center justify-between gap-2.5 px-3 py-2 transition-colors ${
              servingSide === 'b' ? 'bg-white/[0.06]' : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span
                data-serving={servingSide === 'b' ? 'true' : 'false'}
                className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all ${
                  servingSide === 'b'
                    ? 'bg-[#C9A227] shadow-[0_0_10px_#C9A227] scale-110'
                    : 'bg-white/15'
                }`}
              />
              <span className="text-[14px] sm:text-[15px] font-extrabold tracking-tight text-white truncate drop-shadow-xs">
                {activeMatch.team_b_name}
              </span>
              {servingSide === 'b' && serverNumber !== null && (
                <span className="shrink-0 rounded bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-black text-[#071D15] tabular-nums leading-none">
                  {serverNumber}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
              {previousSets.map((s) => (
                <span
                  key={`b-set-${s.game_number}`}
                  className="w-6 h-7 rounded-md bg-black/30 border border-white/10 flex items-center justify-center text-xs font-bold text-amber-200/80"
                >
                  {s.team2_score ?? s.score_b ?? 0}
                </span>
              ))}
              <span
                data-testid="overlay-score-b"
                className="min-w-[38px] h-9 px-2 rounded-lg bg-[#071D15] border border-[#C9A227]/70 flex items-center justify-center text-[22px] font-black text-[#FACC15] shadow-inner"
              >
                {currentScoreB}
              </span>
            </div>
          </div>
        </div>

        {/* Subtle Footer Strip */}
        <div className="flex items-center justify-between gap-2 bg-black/25 px-3 py-1 text-[10px] font-semibold text-emerald-100/75">
          <span className="truncate">{tournamentLabel}</span>
          <span className="font-extrabold text-[#C9A227] shrink-0">pickgo.live</span>
        </div>
      </div>
    </div>
  );
}
