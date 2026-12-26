'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  determineWaterMatchWinner,
  type ClubBattleRelayCode,
  type ClubBattleTurnRule,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type WaterMatchFormat,
  type WaterScoringRules,
  type WaterSetScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { enqueueDraftScoreUpdate } from '@/lib/offline-queue';
import { parseLineupSegments } from '@/lib/tournaments/team-lineup-helpers';

const LandscapeRefereeCourt = dynamic(
  () =>
    import('@/components/court/landscape-referee-court').then(
      (m) => m.LandscapeRefereeCourt,
    ),
  { ssr: false },
);

const TeamLineupPickerSheet = dynamic(
  () =>
    import('@/components/tournaments/team-lineup-picker-sheet').then(
      (mod) => mod.TeamLineupPickerSheet,
    ),
  { ssr: false },
);

export interface TournamentRefereeMatchInput {
  id: string;
  sub_match_id?: string | null;
  sub_code?: string | null;
  sub_label?: string | null;
  category_id?: string | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  team1_name: string;
  team2_name: string;
  team1_players?: PickleballCourtPlayer[];
  team2_players?: PickleballCourtPlayer[];
  squad_roster_a?: Array<PickleballCourtPlayer & { gender?: string | null }>;
  squad_roster_b?: Array<PickleballCourtPlayer & { gender?: string | null }>;
  dreambreaker_order_a?: PickleballCourtPlayer[];
  dreambreaker_order_b?: PickleballCourtPlayer[];
  dreambreaker_rotate_every?: number;
  dreambreaker_switch_ends_at?: number;
  team_battle_relay?: {
    enabled: boolean;
    turnRule?: ClubBattleTurnRule;
    targetScore?: number;
    pointsPerTurn?: number;
    rotation?: ClubBattleRelayCode[];
  } | null;
  court_name?: string;
  allow_null_teams?: boolean;
  version?: number;
  scoring_rules?: Record<string, unknown> | null;
  live_court_state?: Partial<PickleballLiveStateJson> | null;
  lineup_metadata?: Record<string, unknown> | null;
  status?: string | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

interface TournamentLandscapeRefereeModalProps {
  open: boolean;
  match: TournamentRefereeMatchInput | null;
  refereeToken?: string | null;
  refereePin?: string | null;
  refereeName?: string | null;
  canEditRules?: boolean;
  onClose: () => void;
  onUpdated?: () => void | Promise<void>;
  onRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
  onFinalized?: (result: { matchId: string; summaryText: string; winnerName: string }) => void;
}

interface OfflineSnapshot {
  sets: WaterSetScore[];
  liveState: PickleballLiveStateJson;
  updatedAt: number;
}

function buildPlayersFromNames(
  teamId: string,
  teamName: string,
  provided?: PickleballCourtPlayer[],
): PickleballCourtPlayer[] {
  if (provided && provided.length >= 2) return provided;
  const parts = teamName
    .split(/\s*(?:\s[-–—/&+]\s|[-–—/&+])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return parts.map((name, idx) => ({
      id: provided?.[idx]?.id ?? `${teamId}-p${idx + 1}`,
      name,
      avatarUrl: provided?.[idx]?.avatarUrl ?? null,
    }));
  }
  if (provided && provided.length === 1) return provided;
  return [{ id: `${teamId}-p1`, name: teamName || 'VĐV' }];
}

function mapCategoryRulesToCourtRules(
  raw?: Record<string, unknown> | null,
): Partial<WaterScoringRules> {
  if (!raw) return {};
  const isRally =
    raw.scoring_mode === 'rally' ||
    raw.scoring_type === 'rally' ||
    raw.rally_scoring === true ||
    raw.rallyScoring === true;

  const target =
    typeof raw.pointsToWin === 'number'
      ? raw.pointsToWin
      : typeof raw.points_to_win === 'number'
        ? raw.points_to_win
        : typeof raw.target_score === 'number'
          ? raw.target_score
          : 11;

  const bestOfRaw =
    typeof raw.gamesPerMatch === 'number'
      ? raw.gamesPerMatch
      : typeof raw.games_per_match === 'number'
        ? raw.games_per_match
        : typeof raw.best_of_sets === 'number'
          ? raw.best_of_sets
          : 1;

  const bestOfSets: 1 | 3 = bestOfRaw >= 3 ? 3 : 1;
  const winByTwo =
    typeof raw.mustWinByTwo === 'boolean'
      ? raw.mustWinByTwo
      : typeof raw.win_by_two === 'boolean'
        ? raw.win_by_two
        : false;

  const capScore =
    typeof raw.maxPoints === 'number'
      ? raw.maxPoints
      : typeof raw.cap_score === 'number'
        ? raw.cap_score
        : null;

  return {
    scoring_mode: isRally ? 'rally' : 'side_out',
    rally_scoring: isRally,
    best_of_sets: bestOfSets,
    target_score: target,
    win_by_two: winByTwo,
    cap_score: winByTwo ? capScore : null,
  };
}

export function TournamentLandscapeRefereeModal({
  open,
  match,
  refereeToken = null,
  refereePin = null,
  refereeName = null,
  canEditRules = false,
  onClose,
  onUpdated,
  onRulesUpdated,
  onFinalized,
}: TournamentLandscapeRefereeModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const versionRef = useRef<number>(match?.version ?? 1);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localRulesOverride, setLocalRulesOverride] = useState<Record<string, unknown> | null>(
    null,
  );
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [offlinePendingCount, setOfflinePendingCount] = useState(0);
  const [lineupSheetState, setLineupSheetState] = useState<{
    open: boolean;
    segmentOrder: number | null;
  }>({ open: false, segmentOrder: null });

  const storageKey = match
    ? `pickgo_live_ref_${match.sub_match_id ?? match.id}`
    : '';

  useEffect(() => {
    if (!open || !match) return;
    versionRef.current = match.version ?? 1;
    setErrorMsg(null);
    setLocalRulesOverride(null);
  }, [open, match?.id, match?.sub_match_id, match?.version]);

  const flushOfflineSnapshot = useCallback(async () => {
    if (!match || !storageKey || typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return;
    try {
      const snap = JSON.parse(raw) as OfflineSnapshot;
      const rpcRes = match.sub_match_id
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (supabase as any).rpc('sync_team_sub_match_live_score', {
            p_sub_match_id: match.sub_match_id,
            p_score_a: snap.sets[0]?.score_a ?? 0,
            p_score_b: snap.sets[0]?.score_b ?? 0,
            p_live_state: snap.liveState,
            p_expected_version: versionRef.current,
            p_referee_token: refereeToken ?? null,
            p_referee_pin: refereePin ?? null,
          })
        : await supabase.rpc('sync_match_live_score', {
            p_match_id: match.id,
            p_sets: snap.sets as unknown as never,
            p_live_court_state: snap.liveState as unknown as never,
            p_expected_version: versionRef.current,
            p_referee_token: refereeToken ?? undefined,
            p_referee_pin: refereePin ?? undefined,
          });
      const nextVer =
        (rpcRes.data as { new_version?: number; version?: number } | null)?.new_version ??
        (rpcRes.data as { new_version?: number; version?: number } | null)?.version;
      if (!rpcRes.error && typeof nextVer === 'number') {
        versionRef.current = nextVer;
        window.localStorage.removeItem(storageKey);
        setOfflinePendingCount(0);
        setErrorMsg(null);
        await onUpdated?.();
      }
    } catch {
      // Keep queued in localStorage for next online retry
    }
  }, [match, storageKey, supabase, refereeToken, refereePin, onUpdated]);

  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      void flushOfflineSnapshot();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushOfflineSnapshot]);

  if (!open || !match) return null;

  const isClubRelay75 =
    match.sub_code === 'TEAM_BATTLE_75' || Boolean(match.team_battle_relay?.enabled);
  const isMlbDreambreaker =
    match.sub_code === 'DREAMBREAKER' &&
    Boolean(match.dreambreaker_order_a?.length && match.dreambreaker_order_b?.length);

  const teamAPlayers = isMlbDreambreaker
    ? match.dreambreaker_order_a!.slice(0, 1)
    : buildPlayersFromNames(match.team1_id ?? 't1', match.team1_name, match.team1_players);
  const teamBPlayers = isMlbDreambreaker
    ? match.dreambreaker_order_b!.slice(0, 1)
    : buildPlayersFromNames(match.team2_id ?? 't2', match.team2_name, match.team2_players);
  const format: WaterMatchFormat = isMlbDreambreaker
    ? 'singles'
    : isClubRelay75
      ? 'doubles'
      : teamAPlayers.length >= 2 || teamBPlayers.length >= 2
        ? 'doubles'
        : 'singles';

  const courtRules: Partial<WaterScoringRules> = isClubRelay75
    ? {
        scoring_mode: 'rally',
        rally_scoring: true,
        best_of_sets: 1,
        target_score: match.team_battle_relay?.targetScore ?? 75,
        win_by_two: false,
        cap_score: null,
      }
    : isMlbDreambreaker
    ? {
        scoring_mode: 'rally',
        rally_scoring: true,
        best_of_sets: 1,
        target_score:
          typeof match.scoring_rules?.pointsToWin === 'number'
            ? match.scoring_rules.pointsToWin
            : 21,
        win_by_two:
          typeof match.scoring_rules?.mustWinByTwo === 'boolean'
            ? match.scoring_rules.mustWinByTwo
            : true,
        cap_score:
          typeof match.scoring_rules?.maxPoints === 'number'
            ? match.scoring_rules.maxPoints
            : null,
      }
    : mapCategoryRulesToCourtRules(localRulesOverride ?? match.scoring_rules);

  const handleApplyRules = async (nextRules: WaterScoringRules) => {
    if (!match.category_id) {
      throw new Error('Không xác định được nội dung để cập nhật luật.');
    }
    const { data, error } = await supabase.rpc('update_event_scoring_rules', {
      p_event_id: match.category_id,
      p_scoring_rules: {
        rally_scoring: nextRules.rally_scoring,
        target_score: nextRules.target_score,
        win_by_two: nextRules.win_by_two,
        best_of_sets: nextRules.best_of_sets,
        cap_score: nextRules.cap_score,
      },
    });
    if (error) {
      const msg =
        error.message.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY') ||
        error.message.includes('row-level security')
          ? 'Chỉ Trưởng BTC, Điều phối viên hoặc Quản trị CLB mới có quyền cài đặt luật.'
          : error.message;
      setErrorMsg(msg);
      throw new Error(msg);
    }

    const returnedRules =
      (data as { scoring_rules?: Record<string, unknown> } | null)?.scoring_rules ??
      (nextRules as unknown as Record<string, unknown>);
    setLocalRulesOverride(returnedRules);
    onRulesUpdated?.(match.category_id, returnedRules);
    await onUpdated?.();
  };
  const initialSets: WaterSetScore[] =
    match.scores.length > 0
      ? match.scores.map((s) => ({
          set_number: s.game_number,
          score_a: s.team1_score,
          score_b: s.team2_score,
        }))
      : [{ set_number: 1, score_a: 0, score_b: 0 }];

  const handlePersist = ({
    sets,
    liveState,
  }: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => {
    if (typeof window !== 'undefined' && storageKey) {
      const snap: OfflineSnapshot = { sets, liveState, updatedAt: Date.now() };
      window.localStorage.setItem(storageKey, JSON.stringify(snap));
    }

    const runTask = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
        setOfflinePendingCount((c) => c + 1);
        return;
      }

      setErrorMsg(null);
      const { data, error } = match.sub_match_id
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (supabase as any).rpc('sync_team_sub_match_live_score', {
            p_sub_match_id: match.sub_match_id,
            p_score_a: sets[0]?.score_a ?? 0,
            p_score_b: sets[0]?.score_b ?? 0,
            p_live_state: liveState,
            p_expected_version: versionRef.current,
            p_referee_token: refereeToken ?? null,
            p_referee_pin: refereePin ?? null,
          })
        : await supabase.rpc('sync_match_live_score', {
            p_match_id: match.id,
            p_sets: sets as unknown as never,
            p_live_court_state: liveState as unknown as never,
            p_expected_version: versionRef.current,
            p_referee_token: refereeToken ?? undefined,
            p_referee_pin: refereePin ?? undefined,
          });

      if (error) {
        if (error.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Điểm vừa được cập nhật trên thiết bị khác — đã tải lại phiên bản mới nhất.');
          await onUpdated?.();
        } else if (error.message?.includes('FORBIDDEN')) {
          setErrorMsg('Không có quyền cập nhật trận đấu ở sân này.');
        } else {
          // Network or transient error -> keep in localStorage queue
          setOfflinePendingCount((c) => c + 1);
          setErrorMsg(error.message || 'Tạm lưu ngoại tuyến, sẽ tự đồng bộ khi có mạng.');
        }
        return;
      }

      const nextVer =
        (data as { new_version?: number; version?: number } | null)?.new_version ??
        (data as { new_version?: number; version?: number } | null)?.version;
      if (typeof nextVer === 'number') {
        versionRef.current = nextVer;
      }
      if (typeof window !== 'undefined' && storageKey) {
        window.localStorage.removeItem(storageKey);
      }
      setOfflinePendingCount(0);
    };

    persistQueueRef.current = persistQueueRef.current.then(runTask, runTask);
    return persistQueueRef.current;
  };

  const handleSubstitutePlayer = async ({
    side,
    playerOutId,
    playerIn,
    note,
  }: {
    side: 'a' | 'b';
    playerOutId: string;
    playerIn: PickleballCourtPlayer;
    note: string;
  }) => {
    if (!match.sub_match_id) return;
    await persistQueueRef.current;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('referee_or_btc_substitute_player', {
      p_sub_match_id: match.sub_match_id,
      p_side: side,
      p_player_out_id: playerOutId,
      p_player_in_id: playerIn.id,
      p_segment_order: null,
      p_referee_token: refereeToken ?? null,
      p_referee_pin: refereePin ?? null,
      p_note: note || null,
    });
    if (error) {
      throw new Error(error.message);
    }
    const nextVer = (data as { new_version?: number } | null)?.new_version;
    if (typeof nextVer === 'number') {
      versionRef.current = nextVer;
    }
    await onUpdated?.();
  };

  const handleFinalize = async ({
    sets,
    liveState,
    scoringRules,
  }: {
    sets: WaterSetScore[];
    liveState: PickleballLiveStateJson;
    scoringRules: WaterScoringRules;
  }) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      await persistQueueRef.current;

      const winnerSide = determineWaterMatchWinner(sets, scoringRules.best_of_sets);
      if (!winnerSide || (!match.allow_null_teams && (!match.team1_id || !match.team2_id))) {
        setErrorMsg('Chưa phân định được đội thắng hợp lệ để chốt trận.');
        return;
      }

      const winnerId =
        winnerSide === 'a'
          ? (match.team1_id ?? undefined)
          : (match.team2_id ?? undefined);
      const winnerName = winnerSide === 'a' ? match.team1_name : match.team2_name;

      if (match.sub_match_id) {
        const sA = sets[0]?.score_a ?? 0;
        const sB = sets[0]?.score_b ?? 0;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: subData, error: subErr } = await (supabase as any).rpc(
          'submit_team_sub_match_score',
          {
            p_sub_match_id: match.sub_match_id,
            p_score_a: sA,
            p_score_b: sB,
            p_expected_version: versionRef.current,
            p_live_state: liveState,
            p_is_walkover: false,
            p_reason: null,
            p_referee_token: refereeToken ?? null,
            p_referee_pin: refereePin ?? null,
          },
        );
        if (subErr) {
          setErrorMsg(
            subErr.message.includes('VERSION_CONFLICT')
              ? 'Trận con vừa được cập nhật nơi khác. Đang tải lại...'
              : subErr.message.includes('INVALID_SUB_MATCH_SCORE:')
                ? subErr.message.split('INVALID_SUB_MATCH_SCORE:')[1] || subErr.message
                : subErr.message || 'Không thể chốt trận con.',
          );
          if (subErr.message.includes('VERSION_CONFLICT')) {
            await onUpdated?.();
          }
          return;
        }
        const subRes = (subData ?? {}) as {
          team_score_a?: number;
          team_score_b?: number;
          final_battle_spawned?: boolean;
          parent_completed?: boolean;
          resolution_note?: string | null;
        };
        if (typeof window !== 'undefined' && storageKey) {
          window.localStorage.removeItem(storageKey);
        }
        setOfflinePendingCount(0);
        await onUpdated?.();

        const label = match.sub_label || 'Trận con';
        const summaryText = subRes.final_battle_spawned
          ? `Đã chốt ${label} (${sA}–${sB}) • Hòa 2–2 & HS 0 — Đã mở trận FINAL BATTLE!`
          : subRes.parent_completed
            ? `Đã chốt ${label} (${sA}–${sB}) • Chung cuộc đội: ${subRes.team_score_a ?? 0}–${subRes.team_score_b ?? 0}`
            : `Đã chốt ${label} (${sA}–${sB}) • Tổng điểm đội hiện tại: ${subRes.team_score_a ?? 0}–${subRes.team_score_b ?? 0}`;
        onFinalized?.({
          matchId: match.sub_match_id,
          summaryText,
          winnerName,
        });
        return;
      }

      const rpcScores = sets.map((s) => ({
        game_number: s.set_number,
        team1_score: s.score_a,
        team2_score: s.score_b,
      }));

      const { error } = await supabase.rpc('submit_match_score', {
        p_idempotency_key: `land-ref-${match.id}-${Date.now()}`,
        p_match_id: match.id,
        p_scores: rpcScores,
        p_winner_id: winnerId,
        p_status: 'completed',
        p_expected_version: versionRef.current,
        p_referee_token: refereeToken ?? undefined,
        p_referee_pin: refereePin ?? undefined,
        p_reason: undefined,
      });

      if (error) {
        setErrorMsg(
          error.message.includes('VERSION_CONFLICT')
            ? 'Trận đấu vừa được cập nhật nơi khác. Vui lòng thử lại.'
            : error.message || 'Không thể chốt trận đấu.',
        );
        return;
      }

      if (typeof window !== 'undefined' && storageKey) {
        window.localStorage.removeItem(storageKey);
      }
      setOfflinePendingCount(0);
      await onUpdated?.();

      const summaryText = sets.map((s) => `${s.score_a}-${s.score_b}`).join(' · ');
      onFinalized?.({ matchId: match.id, summaryText, winnerName });
    } finally {
      setSaving(false);
    }
  };

  const titlePrefix = match.sub_label ? `${match.sub_label} • ` : '';
  const rosterLookup = new Map<string, PickleballCourtPlayer>();
  for (const p of [...(match.squad_roster_a ?? []), ...(match.squad_roster_b ?? [])]) {
    rosterLookup.set(p.id, p);
  }
  const relaySegments = isClubRelay75
    ? parseLineupSegments(match.lineup_metadata).map((s) => ({
        segment_order: s.segment_order,
        label: s.label,
        milestone_start: s.milestone_start,
        milestone_end: s.milestone_end,
        team_a_players: s.team_a_player_ids.map(
          (id) => rosterLookup.get(id) ?? { id, name: 'VĐV' },
        ),
        team_b_players: s.team_b_player_ids.map(
          (id) => rosterLookup.get(id) ?? { id, name: 'VĐV' },
        ),
      }))
    : undefined;

  return (
    <>
    <LandscapeRefereeCourt
      open={open}
      matchKey={match.sub_match_id ?? match.id}
      matchTitle={`${titlePrefix}${match.court_name || `V${match.round} • Trận #${match.match_index + 1}`}`}
      format={format}
      scoringRules={courtRules}
      sets={initialSets}
      initialLiveState={match.live_court_state}
      teamA={teamAPlayers}
      teamB={teamBPlayers}
      squadRosterA={match.squad_roster_a}
      squadRosterB={match.squad_roster_b}
      dreambreakerConfig={
        isMlbDreambreaker
          ? {
              enabled: true,
              orderA: match.dreambreaker_order_a!,
              orderB: match.dreambreaker_order_b!,
              rotateEveryPoints: match.dreambreaker_rotate_every ?? 4,
              switchEndsAt: match.dreambreaker_switch_ends_at ?? 11,
            }
          : null
      }
      teamBattleRelayConfig={
        isClubRelay75
          ? {
              enabled: true,
              turnRule: match.team_battle_relay?.turnRule ?? 'fixed_milestone',
              targetScore: match.team_battle_relay?.targetScore ?? 75,
              pointsPerTurn: match.team_battle_relay?.pointsPerTurn ?? 5,
              rotation: match.team_battle_relay?.rotation,
              segments: relaySegments,
            }
          : null
      }
      refereeName={refereeName}
      finalizeLabel={match.sub_match_id ? '✓ Chốt điểm trận con' : '✓ Chốt & Xác nhận trận'}
      allowRuleEdit={Boolean(canEditRules && match.category_id && !match.sub_match_id)}
      onApplyRules={
        canEditRules && match.category_id && !match.sub_match_id ? handleApplyRules : undefined
      }
      onOpenLineup={
        match.sub_match_id && match.status !== 'cancelled'
          ? (segOrder) =>
              setLineupSheetState({ open: true, segmentOrder: segOrder ?? null })
          : undefined
      }
      onSubstitutePlayer={match.sub_match_id ? handleSubstitutePlayer : undefined}
      saving={saving}
      isOffline={isOffline}
      offlinePendingCount={offlinePendingCount}
      errorMsg={errorMsg}
      onPersist={handlePersist}
      onFinalize={handleFinalize}
      onSaveDraftAndExit={async ({ sets: draftSets }) => {
        setSaving(true);
        setErrorMsg(null);
        try {
          const sA = draftSets[0]?.score_a ?? 0;
          const sB = draftSets[0]?.score_b ?? 0;
          const targetType: 'team_sub_match' | 'match' = match.sub_match_id
            ? 'team_sub_match'
            : 'match';
          const targetId = match.sub_match_id ?? match.id;
          const mappedSets = draftSets.map((s) => ({
            game_number: s.set_number,
            team1_score: s.score_a,
            team2_score: s.score_b,
          }));

          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            await enqueueDraftScoreUpdate({
              targetType,
              targetId,
              scoreA: sA,
              scoreB: sB,
              scores: mappedSets,
              note: 'Lưu nháp từ bảng bấm Live',
              refereeToken: refereeToken ?? null,
              refereePin: refereePin ?? null,
            });
            setIsOffline(true);
            setOfflinePendingCount((c) => c + 1);
            onClose();
            return;
          }

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error: draftErr } = await (supabase as any).rpc('referee_save_draft_score', {
            p_target_type: targetType,
            p_target_id: targetId,
            p_score_a: sA,
            p_score_b: sB,
            p_draft_sets: targetType === 'match' ? mappedSets : null,
            p_note: 'Lưu nháp từ bảng bấm Live',
            p_token: refereeToken ?? null,
            p_pin: refereePin ?? null,
          });

          if (draftErr) {
            setErrorMsg(draftErr.message || 'Không thể lưu điểm nháp.');
            return;
          }

          await onUpdated?.();
          onClose();
        } finally {
          setSaving(false);
        }
      }}
      onClose={onClose}
    />
    {lineupSheetState.open && match.sub_match_id && (
      <TeamLineupPickerSheet
        open={lineupSheetState.open}
        subMatchId={match.sub_match_id}
        refereeToken={refereeToken ?? null}
        refereePin={refereePin ?? null}
        initialSegmentOrder={lineupSheetState.segmentOrder}
        onClose={() => setLineupSheetState({ open: false, segmentOrder: null })}
        onSaved={async (res) => {
          if (typeof res.newVersion === 'number') {
            versionRef.current = res.newVersion;
          }
          await onUpdated?.();
        }}
      />
    )}
    </>
  );
}
