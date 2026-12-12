'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Flame,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  ShieldAlert,
  Sparkles,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  CLUB_BATTLE_CATEGORY_META,
  CLUB_BATTLE_PART1_CATEGORY_ORDER,
  CLUB_BATTLE_RELAY_LABELS,
  computeClubBattleConfigPreview,
  computeClubVsClubSummary,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  estimateClubBattleDurationMinutes,
  evaluateTeamBattleRelayState,
  parseClubVsClubBattleConfig,
  type ClubBattleLineupSlots,
  type ClubBattlePart1Category,
  type ClubBattleRelayTurnRecord,
  type ClubBattleRosterPlayer,
  type ClubVsClubBattleConfig,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getPublicAppUrl } from '@/lib/app-url';
import { isClubVsClubBattleFormat } from '@/lib/utils';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CaptainClubBattleLineupForm } from '@/components/tournaments/captain-club-battle-lineup-form';
import { ClubBattleConfigEditor } from '@/components/tournaments/club-battle-config-editor';
import { ClubBattleLineupBuilder } from '@/components/tournaments/club-battle-lineup-builder';
import {
  CLUB_BATTLE_TRIM_REASON_PRESETS,
  ClubBattleTrimSheet,
} from '@/components/tournaments/club-battle-trim-sheet';
import { ClubBattleScheduleImportModal } from '@/components/tournaments/club-battle-schedule-import-modal';
import {
  TournamentLandscapeRefereeModal,
  type TournamentRefereeMatchInput,
} from '@/components/tournaments/tournament-landscape-referee-modal';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import type {
  TeamBattleParentMatchCardItem,
  TeamBattleRosterPerson,
} from '@/components/tournaments/team-battle-match-center';
import type { DynamicCourtItem } from '@/lib/tournaments/dynamic-courts';

export interface ClubBattleMatchCenterProps {
  tournamentId: string;
  tournamentName?: string;
  tournamentStartDate?: string | null;
  eventId: string;
  isAdmin: boolean;
  clubBattleConfig?: unknown;
  courts: DynamicCourtItem[];
  teams: Array<{
    id: string;
    name: string;
    members?: TeamBattleRosterPerson[];
  }>;
  parentMatch: TeamBattleParentMatchCardItem | null;
  initialSubMatches: TeamBattleSubMatchRow[];
  autoOpenImportSignal?: number;
  onRefreshParent?: () => void;
  onOpenScheduleTab?: () => void;
}

interface ClubBattleRosterRow {
  id: string;
  team_id: string;
  roster_players: Array<{ player_id: string; name: string; gender: string }>;
  lineup_slots: ClubBattleLineupSlots;
  slot_assignments?: Array<{ category_code: string }>;
  lineup_locked: boolean;
}

interface CaptainTeamMetaRow {
  id: string;
  name: string;
  seed: number | null;
  captain_lineup_token: string | null;
  lineup_submitted_at: string | null;
  lineup_locked_at: string | null;
}

function summarizeTeamCategoryCounts(
  roster: ClubBattleRosterRow | undefined,
): Record<ClubBattlePart1Category, number> {
  const counts: Record<ClubBattlePart1Category, number> = {
    MD: 0,
    WD: 0,
    XD: 0,
    MS: 0,
    WS: 0,
  };
  if (!roster) return counts;
  if (Array.isArray(roster.slot_assignments) && roster.slot_assignments.length > 0) {
    for (const item of roster.slot_assignments) {
      const code = item.category_code as ClubBattlePart1Category;
      if (code in counts) counts[code] += 1;
    }
    return counts;
  }
  const slots = roster.lineup_slots ?? {};
  for (const code of CLUB_BATTLE_PART1_CATEGORY_ORDER) {
    for (let i = 1; i <= 10; i++) {
      const arr = slots[`${code}${i}`];
      if (Array.isArray(arr) && arr.filter(Boolean).length > 0) {
        counts[code] += 1;
      }
    }
  }
  return counts;
}

type Part1Filter = 'ALL' | ClubBattlePart1Category;

export function ClubBattleMatchCenter({
  tournamentId,
  tournamentName,
  tournamentStartDate,
  eventId,
  isAdmin,
  clubBattleConfig,
  courts,
  teams,
  parentMatch,
  initialSubMatches,
  autoOpenImportSignal = 0,
  onRefreshParent,
  onOpenScheduleTab,
}: ClubBattleMatchCenterProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClubBattleEvent = useMemo(
    () =>
      isClubVsClubBattleFormat({
        club_battle_config: clubBattleConfig,
      }),
    [clubBattleConfig],
  );
  const parsedPropCfg = useMemo(
    () =>
      parseClubVsClubBattleConfig(clubBattleConfig) ??
      DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
    [clubBattleConfig],
  );
  const [liveCbCfg, setLiveCbCfg] = useState<ClubVsClubBattleConfig>(parsedPropCfg);
  useEffect(() => {
    setLiveCbCfg(parsedPropCfg);
  }, [parsedPropCfg]);
  const cbCfg = liveCbCfg;

  const [btcConfigOpen, setBtcConfigOpen] = useState(false);
  const [savingBtcCfg, setSavingBtcCfg] = useState(false);
  const [draftCfg, setDraftCfg] = useState<ClubVsClubBattleConfig>(parsedPropCfg);

  useEffect(() => {
    setDraftCfg(liveCbCfg);
  }, [liveCbCfg]);

  // Extra match modal / form state
  const [extraFormOpen, setExtraFormOpen] = useState(false);
  const [extraCat, setExtraCat] = useState<ClubBattlePart1Category>('MD');
  const [extraA1, setExtraA1] = useState('');
  const [extraA2, setExtraA2] = useState('');
  const [extraB1, setExtraB1] = useState('');
  const [extraB2, setExtraB2] = useState('');
  const [extraReason, setExtraReason] = useState('');
  const [addingExtra, setAddingExtra] = useState(false);

  // Cancel / bulk trim / restore state
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>(
    CLUB_BATTLE_TRIM_REASON_PRESETS[0],
  );
  const [submittingCancel, setSubmittingCancel] = useState(false);
  const [trimSheetOpen, setTrimSheetOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [cancelledDrawerOpen, setCancelledDrawerOpen] = useState(false);

  useEffect(() => {
    if (autoOpenImportSignal > 0 && isAdmin && isClubBattleEvent) {
      setImportModalOpen(true);
    }
  }, [autoOpenImportSignal, isAdmin, isClubBattleEvent]);

  // Captain Portal links & BTC assist editor
  const [captainTeams, setCaptainTeams] = useState<CaptainTeamMetaRow[]>([]);
  const [copiedTeamTokenId, setCopiedTeamTokenId] = useState<string | null>(null);
  const [rotatingTokenTeamId, setRotatingTokenTeamId] = useState<string | null>(null);
  const [btcAssistToken, setBtcAssistToken] = useState<string | null>(null);

  const [subMatches, setSubMatches] = useState<TeamBattleSubMatchRow[]>(initialSubMatches);
  const [rosters, setRosters] = useState<ClubBattleRosterRow[]>([]);
  const [subTab, setSubTab] = useState<'part1' | 'part2'>('part1');
  useEffect(() => {
    if (!cbCfg.part2_team_battle.enabled && subTab === 'part2') {
      setSubTab('part1');
    }
  }, [cbCfg.part2_team_battle.enabled, subTab]);
  const [part1Filter, setPart1Filter] = useState<Part1Filter>('ALL');
  const [lineupPanelOpen, setLineupPanelOpen] = useState<boolean>(
    isAdmin && initialSubMatches.length === 0,
  );
  const [activeClubEditIdx, setActiveClubEditIdx] = useState<0 | 1>(0);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [refereeSubId, setRefereeSubId] = useState<string | null>(null);

  useEffect(() => {
    setSubMatches(initialSubMatches);
  }, [initialSubMatches]);

  const reloadData = useCallback(async () => {
    const [{ data: smRows }, { data: rosterRows }, { data: tmRows }] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('team_sub_matches')
        .select('*')
        .eq('event_id', eventId)
        .order('slot_order', { ascending: true }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('club_battle_rosters')
        .select('id, team_id, roster_players, lineup_slots, slot_assignments, lineup_locked')
        .eq('event_id', eventId),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('teams')
        .select('id, name, seed, captain_lineup_token, lineup_submitted_at, lineup_locked_at')
        .eq('category_id', eventId)
        .eq('withdrawn', false)
        .order('seed', { ascending: true })
        .order('created_at', { ascending: true }),
    ]);

    if (Array.isArray(smRows)) {
      setSubMatches(smRows as TeamBattleSubMatchRow[]);
    }
    if (Array.isArray(rosterRows)) {
      setRosters(rosterRows as ClubBattleRosterRow[]);
    }
    if (Array.isArray(tmRows)) {
      setCaptainTeams(tmRows as CaptainTeamMetaRow[]);
    }
  }, [supabase, eventId]);

  useEffect(() => {
    void reloadData();
  }, [reloadData]);

  useEffect(() => {
    if (!isAdmin) return;
    const needsEnsure =
      captainTeams.length < 2 || captainTeams.some((t) => !t.captain_lineup_token);
    if (!needsEnsure) return;
    let active = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    void (supabase as any)
      .rpc('ensure_club_battle_teams', { p_event_id: eventId })
      .then(({ data }: { data?: { teams?: CaptainTeamMetaRow[] } }) => {
        if (active && Array.isArray(data?.teams)) {
          setCaptainTeams(data.teams);
        }
      });
    return () => {
      active = false;
    };
  }, [isAdmin, supabase, eventId, captainTeams]);

  useRealtimeResync(
    `club-battle-${eventId}`,
    reloadData,
    [
      { event: '*', table: 'team_sub_matches', filter: `event_id=eq.${eventId}` },
      { event: '*', table: 'club_battle_rosters', filter: `event_id=eq.${eventId}` },
      { event: '*', table: 'matches', filter: `category_id=eq.${eventId}` },
    ],
  );

  const teamA = teams.find((t) => t.id === parentMatch?.team1_id) ?? teams[0] ?? null;
  const teamB = teams.find((t) => t.id === parentMatch?.team2_id) ?? teams[1] ?? null;
  const teamAName = teamA?.name || 'CLB Đội A';
  const teamBName = teamB?.name || 'CLB Đội B';

  const rosterByTeamId = useMemo(
    () => new Map(rosters.map((r) => [r.team_id, r])),
    [rosters],
  );

  const playerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teams) {
      for (const m of t.members ?? []) {
        if (m.player_id) map.set(m.player_id, m.name);
      }
    }
    for (const r of rosters) {
      for (const rp of r.roster_players ?? []) {
        if (rp.player_id) map.set(rp.player_id, rp.name);
      }
    }
    return map;
  }, [teams, rosters]);

  const courtMap = useMemo(
    () => new Map(courts.map((c) => [c.id, c.name])),
    [courts],
  );

  const part1Subs = useMemo(
    () =>
      subMatches.filter(
        (sm) => sm.sub_code !== 'TEAM_BATTLE_75' && sm.sub_code !== 'EXTRA_RALLY_11',
      ),
    [subMatches],
  );

  const teamBattleSub = useMemo(
    () => subMatches.find((sm) => sm.sub_code === 'TEAM_BATTLE_75') ?? null,
    [subMatches],
  );

  const extraRallySub = useMemo(
    () => subMatches.find((sm) => sm.sub_code === 'EXTRA_RALLY_11') ?? null,
    [subMatches],
  );

  const summary = useMemo(
    () => computeClubVsClubSummary(part1Subs, teamBattleSub, cbCfg),
    [part1Subs, teamBattleSub, cbCfg],
  );

  const activePart1Subs = useMemo(
    () => part1Subs.filter((sm) => sm.status !== 'cancelled'),
    [part1Subs],
  );

  const cancelledPart1Subs = useMemo(
    () => part1Subs.filter((sm) => sm.status === 'cancelled'),
    [part1Subs],
  );

  const activeOperationalCourtsCount = useMemo(() => {
    const openCount = courts.filter(
      (c) => c.status !== 'maintenance' && c.status !== 'disabled' && c.is_active !== false,
    ).length;
    return Math.max(1, openCount || courts.length || 1);
  }, [courts]);

  const estimatedDurationMinutes = useMemo(
    () =>
      estimateClubBattleDurationMinutes(
        activePart1Subs.length,
        activeOperationalCourtsCount,
        15,
      ),
    [activePart1Subs.length, activeOperationalCourtsCount],
  );

  const filteredPart1 = useMemo(() => {
    if (part1Filter === 'ALL') return activePart1Subs;
    return activePart1Subs.filter((sm) => sm.sub_code.startsWith(`${part1Filter}_`));
  }, [activePart1Subs, part1Filter]);

  const configPreview = useMemo(() => computeClubBattleConfigPreview(cbCfg), [cbCfg]);

  const part1Counts = useMemo(
    () => ({
      ALL: part1Subs.filter((sm) => sm.status !== 'cancelled').length,
      MD: part1Subs.filter((sm) => sm.sub_code.startsWith('MD_') && sm.status !== 'cancelled').length,
      WD: part1Subs.filter((sm) => sm.sub_code.startsWith('WD_') && sm.status !== 'cancelled').length,
      XD: part1Subs.filter((sm) => sm.sub_code.startsWith('XD_') && sm.status !== 'cancelled').length,
      MS: part1Subs.filter((sm) => sm.sub_code.startsWith('MS_') && sm.status !== 'cancelled').length,
      WS: part1Subs.filter((sm) => sm.sub_code.startsWith('WS_') && sm.status !== 'cancelled').length,
    }),
    [part1Subs],
  );

  const relayEval = useMemo(() => {
    const scoreA = teamBattleSub?.score_a ?? 0;
    const scoreB = teamBattleSub?.score_b ?? 0;
    const rawTurns = (
      teamBattleSub?.live_state as { relay_turns?: unknown } | null | undefined
    )?.relay_turns;
    const turns = Array.isArray(rawTurns)
      ? (rawTurns as ClubBattleRelayTurnRecord[])
      : [];
    return evaluateTeamBattleRelayState(scoreA, scoreB, turns, cbCfg);
  }, [teamBattleSub, cbCfg]);

  const masterRosterA = useMemo((): Array<
    PickleballCourtPlayer & { gender?: string | null }
  > => {
    const r = teamA ? rosterByTeamId.get(teamA.id) : null;
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        id: p.player_id,
        name: p.name,
        gender: p.gender,
      }));
    }
    return (teamA?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({ id: m.player_id, name: m.name, gender: m.gender }));
  }, [teamA, rosterByTeamId]);

  const masterRosterB = useMemo((): Array<
    PickleballCourtPlayer & { gender?: string | null }
  > => {
    const r = teamB ? rosterByTeamId.get(teamB.id) : null;
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        id: p.player_id,
        name: p.name,
        gender: p.gender,
      }));
    }
    return (teamB?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({ id: m.player_id, name: m.name, gender: m.gender }));
  }, [teamB, rosterByTeamId]);

  const handleGenerateSchedule = async () => {
    setActionError('');
    setActionNotice('');
    setGenerating(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'generate_club_battle_schedule',
        { p_event_id: eventId },
      );
      if (error) {
        const msg = error.message ?? 'Không thể sinh lịch thi đấu.';
        if (msg.includes('TWO_CLUB_LINEUPS_REQUIRED') || msg.includes('TWO_CLUB_TEAMS_REQUIRED')) {
          setActionError('Cần lưu đủ đội hình của cả 2 CLB trước khi sinh lịch.');
        } else if (msg.includes('SCHEDULE_ALREADY_HAS_RESULTS')) {
          setActionError('Đã có trận đang đánh hoặc đã chốt điểm — không thể sinh đè lịch mới.');
        } else if (msg.includes('CATEGORY_PAIR_COUNT_MISMATCH:')) {
          const parts = msg.split('CATEGORY_PAIR_COUNT_MISMATCH:')[1]?.split(':') ?? [];
          const code = parts[0] as ClubBattlePart1Category | undefined;
          const catTitle = (code && CLUB_BATTLE_CATEGORY_META[code]?.label) || code || 'nội dung';
          setActionError(
            `Số cặp ${catTitle} giữa 2 CLB đang lệch nhau (${parts[1] ?? '?'} vs ${parts[2] ?? '?'}). Nhờ Đội trưởng/BTC điều chỉnh cho khớp trước khi khóa lịch.`,
          );
        } else {
          setActionError(msg);
        }
        return;
      }
      const res = (data ?? {}) as { part1_count?: number; part2_enabled?: boolean };
      setActionNotice(
        `Đã sinh ${res.part1_count ?? configPreview.part1MatchesCount} trận Phần 1${
          res.part2_enabled !== false
            ? ` + 1 trận Team Battle ${cbCfg.part2_team_battle.target_score} điểm!`
            : '!'
        }`,
      );
      setLineupPanelOpen(false);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveBtcConfig = async () => {
    setActionError('');
    setActionNotice('');
    setSavingBtcCfg(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'update_club_battle_config',
        {
          p_event_id: eventId,
          p_club_battle_config: draftCfg,
        },
      );
      if (error) {
        const msg = error.message ?? 'Không thể lưu thiết lập BTC.';
        if (msg.includes('PART1_SCHEDULE_LOCKED')) {
          setActionError('Phần 1 đã có trận đang đấu/hoàn tất — không thể thay đổi số cặp Phần 1.');
        } else if (msg.includes('TEAM_BATTLE_ALREADY_STARTED')) {
          setActionError('Trận Team Battle đã có điểm — không thể đổi luật chuyển lượt.');
        } else {
          setActionError(msg);
        }
        return;
      }
      const nextRaw = (data as { club_battle_config?: unknown } | null)?.club_battle_config;
      const nextParsed = parseClubVsClubBattleConfig(nextRaw);
      if (nextParsed) {
        setLiveCbCfg(nextParsed);
      }
      setActionNotice('Đã lưu thiết lập Giao lưu 2 CLB!');
      setBtcConfigOpen(false);
      await reloadData();
      onRefreshParent?.();
    } finally {
      setSavingBtcCfg(false);
    }
  };

  const handleAddExtraMatch = async () => {
    setActionError('');
    setActionNotice('');
    const meta = CLUB_BATTLE_CATEGORY_META[extraCat];
    const teamAPids = meta.teamSize === 1 ? [extraA1] : [extraA1, extraA2];
    const teamBPids = meta.teamSize === 1 ? [extraB1] : [extraB1, extraB2];
    if (teamAPids.some((id) => !id) || teamBPids.some((id) => !id)) {
      setActionError('Vui lòng chọn đủ VĐV cho cả 2 CLB trước khi thêm trận bổ sung.');
      return;
    }
    if (meta.teamSize === 2 && (teamAPids[0] === teamAPids[1] || teamBPids[0] === teamBPids[1])) {
      setActionError('Không thể chọn trùng cùng 1 VĐV cho cả 2 vị trí.');
      return;
    }

    setAddingExtra(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('add_club_battle_extra_match', {
        p_event_id: eventId,
        p_category_code: extraCat,
        p_team_a_player_ids: teamAPids,
        p_team_b_player_ids: teamBPids,
        p_label: null,
        p_reason: extraReason.trim() || '2 đội thống nhất đấu bổ sung',
      });
      if (error) {
        setActionError(error.message ?? 'Không thể thêm trận bổ sung.');
        return;
      }
      setExtraA1('');
      setExtraA2('');
      setExtraB1('');
      setExtraB2('');
      setExtraReason('');
      setExtraFormOpen(false);
      setActionNotice('Đã thêm 1 trận bổ sung vào Phần 1 và cập nhật tổng điểm.');
      await reloadData();
      onRefreshParent?.();
    } finally {
      setAddingExtra(false);
    }
  };

  const handleCopyCaptainLink = async (teamRow: CaptainTeamMetaRow) => {
    if (!teamRow.captain_lineup_token) return;
    const baseUrl =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : getPublicAppUrl();
    const link = `${baseUrl}/tournaments/lineup/${teamRow.captain_lineup_token}`;
    const inviteText = [
      `⚔️ Mời Đội trưởng "${teamRow.name}" nộp danh sách đội hình thi đấu Giao lưu 2 CLB trên PickGo:`,
      link,
      `(Vào link để chọn cặp hoặc dán trực tiếp tin nhắn Zalo để tách cặp tự động)`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(inviteText);
      setCopiedTeamTokenId(teamRow.id);
      window.setTimeout(() => setCopiedTeamTokenId(null), 2200);
    } catch {
      setActionNotice(`Link Đội trưởng ${teamRow.name}: ${link}`);
    }
  };

  const handleRotateCaptainToken = async (teamRow: CaptainTeamMetaRow) => {
    setActionError('');
    setRotatingTokenTeamId(teamRow.id);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc(
        'issue_or_rotate_captain_lineup_token',
        { p_team_id: teamRow.id },
      );
      if (error) {
        setActionError(error.message ?? 'Không thể đổi link Đội trưởng.');
        return;
      }
      setActionNotice(`Đã cấp lại link mới cho "${teamRow.name}".`);
      await reloadData();
    } finally {
      setRotatingTokenTeamId(null);
    }
  };

  const handleConfirmCancelSubMatch = async (subMatchId: string) => {
    setActionError('');
    setActionNotice('');
    if (!isClubBattleEvent) {
      setActionError('Chức năng hủy trận chỉ áp dụng cho thể thức Giao lưu 2 CLB.');
      return;
    }
    if (!cancelReason.trim()) {
      setActionError('Vui lòng chọn hoặc nhập lý do hủy trận.');
      return;
    }
    setSubmittingCancel(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('cancel_club_battle_matches', {
        p_event_id: eventId,
        p_match_ids: [subMatchId],
        p_reason: cancelReason.trim(),
      });
      if (error) {
        const msg = error.message ?? 'Không thể hủy trận.';
        if (
          msg.includes('CANNOT_CANCEL_ACTIVE_OR_CONFIRMED_MATCH') ||
          msg.includes('CANNOT_CANCEL_ACTIVE_OR_FINALIZED_MATCH')
        ) {
          setActionError('Không thể hủy trận đang đấu hoặc đã chốt điểm.');
        } else if (msg.includes('FORBIDDEN_FORMAT')) {
          setActionError('Chức năng hủy trận chỉ áp dụng cho thể thức Giao lưu 2 CLB.');
        } else {
          setActionError(msg);
        }
        return;
      }
      setCancellingId(null);
      setCancelReason(CLUB_BATTLE_TRIM_REASON_PRESETS[0]);
      setActionNotice('Đã hủy trận chưa đấu, trừ khỏi tổng điểm và lưu audit log.');
      await reloadData();
      onRefreshParent?.();
    } finally {
      setSubmittingCancel(false);
    }
  };

  const handleRestoreSubMatch = async (subMatchId: string) => {
    setActionError('');
    setActionNotice('');
    if (!isClubBattleEvent) return;
    setRestoringId(subMatchId);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('restore_club_battle_match', {
        p_event_id: eventId,
        p_match_id: subMatchId,
      });
      if (error) {
        setActionError(error.message ?? 'Không thể khôi phục trận đấu.');
        return;
      }
      setActionNotice('Đã khôi phục trận về lịch thi đấu và cộng lại vào tổng điểm.');
      await reloadData();
      onRefreshParent?.();
    } finally {
      setRestoringId(null);
    }
  };

  const lockPart1Config =
    part1Subs.some((sm) =>
      ['in_progress', 'submitted', 'confirmed', 'walkover'].includes(sm.status),
    );
  const lockPart2Config = Boolean(
    teamBattleSub &&
      ((teamBattleSub.score_a ?? 0) > 0 ||
        (teamBattleSub.score_b ?? 0) > 0 ||
        !['scheduled', 'calling'].includes(teamBattleSub.status)),
  );

  const activeRefereeSub = useMemo(
    () => subMatches.find((s) => s.id === refereeSubId) ?? null,
    [subMatches, refereeSubId],
  );

  const refereeModalMatch: TournamentRefereeMatchInput | null = useMemo(() => {
    if (!activeRefereeSub) return null;
    const isRelay75 = activeRefereeSub.sub_code === 'TEAM_BATTLE_75';
    const isExtra11 = activeRefereeSub.sub_code === 'EXTRA_RALLY_11';
    const isSingles =
      activeRefereeSub.sub_code.startsWith('MS_') ||
      activeRefereeSub.sub_code.startsWith('WS_');

    const mapPids = (
      pids: string[],
      fallbackRoster: Array<PickleballCourtPlayer & { gender?: string | null }>,
    ): PickleballCourtPlayer[] => {
      if (pids.length > 0) {
        return pids.map((pid) => ({
          id: pid,
          name: playerNameMap.get(pid) ?? 'VĐV',
        }));
      }
      return fallbackRoster.slice(0, isSingles ? 1 : 2);
    };

    return {
      id: activeRefereeSub.parent_match_id,
      sub_match_id: activeRefereeSub.id,
      sub_code: activeRefereeSub.sub_code,
      sub_label: activeRefereeSub.sub_label,
      category_id: eventId,
      round: 1,
      match_index: activeRefereeSub.slot_order - 1,
      team1_id: teamA?.id ?? null,
      team2_id: teamB?.id ?? null,
      team1_name: teamAName,
      team2_name: teamBName,
      team1_players: mapPids(activeRefereeSub.team_a_player_ids ?? [], masterRosterA),
      team2_players: mapPids(activeRefereeSub.team_b_player_ids ?? [], masterRosterB),
      squad_roster_a: masterRosterA,
      squad_roster_b: masterRosterB,
      team_battle_relay: isRelay75
        ? {
            enabled: true,
            turnRule: cbCfg.part2_team_battle.turn_rule,
            targetScore: cbCfg.part2_team_battle.target_score,
            pointsPerTurn: cbCfg.part2_team_battle.points_per_turn,
            rotation: cbCfg.part2_team_battle.rotation,
          }
        : null,
      court_name: activeRefereeSub.court_id
        ? courtMap.get(activeRefereeSub.court_id)
        : undefined,
      version: activeRefereeSub.version ?? 1,
      scoring_rules: isRelay75
        ? {
            pointsToWin: cbCfg.part2_team_battle.target_score,
            mustWinByTwo: false,
            gamesPerMatch: 1,
            scoringMode: 'rally',
          }
        : isExtra11
          ? {
              pointsToWin: 11,
              mustWinByTwo: false,
              gamesPerMatch: 1,
              scoringMode: 'rally',
            }
          : {
              pointsToWin: cbCfg.part1_target_score,
              mustWinByTwo: cbCfg.part1_win_by_two,
              gamesPerMatch: 1,
              scoringMode: 'side_out',
            },
      live_court_state:
        (activeRefereeSub.live_state as Partial<PickleballLiveStateJson> | null) ?? null,
      scores: [
        {
          game_number: 1,
          team1_score: activeRefereeSub.score_a ?? 0,
          team2_score: activeRefereeSub.score_b ?? 0,
        },
      ],
    };
  }, [
    activeRefereeSub,
    eventId,
    teamA?.id,
    teamB?.id,
    teamAName,
    teamBName,
    playerNameMap,
    masterRosterA,
    masterRosterB,
    cbCfg,
    courtMap,
  ]);

  const toBuilderRoster = (teamId: string | null | undefined): ClubBattleRosterPlayer[] => {
    if (!teamId) return [];
    const r = rosterByTeamId.get(teamId);
    if (r && Array.isArray(r.roster_players) && r.roster_players.length > 0) {
      return r.roster_players.map((p) => ({
        playerId: p.player_id,
        name: p.name,
        gender: (p.gender as 'male' | 'female' | 'other') ?? 'male',
      }));
    }
    const t = teams.find((tm) => tm.id === teamId);
    return (t?.members ?? [])
      .filter((m): m is TeamBattleRosterPerson & { player_id: string } => Boolean(m.player_id))
      .map((m) => ({
        playerId: m.player_id,
        name: m.name,
        gender: (m.gender as 'male' | 'female' | 'other') ?? 'male',
      }));
  };

  return (
    <div className="space-y-4" data-testid="club-battle-match-center">
      {/* 1. BẢNG ĐIỂM TỔNG ĐỘNG (CLB A vs CLB B) */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#124A38] to-[#165B43] p-4 text-white shadow-sm border border-[#C9A227]/35 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A]">
            <Swords className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              GIAO LƯU 2 CLB • TỔNG {summary.maxTotalPoints} ĐIỂM
            </span>
          </div>
          <span className="text-[11px] font-semibold text-emerald-100 tabular-nums">
            Phần 1: {summary.part1Played}/{summary.part1Total}
            {summary.part1CancelledCount > 0 ? ` (${summary.part1CancelledCount} hủy)` : ''} •{' '}
            {summary.part2Enabled
              ? `Phần 2: ${summary.part2Played ? 'Đã chốt' : 'Chờ đấu'}`
              : 'Team Battle: Tắt'}
          </span>
        </div>

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl bg-black/25 border border-white/10 p-3">
          <div className="min-w-0 text-left space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-white truncate">
              {teamAName}
            </p>
            <p className="text-[11px] text-emerald-200 tabular-nums">
              Đôi/Đơn: <strong>{summary.part1WinsA}</strong>
              {summary.part2Enabled && (
                <>
                  {' '}
                  • TB{cbCfg.part2_team_battle.target_score}:{' '}
                  <strong className="text-[#FDE68A]">+{summary.part2BonusA}đ</strong>
                </>
              )}
            </p>
            <p className="text-[10px] text-white/60 tabular-nums">
              HS Phần 1: {summary.part1PointDiffA > 0 ? `+${summary.part1PointDiffA}` : summary.part1PointDiffA}
            </p>
          </div>

          <div className="flex flex-col items-center justify-center px-2">
            <div className="text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-[#FACC15]">
              {summary.totalPointsA} – {summary.totalPointsB}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-200/80 tabular-nums">
              / {summary.maxTotalPoints} điểm
            </span>
          </div>

          <div className="min-w-0 text-right space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-white truncate">
              {teamBName}
            </p>
            <p className="text-[11px] text-emerald-200 tabular-nums">
              Đôi/Đơn: <strong>{summary.part1WinsB}</strong>
              {summary.part2Enabled && (
                <>
                  {' '}
                  • TB{cbCfg.part2_team_battle.target_score}:{' '}
                  <strong className="text-[#FDE68A]">+{summary.part2BonusB}đ</strong>
                </>
              )}
            </p>
            <p className="text-[10px] text-white/60 tabular-nums">
              HS Phần 1: {summary.part1PointDiffB > 0 ? `+${summary.part1PointDiffB}` : summary.part1PointDiffB}
            </p>
          </div>
        </div>

        {summary.resolutionNote && (
          <div className="rounded-xl bg-[#C9A227]/20 border border-[#C9A227]/40 px-3 py-2 text-xs font-bold text-[#FDE68A] flex items-center gap-2">
            <Trophy className="w-4 h-4 shrink-0" />
            <span>{summary.resolutionNote}</span>
          </div>
        )}
      </div>

      {/* 1B. THIẾT LẬP BTC ĐỘNG & AI NHẬP NHANH LỊCH THI ĐẤU */}
      {isAdmin && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBtcConfigOpen((v) => !v)}
              data-testid="club-battle-btc-config-toggle"
              className="w-full min-h-[48px] px-4 py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 shadow-xs flex items-center justify-between gap-2 transition text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Settings2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate tabular-nums">
                  ⚙️ Thiết lập BTC ({configPreview.part1MatchesCount} trận •{' '}
                  {cbCfg.part2_team_battle.enabled
                    ? `TB ${cbCfg.part2_team_battle.target_score}đ`
                    : 'Tắt TB'}
                  )
                </span>
              </div>
              {btcConfigOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
              )}
            </button>

            {isClubBattleEvent && (
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                data-testid="open-ai-schedule-import-btn"
                className="w-full min-h-[48px] px-4 py-3 rounded-2xl border border-[#C9A227]/60 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] hover:opacity-95 text-white shadow-xs flex items-center justify-center gap-2 text-xs sm:text-sm font-extrabold transition"
              >
                <Sparkles className="w-4 h-4 text-[#FDE68A] shrink-0" />
                <span>✨ Nhập lịch từ Ảnh / Excel</span>
              </button>
            )}
          </div>

          {btcConfigOpen && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <div className="p-3.5 space-y-3">
              <ClubBattleConfigEditor
                value={draftCfg}
                onChange={setDraftCfg}
                lockPart1={lockPart1Config}
                lockPart2={lockPart2Config}
              />

              {actionError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              <Button
                type="button"
                disabled={savingBtcCfg || (lockPart1Config && lockPart2Config)}
                onClick={() => void handleSaveBtcConfig()}
                data-testid="save-club-battle-btc-config-btn"
                className="w-full min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm"
              >
                {savingBtcCfg && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Lưu Thiết Lập BTC
              </Button>
            </div>
            </div>
          )}
        </div>
      )}

      {/* 2. ĐIỀU PHỐI 2 ĐỘI TRƯỞNG (COPY LINK ZALO + BTC NHẬP HỘ + KHÓA & SINH LỊCH) */}
      {isAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setLineupPanelOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 bg-slate-50/80 hover:bg-slate-100/70 transition text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span className="text-sm font-extrabold text-[#0F172A] truncate tabular-nums">
                Đội hình & Link 2 Đội trưởng ({rosters.length}/2 đã chốt)
              </span>
            </div>
            {lineupPanelOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </button>

          {lineupPanelOpen && (
            <div className="p-3.5 sm:p-4 space-y-4 border-t border-slate-100">
              {/* 2 Thẻ trạng thái Đội A & Đội B */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[0, 1].map((idx) => {
                  const metaRow = captainTeams[idx];
                  const fallbackTm = teams[idx];
                  const tmId = metaRow?.id ?? fallbackTm?.id ?? '';
                  const tmName = metaRow?.name ?? fallbackTm?.name ?? (idx === 0 ? 'CLB Đội Nhà' : 'CLB Đội Khách');
                  const rosterRow = tmId ? rosterByTeamId.get(tmId) : undefined;
                  const catCounts = summarizeTeamCategoryCounts(rosterRow);
                  const totalPairsForTeam = Object.values(catCounts).reduce((a, b) => a + b, 0);
                  const isSubmitted = Boolean(metaRow?.lineup_submitted_at || rosterRow);
                  const isLocked = Boolean(metaRow?.lineup_locked_at || rosterRow?.lineup_locked);
                  const tokenVal = metaRow?.captain_lineup_token ?? null;
                  const isAssisting = Boolean(tokenVal && btcAssistToken === tokenVal);

                  const catSummaryText = CLUB_BATTLE_PART1_CATEGORY_ORDER.filter(
                    (c) => catCounts[c] > 0,
                  )
                    .map((c) => `${catCounts[c]} ${CLUB_BATTLE_CATEGORY_META[c].label}`)
                    .join(' • ');

                  return (
                    <div
                      key={tmId || idx}
                      data-testid={`btc-captain-card-${idx}`}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                            Đội {idx === 0 ? 'A' : 'B'}
                          </p>
                          <p className="text-sm font-extrabold text-[#0F172A] truncate">
                            {tmName}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold shrink-0 ${
                            isLocked
                              ? 'bg-emerald-100 text-[#0F3D2E]'
                              : isSubmitted
                                ? 'bg-[#ECFDF5] border border-[#0F3D2E]/25 text-[#0F3D2E]'
                                : 'bg-amber-50 border border-amber-200 text-amber-800'
                          }`}
                        >
                          {isLocked ? (
                            <>
                              <Lock className="w-3 h-3" /> Đã khóa
                            </>
                          ) : isSubmitted ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> Đã nộp ({totalPairsForTeam} cặp)
                            </>
                          ) : (
                            '⏳ Chưa nộp'
                          )}
                        </span>
                      </div>

                      {catSummaryText ? (
                        <p className="text-[11px] font-semibold text-[#0F3D2E] tabular-nums">
                          {catSummaryText} ({rosterRow?.roster_players.length ?? 0} VĐV)
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          Gửi link bên dưới để Đội trưởng dán danh sách cặp từ Zalo.
                        </p>
                      )}

                      {metaRow && tokenVal && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleCopyCaptainLink(metaRow)}
                            data-testid={`btc-copy-captain-link-${idx}`}
                            className="min-h-[40px] flex-1 rounded-xl border-[#0F3D2E]/30 bg-white text-[#0F3D2E] hover:bg-[#ECFDF5] text-xs font-extrabold"
                          >
                            {copiedTeamTokenId === metaRow.id ? (
                              <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                            ) : (
                              <Link2 className="w-3.5 h-3.5 mr-1" />
                            )}
                            {copiedTeamTokenId === metaRow.id
                              ? 'Đã copy link!'
                              : 'Copy link Đội trưởng'}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            onClick={() =>
                              setBtcAssistToken((cur) => (cur === tokenVal ? null : tokenVal))
                            }
                            data-testid={`btc-assist-captain-btn-${idx}`}
                            className={`min-h-[40px] rounded-xl text-xs font-extrabold ${
                              isAssisting
                                ? 'bg-[#C81E3A] text-white'
                                : 'bg-[#0F3D2E] hover:bg-[#165B43] text-white'
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5 mr-1" />
                            {isAssisting ? 'Đóng' : 'BTC nhập hộ'}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={rotatingTokenTeamId === metaRow.id}
                            onClick={() => void handleRotateCaptainToken(metaRow)}
                            title="Cấp lại link mới cho Đội trưởng"
                            className="min-h-[40px] rounded-xl text-slate-500 hover:text-slate-800 px-2"
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 ${
                                rotatingTokenTeamId === metaRow.id ? 'animate-spin' : ''
                              }`}
                            />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Form BTC nhập / sửa hộ dùng chung đúng Form Đội trưởng (hỗ trợ Dán nhanh Zalo) */}
              {btcAssistToken && (
                <div className="rounded-2xl border-2 border-[#C9A227]/60 bg-[#ECFDF5]/40 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#0F3D2E]">
                      ✍️ Chế độ BTC nhập / dán hộ danh sách Zalo cho Đội trưởng
                    </span>
                    <button
                      type="button"
                      onClick={() => setBtcAssistToken(null)}
                      className="text-xs font-bold text-slate-600 hover:text-slate-900"
                    >
                      Đóng ✕
                    </button>
                  </div>
                  <CaptainClubBattleLineupForm
                    key={btcAssistToken}
                    token={btcAssistToken}
                    embedded
                    onSubmitted={async () => {
                      setBtcAssistToken(null);
                      await reloadData();
                      onRefreshParent?.();
                    }}
                  />
                </div>
              )}

              {/* Đối chiếu nhanh số cặp giữa 2 CLB */}
              {captainTeams.length === 2 && (
                (() => {
                  const rA = rosterByTeamId.get(captainTeams[0]!.id);
                  const rB = rosterByTeamId.get(captainTeams[1]!.id);
                  if (!rA && !rB) return null;
                  const cA = summarizeTeamCategoryCounts(rA);
                  const cB = summarizeTeamCategoryCounts(rB);
                  const activeCodes = CLUB_BATTLE_PART1_CATEGORY_ORDER.filter(
                    (c) => cA[c] > 0 || cB[c] > 0,
                  );
                  if (activeCodes.length === 0) return null;
                  return (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-[#0F3D2E]">Đối chiếu cặp 2 CLB:</span>
                      {activeCodes.map((c) => {
                        const matched = cA[c] === cB[c] && cA[c] > 0;
                        return (
                          <span
                            key={c}
                            className={`rounded-lg px-2 py-0.5 font-bold tabular-nums ${
                              matched
                                ? 'bg-emerald-100 text-[#0F3D2E]'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {CLUB_BATTLE_CATEGORY_META[c].label}: {cA[c]} vs {cB[c]}{' '}
                            {matched ? '✓' : '⚠'}
                          </span>
                        );
                      })}
                    </div>
                  );
                })()
              )}

              {/* Chế độ chỉnh tay chi tiết theo slot cũ (thu gọn dự phòng) */}
              <details className="rounded-xl border border-slate-200 bg-slate-50/40 p-2.5">
                <summary className="cursor-pointer text-xs font-bold text-slate-600 select-none">
                  Mở trình gán từng suất cố định theo cấu hình giải
                </summary>
                <div className="pt-3 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {[0, 1].map((idx) => {
                      const tm = teams[idx];
                      const active = activeClubEditIdx === idx;
                      const saved = tm ? rosterByTeamId.has(tm.id) : false;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveClubEditIdx(idx as 0 | 1)}
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-extrabold transition ${
                            active
                              ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {tm?.name || (idx === 0 ? 'CLB 1 (Chưa có)' : 'CLB 2 (Chưa có)')}{' '}
                          {saved ? '✓' : ''}
                        </button>
                      );
                    })}
                  </div>

                  {(() => {
                    const editTeam = teams[activeClubEditIdx] ?? null;
                    const editRosterRow = editTeam ? rosterByTeamId.get(editTeam.id) : null;
                    return (
                      <ClubBattleLineupBuilder
                        key={`${editTeam?.id ?? `new-club-${activeClubEditIdx}`}-${configPreview.totalSlotsPerClub}-${cbCfg.max_categories_per_player}`}
                        eventId={eventId}
                        teamId={editTeam?.id ?? null}
                        initialTeamName={editTeam?.name ?? ''}
                        initialRoster={toBuilderRoster(editTeam?.id)}
                        initialSlots={editRosterRow?.lineup_slots ?? {}}
                        clubBattleConfig={cbCfg}
                        lineupLocked={editRosterRow?.lineup_locked ?? false}
                        isAdmin={isAdmin}
                        onSaved={async () => {
                          await reloadData();
                          onRefreshParent?.();
                        }}
                      />
                    );
                  })()}
                </div>
              </details>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                {actionError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>{actionError}</span>
                  </div>
                )}
                {actionNotice && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]">
                    {actionNotice}
                  </div>
                )}
                <Button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerateSchedule()}
                  data-testid="generate-club-battle-schedule-btn"
                  className="w-full min-h-[48px] rounded-xl bg-[#C9A227] hover:bg-[#b5911f] text-[#0F3D2E] font-extrabold text-sm"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Lock className="w-4 h-4 mr-2" />
                  )}
                  🔒 Khóa đội hình & Sinh lịch đấu
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {actionNotice && !lineupPanelOpen && !btcConfigOpen && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E]">
          {actionNotice}
        </div>
      )}
      {actionError && !lineupPanelOpen && !btcConfigOpen && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* 3. 2 TAB CON: TRẬN ĐÔI & ĐƠN | TEAM BATTLE */}
      <div
        className={`grid gap-2 rounded-2xl bg-white p-1.5 border border-slate-200 shadow-xs ${
          cbCfg.part2_team_battle.enabled ? 'grid-cols-2' : 'grid-cols-1'
        }`}
      >
        <button
          type="button"
          onClick={() => setSubTab('part1')}
          data-testid="club-battle-tab-part1"
          className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition ${
            subTab === 'part1'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          📋 {summary.part1Total} Trận Đôi & Đơn
        </button>
        {cbCfg.part2_team_battle.enabled && (
          <button
            type="button"
            onClick={() => setSubTab('part2')}
            data-testid="club-battle-tab-part2"
            className={`min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold transition ${
              subTab === 'part2'
                ? 'bg-[#C81E3A] text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            🔥 Team Battle {cbCfg.part2_team_battle.target_score} điểm
          </button>
        )}
      </div>

      {/* TAB 1: CÁC TRẬN ĐÔI & ĐƠN + THÊM TRẬN BỔ SUNG / HỦY TRẬN CHƯA ĐẤU */}
      {subTab === 'part1' && (
        <div className="space-y-3">
          {isAdmin && isClubBattleEvent && (
            <div
              data-testid="club-battle-duration-bar"
              className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0 flex items-center gap-2 text-xs font-extrabold text-[#0F3D2E] tabular-nums">
                <Clock className="w-4 h-4 text-[#165B43] shrink-0" />
                <span>
                  Còn {summary.part1Total} trận hiệu lực (~{estimatedDurationMinutes} phút trên{' '}
                  {activeOperationalCourtsCount} sân) • Tổng điểm tối đa: {summary.maxTotalPoints}đ
                </span>
              </div>
              {activePart1Subs.some((sm) =>
                ['scheduled', 'pending', 'calling'].includes(sm.status),
              ) && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setTrimSheetOpen(true)}
                  data-testid="open-trim-schedule-sheet-btn"
                  className="min-h-[40px] rounded-xl bg-white hover:bg-rose-50 border border-[#C81E3A]/30 text-[#C81E3A] text-xs font-extrabold shrink-0"
                >
                  ⏱ Rút gọn lịch đấu
                </Button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 flex-1">
              {(
                [
                  { id: 'ALL' as const, label: `Tất cả (${part1Counts.ALL})`, show: true },
                  { id: 'MD' as const, label: `Đôi nam (${part1Counts.MD})`, show: part1Counts.MD > 0 },
                  { id: 'WD' as const, label: `Đôi nữ (${part1Counts.WD})`, show: part1Counts.WD > 0 },
                  { id: 'XD' as const, label: `Nam nữ (${part1Counts.XD})`, show: part1Counts.XD > 0 },
                  { id: 'MS' as const, label: `Đơn nam (${part1Counts.MS})`, show: part1Counts.MS > 0 },
                  { id: 'WS' as const, label: `Đơn nữ (${part1Counts.WS})`, show: part1Counts.WS > 0 },
                ]
              )
                .filter((pill) => pill.show)
                .map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setPart1Filter(pill.id)}
                    className={`min-h-[38px] shrink-0 rounded-full px-3.5 text-xs font-extrabold border transition ${
                      part1Filter === pill.id
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
            </div>

            {isAdmin && parentMatch && (
              <Button
                type="button"
                size="sm"
                onClick={() => setExtraFormOpen((v) => !v)}
                data-testid="open-add-extra-match-btn"
                className="min-h-[38px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-[#FDE68A] text-xs font-extrabold shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                Thêm trận bổ sung
              </Button>
            )}
          </div>

          {/* Form Thêm trận bổ sung */}
          {isAdmin && extraFormOpen && (
            <div
              data-testid="add-extra-match-panel"
              className="rounded-2xl border border-[#0F3D2E]/25 bg-[#ECFDF5]/60 p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-extrabold text-[#0F3D2E]">
                  ➕ Thêm trận bổ sung vào Phần 1 (tự cộng vào tổng điểm)
                </p>
                <button
                  type="button"
                  onClick={() => setExtraFormOpen(false)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {CLUB_BATTLE_PART1_CATEGORY_ORDER.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setExtraCat(code);
                      setExtraA1('');
                      setExtraA2('');
                      setExtraB1('');
                      setExtraB2('');
                    }}
                    className={`min-h-[36px] rounded-xl border px-3 text-xs font-extrabold ${
                      extraCat === code
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {CLUB_BATTLE_CATEGORY_META[code].label}
                  </button>
                ))}
              </div>

              {(() => {
                const meta = CLUB_BATTLE_CATEGORY_META[extraCat];
                const g0 = extraCat === 'WD' || extraCat === 'WS' ? 'female' : 'male';
                const g1 = extraCat === 'MD' ? 'male' : 'female';
                const listA0 = masterRosterA.filter((p) => (p.gender ?? 'male') === g0);
                const listA1 = masterRosterA.filter((p) => (p.gender ?? 'male') === g1);
                const listB0 = masterRosterB.filter((p) => (p.gender ?? 'male') === g0);
                const listB1 = masterRosterB.filter((p) => (p.gender ?? 'male') === g1);

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-[#0F3D2E]">{teamAName}</p>
                      <select
                        value={extraA1}
                        onChange={(e) => setExtraA1(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                      >
                        <option value="">-- Chọn VĐV 1 ({g0 === 'female' ? 'Nữ' : 'Nam'}) --</option>
                        {listA0.map((p) => (
                          <option key={p.id} value={p.id} disabled={p.id === extraA2}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      {meta.teamSize === 2 && (
                        <select
                          value={extraA2}
                          onChange={(e) => setExtraA2(e.target.value)}
                          className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                        >
                          <option value="">-- Chọn VĐV 2 ({g1 === 'female' ? 'Nữ' : 'Nam'}) --</option>
                          {listA1.map((p) => (
                            <option key={p.id} value={p.id} disabled={p.id === extraA1}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-[#0F3D2E]">{teamBName}</p>
                      <select
                        value={extraB1}
                        onChange={(e) => setExtraB1(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                      >
                        <option value="">-- Chọn VĐV 1 ({g0 === 'female' ? 'Nữ' : 'Nam'}) --</option>
                        {listB0.map((p) => (
                          <option key={p.id} value={p.id} disabled={p.id === extraB2}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      {meta.teamSize === 2 && (
                        <select
                          value={extraB2}
                          onChange={(e) => setExtraB2(e.target.value)}
                          className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                        >
                          <option value="">-- Chọn VĐV 2 ({g1 === 'female' ? 'Nữ' : 'Nam'}) --</option>
                          {listB1.map((p) => (
                            <option key={p.id} value={p.id} disabled={p.id === extraB1}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })()}

              <Input
                value={extraReason}
                onChange={(e) => setExtraReason(e.target.value)}
                placeholder="Ghi chú ngắn (vd: 2 đội giao lưu thêm 1 trận đôi nam)"
                className="min-h-[42px] bg-white text-base"
              />

              <Button
                type="button"
                disabled={addingExtra}
                onClick={() => void handleAddExtraMatch()}
                data-testid="confirm-add-extra-match-btn"
                className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-xs"
              >
                {addingExtra && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                Xác nhận thêm trận bổ sung
              </Button>
            </div>
          )}

          {filteredPart1.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa có lịch trận Phần 1. {isAdmin ? 'Hãy chốt đội hình 2 CLB và bấm Sinh lịch ở trên.' : 'BTC sẽ cập nhật lịch thi đấu sớm nhất.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredPart1.map((sm) => {
                const pANames = (sm.team_a_player_ids ?? [])
                  .map((id) => playerNameMap.get(id) ?? 'VĐV A')
                  .join(' / ');
                const pBNames = (sm.team_b_player_ids ?? [])
                  .map((id) => playerNameMap.get(id) ?? 'VĐV B')
                  .join(' / ');
                const isDone = sm.status === 'confirmed' || sm.status === 'walkover';
                const isLive = sm.status === 'in_progress' || sm.status === 'calling';
                const canCancel =
                  isAdmin &&
                  isClubBattleEvent &&
                  (sm.status === 'scheduled' || sm.status === 'pending' || sm.status === 'calling');
                const courtName = sm.court_id ? courtMap.get(sm.court_id) : null;

                return (
                  <div
                    key={sm.id}
                    data-testid={`club-battle-sub-card-${sm.sub_code}`}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 font-extrabold text-[#0F3D2E] tabular-nums">
                          #{sm.slot_order}
                        </span>
                        <span className="font-bold truncate text-slate-700">
                          {sm.sub_label}
                        </span>
                        {courtName && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                            {courtName}
                          </span>
                        )}
                      </div>
                      <Badge
                        variant={isDone ? 'success' : isLive ? 'warning' : 'default'}
                        className="shrink-0"
                      >
                        {isDone ? 'Đã xong' : isLive ? 'Đang đấu' : 'Chờ đấu'}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-1">
                      <div className="min-w-0">
                        <p
                          className={`text-xs sm:text-sm font-bold truncate ${
                            sm.winner_side === 'a' ? 'text-[#0F3D2E]' : 'text-slate-800'
                          }`}
                        >
                          {pANames || teamAName}
                        </p>
                      </div>
                      <div className="px-2 py-1 rounded-xl bg-slate-100 text-sm sm:text-base font-black text-[#0F172A] tabular-nums">
                        {`${sm.score_a} – ${sm.score_b}`}
                      </div>
                      <div className="min-w-0 text-right">
                        <p
                          className={`text-xs sm:text-sm font-bold truncate ${
                            sm.winner_side === 'b' ? 'text-[#0F3D2E]' : 'text-slate-800'
                          }`}
                        >
                          {pBNames || teamBName}
                        </p>
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canCancel && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-testid={`cancel-sub-btn-${sm.sub_code}`}
                              onClick={() => {
                                setCancellingId((cur) => (cur === sm.id ? null : sm.id));
                                setCancelReason(CLUB_BATTLE_TRIM_REASON_PRESETS[0]);
                              }}
                              className="min-h-[40px] rounded-xl text-xs font-bold border-rose-200 text-[#C81E3A] hover:bg-rose-50"
                            >
                              <Ban className="w-3.5 h-3.5 mr-1" />
                              ✕ Hủy
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setRefereeSubId(sm.id)}
                            className="min-h-[40px] rounded-xl text-xs font-bold border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-[#ECFDF5]"
                          >
                            <Play className="w-3.5 h-3.5 mr-1" />
                            Chấm điểm sân ngang
                          </Button>
                        </div>

                        {cancellingId === sm.id && (
                          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 space-y-2">
                            <p className="text-[11px] font-extrabold text-[#C81E3A]">
                              Xác nhận hủy trận này (trừ khỏi tổng điểm chung cuộc):
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {CLUB_BATTLE_TRIM_REASON_PRESETS.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setCancelReason(preset)}
                                  className={`rounded-lg border px-2 py-1 text-[10.5px] font-bold ${
                                    cancelReason === preset
                                      ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                                      : 'border-rose-200 bg-white text-slate-700'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            <Input
                              value={cancelReason}
                              onChange={(e) => setCancelReason(e.target.value)}
                              placeholder="Nhập lý do hủy trận..."
                              className="min-h-[40px] bg-white text-base"
                            />
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setCancellingId(null)}
                                className="min-h-[38px] text-xs"
                              >
                                Đóng
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                disabled={submittingCancel || !cancelReason.trim()}
                                onClick={() => void handleConfirmCancelSubMatch(sm.id)}
                                data-testid={`confirm-cancel-sub-btn-${sm.sub_code}`}
                                className="min-h-[38px] rounded-xl bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-extrabold"
                              >
                                {submittingCancel && (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                )}
                                Xác nhận hủy trận
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Ngăn Trận đã hủy (BTC có thể Khôi phục) */}
          {isAdmin && isClubBattleEvent && cancelledPart1Subs.length > 0 && (
            <div
              data-testid="btc-cancelled-matches-drawer"
              className="rounded-2xl border border-slate-200 bg-slate-50/80 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setCancelledDrawerOpen((v) => !v)}
                className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100/70 transition"
              >
                <span>Trận đã hủy ({cancelledPart1Subs.length})</span>
                {cancelledDrawerOpen ? (
                  <ChevronUp className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                )}
              </button>

              {cancelledDrawerOpen && (
                <div className="px-3.5 pb-3.5 pt-1 space-y-2 border-t border-slate-200">
                  {cancelledPart1Subs.map((sm) => {
                    const pANames = (sm.team_a_player_ids ?? [])
                      .map((id) => playerNameMap.get(id) ?? 'VĐV A')
                      .join(' / ');
                    const pBNames = (sm.team_b_player_ids ?? [])
                      .map((id) => playerNameMap.get(id) ?? 'VĐV B')
                      .join(' / ');
                    const reasonText =
                      sm.cancelled_reason ??
                      (sm.live_state as { cancel_reason?: string } | null | undefined)
                        ?.cancel_reason;
                    return (
                      <div
                        key={sm.id}
                        data-testid={`cancelled-sub-card-${sm.sub_code}`}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-bold text-slate-500 line-through truncate">
                            #{sm.slot_order} {sm.sub_label}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-700 truncate">
                            {pANames || teamAName} vs {pBNames || teamBName}
                          </p>
                          {reasonText && (
                            <p className="text-[11px] text-slate-500 truncate">
                              Lý do: {reasonText}
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={restoringId === sm.id}
                          onClick={() => void handleRestoreSubMatch(sm.id)}
                          data-testid={`restore-sub-btn-${sm.sub_code}`}
                          className="min-h-[40px] rounded-xl border-[#0F3D2E]/30 text-[#0F3D2E] hover:bg-[#ECFDF5] text-xs font-extrabold shrink-0"
                        >
                          {restoringId === sm.id ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5 mr-1" />
                          )}
                          ↺ Khôi phục
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Thông báo rút gọn lịch công khai trên /live/[slug] */}
          {!isAdmin && cancelledPart1Subs.length > 0 && (
            <details
              data-testid="public-cancelled-matches-notice"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
            >
              <summary className="cursor-pointer font-semibold select-none">
                ℹ️ BTC đã rút gọn {cancelledPart1Subs.length} trận chưa đấu để đảm bảo thời lượng
                thi đấu.
              </summary>
              <div className="mt-2 pt-2 border-t border-slate-200 space-y-1">
                {cancelledPart1Subs.map((sm) => {
                  const reasonText =
                    sm.cancelled_reason ??
                    (sm.live_state as { cancel_reason?: string } | null | undefined)?.cancel_reason;
                  return (
                    <p key={sm.id} className="text-[11px] text-slate-500">
                      • #{sm.slot_order} {sm.sub_label}
                      {reasonText ? ` (${reasonText})` : ''}
                    </p>
                  );
                })}
              </div>
            </details>
          )}
        </div>
      )}

      {/* TAB 2: TEAM BATTLE RALLY RELAY */}
      {subTab === 'part2' && cbCfg.part2_team_battle.enabled && (
        <div className="space-y-3" data-testid="club-battle-part2-panel">

          {!teamBattleSub ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Chưa khởi tạo trận Team Battle {cbCfg.part2_team_battle.target_score} điểm.
            </div>
          ) : (
            <div className="rounded-2xl border border-[#C9A227]/40 bg-white p-4 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-1 text-[11px] font-extrabold text-white tabular-nums">
                    <Flame className="w-3.5 h-3.5" />
                    RALLY {cbCfg.part2_team_battle.target_score} ĐIỂM (+{cbCfg.part2_team_battle.bonus_points}đ)
                  </span>
                  <span className="inline-flex items-center rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2.5 py-1 text-[11px] font-extrabold text-[#0F3D2E] tabular-nums">
                    {relayEval.turnRule === 'fixed_milestone'
                      ? `🎯 Mốc lượt này: Chạm ${relayEval.currentMilestone}đ`
                      : `🎯 Điểm lượt này: ${relayEval.turnPointsA}/${relayEval.pointsPerTurn} – ${relayEval.turnPointsB}/${relayEval.pointsPerTurn}`}
                  </span>
                </div>
                <Badge
                  variant={
                    teamBattleSub.status === 'confirmed' || teamBattleSub.status === 'walkover'
                      ? 'success'
                      : teamBattleSub.status === 'in_progress'
                        ? 'warning'
                        : 'default'
                  }
                >
                  {teamBattleSub.status === 'confirmed'
                    ? 'Đã xong'
                    : teamBattleSub.status === 'in_progress'
                      ? 'Đang đấu'
                      : 'Sẵn sàng'}
                </Badge>
              </div>

              {/* Tỷ số Rally + Progress Bar */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate">
                    {teamAName}
                  </span>
                  <span className="text-2xl sm:text-3xl font-black text-[#0F3D2E] tabular-nums">
                    {relayEval.scoreA} – {relayEval.scoreB}
                  </span>
                  <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate text-right">
                    {teamBName}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                    <div
                      className="h-full bg-[#0F3D2E] transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((relayEval.scoreA / relayEval.targetScore) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
                    <div
                      className="h-full bg-[#C9A227] transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((relayEval.scoreB / relayEval.targetScore) * 100))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                  <span>
                    Lượt #{relayEval.turnNumber}:{' '}
                    <strong className="text-[#0F3D2E]">{relayEval.currentLabel}</strong>
                  </span>
                  <span>
                    {relayEval.turnRule === 'fixed_milestone'
                      ? `Mốc chạm: ${relayEval.currentMilestone}đ (mỗi ${relayEval.pointsPerTurn}đ)`
                      : `Điểm lượt: ${relayEval.turnPointsA}/${relayEval.pointsPerTurn} – ${relayEval.turnPointsB}/${relayEval.pointsPerTurn}`}
                  </span>
                </div>
              </div>

              {/* Lộ trình xoay vòng 6 nội dung */}
              <div className="space-y-1.5">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Thứ tự xoay vòng {cbCfg.part2_team_battle.points_per_turn} điểm / lượt (
                  {cbCfg.part2_team_battle.turn_rule === 'fixed_milestone'
                    ? 'Mốc cố định'
                    : `Đủ +${cbCfg.part2_team_battle.points_per_turn}đ/lượt`}
                  )
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {cbCfg.part2_team_battle.rotation.map((code, rIdx) => {
                    const active = !relayEval.isMatchComplete && relayEval.rotationIndex === rIdx;
                    return (
                      <div
                        key={`${code}-${rIdx}`}
                        className={`rounded-xl border px-2.5 py-2 text-xs font-bold flex items-center justify-between ${
                          active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]/30'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <span>
                          {rIdx + 1}. {CLUB_BATTLE_RELAY_LABELS[code]}
                        </span>
                        {active && (
                          <span className="text-[10px] font-black text-[#C81E3A]">ĐANG ĐẤU</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    onClick={() => setRefereeSubId(teamBattleSub.id)}
                    data-testid="open-team-battle-75-referee-btn"
                    className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm"
                  >
                    <Play className="w-4 h-4 mr-1.5" />
                    Mở Bàn Trọng Tài Team Battle {cbCfg.part2_team_battle.target_score}đ
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void reloadData()}
                    className="min-h-[48px] rounded-xl"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </div>
              )}

              {extraRallySub && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-[#C81E3A]">
                      ⚡ {extraRallySub.sub_label}
                    </p>
                    <p className="text-xs text-slate-700 tabular-nums">
                      Tỷ số: {extraRallySub.score_a} – {extraRallySub.score_b}
                    </p>
                  </div>
                  {isAdmin && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setRefereeSubId(extraRallySub.id)}
                      className="min-h-[44px] bg-[#C81E3A] text-white font-bold"
                    >
                      Chấm Rally 11đ
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {isAdmin && isClubBattleEvent && (
        <>
          <ClubBattleTrimSheet
            open={trimSheetOpen}
            onClose={() => setTrimSheetOpen(false)}
            eventId={eventId}
            part1Matches={activePart1Subs}
            activeCourtsCount={activeOperationalCourtsCount}
            part2BonusPoints={
              cbCfg.part2_team_battle.enabled ? cbCfg.part2_team_battle.bonus_points : 0
            }
            playerNameMap={playerNameMap}
            teamAName={teamAName}
            teamBName={teamBName}
            onCancelled={async (notice) => {
              setActionError('');
              setActionNotice(notice);
              await reloadData();
              onRefreshParent?.();
            }}
          />

          <ClubBattleScheduleImportModal
            open={importModalOpen}
            onClose={() => setImportModalOpen(false)}
            tournamentId={tournamentId}
            tournamentName={tournamentName}
            tournamentDate={tournamentStartDate}
            eventId={eventId}
            teamAName={teamAName}
            teamBName={teamBName}
            rosterA={masterRosterA.map((p) => ({
              id: p.id,
              name: p.name,
              gender: p.gender ?? null,
            }))}
            rosterB={masterRosterB.map((p) => ({
              id: p.id,
              name: p.name,
              gender: p.gender ?? null,
            }))}
            courts={courts.map((c) => ({
              id: c.id,
              name: c.name,
              display_order: c.display_order,
            }))}
            defaultKeepPart2={cbCfg.part2_team_battle.enabled}
            part2TargetScore={cbCfg.part2_team_battle.target_score}
            part2BonusPoints={cbCfg.part2_team_battle.bonus_points}
            onSynced={async () => {
              setActionError('');
              setActionNotice('Đã đồng bộ lịch thi đấu mới từ Ảnh / Excel.');
              await reloadData();
              onRefreshParent?.();
            }}
            onOpenScheduleTab={onOpenScheduleTab}
          />
        </>
      )}

      <TournamentLandscapeRefereeModal
        open={Boolean(refereeModalMatch)}
        match={refereeModalMatch}
        onClose={() => setRefereeSubId(null)}
        onUpdated={async () => {
          await reloadData();
          onRefreshParent?.();
        }}
        onFinalized={async () => {
          setRefereeSubId(null);
          await reloadData();
          onRefreshParent?.();
        }}
      />
    </div>
  );
}
