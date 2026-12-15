import { deterministicShuffle } from './blacklist-pair-draw.js';
import type { GroupDrawGroup, GroupDrawPotEntry, GroupDrawTeamInput, KnockoutDrawSlot } from './group-draw.js';
import type { RevealPace } from './partner-draw.js';

export type GroupDrawRevealPace = RevealPace | 'ceremony_10m';

export type CeremonyDurationPreset = 300 | 600 | 900;

export const CEREMONY_DURATION_PRESETS: readonly CeremonyDurationPreset[] = [300, 600, 900];

export type CeremonyOrderMode = 'random_pot' | 'list_order' | 'pot_order';

export type CeremonyPhase = 'intro' | 'spinning' | 'settled' | 'finished';

export type CeremonyControlAction =
  | 'pause'
  | 'resume'
  | 'trigger_spin_now'
  | 'next_team_now'
  | 'reveal_all_now';

export interface CeremonyScheduleConfig {
  totalTeams: number;
  totalDurationSeconds: number;
  secondsPerTeam: number;
  introSeconds: number;
  spinSeconds: number;
  settleSeconds: number;
  spinProfile: RevealPace;
}

export interface CeremonyState {
  total_teams: number;
  seconds_per_team: number;
  intro_seconds: number;
  spin_seconds: number;
  settle_seconds: number;
  spin_profile?: RevealPace;
  reveal_order_team_ids: string[];
  order_mode?: CeremonyOrderMode;
  current_index: number;
  current_turn_started_at: string;
  is_paused: boolean;
  paused_at: string | null;
  total_paused_ms: number;
  completed_at: string | null;
}

export interface CeremonyLiveTick {
  currentIndex: number;
  phase: CeremonyPhase;
  elapsedInTurnMs: number;
  phaseRemainingMs: number;
  totalRemainingMs: number;
  progressPercent: number;
  revealedCount: number;
  isPaused: boolean;
  turnDurationMs: number;
}

export interface CeremonyQueuePublicItem {
  index: number;
  team_id: string;
  status: 'revealed' | 'current' | 'waiting';
  phase: CeremonyPhase | 'waiting';
  group_code: string | null;
  slot_code: string | null;
  decoy_group_code: string | null;
}

export interface CeremonyPublicView {
  effective_index: number;
  phase: CeremonyPhase;
  total_teams: number;
  revealed_count: number;
  eligible_group_codes: string[];
  queue: CeremonyQueuePublicItem[];
}

export interface CeremonySnapshotLike {
  format?: string;
  groups?: Array<
    GroupDrawGroup & {
      capacity?: number;
      matches?: unknown[];
    }
  >;
  bracketSlots?: KnockoutDrawSlot[];
  decoyGroupCodes?: Record<string, string>;
  bracketMatches?: unknown[];
}

export const CEREMONY_DEFAULT_DURATION_SECONDS = 600;
export const CEREMONY_SPIN_SECONDS = 9.5;
export const CEREMONY_FAST_SPIN_SECONDS = 5;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function getRecommendedCeremonyDuration(totalTeams: number): CeremonyDurationPreset {
  const safeTeams = Math.max(1, Math.floor(Number.isFinite(totalTeams) ? totalTeams : 1));
  if (safeTeams <= 8) return 300;
  if (safeTeams <= 16) return 600;
  return 900;
}

export function buildCeremonyScheduleConfig(
  totalTeams: number,
  totalDurationSeconds = CEREMONY_DEFAULT_DURATION_SECONDS,
): CeremonyScheduleConfig {
  const safeTeams = Math.max(1, Math.floor(Number.isFinite(totalTeams) ? totalTeams : 1));
  const safeTotalDur = Math.max(
    180,
    Math.min(1800, Number.isFinite(totalDurationSeconds) ? totalDurationSeconds : CEREMONY_DEFAULT_DURATION_SECONDS),
  );
  const secondsPerTeam = round1(safeTotalDur / safeTeams);

  if (secondsPerTeam >= 22) {
    const spinSeconds = CEREMONY_SPIN_SECONDS;
    const settleSeconds = Math.min(12.5, Math.max(6, round1(secondsPerTeam * 0.25)));
    const introSeconds = Math.max(3, round1(secondsPerTeam - spinSeconds - settleSeconds));
    return {
      totalTeams: safeTeams,
      totalDurationSeconds: safeTotalDur,
      secondsPerTeam,
      introSeconds,
      spinSeconds,
      settleSeconds,
      spinProfile: 'dramatic_9_5s',
    };
  }

  const spinSeconds = CEREMONY_FAST_SPIN_SECONDS;
  const settleSeconds = Math.max(4, round1(secondsPerTeam * 0.3));
  const introSeconds = Math.max(3, round1(secondsPerTeam - spinSeconds - settleSeconds));
  return {
    totalTeams: safeTeams,
    totalDurationSeconds: safeTotalDur,
    secondsPerTeam,
    introSeconds,
    spinSeconds,
    settleSeconds,
    spinProfile: 'fast_5s',
  };
}

export function buildCeremonyRevealOrder(
  teams: Pick<GroupDrawTeamInput, 'id'>[],
  potBreakdown: GroupDrawPotEntry[] | null | undefined,
  orderMode: CeremonyOrderMode,
  rngSeed: string,
): string[] {
  const allIds = teams.map((t) => t.id);
  if (allIds.length <= 1 || orderMode === 'list_order') {
    return allIds;
  }

  if (orderMode === 'pot_order' && Array.isArray(potBreakdown) && potBreakdown.length > 0) {
    const validSet = new Set(allIds);
    const ordered: string[] = [];
    const seen = new Set<string>();
    const sortedPots = [...potBreakdown].sort((a, b) => a.potNumber - b.potNumber);

    for (const pot of sortedPots) {
      const potIds = pot.teamIds.filter((id) => validSet.has(id) && !seen.has(id));
      const shuffledPot = deterministicShuffle(potIds, `${rngSeed}:ceremony-pot:${pot.potNumber}`);
      for (const id of shuffledPot) {
        seen.add(id);
        ordered.push(id);
      }
    }

    for (const id of allIds) {
      if (!seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    return ordered;
  }

  return deterministicShuffle(allIds, `${rngSeed}:ceremony-random-order`);
}

export function createInitialCeremonyState(params: {
  teamOrderIds: string[];
  totalDurationSeconds?: number;
  startedAtIso?: string;
  orderMode?: CeremonyOrderMode;
}): CeremonyState {
  const order = params.teamOrderIds.filter(Boolean);
  const schedule = buildCeremonyScheduleConfig(
    order.length,
    params.totalDurationSeconds ?? CEREMONY_DEFAULT_DURATION_SECONDS,
  );
  const startedAtIso = params.startedAtIso ?? new Date().toISOString();

  return {
    total_teams: schedule.totalTeams,
    seconds_per_team: schedule.secondsPerTeam,
    intro_seconds: schedule.introSeconds,
    spin_seconds: schedule.spinSeconds,
    settle_seconds: schedule.settleSeconds,
    spin_profile: schedule.spinProfile,
    reveal_order_team_ids: order,
    order_mode: params.orderMode ?? 'random_pot',
    current_index: 0,
    current_turn_started_at: startedAtIso,
    is_paused: false,
    paused_at: null,
    total_paused_ms: 0,
    completed_at: null,
  };
}

export function computeCeremonyLiveTick(
  ceremonyState: CeremonyState | null | undefined,
  serverNowMs: number,
): CeremonyLiveTick {
  if (!ceremonyState) {
    return {
      currentIndex: 0,
      phase: 'finished',
      elapsedInTurnMs: 0,
      phaseRemainingMs: 0,
      totalRemainingMs: 0,
      progressPercent: 100,
      revealedCount: 0,
      isPaused: false,
      turnDurationMs: 0,
    };
  }

  const totalTeams = Math.max(
    1,
    ceremonyState.total_teams || ceremonyState.reveal_order_team_ids?.length || 1,
  );
  const introMs = Math.max(0, (ceremonyState.intro_seconds ?? 28) * 1000);
  const defaultSpinSec =
    ceremonyState.spin_profile === 'fast_5s'
      ? CEREMONY_FAST_SPIN_SECONDS
      : CEREMONY_SPIN_SECONDS;
  const spinMs = Math.max(1000, (ceremonyState.spin_seconds ?? defaultSpinSec) * 1000);
  const settleMs = Math.max(0, (ceremonyState.settle_seconds ?? 12.5) * 1000);
  const turnDurationMs = Math.max(1000, introMs + spinMs + settleMs);
  const storedIndex = Math.max(0, ceremonyState.current_index ?? 0);

  if (ceremonyState.completed_at || storedIndex >= totalTeams) {
    return {
      currentIndex: totalTeams,
      phase: 'finished',
      elapsedInTurnMs: 0,
      phaseRemainingMs: 0,
      totalRemainingMs: 0,
      progressPercent: 100,
      revealedCount: totalTeams,
      isPaused: false,
      turnDurationMs,
    };
  }

  const startedMs = Date.parse(ceremonyState.current_turn_started_at);
  const safeStartedMs = Number.isFinite(startedMs) ? startedMs : serverNowMs;
  const isPaused = Boolean(ceremonyState.is_paused);
  const pausedAtMs = ceremonyState.paused_at ? Date.parse(ceremonyState.paused_at) : NaN;
  const refNowMs = isPaused && Number.isFinite(pausedAtMs) ? pausedAtMs : serverNowMs;
  const elapsedTotalMs = Math.max(0, refNowMs - safeStartedMs);

  let effectiveIndex = storedIndex;
  let elapsedInTurnMs = elapsedTotalMs;

  if (isPaused) {
    elapsedInTurnMs = Math.min(Math.max(0, turnDurationMs - 1), elapsedTotalMs);
  } else {
    const turnsAdvanced = Math.floor(elapsedTotalMs / turnDurationMs);
    effectiveIndex = storedIndex + turnsAdvanced;
    elapsedInTurnMs = elapsedTotalMs - turnsAdvanced * turnDurationMs;
  }

  if (effectiveIndex >= totalTeams) {
    return {
      currentIndex: totalTeams,
      phase: 'finished',
      elapsedInTurnMs: 0,
      phaseRemainingMs: 0,
      totalRemainingMs: 0,
      progressPercent: 100,
      revealedCount: totalTeams,
      isPaused: false,
      turnDurationMs,
    };
  }

  let phase: CeremonyPhase;
  let phaseRemainingMs: number;
  if (elapsedInTurnMs < introMs) {
    phase = 'intro';
    phaseRemainingMs = Math.max(0, introMs - elapsedInTurnMs);
  } else if (elapsedInTurnMs < introMs + spinMs) {
    phase = 'spinning';
    phaseRemainingMs = Math.max(0, introMs + spinMs - elapsedInTurnMs);
  } else {
    phase = 'settled';
    phaseRemainingMs = Math.max(0, turnDurationMs - elapsedInTurnMs);
  }

  const remainingTurnsAfterCurrent = Math.max(0, totalTeams - 1 - effectiveIndex);
  const currentTurnRemainingMs = Math.max(0, turnDurationMs - elapsedInTurnMs);
  const totalRemainingMs = currentTurnRemainingMs + remainingTurnsAfterCurrent * turnDurationMs;
  const totalScheduledMs = totalTeams * turnDurationMs;
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round(((totalScheduledMs - totalRemainingMs) / totalScheduledMs) * 1000) / 10),
  );
  const revealedCount =
    phase === 'settled'
      ? Math.min(totalTeams, effectiveIndex + 1)
      : Math.min(totalTeams, effectiveIndex);

  return {
    currentIndex: effectiveIndex,
    phase,
    elapsedInTurnMs,
    phaseRemainingMs,
    totalRemainingMs,
    progressPercent,
    revealedCount,
    isPaused,
    turnDurationMs,
  };
}

export function applyCeremonyControlAction(
  ceremonyState: CeremonyState,
  action: CeremonyControlAction,
  serverNowMs: number,
): CeremonyState {
  const tick = computeCeremonyLiveTick(ceremonyState, serverNowMs);
  const totalTeams = Math.max(1, ceremonyState.total_teams || ceremonyState.reveal_order_team_ids.length || 1);
  const nowIso = new Date(serverNowMs).toISOString();
  const introMs = Math.max(0, (ceremonyState.intro_seconds ?? 28) * 1000);

  if (action === 'pause') {
    if (tick.phase === 'finished' || ceremonyState.is_paused) {
      return ceremonyState;
    }
    return {
      ...ceremonyState,
      current_index: tick.currentIndex,
      current_turn_started_at: new Date(serverNowMs - tick.elapsedInTurnMs).toISOString(),
      is_paused: true,
      paused_at: nowIso,
    };
  }

  if (action === 'resume') {
    if (tick.phase === 'finished' || !ceremonyState.is_paused) {
      return ceremonyState;
    }
    const pausedMs = ceremonyState.paused_at ? Date.parse(ceremonyState.paused_at) : serverNowMs;
    const prevStartedMs = Date.parse(ceremonyState.current_turn_started_at);
    const deltaMs = Number.isFinite(pausedMs) ? Math.max(0, serverNowMs - pausedMs) : 0;
    const shiftedStartIso = Number.isFinite(prevStartedMs)
      ? new Date(prevStartedMs + deltaMs).toISOString()
      : nowIso;
    return {
      ...ceremonyState,
      current_turn_started_at: shiftedStartIso,
      is_paused: false,
      paused_at: null,
      total_paused_ms: (ceremonyState.total_paused_ms ?? 0) + deltaMs,
    };
  }

  if (action === 'trigger_spin_now') {
    if (tick.phase === 'finished') {
      return ceremonyState;
    }
    const targetElapsedMs = Math.max(tick.elapsedInTurnMs, introMs);
    return {
      ...ceremonyState,
      current_index: tick.currentIndex,
      current_turn_started_at: new Date(serverNowMs - targetElapsedMs).toISOString(),
      is_paused: false,
      paused_at: null,
    };
  }

  if (action === 'next_team_now') {
    if (tick.currentIndex + 1 >= totalTeams) {
      return {
        ...ceremonyState,
        current_index: totalTeams,
        completed_at: nowIso,
        is_paused: false,
        paused_at: null,
      };
    }
    return {
      ...ceremonyState,
      current_index: tick.currentIndex + 1,
      current_turn_started_at: nowIso,
      is_paused: false,
      paused_at: null,
    };
  }

  // reveal_all_now
  return {
    ...ceremonyState,
    current_index: totalTeams,
    completed_at: nowIso,
    is_paused: false,
    paused_at: null,
  };
}

export function redactCeremonySnapshotForPublic<T extends CeremonySnapshotLike>(
  fullSnapshot: T,
  ceremonyState: CeremonyState,
  serverNowMs: number,
): {
  snapshot: T;
  ceremonyPublicView: CeremonyPublicView;
} {
  const tick = computeCeremonyLiveTick(ceremonyState, serverNowMs);
  const order = ceremonyState.reveal_order_team_ids ?? [];
  const allowedTeamIds = new Set<string>();

  if (tick.phase === 'finished') {
    for (const id of order) allowedTeamIds.add(id);
  } else {
    for (let i = 0; i < Math.min(tick.currentIndex, order.length); i += 1) {
      allowedTeamIds.add(order[i]!);
    }
    if ((tick.phase === 'spinning' || tick.phase === 'settled') && tick.currentIndex < order.length) {
      allowedTeamIds.add(order[tick.currentIndex]!);
    }
  }

  const assignmentByTeamId = new Map<
    string,
    { groupCode: string; slotCode: string; decoyGroupCode: string | null }
  >();
  const eligibleGroupCodes: string[] = [];
  const rawDecoys = fullSnapshot.decoyGroupCodes ?? {};

  const redactedGroups = (fullSnapshot.groups ?? []).map((g) => {
    const capacity = g.teams.length;
    const allowedTeams = g.teams.filter((tm) => allowedTeamIds.has(tm.id));
    for (const tm of allowedTeams) {
      assignmentByTeamId.set(tm.id, {
        groupCode: g.code,
        slotCode: tm.slotCode,
        decoyGroupCode: rawDecoys[tm.id] ?? null,
      });
    }
    if (allowedTeams.length < capacity) {
      eligibleGroupCodes.push(g.code);
    }
    return {
      ...g,
      capacity,
      matches: tick.phase === 'finished' ? (g.matches ?? []) : [],
      teams: tick.phase === 'finished' ? g.teams : allowedTeams,
    };
  });

  if (fullSnapshot.format === 'knockout') {
    for (const slot of fullSnapshot.bracketSlots ?? []) {
      const tid = slot.team?.id;
      if (tid && allowedTeamIds.has(tid)) {
        assignmentByTeamId.set(tid, {
          groupCode: slot.wing === 'left' ? 'NHÁNH TRÊN' : 'NHÁNH DƯỚI',
          slotCode: slot.slotCode,
          decoyGroupCode: rawDecoys[tid] ?? null,
        });
      }
    }
    eligibleGroupCodes.push('NHÁNH TRÊN', 'NHÁNH DƯỚI');
  }

  const redactedDecoys: Record<string, string> = {};
  for (const tid of allowedTeamIds) {
    if (rawDecoys[tid]) {
      redactedDecoys[tid] = rawDecoys[tid];
    }
  }

  const redactedSlots = (fullSnapshot.bracketSlots ?? []).map((s) => {
    if (!s.team || allowedTeamIds.has(s.team.id)) return s;
    return { ...s, team: null };
  });

  const queue: CeremonyQueuePublicItem[] = order.map((tid, idx) => {
    const isFinished = tick.phase === 'finished';
    const isAllowed = allowedTeamIds.has(tid);
    const assigned = isAllowed ? assignmentByTeamId.get(tid) : undefined;
    return {
      index: idx,
      team_id: tid,
      status: isFinished || idx < tick.currentIndex ? 'revealed' : idx === tick.currentIndex ? 'current' : 'waiting',
      phase: isFinished || idx < tick.currentIndex ? 'settled' : idx === tick.currentIndex ? tick.phase : 'waiting',
      group_code: assigned?.groupCode ?? null,
      slot_code: assigned?.slotCode ?? null,
      decoy_group_code: assigned?.decoyGroupCode ?? null,
    };
  });

  const snapshot: T =
    tick.phase === 'finished'
      ? {
          ...fullSnapshot,
          groups: redactedGroups,
        }
      : {
          ...fullSnapshot,
          groups: redactedGroups,
          bracketSlots: redactedSlots,
          decoyGroupCodes: redactedDecoys,
          bracketMatches: [],
        };

  return {
    snapshot,
    ceremonyPublicView: {
      effective_index: tick.currentIndex,
      phase: tick.phase,
      total_teams: ceremonyState.total_teams,
      revealed_count: tick.revealedCount,
      eligible_group_codes: eligibleGroupCodes,
      queue,
    },
  };
}
