// ============================================================================
// Fair Round-Robin Scheduler & Court Rotation Optimizer
// ============================================================================
// Tối ưu xếp lịch & chia sân công bằng cho thể thức Round Robin:
//   - Hard constraints (0 violations): SCH-01, SCH-02, đủ C(N,2) cặp, không đánh >= 3 lượt liền (khi C < floor(N/2))
//   - Paired-Block Factorization cho 8 đội – 2 sân: đúng 4 lần đánh liền lượt toàn giải, tối đa 1 lần/đội
//   - Multi-Start Guided Scheduler + Local Search (< 50ms) cho mọi (N, C)
//   - Balanced Court Rotation: xoay đều sân vật lý (chênh lệch <= 1 trận giữa các sân của 1 đội)
// ============================================================================

import { circleMethodRounds } from '../formats/round-robin.js';
import type { UUID } from '../types.js';

export interface FairRoundRobinTeam {
  id: string;
  name?: string;
}

export interface FairRoundRobinCourt {
  id: string;
  name: string;
}

export interface ExistingRoundRobinMatch {
  id: string;
  team1Id: string | null;
  team2Id: string | null;
  round?: number;
  matchIndex?: number;
  status: string;
  courtId: string | null;
  scheduledTime: string | null;
}

export interface OptimizeRoundRobinInput {
  teams: FairRoundRobinTeam[];
  courts: FairRoundRobinCourt[];
  startTime: string;
  matchDurationMinutes: number;
  minRestMinutes: number;
  rngSeed?: number;
  existingMatches?: ExistingRoundRobinMatch[];
}

export interface FairScheduledMatch {
  matchId: string | null;
  matchCode: string;
  team1Id: string;
  team2Id: string;
  round: number;
  matchIndex: number;
  slotIndex: number;
  courtId: string;
  courtName: string;
  startTime: string;
  estimatedEndTime: string;
  backToBackTeamIds: string[];
}

export interface TeamFairnessStats {
  teamId: string;
  matchesPlayed: number;
  backToBackCount: number;
  maxConsecutiveSlots: number;
  maxConsecutiveRestSlots: number;
  courtCounts: Record<string, number>;
  courtSpread: number;
}

export interface ScheduleFairnessReport {
  totalSlots: number;
  totalBackToBack: number;
  maxBackToBackPerTeam: number;
  maxConsecutiveSlots: number;
  maxConsecutiveRestSlots: number;
  restGapVariance: number;
  maxProgressSpread: number;
  courtSpreadMax: number;
  conflictCount: number;
  backToBackTeamIdsByMatch: Record<string, string[]>;
  perTeamStats: Record<string, TeamFairnessStats>;
}

export interface FairRoundRobinScheduleResult {
  matches: FairScheduledMatch[];
  fairnessReport: ScheduleFairnessReport;
  usedStrategy: 'paired_block_8_2' | 'multi_start_guided';
}

export interface FairnessEvaluationMatch {
  id?: string | null;
  matchCode?: string | null;
  team1Id: string | null;
  team2Id: string | null;
  courtId: string | null;
  scheduledTime: string | null;
  round?: number;
}

interface InternalPair {
  matchId: string | null;
  team1Id: string;
  team2Id: string;
  lockedRound?: number;
}

interface SlotAssignment {
  pair: InternalPair;
  courtId: string;
  courtName: string;
  lockedStartTime?: string;
}

const LOCKED_STATUSES = new Set([
  'in_progress',
  'completed',
  'confirmed',
  'walkover',
  'submitted',
]);

function makeRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], seed?: number): T[] {
  const arr = [...items];
  if (seed === undefined || seed === null) return arr;
  const rnd = makeRng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function buildPairedBlock8Slots(
  teams: FairRoundRobinTeam[],
  rngSeed?: number,
): InternalPair[][] {
  const ordered = seededShuffle(teams, rngSeed).map((t) => t.id);
  const [t0, t1, t2, t3, t4, t5, t6, t7] = ordered;

  const wavePairs: Array<Array<[string, string]>> = [
    // R1: A internal & B internal
    [[t0, t1], [t2, t3]],
    [[t4, t5], [t6, t7]],
    // R2
    [[t0, t2], [t1, t3]],
    [[t4, t6], [t5, t7]],
    // R3
    [[t0, t3], [t1, t2]],
    [[t4, t7], [t5, t6]],
    // R4: Cross K4,4 waves (strict alternation A/B prevents >1 B2B!)
    [[t0, t4], [t1, t5]],
    [[t2, t6], [t3, t7]],
    // R5
    [[t0, t5], [t1, t4]],
    [[t2, t7], [t3, t6]],
    // R6
    [[t0, t6], [t1, t7]],
    [[t2, t4], [t3, t5]],
    // R7
    [[t0, t7], [t1, t6]],
    [[t2, t5], [t3, t4]],
  ];

  return wavePairs.map((slot) =>
    slot.map(([a, b]) => ({ matchId: null, team1Id: a, team2Id: b })),
  );
}

interface MetricVector {
  threeInARow: number;
  maxB2B: number;
  totalB2B: number;
  maxProgressSpread: number;
  maxRestGap: number;
  restGapVariance: number;
  totalSlots: number;
}

function evaluateSlotMetrics(
  slots: InternalPair[][],
  teamIds: string[],
  lockedPrefixSlots: number,
  lockedPlayed: Map<string, number>,
  lockedLastSlot: Map<string, number>,
  lockedPrevTeams: Set<string>,
  lockedPrev2Teams: Set<string>,
): MetricVector {
  const b2bCount = new Map<string, number>();
  const played = new Map<string, number>();
  const lastSlot = new Map<string, number>();
  const restGaps = new Map<string, number[]>();

  for (const tid of teamIds) {
    b2bCount.set(tid, 0);
    played.set(tid, lockedPlayed.get(tid) ?? 0);
    const ls = lockedLastSlot.get(tid);
    if (ls !== undefined) lastSlot.set(tid, ls);
    restGaps.set(tid, []);
  }

  let threeInARow = 0;
  let totalB2B = 0;
  let maxProgressSpread = 0;
  let maxRestGap = 0;

  let prevTeams = new Set<string>(lockedPrevTeams);
  let prev2Teams = new Set<string>(lockedPrev2Teams);

  for (let sIdx = 0; sIdx < slots.length; sIdx++) {
    const absSlot = lockedPrefixSlots + sIdx;
    const curTeams = new Set<string>();

    for (const pair of slots[sIdx]) {
      for (const tid of [pair.team1Id, pair.team2Id]) {
        curTeams.add(tid);
        played.set(tid, (played.get(tid) ?? 0) + 1);

        if (prevTeams.has(tid)) {
          totalB2B += 1;
          b2bCount.set(tid, (b2bCount.get(tid) ?? 0) + 1);
          if (prev2Teams.has(tid)) {
            threeInARow += 1;
          }
        }

        const prevIdx = lastSlot.get(tid);
        if (prevIdx !== undefined) {
          const gap = absSlot - prevIdx - 1;
          if (gap > maxRestGap) maxRestGap = gap;
          restGaps.get(tid)?.push(gap);
        } else if (absSlot > 0) {
          const initialGap = absSlot;
          if (initialGap > maxRestGap) maxRestGap = initialGap;
          restGaps.get(tid)?.push(initialGap);
        }
        lastSlot.set(tid, absSlot);
      }
    }

    // Track trailing idle gap at end of tournament for teams sitting out final slot
    if (sIdx === slots.length - 1) {
      for (const tid of teamIds) {
        const prevIdx = lastSlot.get(tid);
        if (prevIdx !== undefined) {
          const tailGap = absSlot - prevIdx;
          if (tailGap > maxRestGap) maxRestGap = tailGap;
          if (tailGap > 0) restGaps.get(tid)?.push(tailGap);
        }
      }
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const tid of teamIds) {
      const p = played.get(tid) ?? 0;
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }
    if (maxP - minP > maxProgressSpread) {
      maxProgressSpread = maxP - minP;
    }

    prev2Teams = prevTeams;
    prevTeams = curTeams;
  }

  let maxB2B = 0;
  for (const tid of teamIds) {
    const c = b2bCount.get(tid) ?? 0;
    if (c > maxB2B) maxB2B = c;
  }

  const allGaps: number[] = [];
  for (const gaps of restGaps.values()) {
    allGaps.push(...gaps);
  }
  let restGapVariance = 0;
  if (allGaps.length > 0) {
    const mean = allGaps.reduce((a, b) => a + b, 0) / allGaps.length;
    restGapVariance =
      allGaps.reduce((acc, g) => acc + (g - mean) * (g - mean), 0) / allGaps.length;
  }

  return {
    threeInARow,
    maxB2B,
    totalB2B,
    maxProgressSpread,
    maxRestGap,
    restGapVariance,
    totalSlots: slots.length,
  };
}

function compareMetrics(a: MetricVector, b: MetricVector): number {
  if (a.threeInARow !== b.threeInARow) return a.threeInARow - b.threeInARow;
  if (a.maxB2B !== b.maxB2B) return a.maxB2B - b.maxB2B;
  if (a.totalB2B !== b.totalB2B) return a.totalB2B - b.totalB2B;
  if (a.maxProgressSpread !== b.maxProgressSpread) {
    return a.maxProgressSpread - b.maxProgressSpread;
  }
  if (a.maxRestGap !== b.maxRestGap) return a.maxRestGap - b.maxRestGap;
  if (Math.abs(a.restGapVariance - b.restGapVariance) > 1e-6) {
    return a.restGapVariance - b.restGapVariance;
  }
  return a.totalSlots - b.totalSlots;
}

interface CandidateConfig {
  seed: number;
  breatherEvery: number | null;
  maxBreathers: number;
  disallowZeroDiffB2B: boolean;
  degreeWeight: number;
  idleWeight: number;
  b2bWeight: number;
}

function buildGuidedSlotCandidate(
  pool: InternalPair[],
  teamIds: string[],
  courtCount: number,
  lockedPrefixSlots: number,
  lockedPlayed: Map<string, number>,
  lockedLastSlot: Map<string, number>,
  lockedPrevTeams: Set<string>,
  lockedPrev2Teams: Set<string>,
  cfg: CandidateConfig,
): InternalPair[][] {
  const rnd = makeRng(cfg.seed);
  const remaining = [...pool];
  const slots: InternalPair[][] = [];

  const canPreventThreeInARow = courtCount < Math.floor(teamIds.length / 2);
  const maxMatchesPerSlot = Math.min(courtCount, Math.floor(teamIds.length / 2));

  const played = new Map<string, number>(teamIds.map((t) => [t, lockedPlayed.get(t) ?? 0]));
  const lastSlot = new Map<string, number>();
  for (const t of teamIds) {
    const ls = lockedLastSlot.get(t);
    if (ls !== undefined) lastSlot.set(t, ls);
  }
  const b2bCount = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const remainingDegree = new Map<string, number>(teamIds.map((t) => [t, 0]));
  for (const m of remaining) {
    remainingDegree.set(m.team1Id, (remainingDegree.get(m.team1Id) ?? 0) + 1);
    remainingDegree.set(m.team2Id, (remainingDegree.get(m.team2Id) ?? 0) + 1);
  }

  let prevTeams = new Set<string>(lockedPrevTeams);
  let prev2Teams = new Set<string>(lockedPrev2Teams);
  let breathersUsed = 0;

  while (remaining.length > 0) {
    const absSlot = lockedPrefixSlots + slots.length;
    const isScheduledBreather =
      cfg.breatherEvery !== null &&
      maxMatchesPerSlot > 1 &&
      breathersUsed < cfg.maxBreathers &&
      slots.length > 0 &&
      (slots.length + 1) % cfg.breatherEvery === 0 &&
      remaining.length > maxMatchesPerSlot;

    const targetK = isScheduledBreather
      ? maxMatchesPerSlot - 1
      : Math.min(maxMatchesPerSlot, remaining.length);

    if (isScheduledBreather) {
      breathersUsed += 1;
    }

    let minPlayed = Infinity;
    let curMaxB2B = 0;
    for (const t of teamIds) {
      const p = played.get(t) ?? 0;
      if (p < minPlayed) minPlayed = p;
      const b = b2bCount.get(t) ?? 0;
      if (b > curMaxB2B) curMaxB2B = b;
    }

    // Score each candidate match for slot inclusion
    const scoredIndices: Array<{ idx: number; m: InternalPair; cost: number; isB2B: boolean; isThree: boolean }> = [];

    for (let idx = 0; idx < remaining.length; idx++) {
      const m = remaining[idx];
      const u = m.team1Id;
      const v = m.team2Id;
      const uPrev = prevTeams.has(u);
      const vPrev = prevTeams.has(v);
      const uThree = uPrev && prev2Teams.has(u);
      const vThree = vPrev && prev2Teams.has(v);

      let cost = 0;
      if (uThree || vThree) cost += 100_000;

      if (uPrev) {
        const b = b2bCount.get(u) ?? 0;
        cost += cfg.b2bWeight + (b >= curMaxB2B && curMaxB2B > 0 ? cfg.b2bWeight * 3 : b * cfg.b2bWeight * 0.6);
      }
      if (vPrev) {
        const b = b2bCount.get(v) ?? 0;
        cost += cfg.b2bWeight + (b >= curMaxB2B && curMaxB2B > 0 ? cfg.b2bWeight * 3 : b * cfg.b2bWeight * 0.6);
      }

      // Progress fairness: penalize playing ahead of minPlayed
      const pu = played.get(u) ?? 0;
      const pv = played.get(v) ?? 0;
      cost += (pu - minPlayed) * 180 + (pv - minPlayed) * 180;

      // Idle fairness: reward teams waiting longer
      const lu = lastSlot.get(u);
      const lv = lastSlot.get(v);
      const idleU = lu === undefined ? absSlot + 1 : absSlot - lu;
      const idleV = lv === undefined ? absSlot + 1 : absSlot - lv;
      cost -= (idleU + idleV) * cfg.idleWeight;

      // Endgame degree awareness: prioritize pairing high-remaining-degree vertices so graph doesn't lock up
      const du = remainingDegree.get(u) ?? 0;
      const dv = remainingDegree.get(v) ?? 0;
      cost -= (du + dv) * cfg.degreeWeight;

      // Small deterministic jitter for multi-start exploration
      cost += rnd() * 4;

      scoredIndices.push({
        idx,
        m,
        cost,
        isB2B: uPrev || vPrev,
        isThree: uThree || vThree,
      });
    }

    scoredIndices.sort((a, b) => a.cost - b.cost);

    // Search best disjoint subset of size up to targetK over top candidates
    const topPool = scoredIndices.slice(0, Math.min(scoredIndices.length, 14));
    const hasEnoughNonB2B =
      scoredIndices.reduce((acc, s) => acc + (s.isB2B ? 0 : 1), 0) >= targetK;
    let bestCombo: typeof topPool = [];
    let bestComboScore = Infinity;

    const search = (
      start: number,
      chosen: typeof topPool,
      usedTeams: Set<string>,
      accCost: number,
    ) => {
      const sizePenalty = (targetK - chosen.length) * 50_000;
      const totalScore = accCost + sizePenalty;
      if (
        chosen.length > bestCombo.length ||
        (chosen.length === bestCombo.length && totalScore < bestComboScore)
      ) {
        bestCombo = [...chosen];
        bestComboScore = totalScore;
      }

      if (chosen.length === targetK || start >= topPool.length) return;
      if (chosen.length + (topPool.length - start) < bestCombo.length) return;

      for (let i = start; i < topPool.length; i++) {
        const cand = topPool[i];
        if (usedTeams.has(cand.m.team1Id) || usedTeams.has(cand.m.team2Id)) continue;
        if (
          cfg.disallowZeroDiffB2B &&
          cand.isB2B &&
          teamIds.length >= 4 * courtCount &&
          hasEnoughNonB2B
        ) {
          continue;
        }

        usedTeams.add(cand.m.team1Id);
        usedTeams.add(cand.m.team2Id);
        chosen.push(cand);

        search(i + 1, chosen, usedTeams, accCost + cand.cost);

        chosen.pop();
        usedTeams.delete(cand.m.team1Id);
        usedTeams.delete(cand.m.team2Id);
      }
    };

    search(0, [], new Set<string>(), 0);

    if (bestCombo.length === 0) {
      bestCombo = [scoredIndices[0]];
    }

    const pickedSet = new Set(bestCombo.map((c) => c.idx));
    const slotPairs = bestCombo.map((c) => c.m);
    slots.push(slotPairs);

    const curTeams = new Set<string>();
    for (const pair of slotPairs) {
      for (const tid of [pair.team1Id, pair.team2Id]) {
        curTeams.add(tid);
        if (prevTeams.has(tid)) {
          b2bCount.set(tid, (b2bCount.get(tid) ?? 0) + 1);
        }
        played.set(tid, (played.get(tid) ?? 0) + 1);
        lastSlot.set(tid, absSlot);
        remainingDegree.set(tid, Math.max(0, (remainingDegree.get(tid) ?? 1) - 1));
      }
    }

    for (let i = remaining.length - 1; i >= 0; i--) {
      if (pickedSet.has(i)) remaining.splice(i, 1);
    }

    prev2Teams = prevTeams;
    prevTeams = curTeams;
  }

  return slots;
}

function localSearchPolishSlots(
  initialSlots: InternalPair[][],
  teamIds: string[],
  lockedPrefixSlots: number,
  lockedPlayed: Map<string, number>,
  lockedLastSlot: Map<string, number>,
  lockedPrevTeams: Set<string>,
  lockedPrev2Teams: Set<string>,
): InternalPair[][] {
  if (initialSlots.length <= 2) return initialSlots;

  let current = initialSlots.map((s) => [...s]);
  let currentMetrics = evaluateSlotMetrics(
    current,
    teamIds,
    lockedPrefixSlots,
    lockedPlayed,
    lockedLastSlot,
    lockedPrevTeams,
    lockedPrev2Teams,
  );

  // Hill-climbing slot swap + targeted match move (capped at 2 fast passes for <15ms runtime)
  for (let pass = 0; pass < 2; pass++) {
    let improved = false;

    // 1) Swap two entire slots
    for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        [current[i], current[j]] = [current[j], current[i]];
        const m = evaluateSlotMetrics(
          current,
          teamIds,
          lockedPrefixSlots,
          lockedPlayed,
          lockedLastSlot,
          lockedPrevTeams,
          lockedPrev2Teams,
        );
        if (compareMetrics(m, currentMetrics) < 0) {
          currentMetrics = m;
          improved = true;
        } else {
          [current[i], current[j]] = [current[j], current[i]];
        }
      }
    }

    // 2) Swap a match in slot i with a match in slot j ONLY if B2B / 3-in-a-row still needs reduction
    if (currentMetrics.threeInARow > 0 || currentMetrics.maxB2B > 0 || currentMetrics.maxProgressSpread > 1) {
      let checks = 0;
      outerMatchSwap: for (let i = 0; i < current.length; i++) {
        for (let j = i + 1; j < current.length; j++) {
          for (let ai = 0; ai < current[i].length; ai++) {
            for (let bj = 0; bj < current[j].length; bj++) {
              if (++checks > 320) break outerMatchSwap;
              const pA = current[i][ai];
              const pB = current[j][bj];

              const conflictInI = current[i].some(
                (other, idx) =>
                  idx !== ai &&
                  (other.team1Id === pB.team1Id ||
                    other.team1Id === pB.team2Id ||
                    other.team2Id === pB.team1Id ||
                    other.team2Id === pB.team2Id),
              );
              const conflictInJ = current[j].some(
                (other, idx) =>
                  idx !== bj &&
                  (other.team1Id === pA.team1Id ||
                    other.team1Id === pA.team2Id ||
                    other.team2Id === pA.team1Id ||
                    other.team2Id === pA.team2Id),
              );
              if (conflictInI || conflictInJ) continue;

              current[i][ai] = pB;
              current[j][bj] = pA;
              const m = evaluateSlotMetrics(
                current,
                teamIds,
                lockedPrefixSlots,
                lockedPlayed,
                lockedLastSlot,
                lockedPrevTeams,
                lockedPrev2Teams,
              );
              if (compareMetrics(m, currentMetrics) < 0) {
                currentMetrics = m;
                improved = true;
              } else {
                current[i][ai] = pA;
                current[j][bj] = pB;
              }
            }
          }
        }
      }
    }

    if (!improved) break;
  }

  return current;
}

function getCourtRotations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const result: T[][] = [];
  const used = new Array<boolean>(arr.length).fill(false);
  const current: T[] = [];

  function permute() {
    if (current.length === arr.length) {
      result.push([...current]);
      return;
    }
    for (let i = 0; i < arr.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      current.push(arr[i]);
      permute();
      current.pop();
      used[i] = false;
    }
  }
  permute();
  return result;
}

function assignBalancedCourts(
  slots: InternalPair[][],
  courts: FairRoundRobinCourt[],
  teamIds: string[],
  lockedCourtCounts: Map<string, Map<string, number>>,
  lockedLastCourtByTeam: Map<string, string>,
): SlotAssignment[][] {
  const courtIds = courts.map((c) => c.id);
  const courtById = new Map(courts.map((c) => [c.id, c]));

  const teamCourtCounts = new Map<string, Map<string, number>>();
  for (const tid of teamIds) {
    const inner = new Map<string, number>();
    const prevMap = lockedCourtCounts.get(tid);
    for (const cid of courtIds) {
      inner.set(cid, prevMap?.get(cid) ?? 0);
    }
    teamCourtCounts.set(tid, inner);
  }
  const courtUsage = new Map<string, number>(courtIds.map((cid) => [cid, 0]));
  const lastCourt = new Map<string, string>(lockedLastCourtByTeam);

  const assigned: SlotAssignment[][] = [];
  const canEnumeratePerms = courts.length <= 4;

  // Pass 1: greedy/exact per-slot assignment
  for (const slotPairs of slots) {
    const k = slotPairs.length;
    let bestPerm: string[] = courtIds.slice(0, k);
    let bestCost = Infinity;

    const perms = canEnumeratePerms
      ? getCourtRotations(courtIds).map((p) => p.slice(0, k))
      : [courtIds.slice(0, k)];

    if (!canEnumeratePerms) {
      // For > 4 courts, order courts by lowest total usage then rotate by slot index
      const offset = assigned.length % courts.length;
      const rotated = [...courtIds.slice(offset), ...courtIds.slice(0, offset)].sort(
        (a, b) => (courtUsage.get(a) ?? 0) - (courtUsage.get(b) ?? 0),
      );
      perms[0] = rotated.slice(0, k);
    }

    for (const perm of perms) {
      let cost = 0;
      for (let i = 0; i < k; i++) {
        const cid = perm[i];
        const pair = slotPairs[i];
        cost += (courtUsage.get(cid) ?? 0) * 5;
        for (const tid of [pair.team1Id, pair.team2Id]) {
          const map = teamCourtCounts.get(tid)!;
          const afterCounts = courtIds.map((id) => (map.get(id) ?? 0) + (id === cid ? 1 : 0));
          const maxAfter = Math.max(...afterCounts);
          const minAfter = Math.min(...afterCounts);
          const spreadAfter = maxAfter - minAfter;
          cost += spreadAfter * spreadAfter * 1_000 + (map.get(cid) ?? 0) * 40;
          if (lastCourt.get(tid) === cid) {
            cost += 12;
          }
        }
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestPerm = perm;
      }
    }

    const slotAssigned: SlotAssignment[] = slotPairs.map((pair, idx) => {
      const cid = bestPerm[idx];
      const c = courtById.get(cid)!;
      courtUsage.set(cid, (courtUsage.get(cid) ?? 0) + 1);
      for (const tid of [pair.team1Id, pair.team2Id]) {
        const map = teamCourtCounts.get(tid)!;
        map.set(cid, (map.get(cid) ?? 0) + 1);
        lastCourt.set(tid, cid);
      }
      return {
        pair,
        courtId: cid,
        courtName: c.name,
      };
    });
    assigned.push(slotAssigned);
  }

  // Pass 2: Iterated Local Search over slot court permutations to drive courtSpreadMax <= 1
  const evalAssignment = (plan: SlotAssignment[][]) => {
    const counts = new Map<string, Map<string, number>>();
    for (const tid of teamIds) {
      const inner = new Map<string, number>();
      const prevMap = lockedCourtCounts.get(tid);
      for (const cid of courtIds) inner.set(cid, prevMap?.get(cid) ?? 0);
      counts.set(tid, inner);
    }
    const prevC = new Map<string, string>(lockedLastCourtByTeam);
    const totalPerCourt = new Map<string, number>(courtIds.map((c) => [c, 0]));
    let repeats = 0;

    for (const s of plan) {
      for (const item of s) {
        totalPerCourt.set(item.courtId, (totalPerCourt.get(item.courtId) ?? 0) + 1);
        for (const tid of [item.pair.team1Id, item.pair.team2Id]) {
          const m = counts.get(tid)!;
          m.set(item.courtId, (m.get(item.courtId) ?? 0) + 1);
          if (prevC.get(tid) === item.courtId) repeats += 1;
          prevC.set(tid, item.courtId);
        }
      }
    }

    let maxSpread = 0;
    let sumSqSpread = 0;
    let worstTeam: string | null = null;
    for (const [tid, m] of counts.entries()) {
      const vals = Array.from(m.values());
      const sp = Math.max(...vals) - Math.min(...vals);
      if (sp > maxSpread) {
        maxSpread = sp;
        worstTeam = tid;
      }
      sumSqSpread += sp * sp;
    }
    const courtVals = Array.from(totalPerCourt.values());
    const courtLoadSpread = courtVals.length > 1 ? Math.max(...courtVals) - Math.min(...courtVals) : 0;
    const pen = maxSpread * 100_000 + sumSqSpread * 500 + courtLoadSpread * 100 + repeats * 10;
    return { pen, maxSpread, worstTeam };
  };

  const hillClimb = (plan: SlotAssignment[][]) => {
    let cur = evalAssignment(plan);
    const allPermsCache = canEnumeratePerms ? getCourtRotations(courtIds) : null;

    for (let pass = 0; pass < 12; pass++) {
      let improved = false;
      for (let sIdx = 0; sIdx < plan.length; sIdx++) {
        const s = plan[sIdx];
        if (allPermsCache) {
          const origCourts = s.map((item) => ({ cid: item.courtId, cname: item.courtName }));
          let slotImproved = false;
          for (const perm of allPermsCache) {
            for (let i = 0; i < s.length; i++) {
              s[i].courtId = perm[i];
              s[i].courtName = courtById.get(perm[i])!.name;
            }
            const next = evalAssignment(plan);
            if (next.pen < cur.pen) {
              cur = next;
              improved = true;
              slotImproved = true;
              break;
            }
          }
          if (!slotImproved) {
            for (let i = 0; i < s.length; i++) {
              s[i].courtId = origCourts[i].cid;
              s[i].courtName = origCourts[i].cname;
            }
          }
        } else {
          for (let i = 0; i < s.length; i++) {
            for (let j = i + 1; j < s.length; j++) {
              [s[i].courtId, s[j].courtId] = [s[j].courtId, s[i].courtId];
              [s[i].courtName, s[j].courtName] = [s[j].courtName, s[i].courtName];
              const next = evalAssignment(plan);
              if (next.pen < cur.pen) {
                cur = next;
                improved = true;
              } else {
                [s[i].courtId, s[j].courtId] = [s[j].courtId, s[i].courtId];
                [s[i].courtName, s[j].courtName] = [s[j].courtName, s[i].courtName];
              }
            }
          }
        }
      }
      if (!improved || cur.maxSpread <= 1) break;
    }
    return cur;
  };

  let bestEval = hillClimb(assigned);
  if (bestEval.maxSpread > 1 && courts.length === 2 && assigned.length <= 13) {
    // Ultra-fast flat-array 2-court bitmask search (<= 8192 combinations, < 1ms)
    const numSlots = assigned.length;
    const totalMasks = 1 << numSlots;
    const teamIdxMap = new Map(teamIds.map((t, i) => [t, i]));
    const slotTeams0 = new Int32Array(numSlots);
    const slotTeams1 = new Int32Array(numSlots);
    const slotTeams2 = new Int32Array(numSlots);
    const slotTeams3 = new Int32Array(numSlots);
    const slotLens = new Uint8Array(numSlots);

    for (let sIdx = 0; sIdx < numSlots; sIdx++) {
      const s = assigned[sIdx];
      slotLens[sIdx] = s.length;
      slotTeams0[sIdx] = teamIdxMap.get(s[0].pair.team1Id) ?? 0;
      slotTeams1[sIdx] = teamIdxMap.get(s[0].pair.team2Id) ?? 0;
      if (s.length >= 2) {
        slotTeams2[sIdx] = teamIdxMap.get(s[1].pair.team1Id) ?? 0;
        slotTeams3[sIdx] = teamIdxMap.get(s[1].pair.team2Id) ?? 0;
      }
    }

    const baseCounts = new Int32Array(teamIds.length * 2);
    for (let t = 0; t < teamIds.length; t++) {
      const m = lockedCourtCounts.get(teamIds[t]);
      baseCounts[t * 2] = m?.get(courtIds[0]) ?? 0;
      baseCounts[t * 2 + 1] = m?.get(courtIds[1]) ?? 0;
    }

    const tc = new Int32Array(teamIds.length * 2);
    let bestMask = -1;
    let bestMaskPen = bestEval.pen;

    for (let mask = 0; mask < totalMasks; mask++) {
      tc.set(baseCounts);
      let c0Load = 0;
      let c1Load = 0;

      for (let sIdx = 0; sIdx < numSlots; sIdx++) {
        const flip = (mask >> sIdx) & 1;
        tc[slotTeams0[sIdx] * 2 + flip] += 1;
        tc[slotTeams1[sIdx] * 2 + flip] += 1;
        if (flip === 0) c0Load += 1;
        else c1Load += 1;

        if (slotLens[sIdx] >= 2) {
          const other = 1 - flip;
          tc[slotTeams2[sIdx] * 2 + other] += 1;
          tc[slotTeams3[sIdx] * 2 + other] += 1;
          if (other === 0) c0Load += 1;
          else c1Load += 1;
        }
      }

      let maxSp = 0;
      let sumSq = 0;
      for (let t = 0; t < teamIds.length; t++) {
        const diff = Math.abs(tc[t * 2] - tc[t * 2 + 1]);
        if (diff > maxSp) maxSp = diff;
        sumSq += diff * diff;
      }
      const loadDiff = Math.abs(c0Load - c1Load);
      const fastPen = maxSp * 100_000 + sumSq * 500 + loadDiff * 100;
      if (fastPen < bestMaskPen) {
        bestMaskPen = fastPen;
        bestMask = mask;
        if (maxSp <= 1 && loadDiff <= 1) break;
      }
    }

    if (bestMask >= 0) {
      for (let sIdx = 0; sIdx < numSlots; sIdx++) {
        const flip = (bestMask >> sIdx) & 1;
        const s = assigned[sIdx];
        if (s.length === 1) {
          const cid = courtIds[flip];
          s[0].courtId = cid;
          s[0].courtName = courtById.get(cid)!.name;
        } else {
          const c0 = courtIds[flip];
          const c1 = courtIds[1 - flip];
          s[0].courtId = c0;
          s[0].courtName = courtById.get(c0)!.name;
          s[1].courtId = c1;
          s[1].courtName = courtById.get(c1)!.name;
        }
      }
      return assigned;
    }
  }

  if (bestEval.maxSpread > 1 && assigned.length >= 2) {
    let bestSnapshot = assigned.map((s) => s.map((item) => ({ ...item })));
    const rnd = makeRng(20261211);

    for (let kick = 0; kick < 24 && bestEval.maxSpread > 1; kick++) {
      const work = bestSnapshot.map((s) => s.map((item) => ({ ...item })));
      // Prefer kicking slots involving worst-spread team
      const candidateSlotIdxs = work
        .map((s, idx) => ({
          idx,
          hasWorst: bestEval.worstTeam
            ? s.some((it) => it.pair.team1Id === bestEval.worstTeam || it.pair.team2Id === bestEval.worstTeam)
            : false,
        }))
        .filter((x) => x.hasWorst)
        .map((x) => x.idx);

      const poolIdxs = candidateSlotIdxs.length > 0 ? candidateSlotIdxs : work.map((_, i) => i);
      const kicksCount = Math.min(2, poolIdxs.length);
      for (let k = 0; k < kicksCount; k++) {
        const sIdx = poolIdxs[Math.floor(rnd() * poolIdxs.length)];
        const s = work[sIdx];
        const shuffledCourts = seededShuffle(courtIds, Math.floor(rnd() * 100_000) + 1);
        for (let i = 0; i < s.length; i++) {
          s[i].courtId = shuffledCourts[i];
          s[i].courtName = courtById.get(shuffledCourts[i])!.name;
        }
      }

      const kickedEval = hillClimb(work);
      if (kickedEval.pen < bestEval.pen) {
        bestEval = kickedEval;
        bestSnapshot = work.map((s) => s.map((item) => ({ ...item })));
      }
    }
    return bestSnapshot;
  }

  return assigned;
}

/**
 * Evaluate fairness & conflict metrics for any collection of scheduled Round Robin matches.
 */
export function evaluateScheduleFairness(
  matches: ReadonlyArray<FairnessEvaluationMatch>,
  courts: ReadonlyArray<FairRoundRobinCourt> = [],
): ScheduleFairnessReport {
  const scheduled = matches.filter(
    (m) => m.team1Id && m.team2Id && m.scheduledTime && m.courtId,
  );

  if (scheduled.length === 0) {
    return {
      totalSlots: 0,
      totalBackToBack: 0,
      maxBackToBackPerTeam: 0,
      maxConsecutiveSlots: 0,
      maxConsecutiveRestSlots: 0,
      restGapVariance: 0,
      maxProgressSpread: 0,
      courtSpreadMax: 0,
      conflictCount: 0,
      backToBackTeamIdsByMatch: {},
      perTeamStats: {},
    };
  }

  const teamSet = new Set<string>();
  const courtSet = new Set<string>(courts.map((c) => c.id));
  for (const m of scheduled) {
    if (m.team1Id) teamSet.add(m.team1Id);
    if (m.team2Id) teamSet.add(m.team2Id);
    if (m.courtId) courtSet.add(m.courtId);
  }
  const teamIds = Array.from(teamSet);
  const courtIds = Array.from(courtSet);

  const distinctTimes = Array.from(
    new Set(scheduled.map((m) => m.scheduledTime!)),
  ).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

  const byTime = new Map<string, FairnessEvaluationMatch[]>();
  for (const t of distinctTimes) byTime.set(t, []);
  for (const m of scheduled) {
    byTime.get(m.scheduledTime!)?.push(m);
  }

  const played = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const b2bCount = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const streak = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const maxStreak = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const lastSlot = new Map<string, number>();
  const restGaps = new Map<string, number[]>(teamIds.map((t) => [t, []]));
  const courtCounts = new Map<string, Map<string, number>>();
  for (const tid of teamIds) {
    courtCounts.set(tid, new Map(courtIds.map((cid) => [cid, 0])));
  }

  let conflictCount = 0;
  let totalBackToBack = 0;
  let maxProgressSpread = 0;
  let maxConsecutiveRestSlots = 0;
  const backToBackTeamIdsByMatch: Record<string, string[]> = {};
  let prevTeams = new Set<string>();

  for (let sIdx = 0; sIdx < distinctTimes.length; sIdx++) {
    const slotMatches = byTime.get(distinctTimes[sIdx]) ?? [];
    const curTeams = new Set<string>();
    const usedCourts = new Set<string>();

    for (let mIdx = 0; mIdx < slotMatches.length; mIdx++) {
      const m = slotMatches[mIdx];
      if (m.courtId) {
        if (usedCourts.has(m.courtId)) conflictCount += 1;
        usedCourts.add(m.courtId);
      }

      const b2bHere: string[] = [];
      for (const tid of [m.team1Id!, m.team2Id!]) {
        if (curTeams.has(tid)) conflictCount += 1;
        curTeams.add(tid);
        played.set(tid, (played.get(tid) ?? 0) + 1);

        if (m.courtId) {
          const cMap = courtCounts.get(tid)!;
          cMap.set(m.courtId, (cMap.get(m.courtId) ?? 0) + 1);
        }

        if (prevTeams.has(tid)) {
          b2bHere.push(tid);
          totalBackToBack += 1;
          b2bCount.set(tid, (b2bCount.get(tid) ?? 0) + 1);
          const nextSt = (streak.get(tid) ?? 0) + 1;
          streak.set(tid, nextSt);
          if (nextSt > (maxStreak.get(tid) ?? 0)) maxStreak.set(tid, nextSt);
        } else {
          streak.set(tid, 1);
          if (1 > (maxStreak.get(tid) ?? 0)) maxStreak.set(tid, 1);
        }

        const prevIdx = lastSlot.get(tid);
        if (prevIdx !== undefined) {
          const gap = sIdx - prevIdx - 1;
          if (gap > maxConsecutiveRestSlots) maxConsecutiveRestSlots = gap;
          restGaps.get(tid)?.push(gap);
        }
        lastSlot.set(tid, sIdx);
      }

      const key = m.matchCode || m.id || `S${sIdx}-${mIdx}`;
      if (b2bHere.length > 0) {
        backToBackTeamIdsByMatch[key] = b2bHere;
      }
    }

    for (const tid of teamIds) {
      if (!curTeams.has(tid)) streak.set(tid, 0);
    }

    const playedVals = Array.from(played.values());
    const spread = Math.max(...playedVals) - Math.min(...playedVals);
    if (spread > maxProgressSpread) maxProgressSpread = spread;

    prevTeams = curTeams;
  }

  let maxBackToBackPerTeam = 0;
  let maxConsecutiveSlots = 0;
  let courtSpreadMax = 0;
  const allGaps: number[] = [];
  const perTeamStats: Record<string, TeamFairnessStats> = {};

  for (const tid of teamIds) {
    const b2b = b2bCount.get(tid) ?? 0;
    const ms = maxStreak.get(tid) ?? 0;
    const gaps = restGaps.get(tid) ?? [];
    const maxGapTeam = gaps.length > 0 ? Math.max(...gaps) : 0;
    allGaps.push(...gaps);

    if (b2b > maxBackToBackPerTeam) maxBackToBackPerTeam = b2b;
    if (ms > maxConsecutiveSlots) maxConsecutiveSlots = ms;

    const ccObj: Record<string, number> = {};
    const ccVals: number[] = [];
    for (const cid of courtIds) {
      const v = courtCounts.get(tid)?.get(cid) ?? 0;
      ccObj[cid] = v;
      ccVals.push(v);
    }
    const cSpread = ccVals.length > 1 ? Math.max(...ccVals) - Math.min(...ccVals) : 0;
    if (cSpread > courtSpreadMax) courtSpreadMax = cSpread;

    perTeamStats[tid] = {
      teamId: tid,
      matchesPlayed: played.get(tid) ?? 0,
      backToBackCount: b2b,
      maxConsecutiveSlots: ms,
      maxConsecutiveRestSlots: maxGapTeam,
      courtCounts: ccObj,
      courtSpread: cSpread,
    };
  }

  let restGapVariance = 0;
  if (allGaps.length > 0) {
    const mean = allGaps.reduce((a, b) => a + b, 0) / allGaps.length;
    restGapVariance =
      allGaps.reduce((acc, g) => acc + (g - mean) * (g - mean), 0) / allGaps.length;
  }

  return {
    totalSlots: distinctTimes.length,
    totalBackToBack,
    maxBackToBackPerTeam,
    maxConsecutiveSlots,
    maxConsecutiveRestSlots,
    restGapVariance,
    maxProgressSpread,
    courtSpreadMax,
    conflictCount,
    backToBackTeamIdsByMatch,
    perTeamStats,
  };
}

/**
 * Tối ưu xếp lịch & chia sân công bằng cho thể thức Round Robin.
 */
export function optimizeRoundRobinCourtSchedule(
  input: OptimizeRoundRobinInput,
): FairRoundRobinScheduleResult {
  const {
    teams,
    courts,
    startTime,
    matchDurationMinutes,
    minRestMinutes,
    rngSeed,
    existingMatches,
  } = input;

  if (teams.length < 2) {
    throw new Error('Cần ít nhất 2 đội để xếp lịch Round Robin.');
  }
  if (courts.length === 0) {
    throw new Error('Cần ít nhất 1 sân để xếp lịch.');
  }

  const startMs = new Date(startTime).getTime();
  if (Number.isNaN(startMs)) {
    throw new Error(`Thời gian bắt đầu không hợp lệ: ${startTime}`);
  }
  const durationMs = Math.max(1, matchDurationMinutes) * 60_000;
  const restMs = Math.max(0, minRestMinutes) * 60_000;

  const teamIds = teams.map((t) => t.id);

  // Partition existing matches into locked (already playing/completed) and unplayed pool
  const lockedMatches: ExistingRoundRobinMatch[] = [];
  let unplayedPool: InternalPair[] = [];

  if (existingMatches && existingMatches.length > 0) {
    for (const em of existingMatches) {
      if (!em.team1Id || !em.team2Id) continue;
      if (LOCKED_STATUSES.has(em.status)) {
        lockedMatches.push(em);
      } else {
        unplayedPool.push({
          matchId: em.id,
          team1Id: em.team1Id,
          team2Id: em.team2Id,
        });
      }
    }
  } else {
    for (let i = 0; i < teamIds.length; i++) {
      for (let j = i + 1; j < teamIds.length; j++) {
        unplayedPool.push({
          matchId: null,
          team1Id: teamIds[i],
          team2Id: teamIds[j],
        });
      }
    }
  }

  // Nothing unplayed to optimize
  if (unplayedPool.length === 0) {
    const lockedEvalMatches: FairnessEvaluationMatch[] = lockedMatches.map((m) => ({
      id: m.id,
      matchCode: m.id,
      team1Id: m.team1Id,
      team2Id: m.team2Id,
      courtId: m.courtId,
      scheduledTime: m.scheduledTime,
      round: m.round,
    }));
    return {
      matches: [],
      fairnessReport: evaluateScheduleFairness(lockedEvalMatches, courts),
      usedStrategy: 'multi_start_guided',
    };
  }

  // Compute locked prefix state from any locked matches
  const lockedDistinctTimes = Array.from(
    new Set(lockedMatches.map((m) => m.scheduledTime).filter((t): t is string => Boolean(t))),
  ).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

  const lockedPlayed = new Map<string, number>(teamIds.map((t) => [t, 0]));
  const lockedLastSlot = new Map<string, number>();
  const lockedCourtCounts = new Map<string, Map<string, number>>(
    teamIds.map((t) => [t, new Map(courts.map((c) => [c.id, 0]))]),
  );
  const lockedLastCourtByTeam = new Map<string, string>();
  let lockedPrevTeams = new Set<string>();
  let lockedPrev2Teams = new Set<string>();
  let prevSlotEndMs = startMs;
  const lockedTeamAvailableAt = new Map<string, number>();

  lockedDistinctTimes.forEach((iso, idx) => {
    const cur = new Set<string>();
    const ms = new Date(iso).getTime();
    if (ms + durationMs > prevSlotEndMs) prevSlotEndMs = ms + durationMs;

    for (const m of lockedMatches) {
      if (m.scheduledTime !== iso) continue;
      for (const tid of [m.team1Id, m.team2Id]) {
        if (!tid) continue;
        cur.add(tid);
        lockedPlayed.set(tid, (lockedPlayed.get(tid) ?? 0) + 1);
        lockedLastSlot.set(tid, idx);
        lockedTeamAvailableAt.set(tid, Math.max(lockedTeamAvailableAt.get(tid) ?? 0, ms + durationMs + restMs));
        if (m.courtId) {
          const cm = lockedCourtCounts.get(tid);
          if (cm) cm.set(m.courtId, (cm.get(m.courtId) ?? 0) + 1);
          lockedLastCourtByTeam.set(tid, m.courtId);
        }
      }
    }
    lockedPrev2Teams = lockedPrevTeams;
    lockedPrevTeams = cur;
  });

  // Ensure deterministic base pair ID matching when existingMatches are supplied to Strategy A
  const pairToMatchId = new Map<string, string>();
  for (const p of unplayedPool) {
    if (p.matchId) pairToMatchId.set(pairKey(p.team1Id, p.team2Id), p.matchId);
  }

  const isFullUnstarted8x2 =
    teams.length === 8 &&
    courts.length === 2 &&
    lockedMatches.length === 0 &&
    unplayedPool.length === 28;

  const isFullCircleParallelizable =
    lockedMatches.length === 0 &&
    courts.length >= Math.floor(teams.length / 2) &&
    unplayedPool.length === (teams.length * (teams.length - 1)) / 2;

  let bestSlots: InternalPair[][];
  let usedStrategy: 'paired_block_8_2' | 'multi_start_guided' = 'multi_start_guided';

  if (isFullUnstarted8x2) {
    usedStrategy = 'paired_block_8_2';
    bestSlots = buildPairedBlock8Slots(teams, rngSeed).map((slot) =>
      slot.map((p) => ({
        ...p,
        matchId: pairToMatchId.get(pairKey(p.team1Id, p.team2Id)) ?? null,
      })),
    );
  } else if (isFullCircleParallelizable) {
    const orderedIds = seededShuffle(teams, rngSeed).map((t) => t.id as UUID);
    const circleRounds = circleMethodRounds(orderedIds);
    bestSlots = circleRounds.map((pairs) =>
      pairs
        .filter((pair): pair is [UUID, UUID] => pair[0] !== null && pair[1] !== null)
        .map(([a, b]) => ({
          matchId: pairToMatchId.get(pairKey(a, b)) ?? null,
          team1Id: a,
          team2Id: b,
        })),
    );
  } else {
    const baseSeed = rngSeed ?? 20261210;
    const n = teamIds.length;
    const c = courts.length;

    const candidates: CandidateConfig[] = [];
    // Multi-start configurations covering pure greedy, degree-guided (0-B2B for N>=4C), and breather pacing (for 6/2, 7/2, etc.)
    const breatherPeriods: Array<number | null> =
      c < Math.floor(n / 2) && n < 4 * c ? [null, 3, 4] : [null];

    let seedCounter = 0;
    for (const breatherEvery of breatherPeriods) {
      const variants = breatherEvery === null ? 4 : 2;
      for (let v = 0; v < variants; v++) {
        seedCounter += 1;
        candidates.push({
          seed: baseSeed + seedCounter * 97,
          breatherEvery,
          maxBreathers: breatherEvery ? Math.min(3, Math.ceil(n / 2)) : 0,
          disallowZeroDiffB2B: n >= 4 * c && v < 3,
          degreeWeight: v % 2 === 0 ? 120 : 60,
          idleWeight: 45 + (v % 3) * 15,
          b2bWeight: 1500,
        });
      }
    }

    const rawCandidates: Array<{ slots: InternalPair[][]; metrics: MetricVector }> = [];
    for (const cfg of candidates) {
      const rawSlots = buildGuidedSlotCandidate(
        unplayedPool,
        teamIds,
        courts.length,
        lockedDistinctTimes.length,
        lockedPlayed,
        lockedLastSlot,
        lockedPrevTeams,
        lockedPrev2Teams,
        cfg,
      );
      const rawMetrics = evaluateSlotMetrics(
        rawSlots,
        teamIds,
        lockedDistinctTimes.length,
        lockedPlayed,
        lockedLastSlot,
        lockedPrevTeams,
        lockedPrev2Teams,
      );
      rawCandidates.push({ slots: rawSlots, metrics: rawMetrics });
      if (
        n >= 10 &&
        rawMetrics.threeInARow === 0 &&
        rawMetrics.maxB2B === 0 &&
        rawMetrics.maxProgressSpread <= 1
      ) {
        break;
      }
    }

    rawCandidates.sort((a, b) => compareMetrics(a.metrics, b.metrics));
    const topRaw = rawCandidates.slice(0, 4);

    const canShortCircuitZeroB2B =
      n >= 4 * c &&
      topRaw[0].metrics.threeInARow === 0 &&
      topRaw[0].metrics.maxB2B === 0;

    let winningCandidate: InternalPair[][] = topRaw[0].slots;
    let winningMetrics: MetricVector = topRaw[0].metrics;
    let winningCourtSpread = Infinity;

    for (const item of canShortCircuitZeroB2B ? [topRaw[0]] : topRaw) {
      const candidateSlots =
        item.metrics.threeInARow === 0 &&
        (item.metrics.maxB2B === 0 || (teamIds.length < 4 * courts.length && item.metrics.maxB2B <= 1)) &&
        item.metrics.maxProgressSpread <= 1
          ? item.slots
          : localSearchPolishSlots(
              item.slots,
              teamIds,
              lockedDistinctTimes.length,
              lockedPlayed,
              lockedLastSlot,
              lockedPrevTeams,
              lockedPrev2Teams,
            );
      const metrics = evaluateSlotMetrics(
        candidateSlots,
        teamIds,
        lockedDistinctTimes.length,
        lockedPlayed,
        lockedLastSlot,
        lockedPrevTeams,
        lockedPrev2Teams,
      );
      const testCourts = assignBalancedCourts(
        candidateSlots,
        courts,
        teamIds,
        lockedCourtCounts,
        lockedLastCourtByTeam,
      );
      const cCounts = new Map<string, Map<string, number>>();
      for (const tid of teamIds) {
        const m = new Map<string, number>();
        for (const ct of courts) m.set(ct.id, lockedCourtCounts.get(tid)?.get(ct.id) ?? 0);
        cCounts.set(tid, m);
      }
      for (const sl of testCourts) {
        for (const it of sl) {
          cCounts.get(it.pair.team1Id)?.set(it.courtId, (cCounts.get(it.pair.team1Id)?.get(it.courtId) ?? 0) + 1);
          cCounts.get(it.pair.team2Id)?.set(it.courtId, (cCounts.get(it.pair.team2Id)?.get(it.courtId) ?? 0) + 1);
        }
      }
      let candSpreadMax = 0;
      for (const m of cCounts.values()) {
        const vals = Array.from(m.values());
        candSpreadMax = Math.max(candSpreadMax, Math.max(...vals) - Math.min(...vals));
      }

      const betterMetrics = compareMetrics(metrics, winningMetrics);
      const curSpreadOk = winningCourtSpread <= 1;
      const candSpreadOk = candSpreadMax <= 1;
      if (
        winningCourtSpread === Infinity ||
        (!curSpreadOk && candSpreadOk) ||
        (curSpreadOk === candSpreadOk &&
          (betterMetrics < 0 || (betterMetrics === 0 && candSpreadMax < winningCourtSpread)))
      ) {
        winningMetrics = metrics;
        winningCandidate = candidateSlots;
        winningCourtSpread = candSpreadMax;
      }
      if (
        winningMetrics.threeInARow === 0 &&
        winningMetrics.maxB2B <= (teamIds.length >= 4 * courts.length ? 0 : 1) &&
        winningMetrics.maxProgressSpread <= 1 &&
        winningCourtSpread <= 1
      ) {
        break;
      }
    }

    bestSlots = winningCandidate;
  }

  // Balance physical courts across slots
  const courtAssignedSlots = assignBalancedCourts(
    bestSlots,
    courts,
    teamIds,
    lockedCourtCounts,
    lockedLastCourtByTeam,
  );

  // Assign slot timestamps & logical rounds V1..Vn
  const baseStartMs = lockedDistinctTimes.length > 0 ? prevSlotEndMs : startMs;
  const scheduledResults: FairScheduledMatch[] = [];
  const teamRoundCounter = new Map<string, number>(
    teamIds.map((tid) => [tid, lockedPlayed.get(tid) ?? 0]),
  );
  const roundMatchIndexCounter = new Map<number, number>();
  const teamAvailableAt = new Map<string, number>(lockedTeamAvailableAt);

  let rollingEndMs = baseStartMs;
  let prevTeamsForRun = new Set<string>(lockedPrevTeams);

  for (let sIdx = 0; sIdx < courtAssignedSlots.length; sIdx++) {
    const absSlotIdx = lockedDistinctTimes.length + sIdx;
    const slotItems = courtAssignedSlots[sIdx];

    let slotStartMs = absSlotIdx === 0 ? startMs : rollingEndMs;
    for (const item of slotItems) {
      for (const tid of [item.pair.team1Id, item.pair.team2Id]) {
        const readyAt = teamAvailableAt.get(tid) ?? startMs;
        if (readyAt > slotStartMs) {
          slotStartMs = readyAt;
        }
      }
    }
    const slotEndMs = slotStartMs + durationMs;
    const nextReadyAt = slotEndMs + restMs;
    const curTeams = new Set<string>();

    // Determine progressive round: for paired_block_8_2, 2 slots = 1 round (V1..V7);
    // otherwise max(playedCountBeforeMatch) + 1 preserves monotonic progression across teams.
    for (let idx = 0; idx < slotItems.length; idx++) {
      const item = slotItems[idx];
      const { team1Id, team2Id, matchId } = item.pair;

      const r1 = (teamRoundCounter.get(team1Id) ?? 0) + 1;
      const r2 = (teamRoundCounter.get(team2Id) ?? 0) + 1;
      const assignedRound = isFullUnstarted8x2
        ? Math.floor(sIdx / 2) + 1
        : Math.max(r1, r2);

      teamRoundCounter.set(team1Id, r1);
      teamRoundCounter.set(team2Id, r2);

      const mIdxInRound = roundMatchIndexCounter.get(assignedRound) ?? 0;
      roundMatchIndexCounter.set(assignedRound, mIdxInRound + 1);

      const b2bHere: string[] = [];
      for (const tid of [team1Id, team2Id]) {
        curTeams.add(tid);
        teamAvailableAt.set(tid, nextReadyAt);
        if (prevTeamsForRun.has(tid)) b2bHere.push(tid);
      }

      const matchCode = `S${absSlotIdx + 1}-C${idx + 1}`;
      scheduledResults.push({
        matchId,
        matchCode,
        team1Id,
        team2Id,
        round: assignedRound,
        matchIndex: mIdxInRound,
        slotIndex: absSlotIdx + 1,
        courtId: item.courtId,
        courtName: item.courtName,
        startTime: new Date(slotStartMs).toISOString(),
        estimatedEndTime: new Date(slotEndMs).toISOString(),
        backToBackTeamIds: b2bHere,
      });
    }

    rollingEndMs = slotEndMs;
    prevTeamsForRun = curTeams;
  }

  // Evaluate overall tournament fairness (combining any locked matches + newly scheduled matches)
  const combinedForEval: FairnessEvaluationMatch[] = [
    ...lockedMatches.map((m) => ({
      id: m.id,
      matchCode: m.id,
      team1Id: m.team1Id,
      team2Id: m.team2Id,
      courtId: m.courtId,
      scheduledTime: m.scheduledTime,
      round: m.round,
    })),
    ...scheduledResults.map((m) => ({
      id: m.matchId,
      matchCode: m.matchCode,
      team1Id: m.team1Id,
      team2Id: m.team2Id,
      courtId: m.courtId,
      scheduledTime: m.startTime,
      round: m.round,
    })),
  ];

  const fairnessReport = evaluateScheduleFairness(combinedForEval, courts);

  return {
    matches: scheduledResults,
    fairnessReport,
    usedStrategy,
  };
}
