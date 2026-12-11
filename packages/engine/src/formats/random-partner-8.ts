// ============================================================================
// PickGo Random Partner – 8 Players (`random_partner_8`) Rotating Doubles Engine
// ============================================================================
// Fixed 7-round × 2-court (14 matches) tournament structure where each of the
// 8 athletes (`A..H`) plays 7 matches, partnering once with every other player.
// Scores and standings are tracked individually per athlete.
// ============================================================================

export const RANDOM_PARTNER_8_SLOTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export type RandomPartner8SlotCode = (typeof RANDOM_PARTNER_8_SLOTS)[number];

export interface RandomPartner8FormatCheckInput {
  format?: string | null;
  format_type?: string | null;
  rotation_config?: unknown;
}

/**
 * Strict format guard: returns `true` ONLY for `random_partner_8` events.
 * Always returns `false` for `round_robin`, `knockout`, `round_robin_knockout`,
 * 4-player `team_battle`, `club_vs_club_battle`, `mlb_mlp`, etc.
 */
export function isRandomPartner8Format(
  event?: RandomPartner8FormatCheckInput | null,
): boolean {
  if (!event) return false;
  const fmt = (event.format_type ?? event.format ?? '').toLowerCase().trim();
  return fmt === 'random_partner_8';
}

export interface RandomPartner8MatrixSlot {
  round: number; // 1..7
  matchIndex: 0 | 1;
  courtNumber: 1 | 2;
  courtLabel: 'Sân 1' | 'Sân 2';
  teamA: readonly [RandomPartner8SlotCode, RandomPartner8SlotCode];
  teamB: readonly [RandomPartner8SlotCode, RandomPartner8SlotCode];
}

export const RANDOM_PARTNER_8_MATRIX: readonly RandomPartner8MatrixSlot[] = [
  // Round 1
  { round: 1, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['A', 'H'], teamB: ['B', 'G'] },
  { round: 1, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['C', 'F'], teamB: ['D', 'E'] },
  // Round 2
  { round: 2, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['B', 'H'], teamB: ['A', 'C'] },
  { round: 2, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['D', 'G'], teamB: ['E', 'F'] },
  // Round 3
  { round: 3, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['C', 'H'], teamB: ['F', 'G'] },
  { round: 3, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['B', 'D'], teamB: ['A', 'E'] },
  // Round 4
  { round: 4, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['D', 'H'], teamB: ['B', 'F'] },
  { round: 4, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['C', 'E'], teamB: ['A', 'G'] },
  // Round 5
  { round: 5, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['E', 'H'], teamB: ['D', 'F'] },
  { round: 5, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['C', 'G'], teamB: ['A', 'B'] },
  // Round 6
  { round: 6, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['F', 'H'], teamB: ['A', 'D'] },
  { round: 6, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['E', 'G'], teamB: ['B', 'C'] },
  // Round 7
  { round: 7, matchIndex: 0, courtNumber: 1, courtLabel: 'Sân 1', teamA: ['G', 'H'], teamB: ['C', 'D'] },
  { round: 7, matchIndex: 1, courtNumber: 2, courtLabel: 'Sân 2', teamA: ['A', 'F'], teamB: ['B', 'E'] },
] as const;

export interface RandomPartner8SlotPlayer {
  player_id: string;
  display_name: string;
  gender?: 'male' | 'female' | 'other' | null;
}

export type RandomPartner8SlotsMap = Record<
  RandomPartner8SlotCode,
  RandomPartner8SlotPlayer | null
>;

export interface RandomPartner8ReplacementRecord {
  slot_code: RandomPartner8SlotCode;
  old_player_id: string;
  old_display_name: string;
  new_player_id: string;
  new_display_name: string;
  reason: string;
  replaced_at: string;
}

export interface RandomPartner8RotationConfig {
  player_count: 8;
  court_count: 2;
  total_rounds: 7;
  slots: RandomPartner8SlotsMap;
  assignment_mode: 'random_draw' | 'manual' | null;
  rng_seed: string | null;
  tiebreak_note: string;
  replaced_players: RandomPartner8ReplacementRecord[];
}

export function createEmptyRandomPartner8Slots(): RandomPartner8SlotsMap {
  return {
    A: null,
    B: null,
    C: null,
    D: null,
    E: null,
    F: null,
    G: null,
    H: null,
  };
}

export function parseRandomPartner8RotationConfig(
  raw: unknown,
): RandomPartner8RotationConfig {
  const slots = createEmptyRandomPartner8Slots();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      player_count: 8,
      court_count: 2,
      total_rounds: 7,
      slots,
      assignment_mode: null,
      rng_seed: null,
      tiebreak_note: 'Đối đầu trực tiếp / Bốc thăm',
      replaced_players: [],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawSlots =
    obj.slots && typeof obj.slots === 'object' && !Array.isArray(obj.slots)
      ? (obj.slots as Record<string, unknown>)
      : {};

  for (const code of RANDOM_PARTNER_8_SLOTS) {
    const val = rawSlots[code];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const rec = val as Record<string, unknown>;
      const pid = typeof rec.player_id === 'string' ? rec.player_id.trim() : '';
      const name = typeof rec.display_name === 'string' ? rec.display_name.trim() : '';
      if (pid && name) {
        const g = rec.gender;
        slots[code] = {
          player_id: pid,
          display_name: name,
          gender: g === 'male' || g === 'female' || g === 'other' ? g : null,
        };
      }
    }
  }

  const rawReplaced = Array.isArray(obj.replaced_players) ? obj.replaced_players : [];
  const replaced: RandomPartner8ReplacementRecord[] = [];
  for (const item of rawReplaced) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const sc = r.slot_code as RandomPartner8SlotCode;
    if (!RANDOM_PARTNER_8_SLOTS.includes(sc)) continue;
    if (typeof r.old_player_id === 'string' && typeof r.new_player_id === 'string') {
      replaced.push({
        slot_code: sc,
        old_player_id: r.old_player_id,
        old_display_name:
          typeof r.old_display_name === 'string' ? r.old_display_name : 'VĐV cũ',
        new_player_id: r.new_player_id,
        new_display_name:
          typeof r.new_display_name === 'string' ? r.new_display_name : 'VĐV mới',
        reason: typeof r.reason === 'string' ? r.reason : '',
        replaced_at: typeof r.replaced_at === 'string' ? r.replaced_at : '',
      });
    }
  }

  return {
    player_count: 8,
    court_count: 2,
    total_rounds: 7,
    slots,
    assignment_mode:
      obj.assignment_mode === 'random_draw' || obj.assignment_mode === 'manual'
        ? obj.assignment_mode
        : null,
    rng_seed: typeof obj.rng_seed === 'string' && obj.rng_seed.trim() ? obj.rng_seed : null,
    tiebreak_note:
      typeof obj.tiebreak_note === 'string' && obj.tiebreak_note.trim()
        ? obj.tiebreak_note
        : 'Đối đầu trực tiếp / Bốc thăm',
    replaced_players: replaced,
  };
}

function hashSeedFnv1a(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seedInt: number): () => number {
  let a = seedInt >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Fisher-Yates shuffle driven by a string RNG seed for Random Partner 8.
 */
export function shuffleRandomPartner8Players<T>(
  items: readonly T[],
  rngSeed: string,
): T[] {
  const arr = [...items];
  const rand = createMulberry32(hashSeedFnv1a(rngSeed || 'pickgo-rp8'));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function assignRandomPartner8Slots(
  players: readonly RandomPartner8SlotPlayer[],
  rngSeed: string,
): { slots: RandomPartner8SlotsMap; rngSeed: string } {
  const uniqueIds = new Set(players.map((p) => p.player_id).filter(Boolean));
  if (players.length !== 8 || uniqueIds.size !== 8) {
    throw new Error('EXACTLY_8_UNIQUE_PLAYERS_REQUIRED');
  }
  const cleanSeed = rngSeed.trim() || 'rp8-seed';
  const shuffled = shuffleRandomPartner8Players(players, cleanSeed);
  const slots = createEmptyRandomPartner8Slots();
  RANDOM_PARTNER_8_SLOTS.forEach((code, idx) => {
    slots[code] = shuffled[idx]!;
  });
  return { slots, rngSeed: cleanSeed };
}

export interface RandomPartner8GeneratedMatch {
  round: number;
  matchIndex: 0 | 1;
  courtNumber: 1 | 2;
  courtLabel: 'Sân 1' | 'Sân 2';
  teamASlotLabels: [RandomPartner8SlotCode, RandomPartner8SlotCode];
  teamBSlotLabels: [RandomPartner8SlotCode, RandomPartner8SlotCode];
  teamAPlayerIds: [string, string];
  teamBPlayerIds: [string, string];
  teamALabel: string;
  teamBLabel: string;
  rngSeed: string | null;
}

/**
 * Generates the exact 14 rotating-doubles matches across 7 rounds × 2 courts
 * from a populated `A..H` slots map.
 */
export function generateRandomPartner8Schedule(
  slotsMap: Partial<RandomPartner8SlotsMap>,
  rngSeed: string | null = null,
): RandomPartner8GeneratedMatch[] {
  const seenIds = new Set<string>();
  for (const code of RANDOM_PARTNER_8_SLOTS) {
    const p = slotsMap[code];
    if (!p || !p.player_id || !p.display_name) {
      throw new Error(`MISSING_SLOT_${code}`);
    }
    if (seenIds.has(p.player_id)) {
      throw new Error(`DUPLICATE_PLAYER_IN_SLOTS_${p.player_id}`);
    }
    seenIds.add(p.player_id);
  }

  return RANDOM_PARTNER_8_MATRIX.map((entry) => {
    const [a1Code, a2Code] = entry.teamA;
    const [b1Code, b2Code] = entry.teamB;
    const a1 = slotsMap[a1Code]!;
    const a2 = slotsMap[a2Code]!;
    const b1 = slotsMap[b1Code]!;
    const b2 = slotsMap[b2Code]!;

    return {
      round: entry.round,
      matchIndex: entry.matchIndex,
      courtNumber: entry.courtNumber,
      courtLabel: entry.courtLabel,
      teamASlotLabels: [a1Code, a2Code],
      teamBSlotLabels: [b1Code, b2Code],
      teamAPlayerIds: [a1.player_id, a2.player_id],
      teamBPlayerIds: [b1.player_id, b2.player_id],
      teamALabel: `[${a1Code}] ${a1.display_name} + [${a2Code}] ${a2.display_name}`,
      teamBLabel: `[${b1Code}] ${b1.display_name} + [${b2Code}] ${b2.display_name}`,
      rngSeed,
    };
  });
}

export interface RandomPartner8PlayerStandingInput {
  player_id: string;
  display_name: string;
  slot_code?: RandomPartner8SlotCode | null;
  is_replaced?: boolean;
}

export interface RandomPartner8MatchScoreInput {
  id?: string;
  status: string;
  is_confirmed?: boolean | null;
  scar_value?: number | null;
  team_a_player_ids?: readonly string[] | null;
  team_b_player_ids?: readonly string[] | null;
  score_a?: number | null;
  score_b?: number | null;
  scores?: ReadonlyArray<{
    game_number?: number;
    team1_score: number;
    team2_score: number;
  }> | null;
}

export interface RandomPartner8StandingRow {
  rank: number;
  player_id: string;
  display_name: string;
  slot_code: RandomPartner8SlotCode | null;
  is_replaced: boolean;
  played: number;
  wins: number;
  losses: number;
  totalScars: number;
  points_for: number;
  points_against: number;
  point_difference: number;
  needsPlayoffOrDraw: boolean;
  tieBreakNote: string | null;
}

const CONFIRMED_MATCH_STATUSES = new Set(['confirmed', 'completed', 'walkover']);

function resolveMatchTotals(m: RandomPartner8MatchScoreInput): {
  valid: boolean;
  pointsA: number;
  pointsB: number;
  winnerSide: 'a' | 'b' | null;
} {
  if (Array.isArray(m.scores) && m.scores.length > 0) {
    let pointsA = 0;
    let pointsB = 0;
    let setsA = 0;
    let setsB = 0;
    for (const s of m.scores) {
      const sA = Math.max(0, Number(s.team1_score ?? 0));
      const sB = Math.max(0, Number(s.team2_score ?? 0));
      pointsA += sA;
      pointsB += sB;
      if (sA > sB) setsA++;
      else if (sB > sA) setsB++;
    }
    const winnerSide =
      setsA > setsB
        ? 'a'
        : setsB > setsA
          ? 'b'
          : pointsA > pointsB
            ? 'a'
            : pointsB > pointsA
              ? 'b'
              : null;
    return { valid: winnerSide !== null, pointsA, pointsB, winnerSide };
  }

  if (typeof m.score_a === 'number' && typeof m.score_b === 'number') {
    const pointsA = Math.max(0, m.score_a);
    const pointsB = Math.max(0, m.score_b);
    const winnerSide = pointsA > pointsB ? 'a' : pointsB > pointsA ? 'b' : null;
    return { valid: winnerSide !== null, pointsA, pointsB, winnerSide };
  }

  return { valid: false, pointsA: 0, pointsB: 0, winnerSide: null };
}

/**
 * Calculates individual leaderboard for Random Partner 8 Players.
 * Order:
 *  1. Wins (DESC)
 *  2. Point difference = points_for - points_against (DESC)
 *  3. Points scored = points_for (DESC)
 * Exact 3-metric ties with played > 0 flag `needsPlayoffOrDraw = true`.
 */
export function calculateRandomPartner8Standings(
  players: readonly RandomPartner8PlayerStandingInput[],
  matches: readonly RandomPartner8MatchScoreInput[],
  customTieBreakNote = 'Đối đầu trực tiếp / Bốc thăm BTC quyết định',
): RandomPartner8StandingRow[] {
  const map = new Map<string, RandomPartner8StandingRow>();

  for (const p of players) {
    if (!p.player_id) continue;
    map.set(p.player_id, {
      rank: 0,
      player_id: p.player_id,
      display_name: p.display_name,
      slot_code: p.slot_code ?? null,
      is_replaced: Boolean(p.is_replaced),
      played: 0,
      wins: 0,
      losses: 0,
      totalScars: 0,
      points_for: 0,
      points_against: 0,
      point_difference: 0,
      needsPlayoffOrDraw: false,
      tieBreakNote: null,
    });
  }

  for (const m of matches) {
    if (!CONFIRMED_MATCH_STATUSES.has(m.status)) continue;
    if (m.status === 'completed' && m.is_confirmed === false) continue;

    const { valid, pointsA, pointsB, winnerSide } = resolveMatchTotals(m);
    if (!valid || !winnerSide) continue;
    const matchScarValue = Math.max(1, Math.round(Number(m.scar_value ?? 1) || 1));

    const sideA = (m.team_a_player_ids ?? []).filter(Boolean);
    const sideB = (m.team_b_player_ids ?? []).filter(Boolean);

    for (const pid of sideA) {
      let row = map.get(pid);
      if (!row) {
        row = {
          rank: 0,
          player_id: pid,
          display_name: 'VĐV',
          slot_code: null,
          is_replaced: false,
          played: 0,
          wins: 0,
          losses: 0,
          totalScars: 0,
          points_for: 0,
          points_against: 0,
          point_difference: 0,
          needsPlayoffOrDraw: false,
          tieBreakNote: null,
        };
        map.set(pid, row);
      }
      row.played += 1;
      if (winnerSide === 'a') {
        row.wins += 1;
      } else {
        row.losses += 1;
        row.totalScars += matchScarValue;
      }
      row.points_for += pointsA;
      row.points_against += pointsB;
      row.point_difference = row.points_for - row.points_against;
    }

    for (const pid of sideB) {
      let row = map.get(pid);
      if (!row) {
        row = {
          rank: 0,
          player_id: pid,
          display_name: 'VĐV',
          slot_code: null,
          is_replaced: false,
          played: 0,
          wins: 0,
          losses: 0,
          totalScars: 0,
          points_for: 0,
          points_against: 0,
          point_difference: 0,
          needsPlayoffOrDraw: false,
          tieBreakNote: null,
        };
        map.set(pid, row);
      }
      row.played += 1;
      if (winnerSide === 'b') {
        row.wins += 1;
      } else {
        row.losses += 1;
        row.totalScars += matchScarValue;
      }
      row.points_for += pointsB;
      row.points_against += pointsA;
      row.point_difference = row.points_for - row.points_against;
    }
  }

  const rows = Array.from(map.values()).sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.point_difference !== a.point_difference) {
      return b.point_difference - a.point_difference;
    }
    if (b.points_for !== a.points_for) return b.points_for - a.points_for;
    if (a.slot_code && b.slot_code && a.slot_code !== b.slot_code) {
      return a.slot_code.localeCompare(b.slot_code);
    }
    return a.display_name.localeCompare(b.display_name, 'vi');
  });

  // Group identical 3-metric ties when played > 0 and assign shared ranks if tied
  const tieCounts = new Map<string, number>();
  for (const r of rows) {
    if (r.played <= 0) continue;
    const key = `${r.wins}|${r.point_difference}|${r.points_for}`;
    tieCounts.set(key, (tieCounts.get(key) ?? 0) + 1);
  }

  rows.forEach((r, idx) => {
    if (r.played > 0) {
      const key = `${r.wins}|${r.point_difference}|${r.points_for}`;
      if ((tieCounts.get(key) ?? 0) > 1) {
        r.needsPlayoffOrDraw = true;
        r.tieBreakNote = customTieBreakNote;
      }
    }
    if (idx === 0) {
      r.rank = 1;
    } else {
      const prev = rows[idx - 1]!;
      const sameMetrics =
        r.played > 0 &&
        prev.played > 0 &&
        r.wins === prev.wins &&
        r.point_difference === prev.point_difference &&
        r.points_for === prev.points_for;
      r.rank = sameMetrics ? prev.rank : idx + 1;
    }
  });

  return rows;
}
