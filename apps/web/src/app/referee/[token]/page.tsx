'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  Minus,
  ArrowLeft,
  ArrowLeftRight,
  Trophy,
  ScrollText,
  X,
  Zap,
  FileEdit,
  BellRing,
  Play,
  ArrowUpCircle,
  RotateCcw,
  Check,
  Users,
} from 'lucide-react';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import {
  validateMatchScore,
  validateTeamBattleSubMatchScore,
  validateMlbSubMatchScore,
  parseClubVsClubBattleConfig,
  parseMlbMlpConfig,
  parseRandomPartner8RotationConfig,
  isMatchComplete,
  determineMatchWinner,
  parseScoringRules,
  type PickleballCourtPlayer,
  type ScoringRules,
  type GameScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  enqueueDraftScoreUpdate,
  enqueueScoreUpdate,
  syncPendingScores,
  getPendingCount,
  clearSyncedItems,
} from '@/lib/offline-queue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import type { QuickScoreSheetMatchInfo } from '@/components/referee/referee-quick-score-sheet';
import type { PromoteMatchTarget } from '@/components/referee/promote-match-modal';
import {
  getDreambreakerOrderIds,
  isSubMatchLineupIncomplete,
} from '@/lib/tournaments/team-lineup-helpers';

const TeamLineupPickerSheet = dynamic(
  () =>
    import('@/components/tournaments/team-lineup-picker-sheet').then(
      (m) => m.TeamLineupPickerSheet,
    ),
  { ssr: false },
);

const TournamentLandscapeRefereeModal = dynamic(
  () =>
    import('@/components/tournaments/tournament-landscape-referee-modal').then(
      (m) => m.TournamentLandscapeRefereeModal,
    ),
  { ssr: false },
);
const RefereeQuickScoreSheet = dynamic(
  () =>
    import('@/components/referee/referee-quick-score-sheet').then(
      (m) => m.RefereeQuickScoreSheet,
    ),
  { ssr: false },
);
const PromoteMatchModal = dynamic(
  () => import('@/components/referee/promote-match-modal').then((m) => m.PromoteMatchModal),
  { ssr: false },
);
import type { PickleballLiveStateJson } from '@tournament-os/engine';
import {
  resolveRefereeVisibleCourts,
  detectRefereeCourtAssignmentChange,
} from '@/lib/tournaments/venue-and-referee';
import {
  compareCourtQueueItems,
  formatScheduleSlotBadge,
  isTerminalCourtQueueStatus,
} from '@/lib/tournaments/live-court-queue';
import { formatPromoteSuccessToast } from '@/lib/tournaments/promote-match-notify';

interface RefSession {
  tournamentId: string;
  label: string;
  pin?: string;
  refereeSessionId?: string;
  assignedCourtIds?: string[];
}

interface RefMatch {
  id: string;
  parent_match_id?: string | null;
  sub_match_id?: string | null;
  sub_code?: string | null;
  sub_label?: string | null;
  category_type?: string | null;
  schedule_slot_code?: string | null;
  group_id?: string | null;
  slot_order?: number | null;
  is_tiebreaker?: boolean;
  round: number;
  match_index: number;
  status: string;
  team1_id: string | null;
  team2_id: string | null;
  allow_null_teams?: boolean;
  team1_name_override?: string;
  team2_name_override?: string;
  team1_players?: PickleballCourtPlayer[];
  team2_players?: PickleballCourtPlayer[];
  raw_team_a_player_ids?: string[];
  raw_team_b_player_ids?: string[];
  squad_roster_a?: Array<PickleballCourtPlayer & { gender?: string | null }>;
  squad_roster_b?: Array<PickleballCourtPlayer & { gender?: string | null }>;
  dreambreaker_order_a?: PickleballCourtPlayer[];
  dreambreaker_order_b?: PickleballCourtPlayer[];
  court_id: string | null;
  scheduled_time: string | null;
  category_id: string;
  version: number;
  winner_id?: string | null;
  winner_side?: 'a' | 'b' | null;
  draft_score_a?: number | null;
  draft_score_b?: number | null;
  draft_note?: string | null;
  draft_updated_at?: string | null;
  queue_priority?: number | null;
  promotion_reason?: string | null;
  promoted_at?: string | null;
  live_court_state: Partial<PickleballLiveStateJson> | null;
  lineup_metadata?: Record<string, unknown> | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

interface RefCategory {
  id: string;
  name: string;
  format?: string;
  rotation_config?: unknown;
  scoring_rules: unknown;
  team_battle_config?: unknown;
  club_battle_config?: unknown;
}

interface RefCourt {
  id: string;
  name: string;
  is_active?: boolean;
  status?: string | null;
}

interface RefTeam {
  id: string;
  name: string;
}

function parseRules(raw: unknown): ScoringRules {
  return parseScoringRules(
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null,
  );
}

export default function RefereeScoringPage() {
  const { token } = useParams<{ token: string }>();
  const supabase = useMemo(() => createClient(), []);

  const [session, setSession] = useState<RefSession | null>(null);
  const sessionRef = useRef<RefSession | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const [pin, setPin] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [authError, setAuthError] = useState('');

  const [isOnline, setIsOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [reassignmentToast, setReassignmentToast] = useState<string | null>(null);

  const [matches, setMatches] = useState<RefMatch[]>([]);
  const [categories, setCategories] = useState<RefCategory[]>([]);
  const [courts, setCourts] = useState<RefCourt[]>([]);
  const [teams, setTeams] = useState<RefTeam[]>([]);
  const [selectedCourtId, setSelectedCourtId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'draft' | 'done'>('active');
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [landscapeMatchId, setLandscapeMatchId] = useState<string | null>(null);
  const [lineupSheetSubId, setLineupSheetSubId] = useState<string | null>(null);
  const [lineupPromptMatchId, setLineupPromptMatchId] = useState<string | null>(null);
  const [quickScoreMatchId, setQuickScoreMatchId] = useState<string | null>(null);
  const [quickScoreSaving, setQuickScoreSaving] = useState(false);
  const [quickScoreError, setQuickScoreError] = useState<string | null>(null);
  const [promoteMatchId, setPromoteMatchId] = useState<string | null>(null);
  const [promoteSaving, setPromoteSaving] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [finalizedBanner, setFinalizedBanner] = useState<{
    matchId: string;
    courtId: string | null;
    summaryText: string;
    winnerName: string;
  } | null>(null);
  const [charterModalOpen, setCharterModalOpen] = useState(false);
  const [tournamentCharter, setTournamentCharter] = useState<{
    tournamentName: string | null;
    text: string | null;
    updatedAt: string | null;
  }>({
    tournamentName: null,
    text: null,
    updatedAt: null,
  });

  // Scoring state for active match
  const [games, setGames] = useState<Array<{ game: number; s1: number; s2: number }>>([
    { game: 1, s1: 0, s2: 0 },
  ]);
  const [saving, setSaving] = useState(false);
  const [scoreError, setScoreError] = useState('');

  const refreshPendingCount = useCallback(async () => {
    try {
      const count = await getPendingCount();
      setPendingCount(count);
    } catch {
      // Ignore SSR/IndexedDB unavailable
    }
  }, []);

  const loadTournamentData = useCallback(
    async (tournamentId: string) => {
      const [
        { data: tInfo },
        { data: mData },
        { data: cData },
        { data: ctData },
        { data: tData },
        { data: subData },
      ] = await Promise.all([
        supabase
          .from('tournaments')
          .select('name, charter_text, charter_updated_at')
          .eq('id', tournamentId)
          .maybeSingle(),
        supabase
          .from('matches')
          .select(
            'id, group_id, round, match_index, status, team1_id, team2_id, winner_id, court_id, scheduled_time, category_id, version, live_court_state, lineup_state, team_a_player_ids, team_b_player_ids, team_a_slot_labels, team_b_slot_labels, court_label, draft_score_a, draft_score_b, draft_sets, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at, game_scores(game_number, team1_score, team2_score)',
          )
          .eq('tournament_id', tournamentId)
          .order('scheduled_time', { ascending: true, nullsFirst: false })
          .order('round', { ascending: true }),
        supabase
          .from('categories')
          .select('id, name, format, rotation_config, scoring_rules, team_battle_config, club_battle_config')
          .eq('tournament_id', tournamentId),
        supabase
          .from('courts')
          .select('id, name, is_active, status')
          .eq('tournament_id', tournamentId)
          .order('display_order'),
        supabase.from('teams').select('id, name').eq('tournament_id', tournamentId),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('team_sub_matches')
          .select(
            'id, parent_match_id, event_id, slot_order, sub_code, sub_label, category_type, is_tiebreaker, team_a_player_ids, team_b_player_ids, court_id, scheduled_at, schedule_slot_code, status, score_a, score_b, winner_side, draft_score_a, draft_score_b, draft_note, draft_updated_at, queue_priority, promotion_reason, promoted_at, live_state, lineup_metadata, version',
          )
          .eq('tournament_id', tournamentId)
          .order('scheduled_at', { ascending: true, nullsFirst: false })
          .order('slot_order', { ascending: true }),
      ]);

      const teamIds = (tData ?? []).map((t) => t.id);
      const rosterByTeam = new Map<
        string,
        Array<PickleballCourtPlayer & { gender?: string | null }>
      >();
      const playerById = new Map<string, PickleballCourtPlayer & { gender?: string | null }>();

      if (teamIds.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: rRows } = await (supabase as any)
          .from('team_roster')
          .select('team_id, player_id, player_name, gender')
          .in('team_id', teamIds)
          .eq('is_active', true);

        for (const r of (rRows ?? []) as Array<{
          team_id: string;
          player_id: string | null;
          player_name: string;
          gender: string | null;
        }>) {
          if (!r.player_id) continue;
          const pObj = { id: r.player_id, name: r.player_name, gender: r.gender };
          playerById.set(r.player_id, pObj);
          const list = rosterByTeam.get(r.team_id) ?? [];
          list.push(pObj);
          rosterByTeam.set(r.team_id, list);
        }
      }

      const tbCatIds = new Set(
        (cData ?? [])
          .filter(
            (c) =>
              (c.team_battle_config &&
                typeof c.team_battle_config === 'object' &&
                (c.team_battle_config as { enabled?: boolean }).enabled === true) ||
              (c.club_battle_config &&
                typeof c.club_battle_config === 'object' &&
                (c.club_battle_config as { enabled?: boolean }).enabled === true),
          )
          .map((c) => c.id),
      );

      const parentById = new Map((mData ?? []).map((m) => [m.id, m]));

      const rp8CatNameMap = new Map<string, Map<string, string>>();
      for (const c of (cData ?? []) as RefCategory[]) {
        if (c.format !== 'random_partner_8') continue;
        const cfg = parseRandomPartner8RotationConfig(c.rotation_config);
        const nameMap = new Map<string, string>();
        for (const s of Object.values(cfg.slots)) {
          if (s?.player_id && s.display_name) nameMap.set(s.player_id, s.display_name);
        }
        for (const rep of cfg.replaced_players ?? []) {
          if (rep.old_player_id && rep.old_display_name && !nameMap.has(rep.old_player_id)) {
            nameMap.set(rep.old_player_id, rep.old_display_name);
          }
          if (rep.new_player_id && rep.new_display_name && !nameMap.has(rep.new_player_id)) {
            nameMap.set(rep.new_player_id, rep.new_display_name);
          }
        }
        rp8CatNameMap.set(c.id, nameMap);
      }

      const regularMatches: RefMatch[] = (mData ?? [])
        .filter((m) => !tbCatIds.has(m.category_id))
        .map((m) => {
          const rp8Names = rp8CatNameMap.get(m.category_id);
          const rawAIds = ((m as unknown as { team_a_player_ids?: string[] | null }).team_a_player_ids ?? []);
          const rawBIds = ((m as unknown as { team_b_player_ids?: string[] | null }).team_b_player_ids ?? []);
          const rawASlots = ((m as unknown as { team_a_slot_labels?: string[] | null }).team_a_slot_labels ?? []);
          const rawBSlots = ((m as unknown as { team_b_slot_labels?: string[] | null }).team_b_slot_labels ?? []);
          const isRp8 = Boolean(rp8Names && (rawASlots.length > 0 || rawAIds.length > 0));
          const buildRp8Side = (pids: string[], slots: string[]) => {
            const count = Math.max(pids.length, slots.length);
            const players: PickleballCourtPlayer[] = [];
            const labels: string[] = [];
            for (let i = 0; i < count; i += 1) {
              const pid = pids[i] ?? `slot-${slots[i] ?? i}`;
              const slot = slots[i];
              const name = rp8Names?.get(pid) ?? (slot ? `Vị trí ${slot}` : `VĐV ${i + 1}`);
              players.push({ id: pid, name });
              labels.push(slot ? `[${slot}] ${name}` : name);
            }
            return { players, label: labels.join(' + ') };
          };
          const sideA = isRp8 ? buildRp8Side(rawAIds, rawASlots) : null;
          const sideB = isRp8 ? buildRp8Side(rawBIds, rawBSlots) : null;

          return {
            id: m.id,
            group_id: (m as unknown as { group_id?: string | null }).group_id ?? null,
            round: m.round,
            match_index: (m as unknown as { match_index?: number }).match_index ?? 0,
            status: m.status,
            team1_id: m.team1_id,
            team2_id: m.team2_id,
            allow_null_teams: isRp8,
            team1_name_override: sideA?.label || undefined,
            team2_name_override: sideB?.label || undefined,
            team1_players: sideA?.players,
            team2_players: sideB?.players,
            court_id: m.court_id,
            scheduled_time: m.scheduled_time,
            category_id: m.category_id,
            version: (m as unknown as { version?: number }).version ?? 1,
            winner_id: (m as unknown as { winner_id?: string | null }).winner_id ?? null,
            draft_score_a:
              (m as unknown as { draft_score_a?: number | null }).draft_score_a ?? null,
            draft_score_b:
              (m as unknown as { draft_score_b?: number | null }).draft_score_b ?? null,
            draft_note: (m as unknown as { draft_note?: string | null }).draft_note ?? null,
            draft_updated_at:
              (m as unknown as { draft_updated_at?: string | null }).draft_updated_at ?? null,
            queue_priority:
              (m as unknown as { queue_priority?: number | null }).queue_priority ?? null,
            promotion_reason:
              (m as unknown as { promotion_reason?: string | null }).promotion_reason ?? null,
            promoted_at:
              (m as unknown as { promoted_at?: string | null }).promoted_at ?? null,
            live_court_state:
              ((m as unknown as { live_court_state?: Partial<PickleballLiveStateJson> | null })
                .live_court_state ?? null),
            scores: (
              (m.game_scores as unknown as Array<{
                game_number: number;
                team1_score: number;
                team2_score: number;
              }>) ?? []
            ).sort((a, b) => a.game_number - b.game_number),
          };
        });

      const subRefMatches: RefMatch[] = (
        (subData ?? []) as Array<{
          id: string;
          parent_match_id: string;
          event_id: string;
          slot_order: number;
          sub_code: string;
          sub_label: string;
          category_type?: string | null;
          is_tiebreaker: boolean;
          team_a_player_ids: string[];
          team_b_player_ids: string[];
          court_id: string | null;
          scheduled_at: string | null;
          schedule_slot_code: string | null;
          status: string;
          score_a: number;
          score_b: number;
          winner_side: 'a' | 'b' | null;
          draft_score_a: number | null;
          draft_score_b: number | null;
          draft_note: string | null;
          draft_updated_at: string | null;
          queue_priority: number | null;
          promotion_reason: string | null;
          promoted_at: string | null;
          live_state: Partial<PickleballLiveStateJson> | null;
          lineup_metadata?: Record<string, unknown> | null;
          version: number;
        }>
      )
        .map((sm): RefMatch | null => {
          const parent = parentById.get(sm.parent_match_id);
          if (!parent || !parent.team1_id || !parent.team2_id) return null;
          const rA = rosterByTeam.get(parent.team1_id) ?? [];
          const rB = rosterByTeam.get(parent.team2_id) ?? [];
          const pA =
            sm.team_a_player_ids.length > 0
              ? sm.team_a_player_ids.map(
                  (pid) => playerById.get(pid) ?? { id: pid, name: 'VĐV A' },
                )
              : rA.slice(0, sm.sub_code === 'DREAMBREAKER' ? 4 : 2);
          const pB =
            sm.team_b_player_ids.length > 0
              ? sm.team_b_player_ids.map(
                  (pid) => playerById.get(pid) ?? { id: pid, name: 'VĐV B' },
                )
              : rB.slice(0, sm.sub_code === 'DREAMBREAKER' ? 4 : 2);

          const lineupState =
            parent && typeof (parent as { lineup_state?: unknown }).lineup_state === 'object'
              ? ((parent as { lineup_state?: Record<string, unknown> }).lineup_state ?? null)
              : null;
          const dbOrderAIds = getDreambreakerOrderIds(
            sm.lineup_metadata,
            sm.team_a_player_ids.length === 4
              ? sm.team_a_player_ids
              : Array.isArray((lineupState?.side_a as Record<string, unknown> | undefined)?.dreambreaker_order)
                ? ((lineupState?.side_a as Record<string, unknown>).dreambreaker_order as string[])
                : [],
            'a',
          );
          const dbOrderBIds = getDreambreakerOrderIds(
            sm.lineup_metadata,
            sm.team_b_player_ids.length === 4
              ? sm.team_b_player_ids
              : Array.isArray((lineupState?.side_b as Record<string, unknown> | undefined)?.dreambreaker_order)
                ? ((lineupState?.side_b as Record<string, unknown>).dreambreaker_order as string[])
                : [],
            'b',
          );
          const dbOrderA = dbOrderAIds.map(
            (pid) => playerById.get(pid) ?? { id: pid, name: 'VĐV A' },
          );
          const dbOrderB = dbOrderBIds.map(
            (pid) => playerById.get(pid) ?? { id: pid, name: 'VĐV B' },
          );

          return {
            id: sm.id,
            parent_match_id: parent.id,
            sub_match_id: sm.id,
            sub_code: sm.sub_code,
            sub_label: sm.sub_label,
            category_type: sm.category_type ?? null,
            schedule_slot_code: sm.schedule_slot_code ?? null,
            group_id: parent.group_id ?? null,
            slot_order: sm.slot_order,
            is_tiebreaker: sm.is_tiebreaker,
            round: parent.round,
            match_index: parent.match_index * 10 + sm.slot_order,
            status: sm.status,
            team1_id: parent.team1_id,
            team2_id: parent.team2_id,
            team1_players: pA,
            team2_players: pB,
            raw_team_a_player_ids: sm.team_a_player_ids,
            raw_team_b_player_ids: sm.team_b_player_ids,
            squad_roster_a: rA,
            squad_roster_b: rB,
            dreambreaker_order_a:
              sm.sub_code === 'DREAMBREAKER' && dbOrderA.length > 0 ? dbOrderA : undefined,
            dreambreaker_order_b:
              sm.sub_code === 'DREAMBREAKER' && dbOrderB.length > 0 ? dbOrderB : undefined,
            court_id: sm.court_id ?? parent.court_id,
            scheduled_time: sm.scheduled_at ?? parent.scheduled_time,
            category_id: sm.event_id,
            version: sm.version ?? 1,
            winner_side: sm.winner_side ?? null,
            draft_score_a: sm.draft_score_a ?? null,
            draft_score_b: sm.draft_score_b ?? null,
            draft_note: sm.draft_note ?? null,
            draft_updated_at: sm.draft_updated_at ?? null,
            queue_priority: sm.queue_priority ?? null,
            promotion_reason: sm.promotion_reason ?? null,
            promoted_at: sm.promoted_at ?? null,
            live_court_state: sm.live_state ?? null,
            lineup_metadata: sm.lineup_metadata ?? null,
            scores: [{ game_number: 1, team1_score: sm.score_a, team2_score: sm.score_b }],
          };
        })
        .filter((x): x is RefMatch => x !== null);

      setMatches([...regularMatches, ...subRefMatches]);
      setCategories((cData ?? []) as RefCategory[]);
      const latestCourts = (ctData ?? []) as RefCourt[];
      setCourts(latestCourts);

      let activePin = sessionRef.current?.pin;
      let prevSessionSnapshot = sessionRef.current;
      if ((!activePin || !prevSessionSnapshot) && typeof window !== 'undefined') {
        try {
          const rawSaved = sessionStorage.getItem(`referee_session_${token}`);
          if (rawSaved) {
            const parsedSaved = JSON.parse(rawSaved) as RefSession;
            activePin = activePin || parsedSaved.pin;
            prevSessionSnapshot = prevSessionSnapshot ?? parsedSaved;
          }
        } catch {
          // ignore
        }
      }

      if (activePin && prevSessionSnapshot) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: assignRes } = await (supabase as any).rpc('get_referee_session_courts', {
            p_token: token,
            p_pin: activePin,
          });
          const parsed = assignRes as {
            valid?: boolean;
            referee_session_id?: string;
            label?: string;
            assigned_court_ids?: unknown;
          } | null;
          if (parsed?.valid && Array.isArray(parsed.assigned_court_ids)) {
            const nextIds = parsed.assigned_court_ids.filter(
              (id): id is string => typeof id === 'string' && id.trim().length > 0,
            );
            const courtNameMap = new Map(latestCourts.map((c) => [c.id, c.name]));
            const diff = detectRefereeCourtAssignmentChange(
              prevSessionSnapshot.assignedCourtIds,
              nextIds,
              courtNameMap,
            );
            const updatedSession: RefSession = {
              ...prevSessionSnapshot,
              pin: activePin,
              refereeSessionId: parsed.referee_session_id ?? prevSessionSnapshot.refereeSessionId,
              label: parsed.label || prevSessionSnapshot.label,
              assignedCourtIds: nextIds,
            };
            const prevSerialized = JSON.stringify(prevSessionSnapshot);
            const nextSerialized = JSON.stringify(updatedSession);
            if (prevSerialized !== nextSerialized) {
              sessionRef.current = updatedSession;
              sessionStorage.setItem(`referee_session_${token}`, nextSerialized);
              setSession(updatedSession);
            }
            if (diff.changed && diff.toastMessage) {
              setReassignmentToast(diff.toastMessage);
            }
            setSelectedCourtId((prevCourt) => {
              if (nextIds.length === 1) return nextIds[0];
              if (nextIds.length > 0 && prevCourt !== 'all' && !nextIds.includes(prevCourt)) {
                return nextIds[0];
              }
              return prevCourt;
            });
          }
        } catch {
          // Non-fatal court sync fallback
        }
      }
      setTeams(tData ?? []);
      if (tInfo) {
        setTournamentCharter({
          tournamentName: tInfo.name ?? null,
          text: (tInfo as unknown as { charter_text?: string | null }).charter_text ?? null,
          updatedAt:
            (tInfo as unknown as { charter_updated_at?: string | null }).charter_updated_at ?? null,
        });
      }
    },
    [supabase],
  );

  const handleSync = useCallback(async () => {
    setSyncing(true);
    setSyncMsg('');
    const result = await syncPendingScores(supabase);
    await clearSyncedItems();
    await refreshPendingCount();
    setSyncing(false);

    const activeSession = sessionRef.current;
    if (result.synced > 0) {
      setSyncMsg(`Đã đồng bộ ${result.synced} cập nhật điểm.`);
      if (activeSession) void loadTournamentData(activeSession.tournamentId);
    } else if (result.failed > 0) {
      const hasConflict = result.errors.some((e) => e.includes('VERSION_CONFLICT'));
      if (hasConflict) {
        setSyncMsg('Trận đấu vừa được người khác cập nhật, đang tải lại dữ liệu mới nhất...');
        if (activeSession) void loadTournamentData(activeSession.tournamentId);
      } else {
        setSyncMsg(`Còn ${result.failed} bản ghi lỗi chưa đồng bộ.`);
      }
    }
  }, [supabase, refreshPendingCount, loadTournamentData]);

  // Restore saved referee session once per token
  useEffect(() => {
    setIsOnline(navigator.onLine);
    void refreshPendingCount();

    const saved = sessionStorage.getItem(`referee_session_${token}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as RefSession;
        sessionRef.current = parsed;
        setSession(parsed);
        void loadTournamentData(parsed.tournamentId);
      } catch {
        // ignore corrupt storage
      }
    }
  }, [token, refreshPendingCount, loadTournamentData]);

  // Online / offline network listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void handleSync();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [handleSync]);

  const realtimeSubs = useMemo(
    () =>
      session?.tournamentId
        ? [
            { event: '*' as const, table: 'matches', filter: `tournament_id=eq.${session.tournamentId}` },
            { event: '*' as const, table: 'team_sub_matches', filter: `tournament_id=eq.${session.tournamentId}` },
            { event: '*' as const, table: 'game_scores' },
            { event: '*' as const, table: 'referee_court_assignments', filter: `tournament_id=eq.${session.tournamentId}` },
            { event: '*' as const, table: 'courts', filter: `tournament_id=eq.${session.tournamentId}` },
          ]
        : undefined,
    [session?.tournamentId],
  );

  useRealtimeResync(
    `referee-resync-${token}`,
    () => {
      const activeSession = sessionRef.current;
      if (activeSession) {
        void loadTournamentData(activeSession.tournamentId);
        void handleSync();
      }
    },
    realtimeSubs,
  );

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setVerifying(true);

    const { data, error } = await supabase.rpc('verify_referee_token', {
      p_token: token,
      p_pin: pin.trim(),
    });

    setVerifying(false);
    if (error) {
      setAuthError(error.message);
      return;
    }

    const res = data as {
      valid: boolean;
      referee_session_id?: string;
      tournament_id?: string;
      label?: string;
      assigned_court_ids?: unknown;
    };
    if (!res?.valid || !res.tournament_id) {
      setAuthError('Mã PIN không đúng hoặc liên kết trọng tài đã hết hạn.');
      return;
    }

    const nextAssigned = Array.isArray(res.assigned_court_ids)
      ? res.assigned_court_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    const nextSession: RefSession = {
      tournamentId: res.tournament_id,
      label: res.label ?? 'Trọng tài',
      pin: pin.trim(),
      refereeSessionId: res.referee_session_id,
      assignedCourtIds: nextAssigned,
    };
    sessionRef.current = nextSession;
    sessionStorage.setItem(`referee_session_${token}`, JSON.stringify(nextSession));
    setSession(nextSession);
    setSelectedCourtId(nextAssigned.length === 1 ? nextAssigned[0] : 'all');
    loadTournamentData(nextSession.tournamentId);
  };

  const openMatch = (m: RefMatch) => {
    setActiveMatchId(m.id);
    setScoreError('');
    if (m.scores.length > 0) {
      setGames(m.scores.map((s) => ({ game: s.game_number, s1: s.team1_score, s2: s.team2_score })));
    } else {
      setGames([{ game: 1, s1: 0, s2: 0 }]);
    }
  };

  const adjustScore = (gameIdx: number, side: 's1' | 's2', delta: number) => {
    setScoreError('');
    setGames((prev) =>
      prev.map((g, i) =>
        i === gameIdx ? { ...g, [side]: Math.max(0, g[side] + delta) } : g,
      ),
    );
  };

  const swapSetScores = (gameIdx: number) => {
    setScoreError('');
    setGames((prev) =>
      prev.map((g, i) => (i === gameIdx ? { ...g, s1: g.s2, s2: g.s1 } : g)),
    );
  };

  const addSet = (maxSets: number) => {
    if (games.length >= maxSets) return;
    setGames((prev) => [...prev, { game: prev.length + 1, s1: 0, s2: 0 }]);
  };

  const handleSaveMatch = async (finishMatch: boolean) => {
    const activeMatch = matches.find((m) => m.id === activeMatchId);
    if (!activeMatch) return;

    if (activeMatch.sub_match_id) {
      const s1 = games[0]?.s1 ?? 0;
      const s2 = games[0]?.s2 ?? 0;
      if (finishMatch) {
        const subCat = catMap.get(activeMatch.category_id);
        const cbCfg = parseClubVsClubBattleConfig(
          subCat?.club_battle_config ?? subCat?.team_battle_config,
        );
        const mlbCfg = cbCfg ? null : parseMlbMlpConfig(subCat?.team_battle_config);
        const subCheck = cbCfg
          ? validateTeamBattleSubMatchScore(s1, s2, {
              targetScore:
                activeMatch.sub_code === 'TEAM_BATTLE_75'
                  ? cbCfg.part2_team_battle.target_score
                  : activeMatch.sub_code === 'EXTRA_RALLY_11'
                    ? 11
                    : cbCfg.part1_target_score,
              winByTwo:
                activeMatch.sub_code === 'TEAM_BATTLE_75' ||
                activeMatch.sub_code === 'EXTRA_RALLY_11'
                  ? false
                  : cbCfg.part1_win_by_two,
            })
          : mlbCfg
            ? validateMlbSubMatchScore(
                activeMatch.sub_code ?? (activeMatch.is_tiebreaker ? 'DREAMBREAKER' : 'WD'),
                s1,
                s2,
                mlbCfg,
              )
            : validateTeamBattleSubMatchScore(s1, s2, {
                targetScore: 11,
                winByTwo: false,
              });
        if (!subCheck.valid) {
          setScoreError(subCheck.error ?? 'Tỷ số trận con không hợp lệ.');
          return;
        }
      }

      setSaving(true);
      setScoreError('');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: subRpcErr } = finishMatch
        ? await (supabase as any).rpc('submit_team_sub_match_score', {
            p_sub_match_id: activeMatch.sub_match_id,
            p_score_a: s1,
            p_score_b: s2,
            p_expected_version: activeMatch.version ?? 1,
            p_live_state: activeMatch.live_court_state,
            p_is_walkover: false,
            p_referee_token: token,
            p_referee_pin: session?.pin ?? null,
          })
        : await (supabase as any).rpc('sync_team_sub_match_live_score', {
            p_sub_match_id: activeMatch.sub_match_id,
            p_score_a: s1,
            p_score_b: s2,
            p_live_state: activeMatch.live_court_state ?? {},
            p_expected_version: activeMatch.version ?? 1,
            p_referee_token: token,
            p_referee_pin: session?.pin ?? null,
          });
      setSaving(false);

      if (subRpcErr) {
        setScoreError(subRpcErr.message);
        return;
      }
      if (finishMatch) setActiveMatchId(null);
      if (session) await loadTournamentData(session.tournamentId);
      return;
    }

    const category = categories.find((c) => c.id === activeMatch.category_id);
    const rules = parseRules(category?.scoring_rules);

    const engineScores: GameScore[] = games.map((g) => ({
      game: g.game,
      team1Score: g.s1,
      team2Score: g.s2,
    }));

    let winnerId: string | null = null;
    if (finishMatch) {
      const validation = validateMatchScore(engineScores, rules);
      if (!validation.valid) {
        setScoreError(validation.errors.join(' • '));
        return;
      }
      if (!isMatchComplete(engineScores, rules)) {
        setScoreError('Trận đấu chưa đủ số set thắng theo luật của nội dung.');
        return;
      }
      const winSide = determineMatchWinner(engineScores, rules);
      winnerId = winSide === 1 ? activeMatch.team1_id : activeMatch.team2_id;
    }

    setSaving(true);
    setScoreError('');

    await enqueueScoreUpdate({
      matchId: activeMatch.id,
      scores: games.map((g) => ({
        game_number: g.game,
        team1_score: g.s1,
        team2_score: g.s2,
      })),
      winnerId,
      status: finishMatch ? 'completed' : 'in_progress',
      expectedVersion: activeMatch.version ?? 1,
      refereeToken: token,
      refereePin: session?.pin ?? null,
    });

    if (navigator.onLine) {
      await handleSync();
    } else {
      await refreshPendingCount();
      setSyncMsg('Đang mất mạng — tỷ số đã được lưu an toàn vào bộ nhớ máy.');
    }

    setSaving(false);
    if (finishMatch) {
      setActiveMatchId(null);
      if (session && navigator.onLine) {
        loadTournamentData(session.tournamentId);
      }
    }
  };

  // --- Screen 1: PIN Verification ---
  if (!session) {
    return (
      <div className="min-h-screen bg-gray-950 text-white flex flex-col">
        <InAppBrowserGuard />
        <div className="flex-1 flex items-center justify-center p-4">
        <Card className="w-full max-w-sm bg-gray-900 border-gray-800 text-white">
          <CardHeader className="text-center">
            <div className="w-12 h-12 rounded-xl bg-[#0F3D2E] border border-[#C9A227]/50 text-white flex items-center justify-center mx-auto mb-2">
              <KeyRound className="w-6 h-6 text-[#C9A227]" />
            </div>
            <CardTitle>Xác thực Trọng tài</CardTitle>
            <CardDescription className="text-gray-400">
              Nhập mã PIN 6 số do Ban Tổ Chức cung cấp để mở bảng chấm điểm.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleVerifyPin} className="space-y-4">
              <Input
                type="tel"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="••••••"
                className="text-center text-2xl tracking-[0.4em] font-mono bg-gray-800 border-gray-700 text-white h-14"
                required
              />
              {authError && (
                <p className="text-xs text-red-400 text-center">{authError}</p>
              )}
              <Button type="submit" className="w-full h-12 text-base" disabled={verifying}>
                {verifying && <Loader2 className="w-4 h-4 animate-spin" />}
                Vào sân chấm điểm
              </Button>
            </form>
          </CardContent>
        </Card>
        </div>
      </div>
    );
  }

  const teamMap = new Map(teams.map((t) => [t.id, t.name]));
  const courtMap = new Map(courts.map((c) => [c.id, c.name]));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const assignedCourtIds = session.assignedCourtIds ?? [];
  const assignedCourtSet = new Set(assignedCourtIds.filter(Boolean));
  const visibleCourts = resolveRefereeVisibleCourts(courts, assignedCourtIds, matches);

  const resolveMatchScoringMeta = (m: RefMatch) => {
    const cat = catMap.get(m.category_id);
    const rules = parseRules(cat?.scoring_rules);
    if (m.sub_match_id) {
      const cbCfg = parseClubVsClubBattleConfig(cat?.club_battle_config ?? cat?.team_battle_config);
      const mlbCfg = cbCfg ? null : parseMlbMlpConfig(cat?.team_battle_config);
      if (cbCfg) {
        const isRelay = m.sub_code === 'TEAM_BATTLE_75';
        const isExtra = m.sub_code === 'EXTRA_RALLY_11';
        return {
          targetScore: isRelay
            ? cbCfg.part2_team_battle.target_score
            : isExtra
              ? 11
              : cbCfg.part1_target_score,
          winByTwo: isRelay || isExtra ? false : cbCfg.part1_win_by_two,
          capScore: null as number | null,
          scoringRules: rules,
        };
      }
      if (mlbCfg) {
        if (m.sub_code === 'DREAMBREAKER' || m.is_tiebreaker) {
          return {
            targetScore: mlbCfg.tiebreaker_2_2.target_score,
            winByTwo: mlbCfg.tiebreaker_2_2.win_by_two,
            capScore: mlbCfg.tiebreaker_2_2.cap_score ?? null,
            scoringRules: rules,
          };
        }
        const slot = mlbCfg.sub_matches.find((s) => s.code === m.sub_code);
        return {
          targetScore: slot?.target_score ?? 11,
          winByTwo: slot?.win_by_two ?? true,
          capScore: slot?.cap_score ?? null,
          scoringRules: rules,
        };
      }
      return {
        targetScore: m.is_tiebreaker ? 11 : rules.pointsToWin || 11,
        winByTwo: m.is_tiebreaker ? false : Boolean(rules.mustWinByTwo),
        capScore: rules.maxPoints ?? null,
        scoringRules: rules,
      };
    }
    return {
      targetScore: rules.pointsToWin || 11,
      winByTwo: Boolean(rules.mustWinByTwo),
      capScore: rules.maxPoints ?? null,
      scoringRules: rules,
    };
  };

  const getVisualGroup = (m: RefMatch): 'done' | 'draft' | 'live_or_calling' | 'upcoming' => {
    if (isTerminalCourtQueueStatus(m.status)) return 'done';
    if (Boolean(m.draft_updated_at) || m.status === 'submitted') return 'draft';
    if (m.status === 'in_progress' || m.status === 'calling') return 'live_or_calling';
    return 'upcoming';
  };

  const activeMatch = matches.find((m) => m.id === activeMatchId);
  const courtScopedMatches = matches.filter((m) => {
    if ((!m.team1_id || !m.team2_id) && !m.allow_null_teams) return false;
    if (selectedCourtId !== 'all') {
      return m.court_id === selectedCourtId;
    }
    if (assignedCourtSet.size > 0) {
      return Boolean(m.court_id && assignedCourtSet.has(m.court_id));
    }
    return true;
  });

  const activeOrderedMatches = courtScopedMatches
    .filter((m) => !isTerminalCourtQueueStatus(m.status))
    .sort((a, b) =>
      compareCourtQueueItems(
        {
          item: a,
          courtId: a.court_id,
          status: a.status,
          hasBothTeams: Boolean((a.team1_id && a.team2_id) || a.allow_null_teams),
          scheduledAt: a.scheduled_time,
          scheduleSlotCode: a.schedule_slot_code ?? null,
          isGroupStage: a.group_id !== null && a.group_id !== undefined,
          slotOrder: a.slot_order ?? 1,
          round: a.round,
          matchIndex: a.match_index,
          hasDraft: Boolean(a.draft_updated_at),
          queuePriority: a.queue_priority ?? null,
        },
        {
          item: b,
          courtId: b.court_id,
          status: b.status,
          hasBothTeams: Boolean((b.team1_id && b.team2_id) || b.allow_null_teams),
          scheduledAt: b.scheduled_time,
          scheduleSlotCode: b.schedule_slot_code ?? null,
          isGroupStage: b.group_id !== null && b.group_id !== undefined,
          slotOrder: b.slot_order ?? 1,
          round: b.round,
          matchIndex: b.match_index,
          hasDraft: Boolean(b.draft_updated_at),
          queuePriority: b.queue_priority ?? null,
        },
      ),
    );

  const draftMatches = activeOrderedMatches.filter((m) => getVisualGroup(m) === 'draft');
  const doneMatches = courtScopedMatches
    .filter((m) => isTerminalCourtQueueStatus(m.status))
    .sort((a, b) => {
      const ta = a.scheduled_time ? Date.parse(a.scheduled_time) : Number.POSITIVE_INFINITY;
      const tb = b.scheduled_time ? Date.parse(b.scheduled_time) : Number.POSITIVE_INFINITY;
      if (ta !== tb) return ta - tb;
      return (a.slot_order ?? 1) - (b.slot_order ?? 1);
    });

  const displayedMatches =
    statusFilter === 'active'
      ? activeOrderedMatches
      : statusFilter === 'draft'
        ? draftMatches
        : doneMatches;

  const firstUpcomingIdByCourt = new Map<string, string>();
  const firstNonLiveIdByCourt = new Map<string, string>();
  const courtHasInProgressMap = new Map<string, boolean>();
  for (const m of activeOrderedMatches) {
    const cKey = m.court_id ?? 'unassigned';
    if (m.status === 'in_progress') {
      courtHasInProgressMap.set(cKey, true);
    } else if (
      !firstNonLiveIdByCourt.has(cKey) &&
      ((m.team1_id && m.team2_id) || m.allow_null_teams)
    ) {
      firstNonLiveIdByCourt.set(cKey, m.id);
    }
    if (
      getVisualGroup(m) === 'upcoming' &&
      !firstUpcomingIdByCourt.has(cKey) &&
      ((m.team1_id && m.team2_id) || m.allow_null_teams)
    ) {
      firstUpcomingIdByCourt.set(cKey, m.id);
    }
  }

  const showActionToast = (msg: string, durationMs = 3500) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((cur) => (cur === msg ? null : cur));
    }, durationMs);
  };

  const handleSetCourtStatus = async (m: RefMatch, nextStatus: 'calling' | 'in_progress') => {
    setActionBusyId(m.id);
    const targetType = m.sub_match_id ? 'team_sub_match' : 'match';
    const targetId = m.sub_match_id ?? m.id;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('referee_set_match_court_status', {
      p_target_type: targetType,
      p_target_id: targetId,
      p_next_status: nextStatus,
      p_token: token,
      p_pin: session.pin ?? null,
    });
    setActionBusyId(null);
    if (error) {
      showActionToast(
        error.message.includes('FORBIDDEN_COURT_MISMATCH')
          ? 'Bạn không có quyền thao tác cho sân này.'
          : error.message,
      );
      return;
    }
    await loadTournamentData(session.tournamentId);
    showActionToast(nextStatus === 'calling' ? 'Đã phát lệnh gọi sân.' : 'Trận đấu đã bắt đầu.');
  };

  const handleSaveQuickDraft = async (
    targetMatch: RefMatch,
    sA: number,
    sB: number,
    noteText: string,
  ) => {
    setQuickScoreSaving(true);
    setQuickScoreError(null);
    const targetType: 'team_sub_match' | 'match' = targetMatch.sub_match_id
      ? 'team_sub_match'
      : 'match';
    const targetId = targetMatch.sub_match_id ?? targetMatch.id;
    const mappedSets = [{ game_number: 1, team1_score: sA, team2_score: sB }];

    if (!navigator.onLine) {
      await enqueueDraftScoreUpdate({
        targetType,
        targetId,
        scoreA: sA,
        scoreB: sB,
        scores: mappedSets,
        note: noteText,
        refereeToken: token,
        refereePin: session.pin ?? null,
      });
      await refreshPendingCount();
      setQuickScoreSaving(false);
      setQuickScoreMatchId(null);
      showActionToast('Mất mạng — điểm nháp đã lưu vào bộ nhớ máy.');
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('referee_save_draft_score', {
      p_target_type: targetType,
      p_target_id: targetId,
      p_score_a: sA,
      p_score_b: sB,
      p_draft_sets: targetType === 'match' ? mappedSets : null,
      p_note: noteText || null,
      p_token: token,
      p_pin: session.pin ?? null,
    });
    setQuickScoreSaving(false);
    if (error) {
      setQuickScoreError(
        error.message.includes('FORBIDDEN_COURT_MISMATCH')
          ? 'Bạn không có quyền thao tác cho sân này.'
          : error.message,
      );
      return;
    }
    setQuickScoreMatchId(null);
    await loadTournamentData(session.tournamentId);
    showActionToast(`Đã lưu điểm nháp ${sA}–${sB} (chưa cộng BXH).`);
  };

  const handleFinalizeQuickScore = async (targetMatch: RefMatch, sA: number, sB: number) => {
    setQuickScoreSaving(true);
    setQuickScoreError(null);
    const t1Name = targetMatch.team1_name_override ?? teamMap.get(targetMatch.team1_id ?? '') ?? 'Đội A';
    const t2Name = targetMatch.team2_name_override ?? teamMap.get(targetMatch.team2_id ?? '') ?? 'Đội B';
    const winnerName = sA >= sB ? t1Name : t2Name;

    if (targetMatch.sub_match_id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('submit_team_sub_match_score', {
        p_sub_match_id: targetMatch.sub_match_id,
        p_score_a: sA,
        p_score_b: sB,
        p_expected_version: targetMatch.version ?? 1,
        p_live_state: targetMatch.live_court_state,
        p_is_walkover: false,
        p_reason: null,
        p_referee_token: token,
        p_referee_pin: session.pin ?? null,
      });
      setQuickScoreSaving(false);
      if (error) {
        setQuickScoreError(
          error.message.includes('INVALID_SUB_MATCH_SCORE:')
            ? error.message.split('INVALID_SUB_MATCH_SCORE:')[1] || error.message
            : error.message,
        );
        return;
      }
      setQuickScoreMatchId(null);
      setFinalizedBanner({
        matchId: targetMatch.id,
        courtId: targetMatch.court_id,
        summaryText: `${sA}–${sB}`,
        winnerName,
      });
      await loadTournamentData(session.tournamentId);
      return;
    }

    const winnerId = sA >= sB ? targetMatch.team1_id : targetMatch.team2_id;
    const { error } = await supabase.rpc('submit_match_score', {
      p_idempotency_key: `quick-ref-${targetMatch.id}-${Date.now()}`,
      p_match_id: targetMatch.id,
      p_scores: [{ game_number: 1, team1_score: sA, team2_score: sB }],
      p_winner_id: winnerId ?? undefined,
      p_status: 'completed',
      p_expected_version: targetMatch.version ?? 1,
      p_referee_token: token,
      p_referee_pin: session.pin ?? undefined,
    });
    setQuickScoreSaving(false);
    if (error) {
      setQuickScoreError(error.message);
      return;
    }
    setQuickScoreMatchId(null);
    setFinalizedBanner({
      matchId: targetMatch.id,
      courtId: targetMatch.court_id,
      summaryText: `${sA}–${sB}`,
      winnerName,
    });
    await loadTournamentData(session.tournamentId);
  };

  const handleConfirmPromote = async ({
    reason,
    alsoCallCourt,
  }: {
    reason: string;
    alsoCallCourt: boolean;
  }) => {
    const targetMatch = matches.find((m) => m.id === promoteMatchId);
    if (!targetMatch) return;
    setPromoteSaving(true);
    setPromoteError(null);
    const targetType = targetMatch.sub_match_id ? 'team_sub_match' : 'match';
    const targetId = targetMatch.sub_match_id ?? targetMatch.id;

    try {
      const res = await fetch('/api/referee/promote-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType,
          targetId,
          reason,
          alsoCallCourt,
          reset: false,
          token,
          pin: session.pin ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        notifiedPlayersCount?: number;
        notifiedOrganizersCount?: number;
        unlinkedPlayersCount?: number;
      };
      if (!res.ok || !json.ok) {
        setPromoteError(json.error || 'Không thể đẩy trận lên trước.');
        return;
      }

      const notifiedPlayersCount = Number(json.notifiedPlayersCount ?? 0) || 0;
      const notifiedOrganizersCount = Number(json.notifiedOrganizersCount ?? 0) || 0;
      const unlinkedPlayersCount = Number(json.unlinkedPlayersCount ?? 0) || 0;
      const toastMsg = formatPromoteSuccessToast({
        notifiedPlayersCount,
        notifiedOrganizersCount,
        unlinkedPlayersCount,
      });

      setPromoteMatchId(null);
      await loadTournamentData(session.tournamentId);
      showActionToast(toastMsg, unlinkedPlayersCount > 0 ? 6000 : 4000);
    } catch (err) {
      setPromoteError(err instanceof Error ? err.message : 'Lỗi kết nối khi đẩy trận.');
    } finally {
      setPromoteSaving(false);
    }
  };

  const handleResetPromote = async (m: RefMatch) => {
    setActionBusyId(m.id);
    const targetType = m.sub_match_id ? 'team_sub_match' : 'match';
    const targetId = m.sub_match_id ?? m.id;
    try {
      const res = await fetch('/api/referee/promote-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType,
          targetId,
          reason: 'Hoàn tác về vị trí cũ',
          alsoCallCourt: false,
          reset: true,
          token,
          pin: session.pin ?? null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        showActionToast(json.error || 'Không thể hoàn tác thứ tự sân.');
        return;
      }
      await loadTournamentData(session.tournamentId);
      showActionToast('Đã trả trận về đúng thứ tự khung giờ gốc.');
    } catch (err) {
      showActionToast(err instanceof Error ? err.message : 'Lỗi kết nối khi hoàn tác.');
    } finally {
      setActionBusyId(null);
    }
  };

  const quickScoreTargetMatch = quickScoreMatchId
    ? matches.find((m) => m.id === quickScoreMatchId) ?? null
    : null;
  const quickScoreModalInfo: QuickScoreSheetMatchInfo | null = quickScoreTargetMatch
    ? (() => {
        const meta = resolveMatchScoringMeta(quickScoreTargetMatch);
        return {
          targetType: quickScoreTargetMatch.sub_match_id ? 'team_sub_match' : 'match',
          targetId: quickScoreTargetMatch.sub_match_id ?? quickScoreTargetMatch.id,
          team1Name:
            quickScoreTargetMatch.team1_name_override ??
            teamMap.get(quickScoreTargetMatch.team1_id ?? '') ??
            'Đội A',
          team2Name:
            quickScoreTargetMatch.team2_name_override ??
            teamMap.get(quickScoreTargetMatch.team2_id ?? '') ??
            'Đội B',
          team1PlayersLabel: (quickScoreTargetMatch.team1_players ?? [])
            .map((p) => p.name)
            .join(' – '),
          team2PlayersLabel: (quickScoreTargetMatch.team2_players ?? [])
            .map((p) => p.name)
            .join(' – '),
          subLabel: quickScoreTargetMatch.sub_label ?? null,
          timeSlotBadge:
            formatScheduleSlotBadge(
              quickScoreTargetMatch.scheduled_time,
              quickScoreTargetMatch.schedule_slot_code,
            ) || null,
          courtName: quickScoreTargetMatch.court_id
            ? courtMap.get(quickScoreTargetMatch.court_id) ?? null
            : null,
          scoreA: quickScoreTargetMatch.scores[0]?.team1_score ?? 0,
          scoreB: quickScoreTargetMatch.scores[0]?.team2_score ?? 0,
          draftScoreA: quickScoreTargetMatch.draft_score_a ?? null,
          draftScoreB: quickScoreTargetMatch.draft_score_b ?? null,
          draftNote: quickScoreTargetMatch.draft_note ?? null,
          targetScore: meta.targetScore,
          winByTwo: meta.winByTwo,
          capScore: meta.capScore,
          scoringRules: meta.scoringRules,
        };
      })()
    : null;

  const promoteTargetMatch = promoteMatchId
    ? matches.find((m) => m.id === promoteMatchId) ?? null
    : null;
  const promoteModalTarget: PromoteMatchTarget | null = promoteTargetMatch
    ? {
        targetType: promoteTargetMatch.sub_match_id ? 'team_sub_match' : 'match',
        targetId: promoteTargetMatch.sub_match_id ?? promoteTargetMatch.id,
        slotLabel: formatScheduleSlotBadge(
          promoteTargetMatch.scheduled_time,
          promoteTargetMatch.schedule_slot_code,
        ),
        matchupLabel: `${promoteTargetMatch.team1_name_override ?? teamMap.get(promoteTargetMatch.team1_id ?? '') ?? 'Đội A'} vs ${promoteTargetMatch.team2_name_override ?? teamMap.get(promoteTargetMatch.team2_id ?? '') ?? 'Đội B'}`,
        categoryLabel: promoteTargetMatch.sub_label ?? catMap.get(promoteTargetMatch.category_id)?.name ?? null,
        courtName: promoteTargetMatch.court_id
          ? courtMap.get(promoteTargetMatch.court_id) ?? 'Sân'
          : 'Sân',
        courtHasInProgress: Boolean(
          courtHasInProgressMap.get(promoteTargetMatch.court_id ?? 'unassigned'),
        ),
      }
    : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <InAppBrowserGuard />
      {/* Top Status Bar */}
      <header className="sticky top-0 z-30 bg-[#0F3D2E] text-white border-b border-[#165B43] px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <Trophy className="w-5 h-5 text-[#C9A227] shrink-0" />
          <span className="font-bold text-sm truncate">{session.label}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCharterModalOpen(true)}
            data-testid="referee-open-charter-btn"
            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 transition ${
              tournamentCharter.text?.trim()
                ? 'border-[#C9A227]/70 bg-[#C9A227]/20 text-[#FDE68A] hover:bg-[#C9A227]/30'
                : 'border-white/20 bg-white/10 text-emerald-100 hover:bg-white/20'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span>Thể lệ</span>
          </button>

          <Badge variant={isOnline ? 'success' : 'danger'} className="gap-1">
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {isOnline ? 'Online' : 'Offline'}
          </Badge>

          {pendingCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleSync}
              disabled={syncing || !isOnline}
              className="border-amber-400 text-amber-200 bg-amber-950/50 hover:bg-amber-900/60 min-h-[44px] text-xs"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              Đồng bộ ({pendingCount})
            </Button>
          )}
        </div>
      </header>

      {(syncMsg || actionToast) && (
        <div
          data-testid="referee-action-toast"
          className="bg-[#165B43] border-b border-[#C9A227]/50 px-4 py-2 text-xs font-bold text-[#FDE68A] text-center"
        >
          {actionToast || syncMsg}
        </div>
      )}

      {reassignmentToast && (
        <div
          role="status"
          data-testid="referee-reassignment-toast"
          className="bg-amber-500 text-slate-950 px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-2 shadow-md"
        >
          <span>🔄 {reassignmentToast}</span>
          <button
            type="button"
            onClick={() => setReassignmentToast(null)}
            aria-label="Đóng thông báo"
            className="rounded-full bg-black/10 p-1 hover:bg-black/20 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {visibleCourts.length >= 2 && (
        <div
          data-testid="referee-multicourt-bar"
          className="bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar"
        >
          <button
            type="button"
            onClick={() => {
              setActiveMatchId(null);
              setSelectedCourtId('all');
            }}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition shrink-0 border ${
              selectedCourtId === 'all'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
            }`}
          >
            Tất cả ({visibleCourts.length} sân)
          </button>
          {visibleCourts.map((c) => {
            const courtMatches = matches.filter(
              (m) =>
                m.court_id === c.id &&
                !isTerminalCourtQueueStatus(m.status) &&
                ((m.team1_id && m.team2_id) || m.allow_null_teams),
            );
            const hasLive = courtMatches.some((m) => m.status === 'in_progress');
            const hasCalling = courtMatches.some((m) => m.status === 'calling');
            const statusText = hasLive ? 'Đang đấu' : hasCalling ? 'Chờ gọi' : `${courtMatches.length} trận`;
            const isSelected = selectedCourtId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setActiveMatchId(null);
                  setSelectedCourtId(c.id);
                }}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition shrink-0 border ${
                  isSelected
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                    : 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    hasLive ? 'bg-[#16A34A] animate-pulse' : hasCalling ? 'bg-[#D97706]' : 'bg-slate-400'
                  }`}
                />
                <span>
                  {c.name} • {statusText}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Sticky 3-Pill Status Filter Bar */}
      {!activeMatch && (
        <div
          data-testid="referee-status-filter-bar"
          className="sticky top-[61px] z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-3 py-2 shadow-2xs"
        >
          <div className="max-w-2xl mx-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              data-testid="referee-filter-active"
              onClick={() => setStatusFilter('active')}
              className={`min-h-[40px] px-3 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 border transition tabular-nums ${
                statusFilter === 'active'
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
              }`}
            >
              🔥 Đang &amp; Chưa đấu ({activeOrderedMatches.length})
            </button>
            <button
              type="button"
              data-testid="referee-filter-draft"
              onClick={() => setStatusFilter('draft')}
              className={`min-h-[40px] px-3 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 border transition tabular-nums ${
                statusFilter === 'draft'
                  ? 'bg-[#D97706] text-white border-[#D97706] shadow-xs'
                  : draftMatches.length > 0
                    ? 'bg-amber-100 text-amber-900 border-amber-400 hover:bg-amber-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
              }`}
            >
              📝 Điểm nháp ({draftMatches.length})
            </button>
            <button
              type="button"
              data-testid="referee-filter-done"
              onClick={() => setStatusFilter('done')}
              className={`min-h-[40px] px-3 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 border transition tabular-nums ${
                statusFilter === 'done'
                  ? 'bg-slate-700 text-white border-slate-700 shadow-xs'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
              }`}
            >
              ✓ Đã xong ({doneMatches.length})
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-3.5 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-w-2xl w-full mx-auto space-y-3.5">
        {finalizedBanner && (
          <div
            data-testid="referee-finalized-banner"
            className="rounded-2xl border-2 border-[#C9A227] bg-[#0F3D2E] p-4 space-y-3 text-white shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#FDE68A] uppercase tracking-wide">
                  ✓ Đã chốt trận đấu thành công
                </p>
                <p className="text-base font-extrabold mt-0.5">
                  Đội thắng: {finalizedBanner.winnerName}
                </p>
                <p className="text-xs text-emerald-200 tabular-nums mt-0.5">
                  Tỷ số: {finalizedBanner.summaryText}
                </p>
              </div>
              <Trophy className="w-6 h-6 text-[#C9A227] shrink-0" />
            </div>
            {(() => {
              const nextCourtMatch = activeOrderedMatches.find(
                (m) =>
                  m.id !== finalizedBanner.matchId &&
                  (!finalizedBanner.courtId || m.court_id === finalizedBanner.courtId),
              );
              const courtLbl = finalizedBanner.courtId
                ? (courtMap.get(finalizedBanner.courtId) ?? 'Sân')
                : 'Sân';
              return (
                <div className="flex flex-wrap gap-2">
                  {nextCourtMatch && (
                    <Button
                      type="button"
                      onClick={() => {
                        setFinalizedBanner(null);
                        setLandscapeMatchId(nextCourtMatch.id);
                      }}
                      className="min-h-[44px] bg-[#C9A227] hover:bg-[#b58f1f] text-[#0F3D2E] font-extrabold text-xs"
                    >
                      ▶ Bắt trận kế tiếp trên {courtLbl}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setFinalizedBanner(null)}
                    className="min-h-[44px] border-white/30 bg-white/10 text-white hover:bg-white/20 text-xs"
                  >
                    Đóng thông báo
                  </Button>
                </div>
              );
            })()}
          </div>
        )}
        {!activeMatch ? (
          <div className="space-y-3">
            {/* Single-court pill indicator if only 1 court is visible */}
            {visibleCourts.length <= 1 && (
              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {visibleCourts.length === 1 ? (
                  <span className="px-3.5 py-1.5 rounded-full text-xs font-extrabold bg-[#0F3D2E] text-white border border-[#C9A227]/60">
                    Phụ trách: {visibleCourts[0].name}
                  </span>
                ) : (
                  <span className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-200 text-slate-700">
                    Chưa có sân đang hoạt động
                  </span>
                )}
              </div>
            )}

            {displayedMatches.length === 0 ? (
              <div className="py-12 text-center rounded-2xl border border-dashed border-slate-300 bg-white text-slate-500 text-sm font-medium">
                {statusFilter === 'draft'
                  ? 'Chưa có trận nào đang lưu điểm nháp.'
                  : statusFilter === 'done'
                    ? 'Chưa có trận nào hoàn tất.'
                    : 'Không có trận đấu nào đang chờ ở sân này.'}
              </div>
            ) : (
              <div className="space-y-3" data-testid="referee-match-list">
                {displayedMatches.map((m) => {
                  const visualGroup = getVisualGroup(m);
                  const t1Name = m.team1_name_override ?? teamMap.get(m.team1_id ?? '') ?? 'TBD';
                  const t2Name = m.team2_name_override ?? teamMap.get(m.team2_id ?? '') ?? 'TBD';
                  const p1Label = (m.team1_players ?? []).map((p) => p.name).join(' – ');
                  const p2Label = (m.team2_players ?? []).map((p) => p.name).join(' – ');
                  const slotBadge = formatScheduleSlotBadge(m.scheduled_time, m.schedule_slot_code);
                  const catName = catMap.get(m.category_id)?.name ?? 'Nội dung';
                  const subOrRound = m.sub_label ? `${m.sub_label} (Lượt ${m.round})` : `Vòng ${m.round}`;
                  const courtName = m.court_id ? (courtMap.get(m.court_id) ?? 'Sân') : 'Chưa gán sân';
                  const scoreA = m.scores[0]?.team1_score ?? 0;
                  const scoreB = m.scores[0]?.team2_score ?? 0;
                  const draftA = m.draft_score_a ?? scoreA;
                  const draftB = m.draft_score_b ?? scoreB;
                  const isPromoted = m.queue_priority !== null && m.queue_priority !== undefined;
                  const cKey = m.court_id ?? 'unassigned';
                  const isFirstUpcoming = firstUpcomingIdByCourt.get(cKey) === m.id;
                  const isFirstNonLive = firstNonLiveIdByCourt.get(cKey) === m.id;
                  const canPromote =
                    visualGroup === 'upcoming' &&
                    !isFirstNonLive &&
                    !isPromoted &&
                    ((m.team1_id && m.team2_id) || m.allow_null_teams);
                  const isBusy = actionBusyId === m.id;

                  // 1. HERO CARD: ĐANG ĐẤU / GỌI SÂN
                  if (visualGroup === 'live_or_calling') {
                    const isCalling = m.status === 'calling';
                    return (
                      <div
                        key={m.id}
                        data-testid={`ref-card-${m.id}`}
                        data-status-group="live_or_calling"
                        className={`rounded-2xl bg-white overflow-hidden shadow-md border-[2.5px] ${
                          isCalling ? 'border-[#D97706]' : 'border-[#16A34A]'
                        }`}
                      >
                        <div
                          className={`px-3.5 py-2 flex items-center justify-between gap-2 text-white ${
                            isCalling ? 'bg-[#D97706]' : 'bg-[#0F3D2E]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap text-xs font-black">
                            <span>{isCalling ? '🔔 ĐANG GỌI SÂN' : '● ĐANG THI ĐẤU'}</span>
                            {slotBadge && (
                              <span className="rounded bg-white/20 px-1.5 py-0.5 tabular-nums">
                                {slotBadge}
                              </span>
                            )}
                            {m.sub_label && (
                              <span className="rounded bg-[#C9A227] text-[#0F3D2E] px-1.5 py-0.5">
                                {m.sub_label}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-bold bg-black/20 px-2 py-0.5 rounded-full shrink-0">
                            {courtName}
                          </span>
                        </div>

                        <div className="p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="min-w-0">
                                <p className="text-base font-extrabold text-[#0F172A] truncate">
                                  {t1Name}
                                </p>
                                {p1Label && (
                                  <p className="text-xs text-slate-500 truncate">{p1Label}</p>
                                )}
                              </div>
                              <div className="min-w-0 pt-1.5 border-t border-slate-100">
                                <p className="text-base font-extrabold text-[#0F172A] truncate">
                                  {t2Name}
                                </p>
                                {p2Label && (
                                  <p className="text-xs text-slate-500 truncate">{p2Label}</p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="rounded-xl bg-[#ECFDF5] border border-[#16A34A]/30 px-3 py-2 text-center min-w-[54px]">
                                <span className="text-[40px] leading-none font-black tabular-nums text-[#0F3D2E]">
                                  {scoreA}
                                </span>
                              </div>
                              <span className="text-lg font-black text-slate-400">–</span>
                              <div className="rounded-xl bg-amber-50 border border-[#C9A227]/40 px-3 py-2 text-center min-w-[54px]">
                                <span className="text-[40px] leading-none font-black tabular-nums text-[#B45309]">
                                  {scoreB}
                                </span>
                              </div>
                            </div>
                          </div>

                          {isPromoted && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-300 px-2.5 py-1.5 text-[11px]">
                              <span className="font-extrabold text-amber-900">
                                ⚡ ĐẨY LÊN SỚM{m.promotion_reason ? ` • ${m.promotion_reason}` : ''}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleResetPromote(m)}
                                className="font-bold text-[#0F3D2E] underline inline-flex items-center gap-1"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Về vị trí cũ
                              </button>
                            </div>
                          )}

                          {isCalling && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`ref-start-match-btn-${m.id}`}
                              onClick={() => void handleSetCourtStatus(m, 'in_progress')}
                              className="w-full min-h-[46px] rounded-xl bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Play className="w-4 h-4" />
                              )}
                              <span>▶ Bắt đầu trận ngay</span>
                            </button>
                          )}

                          <div className="grid grid-cols-3 gap-2">
                            <button
                              type="button"
                              data-testid={`ref-live-btn-${m.id}`}
                              onClick={() => {
                                setFinalizedBanner(null);
                                if (
                                  m.sub_match_id &&
                                  isSubMatchLineupIncomplete({
                                    subCode: m.sub_code,
                                    categoryType: m.category_type,
                                    teamAIds: m.raw_team_a_player_ids,
                                    teamBIds: m.raw_team_b_player_ids,
                                    lineupMetadata: m.lineup_metadata,
                                  })
                                ) {
                                  setLineupPromptMatchId(m.id);
                                  return;
                                }
                                setLandscapeMatchId(m.id);
                              }}
                              className="min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 px-2"
                            >
                              <span>🏓 Bấm Live</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`ref-quick-btn-${m.id}`}
                              onClick={() => {
                                setQuickScoreError(null);
                                setQuickScoreMatchId(m.id);
                              }}
                              className="min-h-[46px] rounded-xl bg-[#C9A227] hover:bg-amber-400 text-[#0F172A] text-xs font-black inline-flex items-center justify-center gap-1 px-2"
                            >
                              <Zap className="w-3.5 h-3.5 shrink-0" />
                              <span>Nhập nhanh</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`ref-draft-btn-${m.id}`}
                              onClick={() => {
                                setQuickScoreError(null);
                                setQuickScoreMatchId(m.id);
                              }}
                              className="min-h-[46px] rounded-xl border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold inline-flex items-center justify-center gap-1 px-2"
                            >
                              <FileEdit className="w-3.5 h-3.5 shrink-0" />
                              <span>Lưu nháp</span>
                            </button>
                          </div>

                          {m.sub_match_id &&
                            m.status !== 'confirmed' &&
                            m.status !== 'walkover' &&
                            m.status !== 'cancelled' && (() => {
                              const incomplete = isSubMatchLineupIncomplete({
                                subCode: m.sub_code,
                                categoryType: m.category_type,
                                teamAIds: m.raw_team_a_player_ids,
                                teamBIds: m.raw_team_b_player_ids,
                                lineupMetadata: m.lineup_metadata,
                              });
                              return (
                                <button
                                  type="button"
                                  data-testid={`ref-active-lineup-btn-${m.id}`}
                                  onClick={() => setLineupSheetSubId(m.sub_match_id ?? null)}
                                  className={`w-full min-h-[44px] rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition ${
                                    incomplete
                                      ? 'border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950'
                                      : 'border-[#0F3D2E]/25 bg-emerald-50 hover:bg-emerald-100 text-[#0F3D2E]'
                                  }`}
                                >
                                  <Users className="w-4 h-4 shrink-0" />
                                  <span>
                                    {incomplete
                                      ? '⚠️ Chưa chọn đủ VĐV — Chọn ngay'
                                      : '👥 Chọn / Đổi VĐV ra sân'}
                                  </span>
                                </button>
                              );
                            })()}
                        </div>
                      </div>
                    );
                  }

                  // 2. DRAFT CARD: CÓ ĐIỂM NHÁP
                  if (visualGroup === 'draft') {
                    return (
                      <div
                        key={m.id}
                        data-testid={`ref-card-${m.id}`}
                        data-status-group="draft"
                        className="rounded-2xl bg-[#FFFBEB] border border-amber-300 border-l-4 border-l-[#D97706] p-3.5 space-y-2.5 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#D97706] px-2 py-0.5 text-[11px] font-black text-white">
                              📝 ĐIỂM NHÁP • CHƯA CỘNG BXH
                            </span>
                            {slotBadge && (
                              <span className="rounded-md bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-950 tabular-nums">
                                {slotBadge}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-bold text-slate-600 shrink-0">
                            {courtName} • {m.sub_label ?? catName}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-sm font-extrabold text-[#0F172A] truncate">
                              {t1Name}{' '}
                              {p1Label && (
                                <span className="font-medium text-xs text-slate-500">({p1Label})</span>
                              )}
                            </p>
                            <p className="text-sm font-extrabold text-[#0F172A] truncate">
                              {t2Name}{' '}
                              {p2Label && (
                                <span className="font-medium text-xs text-slate-500">({p2Label})</span>
                              )}
                            </p>
                          </div>

                          <div
                            data-testid={`ref-draft-score-${m.id}`}
                            className="rounded-xl bg-white border-2 border-[#D97706]/60 px-3 py-1.5 shrink-0 text-[28px] leading-none font-extrabold text-[#B45309] tabular-nums"
                          >
                            {draftA} – {draftB}
                          </div>
                        </div>

                        {m.draft_note && (
                          <p className="rounded-lg bg-amber-100/80 px-2.5 py-1.5 text-xs font-semibold text-amber-950">
                            Ghi chú: {m.draft_note}
                          </p>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            data-testid={`ref-edit-draft-btn-${m.id}`}
                            onClick={() => {
                              setQuickScoreError(null);
                              setQuickScoreMatchId(m.id);
                            }}
                            className="min-h-[44px] rounded-xl border-2 border-amber-500 bg-white hover:bg-amber-50 text-amber-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                          >
                            <FileEdit className="w-3.5 h-3.5" />
                            <span>Sửa nháp</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`ref-finalize-draft-btn-${m.id}`}
                            onClick={() => {
                              setQuickScoreError(null);
                              setQuickScoreMatchId(m.id);
                            }}
                            className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-black inline-flex items-center justify-center gap-1.5"
                          >
                            <Check className="w-4 h-4" />
                            <span>Chốt chính thức</span>
                          </button>
                        </div>
                      </div>
                    );
                  }

                  // 3. DONE CARD: ĐÃ XONG
                  if (visualGroup === 'done') {
                    const isCancelled = m.status === 'cancelled';
                    const winA = m.winner_side === 'a' || (m.winner_id && m.winner_id === m.team1_id) || (!isCancelled && scoreA > scoreB);
                    const winB = m.winner_side === 'b' || (m.winner_id && m.winner_id === m.team2_id) || (!isCancelled && scoreB > scoreA);
                    const scoreText =
                      m.scores.length > 1
                        ? m.scores.map((s) => `${s.team1_score}-${s.team2_score}`).join(', ')
                        : `${scoreA} – ${scoreB}`;

                    return (
                      <div
                        key={m.id}
                        data-testid={`ref-card-${m.id}`}
                        data-status-group="done"
                        className="rounded-2xl bg-slate-100/90 border border-slate-200 p-3.5 text-slate-600 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-slate-500 truncate tabular-nums">
                            {slotBadge ? `${slotBadge} • ` : ''}
                            {subOrRound} • {courtName}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-extrabold shrink-0 ${
                              isCancelled
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-[#ECFDF5] text-[#0F3D2E] border border-[#0F3D2E]/15'
                            }`}
                          >
                            {isCancelled ? 'Đã hủy' : '✓ ĐÃ CHỐT'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                            <p
                              className={`truncate ${
                                winA ? 'text-[#0F3D2E] font-bold' : 'text-slate-400 font-medium'
                              }`}
                            >
                              {winA ? '✓ ' : ''}
                              {t1Name}
                            </p>
                            <p
                              className={`truncate ${
                                winB ? 'text-[#0F3D2E] font-bold' : 'text-slate-400 font-medium'
                              }`}
                            >
                              {winB ? '✓ ' : ''}
                              {t2Name}
                            </p>
                          </div>

                          <div
                            data-testid={`ref-done-score-${m.id}`}
                            className="rounded-lg bg-[#0F3D2E] text-white px-2.5 py-1.5 font-mono text-sm font-extrabold tabular-nums shrink-0"
                          >
                            {scoreText}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  // 4. UPCOMING CARD: CHƯA THI ĐẤU
                  return (
                    <div
                      key={m.id}
                      data-testid={`ref-card-${m.id}`}
                      data-status-group="upcoming"
                      className={`rounded-2xl bg-white p-3.5 space-y-2.5 shadow-2xs ${
                        isFirstUpcoming || isPromoted
                          ? 'border-2 border-[#0F3D2E]/45'
                          : 'border border-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {isFirstUpcoming && (
                            <span
                              data-testid={`ref-next-up-badge-${m.id}`}
                              className="inline-flex items-center rounded-md bg-[#0F3D2E] px-2 py-0.5 text-[11px] font-black text-white"
                            >
                              ▶ TRẬN KẾ TIẾP
                            </span>
                          )}
                          {isPromoted && (
                            <span
                              data-testid={`ref-promoted-badge-${m.id}`}
                              className="inline-flex items-center rounded-md bg-amber-100 border border-amber-400 px-2 py-0.5 text-[11px] font-black text-amber-950"
                            >
                              ⚡ ĐẨY LÊN SỚM
                            </span>
                          )}
                          {slotBadge && (
                            <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-extrabold text-slate-800 tabular-nums">
                              {slotBadge}
                            </span>
                          )}
                          <span className="inline-flex items-center rounded-md bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                            {m.sub_label ?? catName}
                          </span>
                        </div>

                        <span className="text-[11px] font-bold text-slate-500 shrink-0">
                          {courtName}
                        </span>
                      </div>

                      {isPromoted && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px]">
                          <span className="font-semibold text-amber-900">
                            Lý do: {m.promotion_reason || 'Đẩy lên trước'}
                          </span>
                          <button
                            type="button"
                            data-testid={`ref-reset-promote-btn-${m.id}`}
                            disabled={isBusy}
                            onClick={() => void handleResetPromote(m)}
                            className="font-extrabold text-[#0F3D2E] underline inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Về vị trí cũ
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => openMatch(m)}
                        className="w-full text-left flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-base font-extrabold text-slate-900 truncate">{t1Name}</p>
                          {p1Label && <p className="text-xs text-slate-500 truncate">{p1Label}</p>}
                        </div>
                        <span className="text-[11px] font-black text-slate-400 px-1 shrink-0">VS</span>
                        <div className="min-w-0 flex-1 text-right">
                          <p className="text-base font-extrabold text-slate-900 truncate">{t2Name}</p>
                          {p2Label && <p className="text-xs text-slate-500 truncate">{p2Label}</p>}
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`ref-call-btn-${m.id}`}
                          onClick={() => void handleSetCourtStatus(m, 'calling')}
                          className="min-h-[42px] px-3 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <BellRing className="w-3.5 h-3.5 text-[#D97706]" />
                          <span>Gọi sân</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`ref-quick-btn-${m.id}`}
                          onClick={() => {
                            setQuickScoreError(null);
                            setQuickScoreMatchId(m.id);
                          }}
                          className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <Zap className="w-3.5 h-3.5 text-[#C9A227]" />
                          <span>Nhập nhanh</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`ref-live-btn-${m.id}`}
                          onClick={() => {
                            setFinalizedBanner(null);
                            if (
                              m.sub_match_id &&
                              isSubMatchLineupIncomplete({
                                subCode: m.sub_code,
                                categoryType: m.category_type,
                                teamAIds: m.raw_team_a_player_ids,
                                teamBIds: m.raw_team_b_player_ids,
                                lineupMetadata: m.lineup_metadata,
                              })
                            ) {
                              setLineupPromptMatchId(m.id);
                              return;
                            }
                            setLandscapeMatchId(m.id);
                          }}
                          className="min-h-[42px] px-3 rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] hover:bg-emerald-100 text-[#0F3D2E] text-xs font-extrabold inline-flex items-center justify-center"
                        >
                          🏓 Live
                        </button>
                        {m.sub_match_id &&
                          m.status !== 'confirmed' &&
                          m.status !== 'walkover' &&
                          m.status !== 'cancelled' && (
                            <button
                              type="button"
                              data-testid={`ref-lineup-btn-${m.id}`}
                              onClick={() => setLineupSheetSubId(m.sub_match_id ?? null)}
                              className={`min-h-[42px] px-3 rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1 ${
                                isSubMatchLineupIncomplete({
                                  subCode: m.sub_code,
                                  categoryType: m.category_type,
                                  teamAIds: m.raw_team_a_player_ids,
                                  teamBIds: m.raw_team_b_player_ids,
                                  lineupMetadata: m.lineup_metadata,
                                })
                                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                                  : 'border-[#0F3D2E]/30 bg-white text-[#0F3D2E]'
                              }`}
                            >
                              <Users className="w-3.5 h-3.5" />
                              <span>
                                {isSubMatchLineupIncomplete({
                                  subCode: m.sub_code,
                                  categoryType: m.category_type,
                                  teamAIds: m.raw_team_a_player_ids,
                                  teamBIds: m.raw_team_b_player_ids,
                                  lineupMetadata: m.lineup_metadata,
                                })
                                  ? '⚠️ Chọn VĐV'
                                  : 'Chọn VĐV'}
                              </span>
                            </button>
                          )}
                        {canPromote && (
                          <button
                            type="button"
                            data-testid={`ref-promote-btn-${m.id}`}
                            onClick={() => {
                              setPromoteError(null);
                              setPromoteMatchId(m.id);
                            }}
                            className="w-full min-h-[40px] px-3 rounded-xl border border-amber-400 bg-amber-50/70 hover:bg-amber-100 text-amber-800 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                          >
                            <ArrowUpCircle className="w-3.5 h-3.5" />
                            <span>Đẩy lên trước</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* --- One-Tap Scoring Board --- */
          <div className="space-y-5">
            <button
              onClick={() => setActiveMatchId(null)}
              className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-white"
            >
              <ArrowLeft className="w-4 h-4" />
              Danh sách trận
            </button>

            <div className="text-center space-y-1">
              <p className="text-xs text-green-400 font-medium">
                {catMap.get(activeMatch.category_id)?.name} •{' '}
                {activeMatch.court_id ? courtMap.get(activeMatch.court_id) : 'Tại sân'}
              </p>
              <h2 className="text-lg font-bold">
                {activeMatch.team1_name_override ?? teamMap.get(activeMatch.team1_id ?? '')} vs{' '}
                {activeMatch.team2_name_override ?? teamMap.get(activeMatch.team2_id ?? '')}
              </h2>
              {((activeMatch.team1_id && activeMatch.team2_id) || activeMatch.allow_null_teams) && (
                <div className="pt-2">
                  <Button
                    type="button"
                    onClick={() => {
                      setFinalizedBanner(null);
                      setLandscapeMatchId(activeMatch.id);
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] border border-[#C9A227]/60 text-white font-bold text-xs"
                  >
                    🏓 Mở Bàn Trọng Tài Sân Ngang
                  </Button>
                </div>
              )}
            </div>

            {/* Sets */}
            {games.map((g, idx) => (
              <div
                key={g.game}
                className="rounded-2xl bg-gray-900 border border-gray-800 p-4 space-y-4"
              >
                <div className="flex items-center justify-between text-xs text-gray-400">
                  <span className="font-semibold uppercase tracking-wider">Set {g.game}</span>
                  <button
                    type="button"
                    onClick={() => swapSetScores(idx)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium"
                    title="Đảo tỷ số 1 chạm"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-green-400" />
                    Đảo tỷ số
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {/* Team 1 */}
                  <div className="flex flex-col items-center space-y-3">
                    <p className="text-xs text-gray-300 font-medium truncate max-w-full">
                      {activeMatch.team1_name_override ?? teamMap.get(activeMatch.team1_id ?? '')}
                    </p>
                    <button
                      type="button"
                      onClick={() => adjustScore(idx, 's1', 1)}
                      className="w-full h-28 rounded-2xl bg-[#0F3D2E] active:bg-[#165B43] border border-[#C9A227]/40 text-5xl font-bold flex items-center justify-center shadow-lg select-none"
                    >
                      {g.s1}
                    </button>
                    <div className="flex gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => adjustScore(idx, 's1', -1)}
                        aria-label="Giảm điểm Đội 1"
                        className="flex-1 min-h-[44px] rounded-xl bg-gray-800 active:bg-gray-700 flex items-center justify-center text-gray-300"
                      >
                        <Minus className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustScore(idx, 's1', 1)}
                        aria-label="Tăng điểm Đội 1"
                        className="flex-1 min-h-[44px] rounded-xl bg-gray-800 active:bg-gray-700 flex items-center justify-center text-emerald-400"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {/* Team 2 */}
                  <div className="flex flex-col items-center space-y-3">
                    <p className="text-xs text-gray-300 font-medium truncate max-w-full">
                      {activeMatch.team2_name_override ?? teamMap.get(activeMatch.team2_id ?? '')}
                    </p>
                    <button
                      type="button"
                      onClick={() => adjustScore(idx, 's2', 1)}
                      className="w-full h-28 rounded-2xl bg-[#C9A227] active:bg-[#b58f1f] text-[#0F172A] text-5xl font-bold flex items-center justify-center shadow-lg select-none"
                    >
                      {g.s2}
                    </button>
                    <div className="flex gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => adjustScore(idx, 's2', -1)}
                        aria-label="Giảm điểm Đội 2"
                        className="flex-1 min-h-[44px] rounded-xl bg-gray-800 active:bg-gray-700 flex items-center justify-center text-gray-300"
                      >
                        <Minus className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustScore(idx, 's2', 1)}
                        aria-label="Tăng điểm Đội 2"
                        className="flex-1 min-h-[44px] rounded-xl bg-gray-800 active:bg-gray-700 flex items-center justify-center text-[#FDE68A]"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            {games.length < parseRules(catMap.get(activeMatch.category_id)?.scoring_rules).gamesPerMatch && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  addSet(
                    parseRules(catMap.get(activeMatch.category_id)?.scoring_rules)
                      .gamesPerMatch,
                  )
                }
                className="w-full border-gray-700 bg-gray-900 text-gray-200 hover:bg-gray-800"
              >
                <Plus className="w-4 h-4" />
                Thêm Set {games.length + 1}
              </Button>
            )}

            {scoreError && (
              <div className="p-3 rounded-lg bg-red-950/70 border border-red-800 text-red-300 text-sm">
                {scoreError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={saving}
                onClick={() => handleSaveMatch(false)}
                className="border-gray-700 bg-gray-900 text-white hover:bg-gray-800"
              >
                Lưu tạm
              </Button>
              <Button
                type="button"
                size="lg"
                disabled={saving}
                onClick={() => handleSaveMatch(true)}
                className="bg-[#0F3D2E] hover:bg-[#165B43] border border-[#C9A227]/40 text-white"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Kết thúc trận
              </Button>
            </div>
          </div>
        )}
      </main>

      {(() => {
        const landMatch = matches.find((m) => m.id === landscapeMatchId) ?? null;
        const landCat = landMatch ? catMap.get(landMatch.category_id) : null;
        const landCbCfg = parseClubVsClubBattleConfig(
          landCat?.club_battle_config ?? landCat?.team_battle_config,
        );
        const landMlbCfg = landCbCfg ? null : parseMlbMlpConfig(landCat?.team_battle_config);
        const isClubRelay75 =
          Boolean(landCbCfg) && landMatch?.sub_code === 'TEAM_BATTLE_75';
        const landSubRule = landCbCfg
          ? isClubRelay75
            ? {
                pointsToWin: landCbCfg.part2_team_battle.target_score,
                mustWinByTwo: false,
                gamesPerMatch: 1,
                format: 'doubles',
                scoringMode: 'rally',
              }
            : landMatch?.sub_code === 'EXTRA_RALLY_11'
              ? {
                  pointsToWin: 11,
                  mustWinByTwo: false,
                  gamesPerMatch: 1,
                  format: 'doubles',
                  scoringMode: 'rally',
                }
              : {
                  pointsToWin: landCbCfg.part1_target_score,
                  mustWinByTwo: landCbCfg.part1_win_by_two,
                  gamesPerMatch: 1,
                  format:
                    landMatch?.sub_code?.startsWith('MS_') ||
                    landMatch?.sub_code?.startsWith('WS_')
                      ? 'singles'
                      : 'doubles',
                  scoringMode: 'side_out',
                }
          : landMlbCfg
            ? landMatch?.sub_code === 'DREAMBREAKER' || landMatch?.is_tiebreaker
              ? {
                  pointsToWin: landMlbCfg.tiebreaker_2_2.target_score,
                  mustWinByTwo: landMlbCfg.tiebreaker_2_2.win_by_two,
                  maxPointCap: landMlbCfg.tiebreaker_2_2.cap_score ?? undefined,
                  gamesPerMatch: 1,
                  format: 'singles',
                  scoringMode: landMlbCfg.tiebreaker_2_2.scoring_mode,
                }
              : (() => {
                  const slot = landMlbCfg.sub_matches.find((s) => s.code === landMatch?.sub_code);
                  return {
                    pointsToWin: slot?.target_score ?? 11,
                    mustWinByTwo: slot?.win_by_two ?? true,
                    maxPointCap: slot?.cap_score ?? undefined,
                    gamesPerMatch: 1,
                    format: 'doubles',
                    scoringMode: slot?.scoring_mode ?? 'side_out',
                  };
                })()
            : landMatch?.is_tiebreaker
              ? { pointsToWin: 11, mustWinByTwo: false, gamesPerMatch: 1 }
              : landCat?.scoring_rules && typeof landCat.scoring_rules === 'object'
                ? (landCat.scoring_rules as Record<string, unknown>)
                : null;
        return (
          <TournamentLandscapeRefereeModal
            open={Boolean(landMatch)}
            match={
              landMatch
                ? {
                    id: landMatch.parent_match_id ?? landMatch.id,
                    sub_match_id: landMatch.sub_match_id ?? null,
                    sub_code: landMatch.sub_code ?? null,
                    sub_label: landMatch.sub_label ?? null,
                    category_id: landMatch.category_id,
                    round: landMatch.round,
                    match_index: landMatch.match_index,
                    team1_id: landMatch.team1_id,
                    team2_id: landMatch.team2_id,
                    allow_null_teams: landMatch.allow_null_teams,
                    team1_name:
                      landMatch.team1_name_override ?? teamMap.get(landMatch.team1_id ?? '') ?? 'Đội 1',
                    team2_name:
                      landMatch.team2_name_override ?? teamMap.get(landMatch.team2_id ?? '') ?? 'Đội 2',
                    team1_players: landMatch.team1_players,
                    team2_players: landMatch.team2_players,
                    squad_roster_a: landMatch.squad_roster_a,
                    squad_roster_b: landMatch.squad_roster_b,
                    dreambreaker_order_a: landMatch.dreambreaker_order_a,
                    dreambreaker_order_b: landMatch.dreambreaker_order_b,
                    dreambreaker_rotate_every: landMlbCfg?.tiebreaker_2_2.rotate_every_points,
                    dreambreaker_switch_ends_at: landMlbCfg?.tiebreaker_2_2.switch_ends_at,
                    team_battle_relay: isClubRelay75
                      ? {
                          enabled: true,
                          turnRule:
                            landCbCfg?.part2_team_battle.turn_rule ?? 'fixed_milestone',
                          targetScore: landCbCfg?.part2_team_battle.target_score ?? 75,
                          pointsPerTurn: landCbCfg?.part2_team_battle.points_per_turn ?? 5,
                          rotation: landCbCfg?.part2_team_battle.rotation,
                        }
                      : null,
                    court_name: landMatch.court_id ? courtMap.get(landMatch.court_id) : undefined,
                    version: landMatch.version,
                    scoring_rules: landSubRule,
                    live_court_state: landMatch.live_court_state,
                    lineup_metadata: landMatch.lineup_metadata ?? null,
                    status: landMatch.status,
                    scores: landMatch.scores,
                  }
                : null
            }
            refereeToken={token}
            refereePin={session?.pin ?? null}
            refereeName={session?.label ?? null}
            onClose={() => setLandscapeMatchId(null)}
            onUpdated={async () => {
              if (session?.tournamentId) {
                await loadTournamentData(session.tournamentId);
              }
            }}
            onFinalized={(res) => {
              const courtId = landMatch?.court_id ?? null;
              setLandscapeMatchId(null);
              setActiveMatchId(null);
              setFinalizedBanner({
                matchId: res.matchId,
                courtId,
                summaryText: res.summaryText,
                winnerName: res.winnerName,
              });
            }}
          />
        );
      })()}

      {lineupPromptMatchId && (() => {
        const promptMatch = matches.find((m) => m.id === lineupPromptMatchId);
        if (!promptMatch) return null;
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
            onClick={() => setLineupPromptMatchId(null)}
          >
            <div
              className="w-full max-w-sm rounded-3xl bg-white p-5 text-slate-900 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-1">
                <h3 className="text-base font-black text-[#0F3D2E]">
                  Chưa chọn đủ VĐV ra sân
                </h3>
                <p className="text-xs text-slate-600">
                  Trận <strong>{promptMatch.sub_label ?? 'đồng đội'}</strong> chưa chọn đủ danh
                  sách VĐV. Bạn muốn chọn VĐV ngay trước khi bấm Live hay vào sân tạm?
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const subId = promptMatch.sub_match_id ?? null;
                    setLineupPromptMatchId(null);
                    setLineupSheetSubId(subId);
                  }}
                  className="min-h-[48px] w-full rounded-2xl bg-[#0F3D2E] text-sm font-black text-white inline-flex items-center justify-center gap-1.5"
                >
                  <Users className="w-4 h-4 text-[#C9A227]" />
                  <span>Chọn VĐV ngay</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const mid = promptMatch.id;
                    setLineupPromptMatchId(null);
                    setLandscapeMatchId(mid);
                  }}
                  className="min-h-[46px] w-full rounded-2xl border border-slate-300 bg-white text-xs font-extrabold text-slate-700"
                >
                  Vào sân tạm (chọn sau)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {lineupSheetSubId && (
        <TeamLineupPickerSheet
          open={Boolean(lineupSheetSubId)}
          subMatchId={lineupSheetSubId}
          refereeToken={token}
          refereePin={session?.pin ?? null}
          onClose={() => setLineupSheetSubId(null)}
          onSaved={async () => {
            setActionToast('✓ Đã lưu danh sách VĐV ra sân!');
            if (session?.tournamentId) {
              await loadTournamentData(session.tournamentId);
            }
          }}
        />
      )}

      <RefereeQuickScoreSheet
        open={Boolean(quickScoreModalInfo)}
        match={quickScoreModalInfo}
        saving={quickScoreSaving}
        errorMsg={quickScoreError}
        onSaveDraft={(sA, sB, noteText) => {
          if (quickScoreTargetMatch) {
            return handleSaveQuickDraft(quickScoreTargetMatch, sA, sB, noteText);
          }
        }}
        onFinalize={(sA, sB) => {
          if (quickScoreTargetMatch) {
            return handleFinalizeQuickScore(quickScoreTargetMatch, sA, sB);
          }
        }}
        onClose={() => {
          setQuickScoreMatchId(null);
          setQuickScoreError(null);
        }}
      />

      <PromoteMatchModal
        open={Boolean(promoteModalTarget)}
        target={promoteModalTarget}
        saving={promoteSaving}
        errorMsg={promoteError}
        onConfirm={handleConfirmPromote}
        onClose={() => {
          setPromoteMatchId(null);
          setPromoteError(null);
        }}
      />

      {charterModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[1px] p-0 sm:p-4"
          onClick={() => setCharterModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Thể lệ giải đấu"
            data-testid="referee-charter-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-gray-800 bg-gray-900 text-white shadow-2xl max-h-[85dvh] pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-gray-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ScrollText className="w-5 h-5 text-[#C9A227] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">
                    Thể lệ &amp; Điều lệ giải
                  </h2>
                  {tournamentCharter.tournamentName && (
                    <p className="text-[11px] text-gray-400 truncate">
                      {tournamentCharter.tournamentName}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setCharterModalOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-gray-400 hover:bg-gray-800 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              {tournamentCharter.updatedAt && (
                <p className="text-[11px] text-gray-400">
                  Cập nhật:{' '}
                  {new Date(tournamentCharter.updatedAt).toLocaleString('vi-VN', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              )}
              {tournamentCharter.text?.trim() ? (
                <div className="whitespace-pre-line text-sm leading-relaxed text-gray-100 break-words">
                  {tournamentCharter.text}
                </div>
              ) : (
                <p className="text-sm text-gray-400 py-6 text-center">
                  Ban Tổ Chức chưa nhập thể lệ chi tiết cho giải đấu này.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
