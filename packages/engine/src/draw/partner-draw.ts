// ============================================================================
// Live Partner Draw Engine — Server-Authoritative Deterministic Pairing
// ============================================================================
// Supports 3 pairing modes:
//   - mixed_random  (Đôi Nam – Nữ, with strict / reserve / same_gender_fallback)
//   - open_random   (Ngẫu nhiên 100%, auto-reserve if odd player count)
//   - balanced_tier (Ngẫu nhiên cân trình: 1 Top Half + 1 Bottom Half)
// Supports Top-3 Blacklist avoidance via deterministic MRV Backtracking,
// decoy selection for dramatic_9_5s near-miss animation, physics reel curves
// for ONLY 2 paces (dramatic_9_5s & fast_5s), and late-unlock replay check.
// ============================================================================

import {
  deterministicShuffle,
  makeCanonicalPairKey,
} from './blacklist-pair-draw.js';

export const PARTNER_DRAW_ALGORITHM_VERSION = 'pickgo-partner-draw-v1.0';

export type DrawMode = 'mixed_random' | 'open_random' | 'balanced_tier';

/** Strictly 2 reveal paces — no 13s or double near-miss mode */
export type RevealPace = 'dramatic_9_5s' | 'fast_5s';

export type UnbalancedStrategy = 'strict' | 'reserve' | 'same_gender_fallback';

export type PartnerSkillTier = 'advanced' | 'intermediate' | 'beginner';

export interface PartnerDrawPlayer {
  id: string;
  userId?: string | null;
  displayName: string;
  gender?: 'male' | 'female' | 'other' | null;
  avatarUrl?: string | null;
  skillTier?: PartnerSkillTier | string | null;
  pvnaRating?: number | null;
  activeFrameKey?: string | null;
}

export interface PartnerFixedPair {
  playerAId: string;
  playerBId: string;
}

export interface PartnerDrawTeam {
  teamNumber: number;
  playerA: PartnerDrawPlayer;
  playerB: PartnerDrawPlayer;
  teamName: string;
  isFixedPair: boolean;
  tag: string;
  /** Real candidate player from same pool shown right before playerB on playerA's reel */
  decoyForAId: string | null;
  /** Real candidate player from same pool shown right before playerA on playerB's reel */
  decoyForBId: string | null;
}

export interface PartnerDrawInput {
  players: PartnerDrawPlayer[];
  fixedPairs?: PartnerFixedPair[];
  mode: DrawMode;
  rngSeed: string;
  unbalancedStrategy?: UnbalancedStrategy;
  /** Optional list of prohibited pairs [playerIdA, playerIdB] */
  blacklistedPairs?: Array<[string, string]>;
  enforceBlacklist?: boolean;
}

export interface PartnerDrawOutput {
  algorithmVersion: string;
  mode: DrawMode;
  rngSeed: string;
  teams: PartnerDrawTeam[];
  reservePlayers: PartnerDrawPlayer[];
  /** Valid candidate pool IDs for each free player (for rendering client slot reels) */
  candidatePoolByPlayerId: Record<string, string[]>;
}

export interface PreDrawFeasibilityResult {
  feasible: boolean;
  reason?: string;
  deadlockPlayerIds: string[];
  fixedPairConflicts: Array<[string, string]>;
}

export interface RevealPaceSpec {
  key: RevealPace;
  label: string;
  totalSec: number;
  countdownStepMs: number;
  spinMs: number;
  silenceMs: number;
  winnerIndex: number;
  totalItems: number;
}

export const REVEAL_PACE_SPECS: Record<RevealPace, RevealPaceSpec> = {
  dramatic_9_5s: {
    key: 'dramatic_9_5s',
    label: '🔥 Kịch tính chuẩn sân',
    totalSec: 9.5,
    countdownStepMs: 800, // 3 × 800ms = 2.40s
    spinMs: 6750,         // 6.75s high-speed + 45% final near-miss crawl (1 single near-miss)
    silenceMs: 350,       // 0.35s dramatic dead silence before confetti & 3D flip
    winnerIndex: 46,
    totalItems: 50,
  },
  fast_5s: {
    key: 'fast_5s',
    label: '⚡ Nhanh gọn',
    totalSec: 5.0,
    countdownStepMs: 500, // 3 × 500ms = 1.50s
    spinMs: 3200,         // 3.20s smooth easeOutQuart spin (no decoy tease)
    silenceMs: 300,       // 0.30s brief lock before reveal
    winnerIndex: 28,
    totalItems: 32,
  },
};

export function normalizeSkillTier(raw: string | null | undefined): PartnerSkillTier {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'advanced' || s === 'nang_cao' || s === 'nâng cao') return 'advanced';
  if (s === 'beginner' || s === 'so_cap' || s === 'sơ cấp') return 'beginner';
  return 'intermediate';
}

export function getSkillWeight(player: PartnerDrawPlayer): number {
  if (typeof player.pvnaRating === 'number' && Number.isFinite(player.pvnaRating) && player.pvnaRating > 0) {
    return player.pvnaRating;
  }
  const tier = normalizeSkillTier(player.skillTier);
  if (tier === 'advanced') return 300;
  if (tier === 'intermediate') return 200;
  return 100;
}

export function getSkillTierLabelVi(raw: string | null | undefined): string {
  const tier = normalizeSkillTier(raw);
  if (tier === 'advanced') return 'Nâng cao';
  if (tier === 'beginner') return 'Sơ cấp';
  return 'Trung cấp';
}

function buildBlacklistKeySet(
  pairs: Array<[string, string]> | undefined,
  enforce: boolean,
): Set<string> {
  const set = new Set<string>();
  if (!enforce || !pairs) return set;
  for (const [a, b] of pairs) {
    if (a && b && a !== b) {
      set.add(makeCanonicalPairKey(a, b));
    }
  }
  return set;
}

/**
 * Deterministic MRV (Minimum Remaining Values) Backtracking for bipartite matching
 * between `left` and `right` of equal length, strictly avoiding `blockedKeys`.
 */
function solveBipartiteMRV(
  left: PartnerDrawPlayer[],
  right: PartnerDrawPlayer[],
  blockedKeys: Set<string>,
  maxNodes = 25_000,
): Array<[PartnerDrawPlayer, PartnerDrawPlayer]> | null {
  const n = left.length;
  if (n !== right.length) return null;
  if (n === 0) return [];

  const rightUsed = new Array<boolean>(n).fill(false);
  const leftUsed = new Array<boolean>(n).fill(false);
  const adj: number[][] = left.map((lp) => {
    const valid: number[] = [];
    for (let j = 0; j < n; j++) {
      const rp = right[j]!;
      if (lp.id !== rp.id && !blockedKeys.has(makeCanonicalPairKey(lp.id, rp.id))) {
        valid.push(j);
      }
    }
    return valid;
  });

  const matched: Array<[number, number]> = [];
  let visited = 0;

  function backtrack(): boolean {
    if (matched.length === n) return true;
    visited++;
    if (visited > maxNodes) return false;

    // MRV: pick unassigned left player with fewest available right candidates
    let bestLeft = -1;
    let bestCandidates: number[] = [];
    let bestCount = Infinity;

    for (let i = 0; i < n; i++) {
      if (leftUsed[i]) continue;
      const avail = adj[i]!.filter((j) => !rightUsed[j]);
      if (avail.length === 0) return false; // Forward check prune
      if (avail.length < bestCount) {
        bestCount = avail.length;
        bestLeft = i;
        bestCandidates = avail;
        if (bestCount === 1) break;
      }
    }

    if (bestLeft === -1) return false;

    leftUsed[bestLeft] = true;
    for (const rIdx of bestCandidates) {
      rightUsed[rIdx] = true;
      matched.push([bestLeft, rIdx]);
      if (backtrack()) return true;
      matched.pop();
      rightUsed[rIdx] = false;
    }
    leftUsed[bestLeft] = false;
    return false;
  }

  if (!backtrack()) return null;
  return matched.map(([lIdx, rIdx]) => [left[lIdx]!, right[rIdx]!]);
}

/**
 * Deterministic MRV Backtracking for general graph perfect matching
 * on an even-sized list of players, strictly avoiding `blockedKeys`.
 */
function solveGeneralMRV(
  players: PartnerDrawPlayer[],
  blockedKeys: Set<string>,
  maxNodes = 25_000,
): Array<[PartnerDrawPlayer, PartnerDrawPlayer]> | null {
  const n = players.length;
  if (n % 2 !== 0) return null;
  if (n === 0) return [];

  const used = new Array<boolean>(n).fill(false);
  const adj: number[][] = players.map((p, i) => {
    const valid: number[] = [];
    for (let j = 0; j < n; j++) {
      if (i !== j && !blockedKeys.has(makeCanonicalPairKey(p.id, players[j]!.id))) {
        valid.push(j);
      }
    }
    return valid;
  });

  const matched: Array<[number, number]> = [];
  let visited = 0;

  function backtrack(): boolean {
    if (matched.length * 2 === n) return true;
    visited++;
    if (visited > maxNodes) return false;

    // MRV: pick unmatched player with fewest unmatched valid partners
    let bestIdx = -1;
    let bestCandidates: number[] = [];
    let bestCount = Infinity;

    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      const avail = adj[i]!.filter((j) => !used[j]);
      if (avail.length === 0) return false; // Forward check prune
      if (avail.length < bestCount) {
        bestCount = avail.length;
        bestIdx = i;
        bestCandidates = avail;
        if (bestCount === 1) break;
      }
    }

    if (bestIdx === -1) return false;

    used[bestIdx] = true;
    for (const partnerIdx of bestCandidates) {
      used[partnerIdx] = true;
      matched.push([bestIdx, partnerIdx]);
      if (backtrack()) return true;
      matched.pop();
      used[partnerIdx] = false;
    }
    used[bestIdx] = false;
    return false;
  }

  if (!backtrack()) return null;
  return matched.map(([aIdx, bIdx]) => [players[aIdx]!, players[bIdx]!]);
}

function pickDecoyId(
  playerId: string,
  realPartnerId: string,
  candidatePool: PartnerDrawPlayer[],
  rngSeed: string,
): string | null {
  const others = candidatePool.filter(
    (p) => p.id !== playerId && p.id !== realPartnerId,
  );
  if (others.length === 0) return null;

  // Deterministic tie-broken sort preferring highest skill tier for maximum drama
  const shuffled = deterministicShuffle(others, `${rngSeed}:decoy:${playerId}`);
  const sorted = [...shuffled].sort((a, b) => getSkillWeight(b) - getSkillWeight(a));
  return sorted[0]?.id ?? null;
}

/**
 * Pre-draw feasibility check to warn BTC about deadlocks or fixed-pair
 * blacklist conflicts BEFORE opening the Live Partner Draw lobby.
 */
export function preDrawFeasibilityCheck(
  input: Omit<PartnerDrawInput, 'rngSeed'> & { rngSeed?: string },
): PreDrawFeasibilityResult {
  const enforce = Boolean(input.enforceBlacklist);
  const blockedKeys = buildBlacklistKeySet(input.blacklistedPairs, enforce);
  const playerMap = new Map(input.players.map((p) => [p.id, p]));
  const lockedIds = new Set<string>();
  const fixedPairConflicts: Array<[string, string]> = [];

  for (const fp of input.fixedPairs ?? []) {
    if (!playerMap.has(fp.playerAId) || !playerMap.has(fp.playerBId)) continue;
    if (fp.playerAId === fp.playerBId) continue;
    if (lockedIds.has(fp.playerAId) || lockedIds.has(fp.playerBId)) continue;
    lockedIds.add(fp.playerAId);
    lockedIds.add(fp.playerBId);
    if (blockedKeys.has(makeCanonicalPairKey(fp.playerAId, fp.playerBId))) {
      fixedPairConflicts.push([fp.playerAId, fp.playerBId]);
    }
  }

  if (fixedPairConflicts.length > 0) {
    return {
      feasible: false,
      reason: 'Có cặp cố định đang nằm trong danh sách cấm (Blacklist Top 3).',
      deadlockPlayerIds: [],
      fixedPairConflicts,
    };
  }

  const freePool = input.players.filter((p) => !lockedIds.has(p.id));
  if (freePool.length === 0) {
    return { feasible: true, deadlockPlayerIds: [], fixedPairConflicts: [] };
  }

  const strategy = input.unbalancedStrategy ?? 'same_gender_fallback';

  if (input.mode === 'mixed_random') {
    const males = freePool.filter((p) => p.gender === 'male');
    const females = freePool.filter((p) => p.gender === 'female');
    const others = freePool.filter((p) => p.gender !== 'male' && p.gender !== 'female');
    if (strategy === 'strict' && (males.length !== females.length || others.length > 0)) {
      return {
        feasible: false,
        reason: `Lệch giới tính (${males.length} Nam / ${females.length} Nữ) ở chế độ Strict.`,
        deadlockPlayerIds: [],
        fixedPairConflicts: [],
      };
    }
  }

  // Try actual draw with a probe seed to guarantee mathematical feasibility
  try {
    runPartnerDraw({
      ...input,
      rngSeed: input.rngSeed || 'feasibility-probe-seed',
    });
    return { feasible: true, deadlockPlayerIds: [], fixedPairConflicts: [] };
  } catch (err) {
    // Identify players with 0 valid partners in freePool
    const deadlockPlayerIds: string[] = [];
    for (const p of freePool) {
      const candidates = freePool.filter((other) => {
        if (other.id === p.id) return false;
        if (
          input.mode === 'mixed_random' &&
          strategy === 'strict' &&
          other.gender === p.gender
        ) {
          return false;
        }
        return !blockedKeys.has(makeCanonicalPairKey(p.id, other.id));
      });
      if (candidates.length === 0) {
        deadlockPlayerIds.push(p.id);
      }
    }

    return {
      feasible: false,
      reason: err instanceof Error ? err.message : 'Không tìm được phương án ghép cặp hợp lệ (Deadlock).',
      deadlockPlayerIds,
      fixedPairConflicts: [],
    };
  }
}

/**
 * Server-Authoritative Deterministic Live Partner Draw.
 * Same inputs + same `rngSeed` ALWAYS produce 100% identical teams & decoys.
 */
export function runPartnerDraw(input: PartnerDrawInput): PartnerDrawOutput {
  const {
    players,
    fixedPairs = [],
    mode,
    rngSeed,
    unbalancedStrategy = 'same_gender_fallback',
    blacklistedPairs = [],
    enforceBlacklist = false,
  } = input;

  if (!rngSeed || !rngSeed.trim()) {
    throw new Error('RNG_SEED_REQUIRED');
  }

  const blockedKeys = buildBlacklistKeySet(blacklistedPairs, enforceBlacklist);
  const playerMap = new Map<string, PartnerDrawPlayer>();
  for (const p of players) {
    if (!playerMap.has(p.id)) {
      playerMap.set(p.id, p);
    }
  }

  const uniquePlayers = Array.from(playerMap.values());
  const lockedIds = new Set<string>();
  const teams: PartnerDrawTeam[] = [];
  const reservePlayers: PartnerDrawPlayer[] = [];

  // 1. Lock all valid fixed pairs first (removed from random pool)
  for (const fp of fixedPairs) {
    const pA = playerMap.get(fp.playerAId);
    const pB = playerMap.get(fp.playerBId);
    if (!pA || !pB || pA.id === pB.id) continue;
    if (lockedIds.has(pA.id) || lockedIds.has(pB.id)) continue;

    if (blockedKeys.has(makeCanonicalPairKey(pA.id, pB.id))) {
      throw new Error(`BLACKLIST_FIXED_PAIR_CONFLICT: ${pA.displayName} – ${pB.displayName}`);
    }

    lockedIds.add(pA.id);
    lockedIds.add(pB.id);
    teams.push({
      teamNumber: teams.length + 1,
      playerA: pA,
      playerB: pB,
      teamName: `${pA.displayName} – ${pB.displayName}`,
      isFixedPair: true,
      tag: 'Cặp cố định đã khóa',
      decoyForAId: null,
      decoyForBId: null,
    });
  }

  const freePool = uniquePlayers.filter((p) => !lockedIds.has(p.id));
  const candidatePoolByPlayerId: Record<string, string[]> = {};

  if (freePool.length === 0) {
    return {
      algorithmVersion: PARTNER_DRAW_ALGORITHM_VERSION,
      mode,
      rngSeed,
      teams,
      reservePlayers,
      candidatePoolByPlayerId,
    };
  }

  if (mode === 'mixed_random') {
    const males = deterministicShuffle(
      freePool.filter((p) => p.gender === 'male'),
      `${rngSeed}:mixed:male`,
    );
    const females = deterministicShuffle(
      freePool.filter((p) => p.gender === 'female'),
      `${rngSeed}:mixed:female`,
    );
    const others = deterministicShuffle(
      freePool.filter((p) => p.gender !== 'male' && p.gender !== 'female'),
      `${rngSeed}:mixed:other`,
    );

    if (unbalancedStrategy === 'strict' && (males.length !== females.length || others.length > 0)) {
      throw new Error(
        `UNBALANCED_GENDER_POOL: ${males.length} Nam, ${females.length} Nữ (${others.length} khác).`,
      );
    }

    const mixedCount = Math.min(males.length, females.length);
    const activeMales = males.slice(0, mixedCount);
    const activeFemales = females.slice(0, mixedCount);
    const overflow = [
      ...males.slice(mixedCount),
      ...females.slice(mixedCount),
      ...others,
    ];

    // Candidate pools for reel strips
    for (const m of activeMales) {
      candidatePoolByPlayerId[m.id] = activeFemales.map((f) => f.id);
    }
    for (const f of activeFemales) {
      candidatePoolByPlayerId[f.id] = activeMales.map((m) => m.id);
    }

    // Match activeMales <-> activeFemales
    const mixedMatched =
      blockedKeys.size > 0
        ? solveBipartiteMRV(activeMales, activeFemales, blockedKeys)
        : activeMales.map((m, i) => [m, activeFemales[i]!] as [PartnerDrawPlayer, PartnerDrawPlayer]);

    if (!mixedMatched) {
      throw new Error('DRAW_DEADLOCK: Không tìm được cách ghép Đôi Nam–Nữ né toàn bộ Blacklist.');
    }

    for (const [pA, pB] of mixedMatched) {
      teams.push({
        teamNumber: teams.length + 1,
        playerA: pA,
        playerB: pB,
        teamName: `${pA.displayName} – ${pB.displayName}`,
        isFixedPair: false,
        tag: 'Đôi Nam – Nữ',
        decoyForAId: pickDecoyId(pA.id, pB.id, activeFemales, rngSeed),
        decoyForBId: pickDecoyId(pB.id, pA.id, activeMales, rngSeed),
      });
    }

    // Handle overflow players
    if (overflow.length > 0) {
      if (unbalancedStrategy === 'reserve') {
        reservePlayers.push(...overflow);
      } else {
        // same_gender_fallback
        const shuffledOverflow = deterministicShuffle(overflow, `${rngSeed}:mixed:overflow`);
        if (shuffledOverflow.length % 2 === 1) {
          reservePlayers.push(shuffledOverflow.pop()!);
        }
        for (const p of shuffledOverflow) {
          candidatePoolByPlayerId[p.id] = shuffledOverflow
            .filter((o) => o.id !== p.id)
            .map((o) => o.id);
        }
        const overflowMatched =
          blockedKeys.size > 0
            ? solveGeneralMRV(shuffledOverflow, blockedKeys)
            : Array.from(
                { length: shuffledOverflow.length / 2 },
                (_, idx) =>
                  [shuffledOverflow[idx * 2]!, shuffledOverflow[idx * 2 + 1]!] as [
                    PartnerDrawPlayer,
                    PartnerDrawPlayer,
                  ],
              );

        if (!overflowMatched) {
          throw new Error('DRAW_DEADLOCK: Không thể ghép phần dư đồng giới né Blacklist.');
        }
        for (const [pA, pB] of overflowMatched) {
          const sameTag =
            pA.gender === 'male' && pB.gender === 'male'
              ? 'Đồng giới (Dư Nam)'
              : pA.gender === 'female' && pB.gender === 'female'
                ? 'Đồng giới (Dư Nữ)'
                : 'Ghép bổ sung';
          teams.push({
            teamNumber: teams.length + 1,
            playerA: pA,
            playerB: pB,
            teamName: `${pA.displayName} – ${pB.displayName}`,
            isFixedPair: false,
            tag: sameTag,
            decoyForAId: pickDecoyId(pA.id, pB.id, freePool, rngSeed),
            decoyForBId: pickDecoyId(pB.id, pA.id, freePool, rngSeed),
          });
        }
      }
    }
  } else if (mode === 'balanced_tier') {
    const pre = deterministicShuffle(freePool, `${rngSeed}:balanced:pre`);
    const sorted = [...pre].sort((a, b) => getSkillWeight(b) - getSkillWeight(a));

    let working = sorted;
    if (working.length % 2 === 1) {
      // Reserve middle-ranked player to keep Top/Bottom balance intact
      const midIdx = Math.floor(working.length / 2);
      reservePlayers.push(working[midIdx]!);
      working = [...working.slice(0, midIdx), ...working.slice(midIdx + 1)];
    }

    const half = working.length / 2;
    const topHalf = deterministicShuffle(working.slice(0, half), `${rngSeed}:balanced:top`);
    const bottomHalf = deterministicShuffle(working.slice(half), `${rngSeed}:balanced:bottom`);

    for (const hi of topHalf) {
      candidatePoolByPlayerId[hi.id] = bottomHalf.map((lo) => lo.id);
    }
    for (const lo of bottomHalf) {
      candidatePoolByPlayerId[lo.id] = topHalf.map((hi) => hi.id);
    }

    const balancedMatched =
      blockedKeys.size > 0
        ? solveBipartiteMRV(topHalf, bottomHalf, blockedKeys)
        : topHalf.map((hi, i) => [hi, bottomHalf[i]!] as [PartnerDrawPlayer, PartnerDrawPlayer]);

    if (!balancedMatched) {
      throw new Error('DRAW_DEADLOCK: Không tìm được cách ghép Cân trình né toàn bộ Blacklist.');
    }

    for (const [pA, pB] of balancedMatched) {
      teams.push({
        teamNumber: teams.length + 1,
        playerA: pA,
        playerB: pB,
        teamName: `${pA.displayName} – ${pB.displayName}`,
        isFixedPair: false,
        tag: 'Cân trình (Cao + Thấp)',
        decoyForAId: pickDecoyId(pA.id, pB.id, bottomHalf, rngSeed),
        decoyForBId: pickDecoyId(pB.id, pA.id, topHalf, rngSeed),
      });
    }
  } else {
    // open_random
    const shuffled = deterministicShuffle(freePool, `${rngSeed}:open`);
    if (shuffled.length % 2 === 1) {
      reservePlayers.push(shuffled.pop()!);
    }

    for (const p of shuffled) {
      candidatePoolByPlayerId[p.id] = shuffled
        .filter((o) => o.id !== p.id)
        .map((o) => o.id);
    }

    const openMatched =
      blockedKeys.size > 0
        ? solveGeneralMRV(shuffled, blockedKeys)
        : Array.from(
            { length: shuffled.length / 2 },
            (_, idx) =>
              [shuffled[idx * 2]!, shuffled[idx * 2 + 1]!] as [
                PartnerDrawPlayer,
                PartnerDrawPlayer,
              ],
          );

    if (!openMatched) {
      throw new Error('DRAW_DEADLOCK: Không tìm được cách ghép Ngẫu nhiên né toàn bộ Blacklist.');
    }

    for (const [pA, pB] of openMatched) {
      teams.push({
        teamNumber: teams.length + 1,
        playerA: pA,
        playerB: pB,
        teamName: `${pA.displayName} – ${pB.displayName}`,
        isFixedPair: false,
        tag: 'Ngẫu nhiên 100%',
        decoyForAId: pickDecoyId(pA.id, pB.id, shuffled, rngSeed),
        decoyForBId: pickDecoyId(pB.id, pA.id, shuffled, rngSeed),
      });
    }
  }

  return {
    algorithmVersion: PARTNER_DRAW_ALGORITHM_VERSION,
    mode,
    rngSeed,
    teams,
    reservePlayers,
    candidatePoolByPlayerId,
  };
}

/**
 * Piecewise slot-reel physics curve returning cardFloat ∈ [1.0, winnerIndex].
 * Strictly supports ONLY `dramatic_9_5s` (1 single near-miss crawl) and `fast_5s`.
 * Monotonically increasing, lands dead-center on `winnerIndex` at u = 1.
 */
export function evaluateReelCardFloat(
  uRaw: number,
  winnerIndex: number,
  pace: RevealPace,
): number {
  const u = Math.max(0, Math.min(1, uRaw));
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const easeInQuad = (t: number) => t * t;
  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
  const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

  if (pace === 'fast_5s') {
    // 5s brisk mode: smooth ramp up + easeOutQuart deceleration (NO near-miss tease)
    if (u < 0.16) {
      const t = clamp(u / 0.16);
      return 1.0 + 6.0 * easeInQuad(t);
    }
    const t = clamp((u - 0.16) / 0.84);
    return 7.0 + (winnerIndex - 7.0) * easeOutQuart(t);
  }

  // dramatic_9_5s (Default 9.5s):
  // - 0..0.14: acceleration
  // - 0.14..0.55: high-speed spin covering up to W - 4.5
  // - 0.55..1.00 (final 45% of time): covers ONLY last 4.5 cards,
  //   brakes to razor edge of single decoy card (W - 0.51), then slips over W - 0.50 -> W.00
  if (u < 0.14) {
    const t = clamp(u / 0.14);
    return 1.0 + 8.5 * easeInQuad(t);
  }
  if (u < 0.55) {
    const t = clamp((u - 0.14) / 0.41);
    return 9.5 + (winnerIndex - 4.5 - 9.5) * easeOutCubic(t);
  }
  if (u < 0.76) {
    const t = clamp((u - 0.55) / 0.21);
    return winnerIndex - 4.5 + 3.78 * easeOutQuart(t); // reaches W - 0.72
  }
  if (u < 0.86) {
    // Single near-miss crawl hovering right on decoy edge before W - 0.50
    const t = clamp((u - 0.76) / 0.10);
    return winnerIndex - 0.72 + 0.21 * easeOutCubic(t); // reaches W - 0.51
  }
  const t = clamp((u - 0.86) / 0.14);
  return winnerIndex - 0.51 + 0.51 * easeOutCubic(t); // crosses W - 0.50 (*CẠCH!*) -> W.00
}

/**
 * Pure helper determining whether an iPhone / browser waking up late should
 * replay the full synchronized slot-reel animation instead of jumping to static table.
 */
export function shouldReplayLiveDraw(params: {
  revealStatus: string | null | undefined;
  revealStartedAt: string | null | undefined;
  version: number;
  seenVersion: number | null;
  nowMs?: number;
  windowMs?: number;
}): boolean {
  const {
    revealStatus,
    revealStartedAt,
    version,
    seenVersion,
    nowMs = Date.now(),
    windowMs = 120_000,
  } = params;

  if (revealStatus !== 'revealing' && revealStatus !== 'published') return false;
  if (!revealStartedAt) return false;
  if (seenVersion !== null && seenVersion >= version) return false;

  const startedMs = new Date(revealStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return false;

  const elapsed = nowMs - startedMs;
  return elapsed >= -5_000 && elapsed <= windowMs;
}
