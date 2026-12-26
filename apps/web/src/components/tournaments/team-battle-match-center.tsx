'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Flame,
  Loader2,
  Megaphone,
  RefreshCw,
  Swords,
  Timer,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  computeKoGame4PointDiffHint,
  evaluateTeamMatchResult,
  parseMlbMlpConfig,
  parseTeamBattleConfig,
  type MlbMlpConfig,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type TeamBattleSubMatchInput,
} from '@tournament-os/engine';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  MlbLineupSheet,
  type MlbSideLineupSnapshot,
} from '@/components/tournaments/mlb-lineup-sheet';
import {
  TournamentLandscapeRefereeModal,
  type TournamentRefereeMatchInput,
} from '@/components/tournaments/tournament-landscape-referee-modal';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import { CourtReassignSheet } from '@/components/tournaments/court-reassign-sheet';
import type { DynamicCourtItem } from '@/lib/tournaments/dynamic-courts';
import {
  formatVietnamHHMM,
  groupTeamBattleSubMatchesByFrames,
  resolveSubMatchPointWeight,
} from '@/lib/tournaments/team-battle-frames';
import {
  detectLineupMode,
  getDreambreakerOrderIds,
  isSubMatchLineupIncomplete,
  parseLineupSegments,
} from '@/lib/tournaments/team-lineup-helpers';

const TeamLineupPickerSheet = dynamic(
  () =>
    import('@/components/tournaments/team-lineup-picker-sheet').then(
      (mod) => mod.TeamLineupPickerSheet,
    ),
  { ssr: false },
);

export interface TeamBattleRosterPerson {
  player_id: string | null;
  profile_id: string | null;
  name: string;
  gender: string | null;
  role?: string | null;
  avatar_url?: string | null;
}

export interface TeamBattleParentMatchCardItem {
  id: string;
  category_id: string;
  group_id: string | null;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  status: string;
  resolution_note?: string | null;
  lineup_state?: Record<string, unknown> | null;
  standings_points_a?: number | null;
  standings_points_b?: number | null;
  resolved_by_dreambreaker?: boolean;
  bracket_meta?: Record<string, unknown> | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

export interface TeamBattleMatchCenterProps {
  tournamentId: string;
  tournamentSlug?: string | null;
  eventId: string;
  isAdmin: boolean;
  currentUserId?: string | null;
  myTeamIds?: Set<string>;
  onlyMyTeam?: boolean;
  onOnlyMyTeamChange?: (value: boolean) => void;
  scoringRules?: Record<string, unknown> | null;
  teamBattleConfig?: unknown;
  lateForfeitMinutes?: number;
  courts: DynamicCourtItem[];
  groups: Array<{ id: string; name: string }>;
  teams: Array<{
    id: string;
    name: string;
    dress_code_note?: string | null;
    members?: TeamBattleRosterPerson[];
  }>;
  parentMatches: TeamBattleParentMatchCardItem[];
  initialSubMatches?: TeamBattleSubMatchRow[];
  onRefreshParent?: () => void;
}

function formatCountdown(remainingSec: number): string {
  const clamped = Math.max(0, remainingSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TeamBattleMatchCenter({
  tournamentId,
  tournamentSlug = null,
  eventId,
  isAdmin,
  currentUserId = null,
  myTeamIds,
  onlyMyTeam,
  onOnlyMyTeamChange,
  scoringRules = null,
  teamBattleConfig = null,
  lateForfeitMinutes = 5,
  courts,
  groups,
  teams,
  parentMatches,
  initialSubMatches,
  onRefreshParent,
}: TeamBattleMatchCenterProps) {
  const supabase = useMemo(() => createClient(), []);
  const mlbConfig: MlbMlpConfig | null = useMemo(
    () => parseMlbMlpConfig(teamBattleConfig),
    [teamBattleConfig],
  );
  const isMlb = Boolean(mlbConfig);
  const parsedTeamBattleConfig = useMemo(
    () => parseTeamBattleConfig(teamBattleConfig),
    [teamBattleConfig],
  );
  const koDreambreakerEnabled = parsedTeamBattleConfig?.ko_dreambreaker_enabled ?? true;
  const koEarlyKnockoutAt = parsedTeamBattleConfig?.ko_early_knockout_at ?? 3;
  const koTiebreakMode = parsedTeamBattleConfig?.ko_tiebreak_mode;
  const koTargetScore =
    scoringRules && typeof scoringRules.pointsToWin === 'number'
      ? scoringRules.pointsToWin
      : 11;
  const [subMatches, setSubMatches] = useState<TeamBattleSubMatchRow[]>(initialSubMatches ?? []);
  const [loadingSubs, setLoadingSubs] = useState(!initialSubMatches);
  const [stageFilter, setStageFilter] = useState<'all' | 'group' | 'knockout'>('all');
  const [courtFilterId, setCourtFilterId] = useState<'all' | string>('all');
  const [internalOnlyMyTeam, setInternalOnlyMyTeam] = useState(Boolean(onlyMyTeam));
  const effectiveOnlyMyTeam = onlyMyTeam ?? internalOnlyMyTeam;
  const setEffectiveOnlyMyTeam = (next: boolean) => {
    setInternalOnlyMyTeam(next);
    onOnlyMyTeamChange?.(next);
  };
  const userToggledViewRef = useRef(false);
  const [viewMode, setViewMode] = useState<'frames' | 'parents'>(() =>
    (initialSubMatches ?? []).some((sm) => Boolean(sm.schedule_slot_code && sm.scheduled_at))
      ? 'frames'
      : 'parents',
  );
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Pro MLB Lineup Sheet & Team Roster Sheet
  const [mlbSheetTarget, setMlbSheetTarget] = useState<{
    parent: TeamBattleParentMatchCardItem;
    mode: 'full' | 'dreambreaker_only';
    initialSide?: 'a' | 'b';
  } | null>(null);
  const [rosterSheetTeamId, setRosterSheetTeamId] = useState<string | null>(null);

  // Quick score inline modal/drawer state
  const [quickEditSub, setQuickEditSub] = useState<TeamBattleSubMatchRow | null>(null);
  const [quickA, setQuickA] = useState<string>('11');
  const [quickB, setQuickB] = useState<string>('8');
  const [quickWalkoverSide, setQuickWalkoverSide] = useState<null | 'a' | 'b'>(null);
  const [quickReason, setQuickReason] = useState<string>('');
  const [quickSaving, setQuickSaving] = useState(false);

  // Lineup picker modal state
  const [lineupModal, setLineupModal] = useState<{
    sub: TeamBattleSubMatchRow;
    side: 'a' | 'b';
    teamId: string;
    teamName: string;
    pickedIds: string[];
  } | null>(null);
  const [lineupSaving, setLineupSaving] = useState(false);

  // Landscape Referee Console modal state
  const [refereeTarget, setRefereeTarget] = useState<TournamentRefereeMatchInput | null>(null);
  const [lineupSheetSubId, setLineupSheetSubId] = useState<string | null>(null);
  const [reassignSub, setReassignSub] = useState<{
    sub: TeamBattleSubMatchRow;
    label: string;
  } | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchSubMatches = useCallback(async () => {
    if (!eventId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('team_sub_matches')
      .select(
        'id, parent_match_id, event_id, slot_order, sub_code, sub_label, category_type, is_tiebreaker, team_a_player_ids, team_b_player_ids, court_id, scheduled_at, schedule_slot_code, calling_started_at, status, score_a, score_b, winner_side, live_state, lineup_metadata, lineup_updated_by_role, lineup_updated_at, substitution_logs, version, draft_score_a, draft_score_b, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at',
      )
      .eq('event_id', eventId)
      .order('scheduled_at', { ascending: true, nullsFirst: false })
      .order('slot_order', { ascending: true });
    if (Array.isArray(data)) {
      setSubMatches(data as TeamBattleSubMatchRow[]);
    }
    setLoadingSubs(false);
  }, [eventId, supabase]);

  useEffect(() => {
    if (initialSubMatches) {
      setSubMatches(initialSubMatches);
      setLoadingSubs(false);
    } else {
      void fetchSubMatches();
    }
  }, [fetchSubMatches, initialSubMatches]);

  useRealtimeResync(
    `tb-match-center-${eventId}`,
    () => {
      void fetchSubMatches();
      onRefreshParent?.();
    },
    [
      { event: '*', table: 'team_sub_matches', filter: `event_id=eq.${eventId}` },
      { event: '*', table: 'matches', filter: `category_id=eq.${eventId}` },
    ],
  );

  // 1-second ticker ONLY when at least one sub-match is currently 'calling' (for 05:00 countdown)
  const hasCallingMatch = useMemo(
    () => subMatches.some((sm) => sm.status === 'calling' && Boolean(sm.calling_started_at)),
    [subMatches],
  );

  useEffect(() => {
    if (!hasCallingMatch) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasCallingMatch]);

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const groupNameMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const courtNameMap = useMemo(() => new Map(courts.map((c) => [c.id, c.name])), [courts]);
  const sortedCourts = useMemo(
    () =>
      [...courts].sort(
        (a, b) => (a.display_order ?? 999) - (b.display_order ?? 999) || a.name.localeCompare(b.name, 'vi'),
      ),
    [courts],
  );
  const courtOrderById = useMemo(() => {
    const map = new Map<string, number>();
    sortedCourts.forEach((c, idx) => {
      map.set(c.id, c.display_order ?? idx + 1);
    });
    return map;
  }, [sortedCourts]);
  const hasFrameSchedule = useMemo(
    () => subMatches.some((sm) => Boolean(sm.schedule_slot_code && sm.scheduled_at)),
    [subMatches],
  );

  useEffect(() => {
    if (hasFrameSchedule && !userToggledViewRef.current) {
      setViewMode('frames');
    }
  }, [hasFrameSchedule]);

  const playerInfoById = useMemo(() => {
    const map = new Map<string, TeamBattleRosterPerson>();
    for (const t of teams) {
      for (const mb of t.members ?? []) {
        if (mb.player_id) map.set(mb.player_id, mb);
      }
    }
    return map;
  }, [teams]);

  const captainTeamIds = useMemo(() => {
    const set = new Set<string>();
    if (!currentUserId) return set;
    for (const t of teams) {
      for (const mb of t.members ?? []) {
        if (mb.profile_id === currentUserId && mb.role === 'captain') {
          set.add(t.id);
        }
      }
    }
    return set;
  }, [currentUserId, teams]);

  const subsByParent = useMemo(() => {
    const map = new Map<string, TeamBattleSubMatchRow[]>();
    for (const sm of subMatches) {
      const list = map.get(sm.parent_match_id) ?? [];
      list.push(sm);
      map.set(sm.parent_match_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.slot_order - b.slot_order);
    }
    return map;
  }, [subMatches]);

  const eventParents = useMemo(() => {
    return parentMatches
      .filter((m) => m.category_id === eventId)
      .filter((m) => {
        if (stageFilter === 'group') return m.group_id !== null;
        if (stageFilter === 'knockout') return m.group_id === null;
        return true;
      })
      .filter((m) => {
        if (!effectiveOnlyMyTeam || !myTeamIds || myTeamIds.size === 0) return true;
        return Boolean(
          (m.team1_id && myTeamIds.has(m.team1_id)) || (m.team2_id && myTeamIds.has(m.team2_id)),
        );
      })
      .sort((a, b) => {
        const stageA = a.group_id ? 0 : 1;
        const stageB = b.group_id ? 0 : 1;
        if (stageA !== stageB) return stageA - stageB;
        if (a.round !== b.round) return a.round - b.round;
        return a.match_index - b.match_index;
      });
  }, [effectiveOnlyMyTeam, eventId, myTeamIds, parentMatches, stageFilter]);

  const parentById = useMemo(
    () =>
      new Map(
        parentMatches
          .filter((m) => m.category_id === eventId)
          .map((m) => [m.id, m]),
      ),
    [eventId, parentMatches],
  );

  const filteredTimeFrames = useMemo(() => {
    const filteredSubs = subMatches.filter((sm) => {
      const parent = parentById.get(sm.parent_match_id);
      if (!parent) return false;
      if (stageFilter === 'group' && parent.group_id === null) return false;
      if (stageFilter === 'knockout' && parent.group_id !== null) return false;
      if (courtFilterId !== 'all' && sm.court_id !== courtFilterId) return false;
      if (
        effectiveOnlyMyTeam &&
        myTeamIds &&
        myTeamIds.size > 0 &&
        !(parent.team1_id && myTeamIds.has(parent.team1_id)) &&
        !(parent.team2_id && myTeamIds.has(parent.team2_id))
      ) {
        return false;
      }
      return true;
    });
    return groupTeamBattleSubMatchesByFrames(filteredSubs, parentById, courtOrderById);
  }, [courtFilterId, courtOrderById, effectiveOnlyMyTeam, myTeamIds, parentById, stageFilter, subMatches]);

  const formatPairNames = (playerIds: string[], fallbackLabel: string): string => {
    if (!playerIds || playerIds.length === 0) return fallbackLabel;
    return playerIds.map((pid) => playerInfoById.get(pid)?.name ?? 'VĐV').join(' – ');
  };

  const handleSyncGroupToKnockout = async () => {
    setBusyAction('sync_ko');
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('sync_group_standings_to_knockout', {
      p_event_id: eventId,
    });
    setBusyAction(null);
    if (error) {
      const msg = error.message || '';
      setBanner({
        type: 'err',
        text: msg.includes('GROUP_TIEBREAK_FINAL_BATTLE_REQUIRED:')
          ? `⚠️ Bảng ${msg.split('GROUP_TIEBREAK_FINAL_BATTLE_REQUIRED:')[1]} đang có các đội bằng mọi chỉ số — vui lòng đấu trận phụ FINAL BATTLE ở tab Bảng xếp hạng trước khi đẩy sang Tứ kết!`
          : `Không thể đồng bộ sang nhánh Knockout: ${msg}`,
      });
      return;
    }
    const res = (data ?? {}) as { updated_matches?: number };
    await fetchSubMatches();
    onRefreshParent?.();
    setBanner({
      type: 'ok',
      text: `🏆 Đã đẩy Top 2 của các bảng vào ${res.updated_matches ?? 0} trận vòng Knockout & khởi tạo đủ 4 trận con (MD, WD, XD1, XD2)!`,
    });
  };

  const handleResolveZeroDiffKo = async (
    matchId: string,
    winnerSide: 'a' | 'b',
    winnerName: string,
  ) => {
    setBusyAction(`resolve_zero_diff:${matchId}`);
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('resolve_team_battle_zero_diff_ko', {
      p_match_id: matchId,
      p_winner_side: winnerSide,
      p_note: `BTC xác nhận ${winnerName} thắng Điểm Vàng (hòa 2–2, hiệu số 0)`,
    });
    setBusyAction(null);
    if (error) {
      setBanner({
        type: 'err',
        text: `Không thể xác nhận Điểm Vàng: ${(error as { message?: string }).message ?? 'Lỗi không xác định'}`,
      });
      return;
    }
    await fetchSubMatches();
    onRefreshParent?.();
    setBanner({
      type: 'ok',
      text: `🏆 Đã xác nhận ${winnerName} thắng Điểm Vàng và đẩy nhánh tiếp theo!`,
    });
  };

  const handleAutoAssignCourts = async () => {
    setBusyAction('assign_courts');
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('assign_team_battle_courts_by_turn', {
      p_event_id: eventId,
      p_primary_court_count: 6,
    });
    setBusyAction(null);
    if (error) {
      setBanner({ type: 'err', text: error.message });
      return;
    }
    const res = (data ?? {}) as { assigned_sub_matches?: number; primary_courts_used?: number };
    await fetchSubMatches();
    setBanner({
      type: 'ok',
      text: `⚡ Đã gán ${res.assigned_sub_matches ?? 0} trận con lên Sân 1–${res.primary_courts_used ?? 6} theo từng lượt (giữ Sân 7–8 dự phòng)!`,
    });
  };

  const handleSpawnSubMatchesForParent = async (parentId: string) => {
    setBusyAction(`spawn:${parentId}`);
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('spawn_team_battle_sub_matches', {
      p_parent_match_id: parentId,
    });
    setBusyAction(null);
    if (error) {
      setBanner({ type: 'err', text: error.message });
      return;
    }
    await fetchSubMatches();
  };

  const handleCallCourt = async (sub: TeamBattleSubMatchRow) => {
    setBusyAction(`call:${sub.id}`);
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('call_team_sub_match_to_court', {
      p_sub_match_id: sub.id,
      p_court_id: sub.court_id,
    });
    setBusyAction(null);
    if (error) {
      setBanner({ type: 'err', text: `Không thể gọi sân: ${error.message}` });
      return;
    }
    await fetchSubMatches();
    setBanner({
      type: 'ok',
      text: `📢 Đã bắn thông báo gọi sân ${sub.court_id ? courtNameMap.get(sub.court_id) : ''} cho trận ${sub.sub_label} & bật đồng hồ đếm ngược 05:00!`,
    });
  };

  const handleSaveLineup = async () => {
    if (!lineupModal || lineupModal.pickedIds.length !== 2) return;
    setLineupSaving(true);
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('set_team_sub_match_lineup', {
      p_sub_match_id: lineupModal.sub.id,
      p_side: lineupModal.side,
      p_player_ids: lineupModal.pickedIds,
      p_court_id: null,
    });
    setLineupSaving(false);
    if (error) {
      const msg = error.message || '';
      setBanner({
        type: 'err',
        text: msg.includes('GENDER_MISMATCH_MIXED')
          ? 'Nội dung Đôi nam nữ bắt buộc chọn đúng 1 Nam + 1 Nữ.'
          : msg.includes('GENDER_MISMATCH_MENS')
            ? 'Nội dung Đôi nam bắt buộc chọn 2 Nam.'
            : msg.includes('GENDER_MISMATCH_WOMENS')
              ? 'Nội dung Đôi nữ bắt buộc chọn 2 Nữ.'
              : `Không thể lưu cặp ra sân: ${msg}`,
      });
      return;
    }
    setLineupModal(null);
    await fetchSubMatches();
    setBanner({ type: 'ok', text: '✓ Đã chốt cặp VĐV ra sân!' });
  };

  const openQuickScore = (sub: TeamBattleSubMatchRow) => {
    setQuickEditSub(sub);
    if (sub.status === 'confirmed' || sub.status === 'walkover') {
      setQuickA(String(sub.score_a));
      setQuickB(String(sub.score_b));
    } else if (sub.score_a > 0 || sub.score_b > 0) {
      setQuickA(String(sub.score_a));
      setQuickB(String(sub.score_b));
    } else if (isMlb && (sub.is_tiebreaker || sub.sub_code === 'DREAMBREAKER')) {
      setQuickA('21');
      setQuickB('18');
    } else {
      setQuickA('11');
      setQuickB('8');
    }
    setQuickWalkoverSide(null);
    setQuickReason('');
  };

  const handleQuickSubmitScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickEditSub) return;
    const sA = Number.parseInt(quickA, 10);
    const sB = Number.parseInt(quickB, 10);
    if (!Number.isFinite(sA) || !Number.isFinite(sB)) {
      setBanner({ type: 'err', text: 'Vui lòng nhập điểm số hợp lệ.' });
      return;
    }
    const wasFinalized =
      quickEditSub.status === 'confirmed' || quickEditSub.status === 'walkover';
    if (wasFinalized && quickReason.trim().length < 3) {
      setBanner({ type: 'err', text: 'Vui lòng nhập lý do sửa điểm đã chốt (ghi Nhật ký BTC).' });
      return;
    }

    setQuickSaving(true);
    setBanner(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('submit_team_sub_match_score', {
      p_sub_match_id: quickEditSub.id,
      p_score_a: quickWalkoverSide === 'a' ? 11 : quickWalkoverSide === 'b' ? 0 : sA,
      p_score_b: quickWalkoverSide === 'b' ? 11 : quickWalkoverSide === 'a' ? 0 : sB,
      p_expected_version: quickEditSub.version ?? 1,
      p_live_state: quickEditSub.live_state,
      p_is_walkover: quickWalkoverSide !== null,
      p_reason: quickReason.trim() || (quickWalkoverSide ? 'Xử thua trễ quá 5 phút / bỏ cuộc' : null),
      p_walkover_winner_side: quickWalkoverSide,
    });
    setQuickSaving(false);

    if (error) {
      const msg = error.message || '';
      setBanner({
        type: 'err',
        text: msg.includes('INVALID_SUB_MATCH_SCORE:')
          ? msg.split('INVALID_SUB_MATCH_SCORE:')[1] || msg
          : msg.includes('VERSION_CONFLICT')
            ? 'Điểm vừa được cập nhật trên thiết bị khác — đã tải lại mới nhất.'
            : `Không thể lưu điểm: ${msg}`,
      });
      if (msg.includes('VERSION_CONFLICT')) {
        await fetchSubMatches();
      }
      return;
    }

    const res = (data ?? {}) as {
      team_score_a?: number;
      team_score_b?: number;
      final_battle_spawned?: boolean;
      parent_completed?: boolean;
      resolution_note?: string | null;
    };

    const label = quickEditSub.sub_label;
    setQuickEditSub(null);
    await fetchSubMatches();
    onRefreshParent?.();

    setBanner({
      type: 'ok',
      text: res.final_battle_spawned
        ? isMlb
          ? `🔥 Đã chốt ${label} • Hòa 2–2 — Hệ thống đã mở trận DREAMBREAKER™ đơn luân phiên 4 điểm chạm 21!`
          : `💥 Đã chốt ${label} • Hòa tuyệt đối 2–2 (HS 0) — Hệ thống đã tự động mở trận FINAL BATTLE chạm 11!`
        : res.parent_completed
          ? `🏆 Đã chốt ${label} • Kết quả chung cuộc đội: ${res.team_score_a ?? 0}–${res.team_score_b ?? 0} (${res.resolution_note ?? ''})`
          : `✓ Đã chốt ${label} (${sA}–${sB}) • Tổng điểm đội hiện tại: ${res.team_score_a ?? 0}–${res.team_score_b ?? 0}`,
    });
  };

  const openLandscapeReferee = (
    parent: TeamBattleParentMatchCardItem,
    sub: TeamBattleSubMatchRow,
  ) => {
    const tA = parent.team1_id ? teamMap.get(parent.team1_id) : null;
    const tB = parent.team2_id ? teamMap.get(parent.team2_id) : null;
    if (!tA || !tB) return;

    const rosterA = (tA.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({
        id: m.player_id,
        name: m.name,
        avatarUrl: m.avatar_url ?? null,
        gender: m.gender,
      }));
    const rosterB = (tB.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({
        id: m.player_id,
        name: m.name,
        avatarUrl: m.avatar_url ?? null,
        gender: m.gender,
      }));

    const isMlbDreambreaker = isMlb && (sub.is_tiebreaker || sub.sub_code === 'DREAMBREAKER');

    const mapOrderedPlayers = (
      ids: string[],
      fallbackRoster: typeof rosterA,
      fbLabel: string,
      limit: number,
    ): PickleballCourtPlayer[] => {
      if (ids.length >= limit) {
        return ids.slice(0, limit).map((pid) => ({
          id: pid,
          name: playerInfoById.get(pid)?.name ?? fbLabel,
          avatarUrl: playerInfoById.get(pid)?.avatar_url ?? null,
        }));
      }
      return fallbackRoster.slice(0, limit);
    };

    const lineupState = parent.lineup_state as
      | { side_a?: MlbSideLineupSnapshot; side_b?: MlbSideLineupSnapshot }
      | null
      | undefined;

    const dbIdsA = getDreambreakerOrderIds(
      sub.lineup_metadata,
      sub.team_a_player_ids.length >= 4
        ? sub.team_a_player_ids
        : (lineupState?.side_a?.dreambreaker_order ?? []),
      'a',
    );
    const dbIdsB = getDreambreakerOrderIds(
      sub.lineup_metadata,
      sub.team_b_player_ids.length >= 4
        ? sub.team_b_player_ids
        : (lineupState?.side_b?.dreambreaker_order ?? []),
      'b',
    );

    const dreambreakerOrderA = isMlbDreambreaker
      ? mapOrderedPlayers(dbIdsA, rosterA, 'VĐV A', 4)
      : undefined;
    const dreambreakerOrderB = isMlbDreambreaker
      ? mapOrderedPlayers(dbIdsB, rosterB, 'VĐV B', 4)
      : undefined;

    const onCourtA: PickleballCourtPlayer[] = isMlbDreambreaker
      ? (dreambreakerOrderA?.slice(0, 1) ?? rosterA.slice(0, 1))
      : sub.team_a_player_ids.length >= 2
        ? sub.team_a_player_ids.map((pid) => ({
            id: pid,
            name: playerInfoById.get(pid)?.name ?? 'VĐV A',
            avatarUrl: playerInfoById.get(pid)?.avatar_url ?? null,
          }))
        : rosterA.slice(0, 2);

    const onCourtB: PickleballCourtPlayer[] = isMlbDreambreaker
      ? (dreambreakerOrderB?.slice(0, 1) ?? rosterB.slice(0, 1))
      : sub.team_b_player_ids.length >= 2
        ? sub.team_b_player_ids.map((pid) => ({
            id: pid,
            name: playerInfoById.get(pid)?.name ?? 'VĐV B',
            avatarUrl: playerInfoById.get(pid)?.avatar_url ?? null,
          }))
        : rosterB.slice(0, 2);

    let effectiveRules: Record<string, unknown>;
    if (isMlbDreambreaker && mlbConfig) {
      effectiveRules = {
        scoring_mode: 'rally',
        pointsToWin: mlbConfig.tiebreaker_2_2.target_score,
        mustWinByTwo: mlbConfig.tiebreaker_2_2.win_by_two,
        maxPoints: mlbConfig.tiebreaker_2_2.cap_score,
        gamesPerMatch: 1,
      };
    } else if (isMlb && mlbConfig) {
      const slotCfg = mlbConfig.sub_matches.find((s) => s.code === sub.sub_code);
      effectiveRules = {
        scoring_mode: slotCfg?.scoring_mode ?? 'side_out',
        pointsToWin: slotCfg?.target_score ?? 11,
        mustWinByTwo: slotCfg?.win_by_two ?? true,
        maxPoints: slotCfg?.cap_score ?? null,
        gamesPerMatch: 1,
      };
    } else {
      effectiveRules = sub.is_tiebreaker
        ? { pointsToWin: 11, mustWinByTwo: false, gamesPerMatch: 1 }
        : (scoringRules ?? { pointsToWin: 11, mustWinByTwo: false, gamesPerMatch: 1 });
    }

    setRefereeTarget({
      id: parent.id,
      sub_match_id: sub.id,
      sub_code: sub.sub_code,
      sub_label: sub.sub_label,
      category_id: parent.category_id,
      round: parent.round,
      match_index: parent.match_index,
      team1_id: parent.team1_id,
      team2_id: parent.team2_id,
      team1_name: tA.name,
      team2_name: tB.name,
      team1_players: onCourtA,
      team2_players: onCourtB,
      squad_roster_a: rosterA,
      squad_roster_b: rosterB,
      dreambreaker_order_a: dreambreakerOrderA,
      dreambreaker_order_b: dreambreakerOrderB,
      dreambreaker_rotate_every: mlbConfig?.tiebreaker_2_2.rotate_every_points ?? 4,
      dreambreaker_switch_ends_at: mlbConfig?.tiebreaker_2_2.switch_ends_at ?? 11,
      court_name: sub.court_id ? courtNameMap.get(sub.court_id) : undefined,
      version: sub.version,
      scoring_rules: effectiveRules,
      live_court_state: (sub.live_state as Partial<PickleballLiveStateJson> | null) ?? null,
      lineup_metadata: sub.lineup_metadata ?? null,
      status: sub.status,
      scores: [{ game_number: 1, team1_score: sub.score_a, team2_score: sub.score_b }],
    });
  };

  return (
    <div data-testid="team-battle-match-center" className="space-y-4">
      {/* Filter & BTC Quick Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: `Tất cả (${parentMatches.filter((m) => m.category_id === eventId).length})` },
              {
                id: 'group',
                label: `Vòng bảng (${parentMatches.filter((m) => m.category_id === eventId && m.group_id !== null).length})`,
              },
              {
                id: 'knockout',
                label: `Knockout (${parentMatches.filter((m) => m.category_id === eventId && m.group_id === null).length})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStageFilter(f.id)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold transition shrink-0 ${
                stageFilter === f.id
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
          {myTeamIds && myTeamIds.size > 0 && (
            <button
              type="button"
              data-testid="tb-only-my-team-btn"
              onClick={() => setEffectiveOnlyMyTeam(!effectiveOnlyMyTeam)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold transition shrink-0 border ${
                effectiveOnlyMyTeam
                  ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                  : 'bg-amber-50/70 text-[#0F3D2E] border-[#C9A227]/40 hover:bg-amber-100/70'
              }`}
            >
              ⭐ Trận của tôi
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-1.5">
            {courts.length > 0 && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleAutoAssignCourts()}
                className="min-h-[40px] px-3 rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] hover:bg-emerald-100 text-xs font-bold text-[#0F3D2E] inline-flex items-center gap-1.5"
              >
                {busyAction === 'assign_courts' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CalendarClock className="w-3.5 h-3.5" />
                )}
                <span>
                  ⚡ Gán {sortedCourts.length > 0 ? `${sortedCourts.length} sân` : 'sân'} theo lượt
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid="sync-group-to-ko-btn"
              disabled={busyAction !== null}
              onClick={() => void handleSyncGroupToKnockout()}
              className="min-h-[40px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-xs font-extrabold text-[#FDE68A] inline-flex items-center gap-1.5"
            >
              {busyAction === 'sync_ko' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
              )}
              <span>
                {groups.length <= 2 ? 'Đẩy Top 2 Bảng → Bán kết' : 'Đẩy Top 2 Bảng → Tứ kết'}
              </span>
            </button>
          </div>
        )}
      </div>

      {hasFrameSchedule && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-[#0F3D2E]/15 bg-[#ECFDF5]/60 p-1.5">
            <button
              type="button"
              data-testid="tb-view-mode-frames"
              onClick={() => {
                userToggledViewRef.current = true;
                setViewMode('frames');
              }}
              className={`min-h-[42px] rounded-xl px-2.5 text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
                viewMode === 'frames'
                  ? 'bg-[#0F3D2E] text-[#FDE68A] shadow-xs'
                  : 'text-[#0F3D2E] hover:bg-white/70'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Theo khung giờ &amp; {sortedCourts.length || 4} sân</span>
            </button>
            <button
              type="button"
              data-testid="tb-view-mode-parents"
              onClick={() => {
                userToggledViewRef.current = true;
                setViewMode('parents');
              }}
              className={`min-h-[42px] rounded-xl px-2.5 text-xs font-extrabold transition flex items-center justify-center gap-1.5 ${
                viewMode === 'parents'
                  ? 'bg-[#0F3D2E] text-[#FDE68A] shadow-xs'
                  : 'text-[#0F3D2E] hover:bg-white/70'
              }`}
            >
              <Swords className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Theo Trận đồng đội ({eventParents.length} cặp)
              </span>
            </button>
          </div>

          {viewMode === 'frames' && sortedCourts.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setCourtFilterId('all')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold shrink-0 transition ${
                  courtFilterId === 'all'
                    ? 'bg-[#165B43] text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Tất cả sân
              </button>
              {sortedCourts.map((court) => (
                <button
                  key={court.id}
                  type="button"
                  onClick={() => setCourtFilterId(court.id)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold shrink-0 transition ${
                    courtFilterId === court.id
                      ? 'bg-[#165B43] text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {court.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {banner && (
        <div
          data-testid="team-battle-ops-banner"
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            banner.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-[#C81E3A]'
              : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
          }`}
        >
          {banner.text}
        </div>
      )}

      {loadingSubs ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
          <span>Đang tải danh sách trận đồng đội &amp; trận con...</span>
        </div>
      ) : eventParents.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-10 px-4 text-center text-sm text-slate-500">
          Chưa có trận đồng đội nào. Hãy hoàn tất <strong>Live Group Draw</strong> ở tab Bốc thăm để sinh tự động 6 lượt vòng bảng (36 trận con) &amp; nhánh Knockout!
        </div>
      ) : viewMode === 'frames' && hasFrameSchedule ? (
        <div data-testid="team-battle-frames-list" className="space-y-3.5">
          {filteredTimeFrames.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-8 px-4 text-center text-sm text-slate-500">
              Không có trận đấu nào khớp với bộ lọc sân / vòng hiện tại.
            </div>
          ) : (
            filteredTimeFrames.map((frame) => {
              const hasLiveInFrame = frame.items.some(
                (item) => item.status === 'in_progress' || item.status === 'calling',
              );
              return (
                <section
                  key={frame.key}
                  data-testid={`tb-frame-${frame.slotCode ?? frame.key}`}
                  className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
                >
                  <header className="flex flex-wrap items-center justify-between gap-2 bg-[#0F3D2E] px-3.5 py-2.5 text-white">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#C9A227] px-2 py-0.5 text-xs font-black text-[#0F3D2E] tabular-nums shrink-0">
                        <CalendarClock className="w-3.5 h-3.5" />
                        <span>{frame.title}</span>
                      </span>
                      <span className="text-[11px] font-bold text-emerald-100/90 truncate">
                        {frame.stage === 'group' ? 'Vòng bảng' : 'Knockout'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {hasLiveInFrame && (
                        <span className="rounded-full bg-[#C81E3A] px-2 py-0.5 text-[10px] font-black text-white animate-pulse">
                          LIVE
                        </span>
                      )}
                      <span className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-bold text-[#FDE68A] tabular-nums">
                        {frame.items.length} sân
                      </span>
                    </div>
                  </header>

                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-px sm:bg-slate-100">
                    {frame.items.map((sm) => {
                      const pm = parentById.get(sm.parent_match_id);
                      if (!pm) return null;
                      const teamA = pm.team1_id ? teamMap.get(pm.team1_id) : null;
                      const teamB = pm.team2_id ? teamMap.get(pm.team2_id) : null;
                      const isGroup = pm.group_id !== null;
                      const isGroupTiebreaker = Boolean(pm.bracket_meta?.is_group_tiebreaker);
                      const metaCode = (pm.bracket_meta?.match_code as string | undefined) ?? null;
                      const metaRoundName =
                        (pm.bracket_meta?.round_name as string | undefined) ?? null;
                      const sourceA =
                        (pm.bracket_meta?.source_label_a as string | undefined) ?? 'Chờ xác định';
                      const sourceB =
                        (pm.bracket_meta?.source_label_b as string | undefined) ?? 'Chờ xác định';
                      const pointWeight = resolveSubMatchPointWeight(
                        sm.sub_code,
                        sm.slot_order,
                        isGroup && !isGroupTiebreaker,
                        teamBattleConfig,
                      );
                      const isCancelled = sm.status === 'cancelled';
                      const isDone =
                        sm.status === 'confirmed' || sm.status === 'walkover' || isCancelled;
                      const isCalling = sm.status === 'calling';
                      const elapsedSec =
                        isCalling && sm.calling_started_at
                          ? Math.floor((nowMs - new Date(sm.calling_started_at).getTime()) / 1000)
                          : 0;
                      const remainingSec = lateForfeitMinutes * 60 - elapsedSec;
                      const isLateExpired = isCalling && remainingSec <= 0;
                      const liveCallout =
                        (sm.live_state as { callout_text?: string } | null)?.callout_text ?? null;
                      const canPickA =
                        !isDone &&
                        Boolean(pm.team1_id) &&
                        (isAdmin || (pm.team1_id ? captainTeamIds.has(pm.team1_id) : false));
                      const canPickB =
                        !isDone &&
                        Boolean(pm.team2_id) &&
                        (isAdmin || (pm.team2_id ? captainTeamIds.has(pm.team2_id) : false));
                      const contextTag = isGroup
                        ? groupNameMap.get(pm.group_id ?? '') ?? 'Vòng bảng'
                        : metaCode
                          ? `${metaRoundName ?? 'Knockout'} • ${metaCode}`
                          : (metaRoundName ?? 'Knockout');
                      const timeStr = formatVietnamHHMM(sm.scheduled_at);

                      return (
                        <div
                          key={sm.id}
                          data-testid={`tb-frame-sub-${sm.id}`}
                          className={`p-3 space-y-2.5 ${
                            sm.is_tiebreaker
                              ? 'bg-gradient-to-r from-amber-50/80 via-rose-50/40 to-amber-50/80'
                              : 'bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="rounded-md bg-[#0F3D2E] px-2 py-0.5 text-[11px] font-black text-white shrink-0">
                                {sm.court_id ? (courtNameMap.get(sm.court_id) ?? 'Sân') : 'Chưa gán sân'}
                              </span>
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 truncate">
                                {contextTag}
                              </span>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold shrink-0 ${
                                  pointWeight > 1
                                    ? 'bg-amber-100 text-amber-950 border border-amber-300'
                                    : 'bg-[#ECFDF5] text-[#0F3D2E]'
                                }`}
                              >
                                {sm.sub_label}
                                {pointWeight > 1 ? ` ★ ${pointWeight}đ` : ''}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isCalling ? (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black tabular-nums ${
                                    isLateExpired
                                      ? 'bg-[#C81E3A] text-white animate-pulse'
                                      : 'bg-amber-100 border border-amber-300 text-amber-950'
                                  }`}
                                >
                                  <Timer className="w-3 h-3" />
                                  {isLateExpired ? 'Quá giờ' : formatCountdown(remainingSec)}
                                </span>
                              ) : sm.status === 'in_progress' ? (
                                <Badge variant="success">Đang đấu</Badge>
                              ) : sm.status === 'confirmed' ? (
                                <Badge variant="default">Đã chốt</Badge>
                              ) : sm.status === 'walkover' ? (
                                <Badge variant="danger">Xử thắng</Badge>
                              ) : isCancelled ? (
                                <Badge variant="default">Đã hủy (KO 3–0)</Badge>
                              ) : (
                                <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                                  {timeStr || 'Chờ đấu'}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl bg-slate-50/90 border border-slate-100 px-2.5 py-2">
                            <div className="min-w-0">
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  sm.winner_side === 'a' ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                {teamA?.name ?? sourceA}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {formatPairNames(sm.team_a_player_ids, 'Chưa chốt cặp A')}
                              </p>
                              {canPickA && teamA && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLineupModal({
                                      sub: sm,
                                      side: 'a',
                                      teamId: teamA.id,
                                      teamName: teamA.name,
                                      pickedIds: [...sm.team_a_player_ids],
                                    })
                                  }
                                  className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-extrabold text-[#0F3D2E] hover:underline"
                                >
                                  <Users className="w-3 h-3" />
                                  {sm.team_a_player_ids.length === 2 ? 'Đổi cặp' : '+ Chọn cặp'}
                                </button>
                              )}
                            </div>

                            <div className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-center shrink-0">
                              <span className="font-mono text-sm sm:text-base font-black text-[#0F3D2E] tabular-nums">
                                {sm.status === 'scheduled' && sm.score_a === 0 && sm.score_b === 0
                                  ? 'vs'
                                  : `${sm.score_a} - ${sm.score_b}`}
                              </span>
                            </div>

                            <div className="min-w-0 text-right">
                              <p
                                className={`text-xs font-extrabold truncate ${
                                  sm.winner_side === 'b' ? 'text-[#0F3D2E]' : 'text-slate-800'
                                }`}
                              >
                                {teamB?.name ?? sourceB}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {formatPairNames(sm.team_b_player_ids, 'Chưa chốt cặp B')}
                              </p>
                              {canPickB && teamB && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLineupModal({
                                      sub: sm,
                                      side: 'b',
                                      teamId: teamB.id,
                                      teamName: teamB.name,
                                      pickedIds: [...sm.team_b_player_ids],
                                    })
                                  }
                                  className="mt-0.5 inline-flex items-center justify-end gap-1 text-[10.5px] font-extrabold text-[#0F3D2E] hover:underline"
                                >
                                  <Users className="w-3 h-3" />
                                  {sm.team_b_player_ids.length === 2 ? 'Đổi cặp' : '+ Chọn cặp'}
                                </button>
                              )}
                            </div>
                          </div>

                          {liveCallout && sm.status === 'in_progress' && (
                            <p className="rounded-lg bg-[#0F3D2E] px-2.5 py-1 text-[11px] font-black text-[#FACC15] tabular-nums">
                              🏓 {liveCallout}
                            </p>
                          )}

                          {/* Read-only Dream Breaker order / Team Battle segments */}
                          {(() => {
                            const smMode = detectLineupMode(sm.sub_code, sm.category_type);
                            if (smMode === 'dreambreaker') {
                              const ordA = getDreambreakerOrderIds(sm.lineup_metadata, sm.team_a_player_ids, 'a');
                              const ordB = getDreambreakerOrderIds(sm.lineup_metadata, sm.team_b_player_ids, 'b');
                              if (ordA.length > 0 || ordB.length > 0) {
                                return (
                                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-amber-50/70 border border-amber-200 px-2.5 py-1.5 text-[10.5px] text-amber-950">
                                    <div className="truncate">
                                      <strong>A:</strong> {ordA.map((id, i) => `#${i + 1} ${playerInfoById.get(id)?.name ?? 'VĐV'}`).join(' · ')}
                                    </div>
                                    <div className="truncate text-right">
                                      <strong>B:</strong> {ordB.map((id, i) => `#${i + 1} ${playerInfoById.get(id)?.name ?? 'VĐV'}`).join(' · ')}
                                    </div>
                                  </div>
                                );
                              }
                            } else if (smMode === 'team_battle') {
                              const segs = parseLineupSegments(sm.lineup_metadata);
                              if (segs.length > 0) {
                                return (
                                  <div className="flex flex-wrap gap-1">
                                    {segs.map((seg) => (
                                      <span
                                        key={seg.segment_order}
                                        className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-[#0F3D2E] tabular-nums"
                                      >
                                        #{seg.segment_order} {seg.label}:{' '}
                                        {seg.team_a_player_ids.map((id) => playerInfoById.get(id)?.name ?? 'VĐV').join('+') || '—'} vs{' '}
                                        {seg.team_b_player_ids.map((id) => playerInfoById.get(id)?.name ?? 'VĐV').join('+') || '—'}
                                      </span>
                                    ))}
                                  </div>
                                );
                              }
                            }
                            return null;
                          })()}

                          {isAdmin && teamA && teamB && !isCancelled && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`open-lineup-sheet-btn-${sm.id}`}
                                onClick={() => setLineupSheetSubId(sm.id)}
                                className={`min-h-[40px] px-2.5 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1 ${
                                  isSubMatchLineupIncomplete({
                                    subCode: sm.sub_code,
                                    categoryType: sm.category_type,
                                    teamAIds: sm.team_a_player_ids,
                                    teamBIds: sm.team_b_player_ids,
                                    lineupMetadata: sm.lineup_metadata,
                                  })
                                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                                    : 'border-[#0F3D2E]/25 bg-emerald-50 text-[#0F3D2E]'
                                }`}
                              >
                                <Users className="w-3 h-3" />
                                <span>
                                  {isSubMatchLineupIncomplete({
                                    subCode: sm.sub_code,
                                    categoryType: sm.category_type,
                                    teamAIds: sm.team_a_player_ids,
                                    teamBIds: sm.team_b_player_ids,
                                    lineupMetadata: sm.lineup_metadata,
                                  })
                                    ? '⚠️ Chọn VĐV'
                                    : '✏️ Sửa VĐV'}
                                </span>
                              </button>
                              {courts.length > 0 && !isDone && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReassignSub({
                                      sub: sm,
                                      label: `${sm.sub_label} (${teamA.name} vs ${teamB.name})`,
                                    })
                                  }
                                  className="min-h-[40px] px-2.5 rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] text-[11px] font-extrabold text-[#0F3D2E] inline-flex items-center gap-1"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                  <span>Đổi sân</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isDone || busyAction === `call:${sm.id}`}
                                onClick={() => void handleCallCourt(sm)}
                                className="min-h-[40px] flex-1 px-2 rounded-xl border border-amber-300 bg-amber-50 text-[11px] font-extrabold text-amber-950 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                              >
                                <Megaphone className="w-3.5 h-3.5 text-[#C81E3A]" />
                                <span>Gọi sân</span>
                              </button>
                              <button
                                type="button"
                                disabled={isDone}
                                onClick={() => openLandscapeReferee(pm, sm)}
                                className="min-h-[40px] flex-1 px-2 rounded-xl bg-[#0F3D2E] text-[11px] font-extrabold text-white inline-flex items-center justify-center gap-1 disabled:opacity-40"
                              >
                                <span>🏓 Bắt trận</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openQuickScore(sm)}
                                className="min-h-[40px] flex-1 px-2 rounded-xl border border-slate-200 bg-white text-[11px] font-extrabold text-slate-800 inline-flex items-center justify-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#0F3D2E]" />
                                <span>{isDone ? 'Sửa' : 'Nhập điểm'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {eventParents.map((pm) => {
            const teamA = pm.team1_id ? teamMap.get(pm.team1_id) : null;
            const teamB = pm.team2_id ? teamMap.get(pm.team2_id) : null;
            const pSubs = subsByParent.get(pm.id) ?? [];
            const isGroup = pm.group_id !== null;
            const isGroupTiebreaker = Boolean(pm.bracket_meta?.is_group_tiebreaker);
            const metaCode = (pm.bracket_meta?.match_code as string | undefined) ?? null;
            const metaRoundName = (pm.bracket_meta?.round_name as string | undefined) ?? null;
            const sourceA = (pm.bracket_meta?.source_label_a as string | undefined) ?? 'Chờ xác định';
            const sourceB = (pm.bracket_meta?.source_label_b as string | undefined) ?? 'Chờ xác định';
            const slotLabel = (pm.bracket_meta?.slot_label as string | undefined) ?? null;

            const evalInput: TeamBattleSubMatchInput[] = pSubs.map((s) => ({
              id: s.id,
              parentMatchId: s.parent_match_id,
              slotOrder: s.slot_order,
              subCode: s.sub_code,
              subLabel: s.sub_label,
              isTiebreaker: s.is_tiebreaker,
              status: s.status as TeamBattleSubMatchInput['status'],
              scoreA: s.score_a,
              scoreB: s.score_b,
              points: resolveSubMatchPointWeight(
                s.sub_code,
                s.slot_order,
                isGroup && !isGroupTiebreaker,
                teamBattleConfig,
              ),
            }));

            const evaluated = evaluateTeamMatchResult(
              isMlb
                ? 'knockout'
                : isGroup && !isGroupTiebreaker
                  ? 'group'
                  : 'knockout',
              evalInput,
              {
                expectedGroupSubMatches: isMlb ? 4 : 3,
                expectedKnockoutSubMatches: isGroupTiebreaker ? 1 : 4,
                koEarlyKnockoutAt,
                koTiebreakMode,
                koDreambreakerEnabled,
              },
            );
            const koGame4Hint =
              !isGroup && !isGroupTiebreaker && !isMlb
                ? computeKoGame4PointDiffHint({
                    teamAName: teamA?.name ?? sourceA,
                    teamBName: teamB?.name ?? sourceB,
                    teamScoreA: evaluated.teamScoreA,
                    teamScoreB: evaluated.teamScoreB,
                    totalPointsA: evaluated.totalPointsA,
                    totalPointsB: evaluated.totalPointsB,
                    regularCompletedCount: evaluated.regularCompletedCount,
                    expectedKnockoutSubMatches: 4,
                    targetScore: koTargetScore,
                  })
                : null;
            const koDiffText =
              evaluated.totalPointDiffA > 0
                ? `+${evaluated.totalPointDiffA}`
                : `${evaluated.totalPointDiffA}`;

            const roundBadgeText = isGroupTiebreaker
              ? `💥 Playoff Phân Hạng • ${groupNameMap.get(pm.group_id ?? '') ?? 'Bảng'}`
              : isGroup
                ? `Lượt ${pm.round} • ${groupNameMap.get(pm.group_id ?? '') ?? 'Vòng bảng'}${
                    slotLabel ? ` (${slotLabel})` : ''
                  }`
                : `${metaRoundName ?? `Vòng ${pm.round}`}${metaCode ? ` • ${metaCode}` : ''}`;

            const isCollapsed = collapsedParents.has(pm.id);
            const isMlbTiedTwoTwo =
              isMlb &&
              !isGroupTiebreaker &&
              evaluated.teamScoreA === 2 &&
              evaluated.teamScoreB === 2 &&
              evaluated.regularCompletedCount >= 4 &&
              !(pSubs.some((s) => s.is_tiebreaker && (s.status === 'confirmed' || s.status === 'walkover')));
            const isLegacyKoTiedTwoTwo =
              !isMlb &&
              !isGroup &&
              evaluated.teamScoreA === 2 &&
              evaluated.teamScoreB === 2 &&
              evaluated.regularCompletedCount >= 4;

            const dbSub = pSubs.find((s) => s.is_tiebreaker || s.sub_code === 'DREAMBREAKER');
            const canEditMlbDreambreaker =
              Boolean(isMlb && teamA && teamB) &&
              (isAdmin ||
                (pm.team1_id ? captainTeamIds.has(pm.team1_id) : false) ||
                (pm.team2_id ? captainTeamIds.has(pm.team2_id) : false)) &&
              (!dbSub || dbSub.status === 'scheduled' || dbSub.status === 'calling');

            const canEditMlbLineup =
              Boolean(isMlb && teamA && teamB) &&
              (isAdmin ||
                (pm.team1_id ? captainTeamIds.has(pm.team1_id) : false) ||
                (pm.team2_id ? captainTeamIds.has(pm.team2_id) : false)) &&
              pm.status !== 'completed';

            const ptsA = pm.standings_points_a;
            const ptsB = pm.standings_points_b;

            return (
              <div
                key={pm.id}
                data-testid={`team-parent-match-${pm.id}`}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
              >
                {/* Parent Team Match Header Card */}
                <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-3.5 py-3 text-white space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/15 border border-[#C9A227]/40 px-2.5 py-0.5 text-[11px] font-extrabold text-[#FDE68A]">
                      <Swords className="w-3 h-3" />
                      {roundBadgeText}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {pm.status === 'completed' ? (
                        <span className="rounded-full bg-emerald-400/20 border border-emerald-300/40 px-2 py-0.5 text-[10px] font-extrabold text-emerald-100">
                          ✓ ĐÃ CHỐT
                        </span>
                      ) : evaluated.regularCompletedCount > 0 ||
                        pSubs.some((s) => s.status === 'in_progress' || s.status === 'calling') ? (
                        <span className="rounded-full bg-[#C9A227] px-2 py-0.5 text-[10px] font-black text-[#0F3D2E]">
                          ĐANG ĐẤU
                        </span>
                      ) : (
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-emerald-100">
                          CHỜ ĐẤU
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedParents((prev) => {
                            const next = new Set(prev);
                            if (next.has(pm.id)) next.delete(pm.id);
                            else next.add(pm.id);
                            return next;
                          })
                        }
                        className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                        aria-label="Đóng mở danh sách trận con"
                      >
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronUp className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="min-w-0">
                      {teamA ? (
                        <button
                          type="button"
                          onClick={() => setRosterSheetTeamId(teamA.id)}
                          className={`text-left w-full text-sm sm:text-base font-extrabold truncate hover:underline ${
                            pm.winner_id && pm.winner_id === pm.team1_id
                              ? 'text-[#FDE68A]'
                              : 'text-white'
                          }`}
                        >
                          {teamA.name}
                        </button>
                      ) : (
                        <p className="text-sm sm:text-base font-extrabold truncate text-white">
                          {sourceA}
                        </p>
                      )}
                      {isMlb && pm.status === 'completed' && typeof ptsA === 'number' && (
                        <span className="inline-block mt-0.5 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-black text-[#FDE68A] tabular-nums">
                          +{ptsA}đ BXH
                        </span>
                      )}
                      {teamA?.dress_code_note && (
                        <p className="text-[10px] text-emerald-200/85 truncate">
                          🎄 {teamA.dress_code_note}
                        </p>
                      )}
                    </div>

                    <div
                      data-testid={`team-parent-score-${pm.id}`}
                      className="rounded-xl border border-[#C9A227]/55 bg-black/30 px-3 py-1 text-center text-xl sm:text-2xl font-black tracking-tight text-[#FACC15] tabular-nums"
                    >
                      {evaluated.teamScoreA} – {evaluated.teamScoreB}
                      {pm.resolved_by_dreambreaker && (
                        <span className="ml-1 text-[10px] font-black text-rose-300 align-middle">
                          DB
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 text-right">
                      {teamB ? (
                        <button
                          type="button"
                          onClick={() => setRosterSheetTeamId(teamB.id)}
                          className={`text-right w-full text-sm sm:text-base font-extrabold truncate hover:underline ${
                            pm.winner_id && pm.winner_id === pm.team2_id
                              ? 'text-[#FDE68A]'
                              : 'text-white'
                          }`}
                        >
                          {teamB.name}
                        </button>
                      ) : (
                        <p className="text-sm sm:text-base font-extrabold truncate text-white">
                          {sourceB}
                        </p>
                      )}
                      {isMlb && pm.status === 'completed' && typeof ptsB === 'number' && (
                        <span className="inline-block mt-0.5 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-black text-[#FDE68A] tabular-nums">
                          +{ptsB}đ BXH
                        </span>
                      )}
                      {teamB?.dress_code_note && (
                        <p className="text-[10px] text-emerald-200/85 truncate">
                          🎄 {teamB.dress_code_note}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* MLB 5 Status Chips (WD, MD, XD1, XD2, DB) */}
                  {isMlb && !isGroupTiebreaker && (
                    <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                      {(['WD', 'MD', 'XD1', 'XD2', 'DREAMBREAKER'] as const).map((code) => {
                        const sub = pSubs.find(
                          (s) => s.sub_code === code || (code === 'DREAMBREAKER' && s.is_tiebreaker),
                        );
                        const chipLabel = code === 'DREAMBREAKER' ? '🔥 DB' : code;
                        const isDoneChip =
                          sub && (sub.status === 'confirmed' || sub.status === 'walkover');
                        const isLiveChip =
                          sub && (sub.status === 'in_progress' || sub.status === 'calling');
                        return (
                          <span
                            key={code}
                            data-testid={`mlb-chip-${pm.id}-${code}`}
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-extrabold tabular-nums border ${
                              code === 'DREAMBREAKER' && sub
                                ? 'border-[#FACC15] bg-[#C81E3A] text-[#FDE68A]'
                                : isDoneChip
                                  ? 'border-emerald-300/60 bg-emerald-400/20 text-white'
                                  : isLiveChip
                                    ? 'border-[#C9A227] bg-[#C9A227] text-[#0F3D2E]'
                                    : 'border-white/20 bg-white/10 text-emerald-100/80'
                            }`}
                          >
                            {chipLabel}
                            {sub && (isDoneChip || isLiveChip || sub.score_a > 0 || sub.score_b > 0)
                              ? ` ${sub.score_a}-${sub.score_b}`
                              : ''}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* MLB Tactical Lineup & 2-2 Dreambreaker Order Bar */}
                  {isMlb && (canEditMlbLineup || isMlbTiedTwoTwo) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {isMlbTiedTwoTwo ? (
                        <span
                          data-testid={`mlb-tied-dreambreaker-badge-${pm.id}`}
                          className="rounded-xl border border-[#FACC15] bg-[#C81E3A] px-2.5 py-1 text-[11px] font-black text-[#FDE68A]"
                        >
                          🔥 HÒA 2–2 • MỞ DREAMBREAKER™
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-emerald-100/90">
                          Lineup 4 trận đôi &amp; thứ tự đơn
                        </span>
                      )}

                      <div className="flex items-center gap-1.5 ml-auto">
                        {isMlbTiedTwoTwo && canEditMlbDreambreaker && (
                          <button
                            type="button"
                            data-testid={`edit-mlb-dreambreaker-btn-${pm.id}`}
                            onClick={() =>
                              setMlbSheetTarget({
                                parent: pm,
                                mode: 'dreambreaker_only',
                                initialSide:
                                  !isAdmin && pm.team2_id && captainTeamIds.has(pm.team2_id)
                                    ? 'b'
                                    : 'a',
                              })
                            }
                            className="min-h-[38px] px-3 rounded-xl bg-[#C9A227] hover:bg-amber-400 text-[#0F3D2E] text-xs font-black shadow-xs"
                          >
                            ⚡ Chốt / Đổi thứ tự 4 VĐV
                          </button>
                        )}
                        {canEditMlbLineup && (
                          <button
                            type="button"
                            data-testid={`open-mlb-lineup-btn-${pm.id}`}
                            onClick={() =>
                              setMlbSheetTarget({
                                parent: pm,
                                mode: 'full',
                                initialSide:
                                  !isAdmin && pm.team2_id && captainTeamIds.has(pm.team2_id)
                                    ? 'b'
                                    : 'a',
                              })
                            }
                            className="min-h-[38px] px-3 rounded-xl border border-white/25 bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold"
                          >
                            📋 Chốt đội hình MLB
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Legacy Team Battle 4 Knockout Point-Diff Summary, Hint & Zero-Diff BTC Confirmation */}
                  {!isMlb && !isGroup && !isGroupTiebreaker && evaluated.regularCompletedCount > 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {evaluated.resolutionMethod === 'total_point_diff' ? (
                        <span
                          data-testid={`ko-point-diff-badge-${pm.id}`}
                          className="rounded-full bg-emerald-500/25 border border-emerald-300/60 px-2.5 py-0.5 text-[11px] font-black text-emerald-100 tabular-nums"
                        >
                          ✓ Thắng hiệu số {Math.max(evaluated.totalPointsA, evaluated.totalPointsB)}–
                          {Math.min(evaluated.totalPointsA, evaluated.totalPointsB)} (+
                          {Math.abs(evaluated.totalPointDiffA)})
                        </span>
                      ) : evaluated.earlyKnockout ? (
                        <span
                          data-testid={`ko-early-badge-${pm.id}`}
                          className="rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[11px] font-black text-[#0F3D2E] tabular-nums"
                        >
                          Knock Out 3–0 • Tổng điểm {evaluated.totalPointsA}–{evaluated.totalPointsB}
                        </span>
                      ) : (
                        <span
                          data-testid={`ko-total-points-${pm.id}`}
                          className="rounded-full bg-white/10 border border-white/20 px-2.5 py-0.5 text-[11px] font-bold text-[#FDE68A] tabular-nums"
                        >
                          Tổng điểm 4 game: {evaluated.totalPointsA}–{evaluated.totalPointsB} (HS{' '}
                          {koDiffText})
                        </span>
                      )}
                    </div>
                  )}

                  {koGame4Hint && (
                    <div
                      data-testid={`ko-game4-hint-${pm.id}`}
                      className="rounded-xl border border-[#C9A227]/60 bg-black/25 px-3 py-1.5 text-center text-[11px] font-bold text-[#FDE68A]"
                    >
                      💡 {koGame4Hint.text}
                    </div>
                  )}

                  {isLegacyKoTiedTwoTwo && (
                    evaluated.totalPointDiffA === 0 ? (
                      !koDreambreakerEnabled ? (
                        <div
                          data-testid={`ko-golden-point-banner-${pm.id}`}
                          className="rounded-xl border border-[#FACC15] bg-amber-950/50 px-3 py-2 text-center space-y-2"
                        >
                          <p className="text-xs font-black text-[#FDE68A] tabular-nums">
                            ⚖️ Hòa tuyệt đối 2–2 (HS 0, {evaluated.totalPointsA}–
                            {evaluated.totalPointsB}) — Chờ BTC xác nhận Điểm Vàng
                          </p>
                          {isAdmin && teamA && teamB && pm.status !== 'completed' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                data-testid={`resolve-zero-diff-a-${pm.id}`}
                                disabled={busyAction === `resolve_zero_diff:${pm.id}`}
                                onClick={() =>
                                  void handleResolveZeroDiffKo(pm.id, 'a', teamA.name)
                                }
                                className="min-h-[40px] rounded-lg bg-[#C9A227] hover:bg-amber-400 px-2.5 text-xs font-black text-[#0F3D2E] disabled:opacity-50"
                              >
                                Chọn {teamA.name} thắng (Điểm Vàng)
                              </button>
                              <button
                                type="button"
                                data-testid={`resolve-zero-diff-b-${pm.id}`}
                                disabled={busyAction === `resolve_zero_diff:${pm.id}`}
                                onClick={() =>
                                  void handleResolveZeroDiffKo(pm.id, 'b', teamB.name)
                                }
                                className="min-h-[40px] rounded-lg bg-[#C9A227] hover:bg-amber-400 px-2.5 text-xs font-black text-[#0F3D2E] disabled:opacity-50"
                              >
                                Chọn {teamB.name} thắng (Điểm Vàng)
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div
                          data-testid={`ko-final-battle-banner-${pm.id}`}
                          className="rounded-xl border border-[#FACC15] bg-gradient-to-r from-[#C81E3A] to-[#9F1239] px-3 py-2 text-center text-xs font-black text-[#FDE68A] shadow-sm"
                        >
                          💥 HÒA TUYỆT ĐỐI 2–2 (HS 0) — KÍCH HOẠT FINAL BATTLE CHẠM 11!
                        </div>
                      )
                    ) : (
                      <div
                        data-testid={`ko-point-diff-banner-${pm.id}`}
                        className="rounded-xl border border-[#C9A227]/60 bg-white/10 px-3 py-1.5 text-center text-xs font-extrabold text-[#FDE68A] tabular-nums"
                      >
                        ⚖️ Hiệu số 4 trận: {teamA?.name ?? 'Đội A'} (
                        {evaluated.totalPointDiffA > 0
                          ? `+${evaluated.totalPointDiffA}`
                          : evaluated.totalPointDiffA}
                        ) vs {teamB?.name ?? 'Đội B'} (
                        {-evaluated.totalPointDiffA > 0
                          ? `+${-evaluated.totalPointDiffA}`
                          : -evaluated.totalPointDiffA}
                        )
                      </div>
                    )
                  )}

                  {pm.resolution_note && !isLegacyKoTiedTwoTwo && !isMlbTiedTwoTwo && (
                    <p className="text-[11px] font-semibold text-emerald-100/95 text-center">
                      {pm.resolution_note}
                    </p>
                  )}
                </div>

                {/* Child Sub-Matches List */}
                {!isCollapsed && (
                  <div className="divide-y divide-slate-100">
                    {pSubs.length === 0 ? (
                      <div className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span>
                          {teamA && teamB
                            ? 'Chưa khởi tạo các trận con cho cặp đấu đồng đội này.'
                            : 'Đang chờ xác định đủ 2 đội đi tiếp vào nhánh đấu này.'}
                        </span>
                        {isAdmin && teamA && teamB && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={busyAction === `spawn:${pm.id}`}
                            onClick={() => void handleSpawnSubMatchesForParent(pm.id)}
                            className="min-h-[38px] bg-[#0F3D2E] text-white text-xs font-bold"
                          >
                            {busyAction === `spawn:${pm.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            Khởi tạo trận con
                          </Button>
                        )}
                      </div>
                    ) : (
                      pSubs.map((sm) => {
                        const isCancelled = sm.status === 'cancelled';
                        const isDone =
                          sm.status === 'confirmed' || sm.status === 'walkover' || isCancelled;
                        const isCalling = sm.status === 'calling' && Boolean(sm.calling_started_at);
                        const elapsedSec =
                          isCalling && sm.calling_started_at
                            ? Math.floor(
                                (nowMs - new Date(sm.calling_started_at).getTime()) / 1000,
                              )
                            : 0;
                        const remainingSec = lateForfeitMinutes * 60 - elapsedSec;
                        const isLateExpired = isCalling && remainingSec <= 0;

                        const canPickA =
                          !isDone &&
                          Boolean(pm.team1_id) &&
                          (isAdmin || (pm.team1_id ? captainTeamIds.has(pm.team1_id) : false));
                        const canPickB =
                          !isDone &&
                          Boolean(pm.team2_id) &&
                          (isAdmin || (pm.team2_id ? captainTeamIds.has(pm.team2_id) : false));

                        const liveCallout =
                          (sm.live_state as { callout_text?: string } | null)?.callout_text ??
                          null;

                        return (
                          <div
                            key={sm.id}
                            data-testid={`team-sub-match-${sm.sub_code}-${sm.id}`}
                            className={`p-3 sm:p-3.5 space-y-2.5 ${
                              sm.is_tiebreaker
                                ? 'bg-gradient-to-r from-amber-50/80 via-rose-50/50 to-amber-50/80'
                                : 'bg-white'
                            }`}
                          >
                            {/* Top Row: Sub-match Label + Court + Countdown/Status */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-2.5 py-0.5 rounded-lg text-xs font-extrabold ${
                                    sm.is_tiebreaker
                                      ? 'bg-[#C81E3A] text-[#FDE68A]'
                                      : 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
                                  }`}
                                >
                                  #{sm.slot_order} • {sm.sub_label}
                                  {(() => {
                                    const w = resolveSubMatchPointWeight(
                                      sm.sub_code,
                                      sm.slot_order,
                                      isGroup && !isGroupTiebreaker,
                                      teamBattleConfig,
                                    );
                                    return w > 1 ? ` ★ ${w}đ` : '';
                                  })()}
                                </span>
                                {sm.scheduled_at && (
                                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-[11px] font-bold text-slate-600 tabular-nums">
                                    {sm.schedule_slot_code ? `${sm.schedule_slot_code} • ` : ''}
                                    {formatVietnamHHMM(sm.scheduled_at)}
                                  </span>
                                )}

                                {isAdmin && courts.length > 0 && !isDone ? (
                                  <button
                                    type="button"
                                    data-testid={`sub-match-reassign-btn-${sm.id}`}
                                    onClick={() =>
                                      setReassignSub({
                                        sub: sm,
                                        label: `${sm.sub_label} (${teamA?.name ?? 'Đội A'} vs ${teamB?.name ?? 'Đội B'})`,
                                      })
                                    }
                                    className="min-h-[34px] px-2.5 rounded-lg border border-[#0F3D2E]/25 bg-[#ECFDF5] hover:bg-emerald-100 text-[11px] font-extrabold text-[#0F3D2E] inline-flex items-center gap-1"
                                  >
                                    <span>
                                      {sm.court_id
                                        ? (courtNameMap.get(sm.court_id) ?? 'Sân')
                                        : 'Chưa gán sân'}
                                    </span>
                                    <ArrowLeftRight className="w-3 h-3" />
                                    <span>Đổi sân</span>
                                  </button>
                                ) : sm.court_id ? (
                                  <Badge variant="default">
                                    {courtNameMap.get(sm.court_id) ?? 'Sân'}
                                  </Badge>
                                ) : null}

                                {liveCallout && sm.status === 'in_progress' && (
                                  <span className="rounded-md bg-[#0F3D2E] px-2 py-0.5 text-[11px] font-black text-[#FACC15] tabular-nums">
                                    🏓 {liveCallout}
                                  </span>
                                )}
                              </div>

                              {/* 05:00 Calling Countdown or Status */}
                              {isCalling ? (
                                <span
                                  data-testid={`sub-match-countdown-${sm.id}`}
                                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-black tabular-nums ${
                                    isLateExpired
                                      ? 'bg-[#C81E3A] text-white animate-pulse'
                                      : 'bg-amber-100 border border-amber-300 text-amber-950'
                                  }`}
                                >
                                  <Timer className="w-3.5 h-3.5" />
                                  {isLateExpired
                                    ? `⚠️ Quá ${lateForfeitMinutes}p (Xử thua trễ)`
                                    : `Gọi sân: ${formatCountdown(remainingSec)}`}
                                </span>
                              ) : isCancelled ? (
                                <span className="text-[11px] font-extrabold text-slate-400">
                                  Đã hủy (Knock Out 3–0)
                                </span>
                              ) : isDone ? (
                                <span className="text-[11px] font-extrabold text-emerald-700">
                                  {sm.status === 'walkover' ? 'Xử thắng (WO)' : '✓ Đã chốt điểm'}
                                </span>
                              ) : sm.status === 'in_progress' ? (
                                <span className="text-[11px] font-extrabold text-amber-700">
                                  ● Đang thi đấu
                                </span>
                              ) : null}
                            </div>

                            {/* Middle Row: Pair A vs Score vs Pair B */}
                            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2">
                              <div className="min-w-0 space-y-1">
                                <p
                                  className={`text-xs sm:text-sm font-bold truncate ${
                                    sm.winner_side === 'a'
                                      ? 'text-[#0F3D2E]'
                                      : 'text-[#0F172A]'
                                  }`}
                                >
                                  {formatPairNames(
                                    sm.team_a_player_ids,
                                    teamA ? `Chờ chốt cặp (${teamA.name})` : 'Chờ đội A',
                                  )}
                                </p>
                                {canPickA && teamA && (
                                  <button
                                    type="button"
                                    data-testid={`pick-lineup-a-${sm.id}`}
                                    onClick={() =>
                                      setLineupModal({
                                        sub: sm,
                                        side: 'a',
                                        teamId: teamA.id,
                                        teamName: teamA.name,
                                        pickedIds: [...sm.team_a_player_ids],
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#0F3D2E] hover:underline"
                                  >
                                    <Users className="w-3 h-3" />
                                    {sm.team_a_player_ids.length === 2
                                      ? 'Đổi cặp A'
                                      : '+ Chọn cặp A'}
                                  </button>
                                )}
                              </div>

                              <div
                                data-testid={`sub-match-score-${sm.id}`}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-base sm:text-lg font-black text-[#0F172A] tabular-nums shadow-2xs"
                              >
                                {sm.score_a} – {sm.score_b}
                              </div>

                              <div className="min-w-0 text-right space-y-1">
                                <p
                                  className={`text-xs sm:text-sm font-bold truncate ${
                                    sm.winner_side === 'b'
                                      ? 'text-[#0F3D2E]'
                                      : 'text-[#0F172A]'
                                  }`}
                                >
                                  {formatPairNames(
                                    sm.team_b_player_ids,
                                    teamB ? `Chờ chốt cặp (${teamB.name})` : 'Chờ đội B',
                                  )}
                                </p>
                                {canPickB && teamB && (
                                  <button
                                    type="button"
                                    data-testid={`pick-lineup-b-${sm.id}`}
                                    onClick={() =>
                                      setLineupModal({
                                        sub: sm,
                                        side: 'b',
                                        teamId: teamB.id,
                                        teamName: teamB.name,
                                        pickedIds: [...sm.team_b_player_ids],
                                      })
                                    }
                                    className="inline-flex items-center justify-end gap-1 text-[11px] font-extrabold text-[#0F3D2E] hover:underline"
                                  >
                                    <Users className="w-3 h-3" />
                                    {sm.team_b_player_ids.length === 2
                                      ? 'Đổi cặp B'
                                      : '+ Chọn cặp B'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Substitution Audit Trail Pills */}
                            {Array.isArray(sm.substitution_logs) &&
                              sm.substitution_logs.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {sm.substitution_logs.map((log, lIdx) => (
                                    <span
                                      key={lIdx}
                                      className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10.5px] font-semibold text-amber-950"
                                    >
                                      ⏱ Thay người ({log.side === 'a' ? 'Đội A' : 'Đội B'}):{' '}
                                      {log.player_out_name ?? 'VĐV'} →{' '}
                                      <strong>{log.player_in_name ?? 'VĐV'}</strong>
                                    </span>
                                  ))}
                                </div>
                              )}

                            {/* Read-only Dream Breaker order / Team Battle segments */}
                            {(() => {
                              const smMode = detectLineupMode(sm.sub_code, sm.category_type);
                              if (smMode === 'dreambreaker') {
                                const ordA = getDreambreakerOrderIds(sm.lineup_metadata, sm.team_a_player_ids, 'a');
                                const ordB = getDreambreakerOrderIds(sm.lineup_metadata, sm.team_b_player_ids, 'b');
                                if (ordA.length > 0 || ordB.length > 0) {
                                  return (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-xl bg-amber-50/80 border border-amber-200 px-3 py-2 text-[11px] text-amber-950">
                                      <div className="truncate">
                                        <strong>Thứ tự A:</strong>{' '}
                                        {ordA.map((id, i) => `#${i + 1} ${playerInfoById.get(id)?.name ?? 'VĐV'}`).join(' · ')}
                                      </div>
                                      <div className="truncate sm:text-right">
                                        <strong>Thứ tự B:</strong>{' '}
                                        {ordB.map((id, i) => `#${i + 1} ${playerInfoById.get(id)?.name ?? 'VĐV'}`).join(' · ')}
                                      </div>
                                    </div>
                                  );
                                }
                              } else if (smMode === 'team_battle') {
                                const segs = parseLineupSegments(sm.lineup_metadata);
                                if (segs.length > 0) {
                                  return (
                                    <div className="flex flex-wrap gap-1.5">
                                      {segs.map((seg) => (
                                        <span
                                          key={seg.segment_order}
                                          className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10.5px] font-semibold text-[#0F3D2E] tabular-nums"
                                        >
                                          #{seg.segment_order} {seg.label}:{' '}
                                          {seg.team_a_player_ids.map((id) => playerInfoById.get(id)?.name ?? 'VĐV').join(' + ') || 'Chờ A'} vs{' '}
                                          {seg.team_b_player_ids.map((id) => playerInfoById.get(id)?.name ?? 'VĐV').join(' + ') || 'Chờ B'}
                                        </span>
                                      ))}
                                    </div>
                                  );
                                }
                              }
                              return null;
                            })()}

                            {/* BTC Action Buttons Row (>= 44px touch targets) */}
                            {isAdmin && teamA && teamB && !isCancelled && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
                                <button
                                  type="button"
                                  data-testid={`open-lineup-sheet-btn-${sm.id}`}
                                  onClick={() => setLineupSheetSubId(sm.id)}
                                  className={`min-h-[44px] rounded-xl border px-2 text-xs font-extrabold inline-flex items-center justify-center gap-1 ${
                                    isSubMatchLineupIncomplete({
                                      subCode: sm.sub_code,
                                      categoryType: sm.category_type,
                                      teamAIds: sm.team_a_player_ids,
                                      teamBIds: sm.team_b_player_ids,
                                      lineupMetadata: sm.lineup_metadata,
                                    })
                                      ? 'border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950'
                                      : 'border-[#0F3D2E]/25 bg-emerald-50 hover:bg-emerald-100 text-[#0F3D2E]'
                                  }`}
                                >
                                  <Users className="w-3.5 h-3.5" />
                                  <span>
                                    {isSubMatchLineupIncomplete({
                                      subCode: sm.sub_code,
                                      categoryType: sm.category_type,
                                      teamAIds: sm.team_a_player_ids,
                                      teamBIds: sm.team_b_player_ids,
                                      lineupMetadata: sm.lineup_metadata,
                                    })
                                      ? '⚠️ Chọn VĐV'
                                      : '✏️ Sửa VĐV'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`call-court-btn-${sm.id}`}
                                  disabled={isDone || busyAction === `call:${sm.id}`}
                                  onClick={() => void handleCallCourt(sm)}
                                  className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2 text-xs font-extrabold text-amber-950 inline-flex items-center justify-center gap-1 disabled:opacity-40"
                                >
                                  {busyAction === `call:${sm.id}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Megaphone className="w-3.5 h-3.5 text-[#C81E3A]" />
                                  )}
                                  <span>📢 Gọi sân</span>
                                </button>

                                <button
                                  type="button"
                                  data-testid={`start-landscape-sub-btn-${sm.id}`}
                                  disabled={isDone}
                                  onClick={() => openLandscapeReferee(pm, sm)}
                                  className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-2 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1 disabled:opacity-40"
                                >
                                  <span>🏓 Bắt trận (Sân Ngang)</span>
                                </button>

                                <button
                                  type="button"
                                  data-testid={`quick-score-sub-btn-${sm.id}`}
                                  onClick={() => openQuickScore(sm)}
                                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-2 text-xs font-extrabold text-slate-800 inline-flex items-center justify-center gap-1"
                                >
                                  <Edit3 className="w-3.5 h-3.5 text-[#0F3D2E]" />
                                  <span>{isDone ? 'Sửa điểm' : 'Nhập điểm nhanh'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 1-Tap Lineup Picker Modal (XD / XD1 / XD2 / Final Battle) */}
      {lineupModal && (() => {
        const team = teamMap.get(lineupModal.teamId);
        const roster = (team?.members ?? []).filter((m) => Boolean(m.player_id));
        return (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="team-battle-lineup-modal"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setLineupModal(null)}
          >
            <div
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-4 space-y-3 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#C9A227]">
                    {lineupModal.sub.sub_label}
                  </p>
                  <h4 className="text-sm font-extrabold text-[#0F3D2E]">
                    Chọn 2 VĐV ra sân — {lineupModal.teamName}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setLineupModal(null)}
                  className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-slate-600">
                {lineupModal.sub.category_type === 'mixed_doubles'
                  ? 'Chọn đúng 1 Nam + 1 Nữ từ danh sách 4 VĐV của đội:'
                  : 'Chọn 2 VĐV từ danh sách 4 VĐV chính thức của đội:'}
              </p>

              <div className="space-y-2">
                {roster.map((mb) => {
                  const pid = mb.player_id!;
                  const picked = lineupModal.pickedIds.includes(pid);
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => {
                        setLineupModal((cur) => {
                          if (!cur) return null;
                          if (cur.pickedIds.includes(pid)) {
                            return {
                              ...cur,
                              pickedIds: cur.pickedIds.filter((x) => x !== pid),
                            };
                          }
                          const next =
                            cur.pickedIds.length >= 2
                              ? [cur.pickedIds[1]!, pid]
                              : [...cur.pickedIds, pid];
                          return { ...cur, pickedIds: next };
                        });
                      }}
                      className={`w-full min-h-[48px] rounded-xl border px-3.5 py-2 flex items-center justify-between text-left text-sm font-bold transition ${
                        picked
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <span>
                        {mb.name}{' '}
                        <span className="text-xs font-semibold text-slate-500">
                          ({mb.gender === 'female' ? '♀ Nữ' : '♂ Nam'})
                        </span>
                      </span>
                      {picked && <Check className="w-4 h-4 text-[#0F3D2E]" />}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLineupModal(null)}
                  className="min-h-[48px]"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  data-testid="save-sub-lineup-btn"
                  disabled={lineupSaving || lineupModal.pickedIds.length !== 2}
                  onClick={() => void handleSaveLineup()}
                  className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold"
                >
                  {lineupSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Chốt cặp ra sân
                </Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Score Modal (1 game touch 11, no win-by-2 + late walkover) */}
      {quickEditSub && (() => {
        const parent = parentMatches.find((m) => m.id === quickEditSub.parent_match_id);
        const nameA = parent?.team1_id ? (teamMap.get(parent.team1_id)?.name ?? 'Đội A') : 'Đội A';
        const nameB = parent?.team2_id ? (teamMap.get(parent.team2_id)?.name ?? 'Đội B') : 'Đội B';
        const wasFinalized =
          quickEditSub.status === 'confirmed' || quickEditSub.status === 'walkover';

        return (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="quick-sub-score-modal"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setQuickEditSub(null)}
          >
            <form
              onSubmit={handleQuickSubmitScore}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-4 space-y-3.5 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#C9A227]">
                    {quickEditSub.sub_label} •{' '}
                    {isMlb && (quickEditSub.is_tiebreaker || quickEditSub.sub_code === 'DREAMBREAKER')
                      ? '1 game • Rally chạm 21 (Cách 2)'
                      : isMlb && mlbConfig?.sub_matches[0]?.win_by_two !== false
                        ? '1 game • Quốc tế 11 (Cách 2)'
                        : '1 game chạm 11 (Không cách 2)'}
                  </p>
                  <h4 className="text-sm font-extrabold text-[#0F3D2E]">
                    {nameA} vs {nameB}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickEditSub(null)}
                  className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 block truncate">
                    {nameA}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    data-testid="quick-sub-score-a"
                    disabled={quickWalkoverSide !== null}
                    value={quickA}
                    onChange={(e) => setQuickA(e.target.value)}
                    className="w-full min-h-[52px] rounded-xl border border-slate-200 text-center text-2xl font-black text-[#0F3D2E] tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 block truncate">
                    {nameB}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    data-testid="quick-sub-score-b"
                    disabled={quickWalkoverSide !== null}
                    value={quickB}
                    onChange={(e) => setQuickB(e.target.value)}
                    className="w-full min-h-[52px] rounded-xl border border-slate-200 text-center text-2xl font-black text-[#0F3D2E] tabular-nums"
                  />
                </div>
              </div>

              {/* Quick preset pills */}
              <div className="flex flex-wrap gap-1.5">
                {(isMlb && (quickEditSub.is_tiebreaker || quickEditSub.sub_code === 'DREAMBREAKER')
                  ? [
                      [21, 19],
                      [21, 17],
                      [21, 15],
                      [19, 21],
                    ]
                  : isMlb && mlbConfig?.sub_matches[0]?.win_by_two !== false
                    ? [
                        [11, 9],
                        [11, 6],
                        [12, 10],
                        [9, 11],
                      ]
                    : [
                        [11, 10],
                        [11, 8],
                        [11, 6],
                        [10, 11],
                        [8, 11],
                      ]
                ).map(([a, b]) => (
                  <button
                    key={`${a}-${b}`}
                    type="button"
                    onClick={() => {
                      setQuickWalkoverSide(null);
                      setQuickA(String(a));
                      setQuickB(String(b));
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 tabular-nums"
                  >
                    {a}–{b}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setQuickWalkoverSide((cur) => (cur === 'a' ? null : 'a'))
                  }
                  className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold ${
                    quickWalkoverSide === 'a'
                      ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                      : 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                  }`}
                >
                  WO: {nameA} thắng (11–0)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setQuickWalkoverSide((cur) => (cur === 'b' ? null : 'b'))
                  }
                  className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold ${
                    quickWalkoverSide === 'b'
                      ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                      : 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                  }`}
                >
                  WO: {nameB} thắng (0–11)
                </button>
              </div>

              {wasFinalized && (
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">
                    Lý do điều chỉnh điểm đã chốt *
                  </label>
                  <input
                    type="text"
                    required
                    value={quickReason}
                    onChange={(e) => setQuickReason(e.target.value)}
                    placeholder="VD: Điều chỉnh theo biên bản trọng tài sân..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 px-3 text-base"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setQuickEditSub(null)}
                  className="min-h-[48px]"
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  data-testid="confirm-quick-sub-score-btn"
                  disabled={quickSaving}
                  className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold"
                >
                  {quickSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Flame className="w-4 h-4 text-[#C9A227]" />
                  )}
                  Chốt điểm trận con
                </Button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Pro MLB Lineup Sheet Modal */}
      {mlbSheetTarget && (() => {
        const p = mlbSheetTarget.parent;
        const ls = p.lineup_state as
          | { side_a?: MlbSideLineupSnapshot; side_b?: MlbSideLineupSnapshot }
          | null
          | undefined;
        const tA = p.team1_id ? teamMap.get(p.team1_id) : null;
        const tB = p.team2_id ? teamMap.get(p.team2_id) : null;
        return (
          <MlbLineupSheet
            open
            mode={mlbSheetTarget.mode}
            parentMatchId={p.id}
            mlbConfig={mlbConfig}
            isAdmin={isAdmin}
            captainTeamIds={captainTeamIds}
            initialSide={mlbSheetTarget.initialSide}
            teamA={
              tA
                ? {
                    id: tA.id,
                    name: tA.name,
                    members: (tA.members ?? []).map((m) => ({
                      player_id: m.player_id,
                      profile_id: m.profile_id,
                      name: m.name,
                      gender: m.gender,
                      role: m.role,
                    })),
                    initialLineup: ls?.side_a ?? null,
                  }
                : null
            }
            teamB={
              tB
                ? {
                    id: tB.id,
                    name: tB.name,
                    members: (tB.members ?? []).map((m) => ({
                      player_id: m.player_id,
                      profile_id: m.profile_id,
                      name: m.name,
                      gender: m.gender,
                      role: m.role,
                    })),
                    initialLineup: ls?.side_b ?? null,
                  }
                : null
            }
            onClose={() => setMlbSheetTarget(null)}
            onSaved={(msg) => {
              setMlbSheetTarget(null);
              setBanner({ type: 'ok', text: msg });
              void fetchSubMatches();
              onRefreshParent?.();
            }}
          />
        );
      })()}

      {/* Team Roster Bottom Sheet */}
      {rosterSheetTeamId && (() => {
        const team = teamMap.get(rosterSheetTeamId);
        if (!team) return null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="mlb-team-roster-sheet"
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
            onClick={() => setRosterSheetTeamId(null)}
          >
            <div
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-4 space-y-3 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider text-[#C9A227]">
                    Đội hình đăng ký ({(team.members ?? []).length} VĐV)
                  </p>
                  <h4 className="text-base font-extrabold text-[#0F3D2E]">{team.name}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setRosterSheetTeamId(null)}
                  className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1.5 max-h-[60dvh] overflow-y-auto">
                {(team.members ?? []).map((mb, i) => {
                  const badge =
                    mb.role === 'captain'
                      ? { label: 'Đội trưởng', cls: 'bg-[#0F3D2E] text-[#FDE68A]' }
                      : mb.role === 'substitute'
                        ? { label: 'Dự bị', cls: 'bg-amber-100 text-amber-900' }
                        : null;
                  const inner = (
                    <div className="w-full min-h-[46px] rounded-xl border border-slate-200 px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50">
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black shrink-0 ${
                            mb.gender === 'female'
                              ? 'bg-rose-100 text-[#C81E3A]'
                              : 'bg-emerald-100 text-[#0F3D2E]'
                          }`}
                        >
                          {mb.gender === 'female' ? '♀ Nữ' : '♂ Nam'}
                        </span>
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {mb.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {badge && (
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        )}
                        {mb.profile_id && (
                          <span className="text-[11px] font-bold text-[#165B43]">Hồ sơ →</span>
                        )}
                      </div>
                    </div>
                  );
                  return mb.profile_id ? (
                    <Link
                      key={mb.player_id ?? i}
                      href={`/members/${mb.profile_id}`}
                      onClick={() => setRosterSheetTeamId(null)}
                      className="block"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div key={mb.player_id ?? i}>{inner}</div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Landscape Referee Court (844x390) with Time Out / Substitution */}
      <TournamentLandscapeRefereeModal
        open={Boolean(refereeTarget)}
        match={refereeTarget}
        canEditRules={false}
        onClose={() => setRefereeTarget(null)}
        onUpdated={async () => {
          await fetchSubMatches();
          onRefreshParent?.();
        }}
        onFinalized={(res) => {
          setRefereeTarget(null);
          setBanner({ type: 'ok', text: `🏓 ${res.summaryText}` });
          void fetchSubMatches();
          onRefreshParent?.();
        }}
      />

      {lineupSheetSubId && (
        <TeamLineupPickerSheet
          open={Boolean(lineupSheetSubId)}
          subMatchId={lineupSheetSubId}
          onClose={() => setLineupSheetSubId(null)}
          onSaved={async () => {
            setBanner({
              type: 'ok',
              text: '✓ Đã cập nhật danh sách VĐV ra sân.',
            });
            await fetchSubMatches();
            onRefreshParent?.();
          }}
        />
      )}

      {reassignSub && (
        <CourtReassignSheet
          open={Boolean(reassignSub)}
          tournamentId={tournamentId}
          tournamentSlug={tournamentSlug}
          targetType="sub_match"
          targetId={reassignSub.sub.id}
          matchLabel={reassignSub.label}
          currentCourtId={reassignSub.sub.court_id}
          courts={courts}
          matches={parentMatches}
          subMatches={subMatches}
          teamMap={new Map(teams.map((t) => [t.id, t.name]))}
          onClose={() => setReassignSub(null)}
          onSuccess={({ newCourtId, newCourtName, swapped }) => {
            setBanner({
              type: 'ok',
              text: swapped
                ? `Đã hoán đổi sang ${newCourtName ?? 'sân mới'} (giữ nguyên tỷ số).`
                : newCourtId
                  ? `Đã chuyển trận con sang ${newCourtName ?? 'sân mới'}.`
                  : 'Đã đưa trận con về hàng chờ.',
            });
            void fetchSubMatches();
            onRefreshParent?.();
          }}
        />
      )}
    </div>
  );
}
