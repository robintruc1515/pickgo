'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  determineWaterMatchWinner,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type WaterMatchFormat,
  type WaterScoringRules,
  type WaterSetScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { LandscapeRefereeCourt } from '@/components/court/landscape-referee-court';

export interface TournamentRefereeMatchInput {
  id: string;
  category_id?: string | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  team1_name: string;
  team2_name: string;
  team1_players?: PickleballCourtPlayer[];
  team2_players?: PickleballCourtPlayer[];
  court_name?: string;
  version?: number;
  scoring_rules?: Record<string, unknown> | null;
  live_court_state?: Partial<PickleballLiveStateJson> | null;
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

  const storageKey = match ? `pickgo_live_ref_${match.id}` : '';

  useEffect(() => {
    if (!open || !match) return;
    versionRef.current = match.version ?? 1;
    setErrorMsg(null);
    setLocalRulesOverride(null);
  }, [open, match?.id, match?.version]);

  const flushOfflineSnapshot = useCallback(async () => {
    if (!match || !storageKey || typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return;
    try {
      const snap = JSON.parse(raw) as OfflineSnapshot;
      const { data, error } = await supabase.rpc('sync_match_live_score', {
        p_match_id: match.id,
        p_sets: snap.sets as unknown as never,
        p_live_court_state: snap.liveState as unknown as never,
        p_expected_version: versionRef.current,
        p_referee_token: refereeToken ?? undefined,
        p_referee_pin: refereePin ?? undefined,
      });
      if (!error && data && typeof (data as { new_version?: number }).new_version === 'number') {
        versionRef.current = (data as { new_version: number }).new_version;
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

  const teamAPlayers = buildPlayersFromNames(
    match.team1_id ?? 't1',
    match.team1_name,
    match.team1_players,
  );
  const teamBPlayers = buildPlayersFromNames(
    match.team2_id ?? 't2',
    match.team2_name,
    match.team2_players,
  );
  const format: WaterMatchFormat =
    teamAPlayers.length >= 2 || teamBPlayers.length >= 2 ? 'doubles' : 'singles';

  const courtRules = mapCategoryRulesToCourtRules(localRulesOverride ?? match.scoring_rules);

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
      const { data, error } = await supabase.rpc('sync_match_live_score', {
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

      if (data && typeof (data as { new_version?: number }).new_version === 'number') {
        versionRef.current = (data as { new_version: number }).new_version;
      }
      if (typeof window !== 'undefined' && storageKey) {
        window.localStorage.removeItem(storageKey);
      }
      setOfflinePendingCount(0);
    };

    persistQueueRef.current = persistQueueRef.current.then(runTask, runTask);
    return persistQueueRef.current;
  };

  const handleFinalize = async ({
    sets,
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
      if (!winnerSide || !match.team1_id || !match.team2_id) {
        setErrorMsg('Chưa phân định được đội thắng hợp lệ để chốt trận.');
        return;
      }

      const winnerId = winnerSide === 'a' ? match.team1_id : match.team2_id;
      const winnerName = winnerSide === 'a' ? match.team1_name : match.team2_name;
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

  return (
    <LandscapeRefereeCourt
      open={open}
      matchKey={`${match.id}-${match.version ?? 1}`}
      matchTitle={match.court_name || `V${match.round} • Trận #${match.match_index + 1}`}
      format={format}
      scoringRules={courtRules}
      sets={initialSets}
      initialLiveState={match.live_court_state}
      teamA={teamAPlayers}
      teamB={teamBPlayers}
      refereeName={refereeName}
      finalizeLabel="✓ Chốt & Xác nhận trận"
      allowRuleEdit={Boolean(canEditRules && match.category_id)}
      onApplyRules={canEditRules && match.category_id ? handleApplyRules : undefined}
      saving={saving}
      isOffline={isOffline}
      offlinePendingCount={offlinePendingCount}
      errorMsg={errorMsg}
      onPersist={handlePersist}
      onFinalize={handleFinalize}
      onClose={onClose}
    />
  );
}
