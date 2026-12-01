// ============================================================================
// Cross-Season Top-3 Pair Blacklist & Constrained Partner Draw Engine
// ============================================================================
// - Canonical pair keys (symmetric A-B === B-A)
// - Pure pair validation & fuzzy Vietnamese name warning for /register/[slug]
// - Pre-draw feasibility check (Hall's condition & oldest-season relaxation)
// - Deterministic MRV (Minimum Remaining Values) Backtracking + Forward Checking
// ============================================================================

export type BlacklistPairStatus = 'active' | 'waived' | 'expired';

export type TeamFormationMode = 'self_register' | 'random_draw' | 'hybrid';

export type RoundRobinVariant =
  | 'random_partner'
  | 'choose_partner'
  | 'choose_partner_blacklist';

export type DeadlockFallbackPolicy =
  | 'block_and_ask'
  | 'relax_oldest_season'
  | 'allow_open_pair';

export type DrawPairingMode = 'mixed_random' | 'open_random' | 'balanced_tier';

export interface DrawRules {
  rr_variant: RoundRobinVariant;
  team_formation_mode: TeamFormationMode;
  enforce_blacklist: boolean;
  blacklist_series_key: string | null;
  blacklist_top_n: number;
  blacklist_scope: 'permanent' | 'last_n_seasons';
  blacklist_last_n_seasons: number | null;
  deadlock_fallback_policy: DeadlockFallbackPolicy;
}

export const DEFAULT_DRAW_RULES: DrawRules = {
  rr_variant: 'random_partner',
  team_formation_mode: 'random_draw',
  enforce_blacklist: false,
  blacklist_series_key: null,
  blacklist_top_n: 3,
  blacklist_scope: 'permanent',
  blacklist_last_n_seasons: null,
  deadlock_fallback_policy: 'block_and_ask',
};

export function parseDrawRules(
  raw: Record<string, unknown> | null | undefined,
): DrawRules {
  const r = raw ?? {};
  const mode = r.team_formation_mode;
  const rawVariant = r.rr_variant;

  const rawEnforce =
    typeof r.enforce_blacklist === 'boolean'
      ? r.enforce_blacklist
      : DEFAULT_DRAW_RULES.enforce_blacklist;

  let rr_variant: RoundRobinVariant;
  if (
    rawVariant === 'random_partner' ||
    rawVariant === 'choose_partner' ||
    rawVariant === 'choose_partner_blacklist'
  ) {
    rr_variant = rawVariant;
  } else if (mode === 'self_register') {
    rr_variant = rawEnforce ? 'choose_partner_blacklist' : 'choose_partner';
  } else {
    rr_variant = 'random_partner';
  }

  const team_formation_mode: TeamFormationMode =
    mode === 'self_register' || mode === 'random_draw' || mode === 'hybrid'
      ? mode
      : rr_variant === 'random_partner'
        ? 'random_draw'
        : 'self_register';

  const enforce_blacklist =
    rr_variant === 'choose_partner_blacklist'
      ? true
      : rr_variant === 'choose_partner'
        ? false
        : rawEnforce;

  const blacklist_series_key =
    typeof r.blacklist_series_key === 'string' && r.blacklist_series_key.trim()
      ? r.blacklist_series_key.trim().toLowerCase()
      : null;

  const blacklist_top_n =
    typeof r.blacklist_top_n === 'number' && r.blacklist_top_n >= 1
      ? Math.floor(r.blacklist_top_n)
      : DEFAULT_DRAW_RULES.blacklist_top_n;

  const blacklist_scope: 'permanent' | 'last_n_seasons' =
    r.blacklist_scope === 'last_n_seasons' ? 'last_n_seasons' : 'permanent';

  const blacklist_last_n_seasons =
    typeof r.blacklist_last_n_seasons === 'number' && r.blacklist_last_n_seasons >= 1
      ? Math.floor(r.blacklist_last_n_seasons)
      : null;

  const policy = r.deadlock_fallback_policy;
  const deadlock_fallback_policy: DeadlockFallbackPolicy =
    policy === 'block_and_ask' ||
    policy === 'relax_oldest_season' ||
    policy === 'allow_open_pair'
      ? policy
      : DEFAULT_DRAW_RULES.deadlock_fallback_policy;

  return {
    rr_variant,
    team_formation_mode,
    enforce_blacklist,
    blacklist_series_key,
    blacklist_top_n,
    blacklist_scope,
    blacklist_last_n_seasons,
    deadlock_fallback_policy,
  };
}

export interface BlacklistPairEntry {
  id?: string;
  playerAId: string;
  playerBId: string;
  playerAName?: string;
  playerBName?: string;
  seasonLabel: string;
  seasonOrder: number;
  rank: number;
  status: BlacklistPairStatus;
}

export interface BlacklistScopeConfig {
  mode: 'permanent' | 'last_n_seasons';
  currentSeasonOrder?: number;
  lastN?: number;
}

export interface SinglePairCheckResult {
  blocked: boolean;
  status: 'clear' | 'active' | 'waived' | 'expired';
  entry?: BlacklistPairEntry;
}

export interface DrawPlayer {
  id: string;
  name: string;
  gender?: 'male' | 'female' | 'other' | null;
  tier?: number | null;
}

export interface FixedPairInput {
  playerAId: string;
  playerBId: string;
  playerAName?: string;
  playerBName?: string;
}

export interface FixedPairConflict {
  pair: FixedPairInput;
  entry: BlacklistPairEntry;
}

export interface FixedPairValidationResult {
  valid: boolean;
  conflicts: FixedPairConflict[];
  waivedPairs: FixedPairConflict[];
}

export interface ConstrainedDrawInput {
  players: DrawPlayer[];
  fixedPairs?: FixedPairInput[];
  blacklist: BlacklistPairEntry[];
  mode: DrawPairingMode;
  rngSeed: string;
  scope?: BlacklistScopeConfig;
  deadlockFallbackPolicy?: DeadlockFallbackPolicy;
}

export interface ConstrainedPairResult {
  playerAId: string;
  playerAName: string;
  playerBId: string;
  playerBName: string;
  teamName: string;
  isFixed: boolean;
  wasWaived: boolean;
  wasRelaxed: boolean;
  relaxedFromSeasonLabel?: string;
}

export interface DrawFeasibilityResult {
  feasible: boolean;
  reason?: string;
  fixedPairConflicts: FixedPairConflict[];
  constrainedPlayers: Array<{
    playerId: string;
    playerName: string;
    validCandidateCount: number;
  }>;
  deadlockPlayers: Array<{
    playerId: string;
    playerName: string;
    validCandidateCount: number;
  }>;
  suggestedRelaxation?: {
    relaxSeasonOrders: number[];
    relaxSeasonLabels: string[];
  };
}

export interface ConstrainedDrawOutput {
  pairs: ConstrainedPairResult[];
  rngSeed: string;
  waivedPairIds: string[];
  relaxedSeasonOrders: number[];
  relaxedPairs: Array<{
    playerAId: string;
    playerBId: string;
    seasonLabel: string;
    seasonOrder: number;
  }>;
}

// ---------------------------------------------------------------------------
// Canonical keys & Deterministic PRNG
// ---------------------------------------------------------------------------

export function makeCanonicalPairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seedNum: number): () => number {
  let a = seedNum >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicShuffle<T>(items: readonly T[], seed: string): T[] {
  const arr = [...items];
  const rand = createMulberry32(hashSeed(seed));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------------------------------------------------------------------------
// Vietnamese text normalization (for fuzzy partner name check)
// ---------------------------------------------------------------------------

function normalizeVietnameseForMatch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Scope & Single-Pair Blacklist Helpers
// ---------------------------------------------------------------------------

function isEntryInScope(
  entry: BlacklistPairEntry,
  allEntries: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): boolean {
  if (!scope || scope.mode === 'permanent' || !scope.lastN || scope.lastN <= 0) {
    return true;
  }
  const referenceOrder =
    scope.currentSeasonOrder ??
    (allEntries.reduce((max, e) => Math.max(max, e.seasonOrder), 0) + 1);
  // Active if within lastN seasons strictly before currentSeasonOrder
  return entry.seasonOrder >= referenceOrder - scope.lastN;
}

export function checkSinglePairBlacklist(
  playerAId: string,
  playerBId: string,
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): SinglePairCheckResult {
  if (!playerAId || !playerBId || playerAId === playerBId) {
    return { blocked: false, status: 'clear' };
  }
  const key = makeCanonicalPairKey(playerAId, playerBId);
  const matches = blacklist.filter(
    (e) => makeCanonicalPairKey(e.playerAId, e.playerBId) === key,
  );
  if (matches.length === 0) {
    return { blocked: false, status: 'clear' };
  }

  // Prefer active > waived > expired
  const active = matches.find((e) => e.status === 'active');
  if (active) {
    if (!isEntryInScope(active, blacklist, scope)) {
      return { blocked: false, status: 'expired', entry: active };
    }
    return { blocked: true, status: 'active', entry: active };
  }

  const waived = matches.find((e) => e.status === 'waived');
  if (waived) {
    return { blocked: false, status: 'waived', entry: waived };
  }

  return { blocked: false, status: 'expired', entry: matches[0] };
}

export function getBlockedPartnersForPlayer(
  playerId: string,
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): Map<string, BlacklistPairEntry> {
  const result = new Map<string, BlacklistPairEntry>();
  if (!playerId) return result;

  for (const entry of blacklist) {
    if (entry.status !== 'active') continue;
    if (!isEntryInScope(entry, blacklist, scope)) continue;

    if (entry.playerAId === playerId) {
      result.set(entry.playerBId, entry);
    } else if (entry.playerBId === playerId) {
      result.set(entry.playerAId, entry);
    }
  }
  return result;
}

export function getPartnerBlacklistStatusMap(
  playerId: string,
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): Map<string, BlacklistPairEntry> {
  const result = new Map<string, BlacklistPairEntry>();
  if (!playerId) return result;

  for (const entry of blacklist) {
    if (entry.status === 'expired') continue;
    if (entry.status === 'active' && !isEntryInScope(entry, blacklist, scope)) {
      continue;
    }
    const partnerId =
      entry.playerAId === playerId
        ? entry.playerBId
        : entry.playerBId === playerId
          ? entry.playerAId
          : null;
    if (!partnerId) continue;

    const existing = result.get(partnerId);
    if (!existing || (existing.status !== 'active' && entry.status === 'active')) {
      result.set(partnerId, entry);
    }
  }
  return result;
}

export function checkFuzzyPartnerNameWarning(
  playerId: string,
  typedPartnerName: string,
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): BlacklistPairEntry | null {
  const normTyped = normalizeVietnameseForMatch(typedPartnerName);
  if (normTyped.length < 2) return null;

  const blocked = getBlockedPartnersForPlayer(playerId, blacklist, scope);
  for (const [partnerId, entry] of blocked.entries()) {
    const partnerName =
      entry.playerAId === partnerId ? entry.playerAName : entry.playerBName;
    if (!partnerName) continue;
    const normPartner = normalizeVietnameseForMatch(partnerName);
    if (!normPartner) continue;

    if (
      normTyped === normPartner ||
      normPartner.includes(normTyped) ||
      normTyped.includes(normPartner)
    ) {
      const typedTokens = normTyped.split(' ');
      const partnerTokens = normPartner.split(' ');
      const hasTokenMatch =
        normTyped === normPartner ||
        partnerTokens.some((t) => t.length >= 2 && typedTokens.includes(t)) ||
        normPartner.includes(normTyped);
      if (hasTokenMatch) {
        return entry;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Fixed Pairs Validation
// ---------------------------------------------------------------------------

export function validateFixedPairsAgainstBlacklist(
  fixedPairs: FixedPairInput[],
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
): FixedPairValidationResult {
  const conflicts: FixedPairConflict[] = [];
  const waivedPairs: FixedPairConflict[] = [];

  for (const pair of fixedPairs) {
    const res = checkSinglePairBlacklist(
      pair.playerAId,
      pair.playerBId,
      blacklist,
      scope,
    );
    if (res.blocked && res.entry) {
      conflicts.push({ pair, entry: res.entry });
    } else if (res.status === 'waived' && res.entry) {
      waivedPairs.push({ pair, entry: res.entry });
    }
  }

  return {
    valid: conflicts.length === 0,
    conflicts,
    waivedPairs,
  };
}

// ---------------------------------------------------------------------------
// MRV Backtracking Solver (Bipartite for mixed_random, General for open_random)
// ---------------------------------------------------------------------------

interface AdjacencyBuild {
  remaining: DrawPlayer[];
  adjacency: Map<string, string[]>;
  balanceError?: string;
}

function buildAdjacency(
  players: DrawPlayer[],
  fixedPairs: FixedPairInput[],
  activeBlockedKeys: Set<string>,
  mode: DrawPairingMode,
  rngSeed: string,
): AdjacencyBuild {
  const fixedIds = new Set<string>();
  for (const fp of fixedPairs) {
    fixedIds.add(fp.playerAId);
    fixedIds.add(fp.playerBId);
  }
  const remaining = players.filter((p) => !fixedIds.has(p.id));
  const adjacency = new Map<string, string[]>();

  if (remaining.length % 2 !== 0) {
    return {
      remaining,
      adjacency,
      balanceError: `Số VĐV còn lại (${remaining.length}) là số lẻ, không thể ghép đủ cặp.`,
    };
  }

  if (mode === 'mixed_random') {
    const males = remaining.filter((p) => p.gender === 'male');
    const females = remaining.filter((p) => p.gender === 'female');
    if (males.length !== females.length || males.length + females.length !== remaining.length) {
      return {
        remaining,
        adjacency,
        balanceError: `Chế độ Đôi Nam Nữ cần số Nam (${males.length}) bằng số Nữ (${females.length}).`,
      };
    }

    for (const m of males) {
      const cands = females
        .filter((f) => !activeBlockedKeys.has(makeCanonicalPairKey(m.id, f.id)))
        .map((f) => f.id);
      adjacency.set(m.id, deterministicShuffle(cands, `${rngSeed}:cand:${m.id}`));
    }
    for (const f of females) {
      const cands = males
        .filter((m) => !activeBlockedKeys.has(makeCanonicalPairKey(m.id, f.id)))
        .map((m) => m.id);
      adjacency.set(f.id, deterministicShuffle(cands, `${rngSeed}:cand:${f.id}`));
    }
    return { remaining, adjacency };
  }

  // open_random or balanced_tier
  for (const p of remaining) {
    const cands = remaining
      .filter((other) => {
        if (other.id === p.id) return false;
        if (activeBlockedKeys.has(makeCanonicalPairKey(p.id, other.id))) {
          return false;
        }
        return true;
      })
      .map((other) => other.id);
    adjacency.set(p.id, deterministicShuffle(cands, `${rngSeed}:cand:${p.id}`));
  }

  return { remaining, adjacency };
}

function solveMRVMatching(
  remainingIds: string[],
  adjacency: Map<string, string[]>,
): Array<[string, string]> | null {
  const unmatched = new Set<string>(remainingIds);
  const pairs: Array<[string, string]> = [];

  function backtrack(): boolean {
    if (unmatched.size === 0) return true;

    // MRV heuristic: choose unmatched vertex with fewest currently available candidates
    let chosenId: string | null = null;
    let chosenCands: string[] = [];
    let minDegree = Infinity;

    for (const id of unmatched) {
      const rawCands = adjacency.get(id) ?? [];
      const avail: string[] = [];
      for (const c of rawCands) {
        if (unmatched.has(c)) avail.push(c);
      }
      if (avail.length === 0) {
        // Forward-checking failure: dead end immediately
        return false;
      }
      if (avail.length < minDegree) {
        minDegree = avail.length;
        chosenId = id;
        chosenCands = avail;
        if (minDegree === 1) break;
      }
    }

    if (!chosenId) return false;

    unmatched.delete(chosenId);
    for (const partnerId of chosenCands) {
      unmatched.delete(partnerId);
      pairs.push([chosenId, partnerId]);

      // Quick forward check: ensure no remaining unmatched node drops to degree 0
      let deadEnd = false;
      for (const id of unmatched) {
        const rawCands = adjacency.get(id) ?? [];
        let hasAvail = false;
        for (const c of rawCands) {
          if (unmatched.has(c)) {
            hasAvail = true;
            break;
          }
        }
        if (!hasAvail) {
          deadEnd = true;
          break;
        }
      }

      if (!deadEnd && backtrack()) {
        return true;
      }

      pairs.pop();
      unmatched.add(partnerId);
    }
    unmatched.add(chosenId);
    return false;
  }

  return backtrack() ? pairs : null;
}

function buildActiveBlockedMap(
  blacklist: BlacklistPairEntry[],
  scope?: BlacklistScopeConfig,
  relaxedOrders?: Set<number>,
): Map<string, BlacklistPairEntry> {
  const map = new Map<string, BlacklistPairEntry>();
  for (const entry of blacklist) {
    if (entry.status !== 'active') continue;
    if (!isEntryInScope(entry, blacklist, scope)) continue;
    if (relaxedOrders && relaxedOrders.has(entry.seasonOrder)) continue;
    map.set(makeCanonicalPairKey(entry.playerAId, entry.playerBId), entry);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Pre-Draw Feasibility Check
// ---------------------------------------------------------------------------

export function checkDrawFeasibility(
  input: ConstrainedDrawInput,
): DrawFeasibilityResult {
  const fixedPairs = input.fixedPairs ?? [];
  const fixedCheck = validateFixedPairsAgainstBlacklist(
    fixedPairs,
    input.blacklist,
    input.scope,
  );

  const activeMap = buildActiveBlockedMap(input.blacklist, input.scope);
  const activeKeys = new Set(activeMap.keys());

  const { remaining, adjacency, balanceError } = buildAdjacency(
    input.players,
    fixedPairs,
    activeKeys,
    input.mode,
    input.rngSeed,
  );

  const constrainedPlayers = remaining
    .map((p) => ({
      playerId: p.id,
      playerName: p.name,
      validCandidateCount: (adjacency.get(p.id) ?? []).length,
    }))
    .sort((a, b) => a.validCandidateCount - b.validCandidateCount);

  if (balanceError) {
    return {
      feasible: false,
      reason: balanceError,
      fixedPairConflicts: fixedCheck.conflicts,
      constrainedPlayers,
      deadlockPlayers: constrainedPlayers.filter((p) => p.validCandidateCount === 0),
    };
  }

  if (!fixedCheck.valid) {
    return {
      feasible: false,
      reason: 'Có cặp cố định vi phạm Blacklist chưa được miễn trừ.',
      fixedPairConflicts: fixedCheck.conflicts,
      constrainedPlayers,
      deadlockPlayers: [],
    };
  }

  const remainingIds = deterministicShuffle(
    remaining.map((p) => p.id),
    `${input.rngSeed}:order`,
  );
  const matching = solveMRVMatching(remainingIds, adjacency);

  if (matching) {
    return {
      feasible: true,
      fixedPairConflicts: [],
      constrainedPlayers,
      deadlockPlayers: [],
    };
  }

  // Deadlock detected: identify zero-degree or lowest-degree bottleneck players
  const zeroDegree = constrainedPlayers.filter((p) => p.validCandidateCount === 0);
  const deadlockPlayers =
    zeroDegree.length > 0
      ? zeroDegree
      : constrainedPlayers.filter(
          (p) =>
            p.validCandidateCount <=
            Math.max(1, constrainedPlayers[0]?.validCandidateCount ?? 1),
        );

  // Suggest relaxing oldest seasons one by one until feasible
  const distinctSeasons = Array.from(
    new Map(
      Array.from(activeMap.values()).map((e) => [e.seasonOrder, e.seasonLabel]),
    ).entries(),
  ).sort((a, b) => a[0] - b[0]);

  const relaxOrders = new Set<number>();
  const relaxLabels: string[] = [];
  let suggestedRelaxation:
    | { relaxSeasonOrders: number[]; relaxSeasonLabels: string[] }
    | undefined;

  for (const [order, label] of distinctSeasons) {
    relaxOrders.add(order);
    relaxLabels.push(label);
    const relaxedMap = buildActiveBlockedMap(
      input.blacklist,
      input.scope,
      relaxOrders,
    );
    const { adjacency: relaxedAdj } = buildAdjacency(
      input.players,
      fixedPairs,
      new Set(relaxedMap.keys()),
      input.mode,
      input.rngSeed,
    );
    if (solveMRVMatching(remainingIds, relaxedAdj)) {
      suggestedRelaxation = {
        relaxSeasonOrders: Array.from(relaxOrders),
        relaxSeasonLabels: [...relaxLabels],
      };
      break;
    }
  }

  return {
    feasible: false,
    reason:
      'Không tồn tại cách ghép cặp hợp lệ thỏa mãn toàn bộ Blacklist hiện tại (Deadlock).',
    fixedPairConflicts: [],
    constrainedPlayers,
    deadlockPlayers,
    suggestedRelaxation,
  };
}

// ---------------------------------------------------------------------------
// Main: runConstrainedPartnerDraw
// ---------------------------------------------------------------------------

export function runConstrainedPartnerDraw(
  input: ConstrainedDrawInput,
): ConstrainedDrawOutput {
  const fixedPairs = input.fixedPairs ?? [];
  const policy = input.deadlockFallbackPolicy ?? 'block_and_ask';
  const playerMap = new Map(input.players.map((p) => [p.id, p]));

  const fixedCheck = validateFixedPairsAgainstBlacklist(
    fixedPairs,
    input.blacklist,
    input.scope,
  );
  if (!fixedCheck.valid) {
    const first = fixedCheck.conflicts[0];
    throw new Error(
      `FIXED_PAIR_BLACKLISTED:${first.entry.seasonLabel}:${first.entry.rank}`,
    );
  }

  const waivedPairIds: string[] = [];
  const waivedFixedKeySet = new Set<string>();
  for (const wp of fixedCheck.waivedPairs) {
    if (wp.entry.id) waivedPairIds.push(wp.entry.id);
    waivedFixedKeySet.add(
      makeCanonicalPairKey(wp.pair.playerAId, wp.pair.playerBId),
    );
  }

  const activeFullMap = buildActiveBlockedMap(input.blacklist, input.scope);
  const fullWaivedMap = new Map<string, BlacklistPairEntry>();
  for (const e of input.blacklist) {
    if (e.status === 'waived') {
      fullWaivedMap.set(makeCanonicalPairKey(e.playerAId, e.playerBId), e);
    }
  }

  const fixedIds = new Set<string>();
  for (const fp of fixedPairs) {
    fixedIds.add(fp.playerAId);
    fixedIds.add(fp.playerBId);
  }
  const remaining = input.players.filter((p) => !fixedIds.has(p.id));
  const remainingIds = deterministicShuffle(
    remaining.map((p) => p.id),
    `${input.rngSeed}:order`,
  );

  let relaxedSeasonOrders: number[] = [];
  let matchedRaw: Array<[string, string]> | null = null;

  const trySolve = (
    relaxedOrders: Set<number>,
    mode: DrawPairingMode,
  ): Array<[string, string]> | null => {
    const map = buildActiveBlockedMap(input.blacklist, input.scope, relaxedOrders);
    const built = buildAdjacency(
      input.players,
      fixedPairs,
      new Set(map.keys()),
      mode,
      input.rngSeed,
    );
    if (built.balanceError) return null;
    return solveMRVMatching(remainingIds, built.adjacency);
  };

  // Attempt 1: strict
  matchedRaw = trySolve(new Set(), input.mode);

  // Attempt 2: fallback policy
  if (!matchedRaw && policy === 'relax_oldest_season') {
    const distinctOrders = Array.from(
      new Set(Array.from(activeFullMap.values()).map((e) => e.seasonOrder)),
    ).sort((a, b) => a - b);

    const relaxSet = new Set<number>();
    for (const order of distinctOrders) {
      relaxSet.add(order);
      const attempt = trySolve(relaxSet, input.mode);
      if (attempt) {
        matchedRaw = attempt;
        relaxedSeasonOrders = Array.from(relaxSet);
        break;
      }
    }
  } else if (!matchedRaw && policy === 'allow_open_pair') {
    matchedRaw = trySolve(new Set(), 'open_random');
    if (!matchedRaw) {
      const distinctOrders = Array.from(
        new Set(Array.from(activeFullMap.values()).map((e) => e.seasonOrder)),
      ).sort((a, b) => a - b);
      const relaxSet = new Set<number>();
      for (const order of distinctOrders) {
        relaxSet.add(order);
        const attempt = trySolve(relaxSet, 'open_random');
        if (attempt) {
          matchedRaw = attempt;
          relaxedSeasonOrders = Array.from(relaxSet);
          break;
        }
      }
    }
  }

  if (!matchedRaw) {
    throw new Error('DRAW_DEADLOCK');
  }

  const pairs: ConstrainedPairResult[] = [];
  const relaxedPairs: ConstrainedDrawOutput['relaxedPairs'] = [];

  for (const fp of fixedPairs) {
    const pA = playerMap.get(fp.playerAId);
    const pB = playerMap.get(fp.playerBId);
    const aName = fp.playerAName ?? pA?.name ?? 'VĐV 1';
    const bName = fp.playerBName ?? pB?.name ?? 'VĐV 2';
    const key = makeCanonicalPairKey(fp.playerAId, fp.playerBId);
    pairs.push({
      playerAId: fp.playerAId,
      playerAName: aName,
      playerBId: fp.playerBId,
      playerBName: bName,
      teamName: `${aName}–${bName}`,
      isFixed: true,
      wasWaived: waivedFixedKeySet.has(key),
      wasRelaxed: false,
    });
  }

  for (const [id1, id2] of matchedRaw) {
    const p1 = playerMap.get(id1);
    const p2 = playerMap.get(id2);
    // Keep male first in mixed_random display for clean readability
    const swap =
      input.mode === 'mixed_random' &&
      p1?.gender === 'female' &&
      p2?.gender === 'male';
    const aId = swap ? id2 : id1;
    const bId = swap ? id1 : id2;
    const aName = (swap ? p2?.name : p1?.name) ?? 'VĐV 1';
    const bName = (swap ? p1?.name : p2?.name) ?? 'VĐV 2';

    const key = makeCanonicalPairKey(aId, bId);
    const relaxedEntry = activeFullMap.get(key);
    const waivedEntry = fullWaivedMap.get(key);
    if (waivedEntry?.id && !waivedPairIds.includes(waivedEntry.id)) {
      waivedPairIds.push(waivedEntry.id);
    }
    if (relaxedEntry) {
      relaxedPairs.push({
        playerAId: aId,
        playerBId: bId,
        seasonLabel: relaxedEntry.seasonLabel,
        seasonOrder: relaxedEntry.seasonOrder,
      });
    }

    pairs.push({
      playerAId: aId,
      playerAName: aName,
      playerBId: bId,
      playerBName: bName,
      teamName: `${aName}–${bName}`,
      isFixed: false,
      wasWaived: Boolean(waivedEntry),
      wasRelaxed: Boolean(relaxedEntry),
      relaxedFromSeasonLabel: relaxedEntry?.seasonLabel,
    });
  }

  return {
    pairs,
    rngSeed: input.rngSeed,
    waivedPairIds,
    relaxedSeasonOrders,
    relaxedPairs,
  };
}

// ---------------------------------------------------------------------------
// Partner Picker Eligibility Evaluator (Gender + Taken + Blacklist + Solo)
// ---------------------------------------------------------------------------

export type PartnerCategoryType =
  | 'mixed_doubles'
  | 'mens_doubles'
  | 'womens_doubles'
  | 'open_doubles'
  | string;

export type PartnerEligibilityStatus =
  | 'hidden_gender_mismatch'
  | 'blocked_already_paired'
  | 'blocked_blacklist'
  | 'eligible_solo_looking'
  | 'eligible'
  | 'needs_gender_verify';

export interface PartnerEligibilityContext {
  categoryType: PartnerCategoryType;
  enforceBlacklist: boolean;
  blacklist: BlacklistPairEntry[];
  scope?: BlacklistScopeConfig;
  takenPartnerMap?: Map<string, { regId?: string; pairedWithName: string }>;
  soloLookingSet?: Set<string>;
}

export interface PartnerEligibilityResult {
  status: PartnerEligibilityStatus;
  priority: number;
  pairedWithName?: string;
  blacklistEntry?: BlacklistPairEntry;
  wasWaived?: boolean;
}

export function getRequiredPartnerGender(
  categoryType: PartnerCategoryType,
  selfGender?: 'male' | 'female' | 'other' | null,
): 'male' | 'female' | null {
  if (categoryType === 'mens_doubles') return 'male';
  if (categoryType === 'womens_doubles') return 'female';
  if (categoryType === 'mixed_doubles') {
    if (selfGender === 'male') return 'female';
    if (selfGender === 'female') return 'male';
  }
  return null;
}

export function evaluatePartnerEligibility(
  selfPlayer: { id?: string | null; gender?: 'male' | 'female' | 'other' | null },
  candidate: { id: string; gender?: 'male' | 'female' | 'other' | null },
  context: PartnerEligibilityContext,
): PartnerEligibilityResult {
  const requiredGender = getRequiredPartnerGender(
    context.categoryType,
    selfPlayer.gender,
  );

  // 1. Gender check: hide definite mismatch; flag missing gender on candidate
  if (requiredGender) {
    if (candidate.gender === 'male' || candidate.gender === 'female') {
      if (candidate.gender !== requiredGender) {
        return { status: 'hidden_gender_mismatch', priority: 99 };
      }
    } else {
      return { status: 'needs_gender_verify', priority: 4 };
    }
  }

  // 2. Already paired in active registration
  const taken = context.takenPartnerMap?.get(candidate.id);
  if (taken) {
    return {
      status: 'blocked_already_paired',
      priority: 3,
      pairedWithName: taken.pairedWithName,
    };
  }

  // 3. Blacklist Top 3 (only when enforceBlacklist is active and selfPlayer.id is known)
  let wasWaived = false;
  if (context.enforceBlacklist && selfPlayer.id) {
    const check = checkSinglePairBlacklist(
      selfPlayer.id,
      candidate.id,
      context.blacklist,
      context.scope,
    );
    if (check.blocked && check.entry) {
      return {
        status: 'blocked_blacklist',
        priority: 2,
        blacklistEntry: check.entry,
      };
    }
    if (check.status === 'waived') {
      wasWaived = true;
    }
  }

  // 4. Solo looking (top priority)
  if (context.soloLookingSet?.has(candidate.id)) {
    return {
      status: 'eligible_solo_looking',
      priority: 0,
      wasWaived,
    };
  }

  // 5. Eligible
  return {
    status: 'eligible',
    priority: 1,
    wasWaived,
  };
}
