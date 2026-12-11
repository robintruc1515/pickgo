// ============================================================================
// PickGo Flexible 6–10 Player Rotating Partner Engine (random_partner_rotation)
// ============================================================================
// Guarantees 0% repeated partner pairs, balanced court play, and fair BYE
// distribution for 6, 7, 8, 9, and 10 athletes (plus 5-round short cycle for 10).
// ============================================================================

import { deterministicShuffle } from '../draw/blacklist-pair-draw.js';
import {
  DEFAULT_ROTATING_TIEBREAK_NOTE,
  normalizeRotatingRankingMode,
  type RotatingRankingMode,
} from '../ranking/rotating-partner-standings.js';

export const ROTATION_SLOT_CODES = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
] as const;

export type RotationSlotCode = (typeof ROTATION_SLOT_CODES)[number];
export type SupportedRotationPlayerCount = 6 | 7 | 8 | 9 | 10;

export interface RotatingPartnerPlayerInput {
  id: string;
  name: string;
}

export interface RotatingPartnerMatch {
  round: number;
  matchNumber: number;
  courtNumber: 1 | 2;
  courtLabel: 'Sân 1' | 'Sân 2';
  teamASlots: [RotationSlotCode, RotationSlotCode];
  teamBSlots: [RotationSlotCode, RotationSlotCode];
  teamAPlayerIds: [string, string];
  teamBPlayerIds: [string, string];
  teamANames: [string, string];
  teamBNames: [string, string];
}

export interface RotatingPartnerRoundBye {
  round: number;
  slotCodes: RotationSlotCode[];
  playerIds: string[];
  playerNames: string[];
}

export interface ScarRotationSlotPlayer {
  player_id: string;
  display_name: string;
}

export interface ScarRotationByeEntry {
  slot_code: RotationSlotCode;
  player_id: string;
  display_name: string;
}

export interface ScarRotationReplacementRecord {
  slot_code: RotationSlotCode;
  old_player_id: string;
  old_display_name: string;
  new_player_id: string;
  new_display_name: string;
  reason: string;
  replaced_at: string;
}

export interface ScarRotationConfig {
  player_count: SupportedRotationPlayerCount;
  court_count: 1 | 2;
  total_rounds: number;
  short_cycle_for_10: boolean;
  court_names: [string, string];
  individual_ranking_mode: RotatingRankingMode;
  custom_tiebreak_note: string;
  generated_at: string | null;
  slots: Record<string, ScarRotationSlotPlayer>;
  round_byes: Record<string, ScarRotationByeEntry[]>;
  replaced_players: ScarRotationReplacementRecord[];
  assignment_mode: 'random_draw' | 'manual' | null;
  rng_seed: string | null;
}

export interface RotatingPartnerScheduleResult {
  playerCount: SupportedRotationPlayerCount;
  courtCount: 1 | 2;
  totalRounds: number;
  shortCycleFor10: boolean;
  rngSeed: string | null;
  slots: Record<string, RotatingPartnerPlayerInput>;
  matches: RotatingPartnerMatch[];
  roundByes: RotatingPartnerRoundBye[];
}

export interface ScarRotationPreviewMeta {
  valid: boolean;
  playerCount: number;
  courtCount: 1 | 2;
  totalRounds: number;
  totalMatches: number;
  matchesPerPlayer: number;
  byesPerPlayer: number;
  summaryText: string;
}

interface RawRoundTemplate {
  round: number;
  matches: Array<{
    courtNumber: 1 | 2;
    teamA: [number, number];
    teamB: [number, number];
  }>;
  byeIndices: number[];
}

const MATRIX_6_ROUNDS: readonly RawRoundTemplate[] = [
  { round: 1, matches: [{ courtNumber: 1, teamA: [0, 2], teamB: [1, 3] }], byeIndices: [4, 5] }, // E, F
  { round: 2, matches: [{ courtNumber: 1, teamA: [0, 4], teamB: [1, 5] }], byeIndices: [2, 3] }, // C, D
  { round: 3, matches: [{ courtNumber: 1, teamA: [2, 4], teamB: [3, 5] }], byeIndices: [0, 1] }, // A, B
  { round: 4, matches: [{ courtNumber: 1, teamA: [0, 1], teamB: [3, 4] }], byeIndices: [2, 5] }, // C, F
  { round: 5, matches: [{ courtNumber: 1, teamA: [0, 5], teamB: [2, 3] }], byeIndices: [1, 4] }, // B, E
  { round: 6, matches: [{ courtNumber: 1, teamA: [1, 2], teamB: [4, 5] }], byeIndices: [0, 3] }, // A, D
];

const MATRIX_7_K_ORDER: readonly number[] = [0, 3, 6, 2, 5, 1, 4];

const MATRIX_8_ROUNDS: readonly RawRoundTemplate[] = [
  {
    round: 1,
    matches: [
      { courtNumber: 1, teamA: [0, 7], teamB: [1, 6] },
      { courtNumber: 2, teamA: [2, 5], teamB: [3, 4] },
    ],
    byeIndices: [],
  },
  {
    round: 2,
    matches: [
      { courtNumber: 1, teamA: [1, 7], teamB: [0, 2] },
      { courtNumber: 2, teamA: [3, 6], teamB: [4, 5] },
    ],
    byeIndices: [],
  },
  {
    round: 3,
    matches: [
      { courtNumber: 1, teamA: [2, 7], teamB: [5, 6] },
      { courtNumber: 2, teamA: [1, 3], teamB: [0, 4] },
    ],
    byeIndices: [],
  },
  {
    round: 4,
    matches: [
      { courtNumber: 1, teamA: [3, 7], teamB: [1, 5] },
      { courtNumber: 2, teamA: [2, 4], teamB: [0, 6] },
    ],
    byeIndices: [],
  },
  {
    round: 5,
    matches: [
      { courtNumber: 1, teamA: [4, 7], teamB: [3, 5] },
      { courtNumber: 2, teamA: [2, 6], teamB: [0, 1] },
    ],
    byeIndices: [],
  },
  {
    round: 6,
    matches: [
      { courtNumber: 1, teamA: [5, 7], teamB: [0, 3] },
      { courtNumber: 2, teamA: [4, 6], teamB: [1, 2] },
    ],
    byeIndices: [],
  },
  {
    round: 7,
    matches: [
      { courtNumber: 1, teamA: [6, 7], teamB: [2, 3] },
      { courtNumber: 2, teamA: [0, 5], teamB: [1, 4] },
    ],
    byeIndices: [],
  },
];

function buildTemplateRounds(
  playerCount: SupportedRotationPlayerCount,
  shortCycleFor10: boolean,
): readonly RawRoundTemplate[] {
  switch (playerCount) {
    case 6:
      return MATRIX_6_ROUNDS;
    case 7:
      return MATRIX_7_K_ORDER.map((k, idx) => ({
        round: idx + 1,
        matches: [
          {
            courtNumber: 1,
            teamA: [(0 + k) % 7, (1 + k) % 7],
            teamB: [(2 + k) % 7, (4 + k) % 7],
          },
        ],
        byeIndices: [(3 + k) % 7, (5 + k) % 7, (6 + k) % 7],
      }));
    case 8:
      return MATRIX_8_ROUNDS;
    case 9:
      return Array.from({ length: 9 }, (_, r) => ({
        round: r + 1,
        matches: [
          {
            courtNumber: 1,
            teamA: [(r + 1) % 9, (r + 5) % 9],
            teamB: [(r + 7) % 9, (r + 8) % 9],
          },
          {
            courtNumber: 2,
            teamA: [(r + 2) % 9, (r + 4) % 9],
            teamB: [(r + 3) % 9, (r + 6) % 9],
          },
        ],
        byeIndices: [r],
      }));
    case 10: {
      const roundTotal = shortCycleFor10 ? 5 : 10;
      return Array.from({ length: roundTotal }, (_, r) => ({
        round: r + 1,
        matches: [
          {
            courtNumber: 1,
            teamA: [(r + 2) % 10, (r + 6) % 10],
            teamB: [(r + 1) % 10, (r + 3) % 10],
          },
          {
            courtNumber: 2,
            teamA: [(r + 4) % 10, (r + 7) % 10],
            teamB: [(r + 8) % 10, (r + 9) % 10],
          },
        ],
        byeIndices: [r, (r + 5) % 10],
      }));
    }
  }
}

export function isScarRotationPairingMode(mode?: string | null): boolean {
  const m = (mode ?? '').toLowerCase().trim();
  return m === 'random_partner_rotation' || m === 'random_partner_8';
}

export function getScarRotationSlotCodes(playerCount: number): RotationSlotCode[] {
  const clamped = Math.max(6, Math.min(10, Math.round(playerCount)));
  return ROTATION_SLOT_CODES.slice(0, clamped);
}

export function getScarRotationPreviewMeta(
  playerCount: number,
  shortCycleFor10 = false,
): ScarRotationPreviewMeta {
  switch (playerCount) {
    case 6:
      return {
        valid: true,
        playerCount: 6,
        courtCount: 1,
        totalRounds: 6,
        totalMatches: 6,
        matchesPerPlayer: 4,
        byesPerPlayer: 2,
        summaryText: '6 người • 1 sân • 6 vòng (6 trận) • Mỗi người 4 trận, nghỉ 2 lượt',
      };
    case 7:
      return {
        valid: true,
        playerCount: 7,
        courtCount: 1,
        totalRounds: 7,
        totalMatches: 7,
        matchesPerPlayer: 4,
        byesPerPlayer: 3,
        summaryText: '7 người • 1 sân • 7 vòng (7 trận) • Mỗi người 4 trận, nghỉ 3 lượt',
      };
    case 8:
      return {
        valid: true,
        playerCount: 8,
        courtCount: 2,
        totalRounds: 7,
        totalMatches: 14,
        matchesPerPlayer: 7,
        byesPerPlayer: 0,
        summaryText: '8 người • 2 sân • 7 vòng (14 trận) • Đánh đủ 7 trận, không nghỉ',
      };
    case 9:
      return {
        valid: true,
        playerCount: 9,
        courtCount: 2,
        totalRounds: 9,
        totalMatches: 18,
        matchesPerPlayer: 8,
        byesPerPlayer: 1,
        summaryText: '9 người • 2 sân • 9 vòng (18 trận) • Mỗi người 8 trận, nghỉ 1 vòng',
      };
    case 10:
      return shortCycleFor10
        ? {
            valid: true,
            playerCount: 10,
            courtCount: 2,
            totalRounds: 5,
            totalMatches: 10,
            matchesPerPlayer: 4,
            byesPerPlayer: 1,
            summaryText: '10 người • 2 sân • 5 vòng nhanh (10 trận) • Mỗi người 4 trận, nghỉ 1 lượt',
          }
        : {
            valid: true,
            playerCount: 10,
            courtCount: 2,
            totalRounds: 10,
            totalMatches: 20,
            matchesPerPlayer: 8,
            byesPerPlayer: 2,
            summaryText: '10 người • 2 sân • 10 vòng (20 trận) • Mỗi người 8 trận, nghỉ 2 lượt',
          };
    default:
      return {
        valid: false,
        playerCount,
        courtCount: playerCount >= 8 ? 2 : 1,
        totalRounds: 0,
        totalMatches: 0,
        matchesPerPlayer: 0,
        byesPerPlayer: 0,
        summaryText:
          playerCount < 6
            ? `Cần tối thiểu 6 người (hiện có ${playerCount}/6) để kích hoạt Xoay vòng Đồng đội.`
            : `Chế độ Xoay vòng Đồng đội hỗ trợ từ 6 đến 10 người (hiện có ${playerCount} người).`,
      };
  }
}

export function generateRotatingPartnerSchedule(
  players: readonly RotatingPartnerPlayerInput[],
  options?: {
    rngSeed?: string;
    shortCycleFor10?: boolean;
    preserveOrder?: boolean;
  },
): RotatingPartnerScheduleResult {
  if (players.length < 6 || players.length > 10) {
    throw new Error('PLAYER_COUNT_MUST_BE_6_TO_10');
  }

  const seen = new Set<string>();
  for (const p of players) {
    if (!p?.id) throw new Error('PLAYER_ID_REQUIRED');
    if (seen.has(p.id)) throw new Error('DUPLICATE_PLAYER_ID');
    seen.add(p.id);
  }

  const playerCount = players.length as SupportedRotationPlayerCount;
  const shortCycleFor10 = Boolean(options?.shortCycleFor10 && playerCount === 10);
  const rngSeed = options?.rngSeed ?? null;

  const orderedPlayers = options?.preserveOrder
    ? [...players]
    : deterministicShuffle(players, rngSeed ?? 'scar-rotation-default');

  const slots: Record<string, RotatingPartnerPlayerInput> = {};
  orderedPlayers.forEach((p, idx) => {
    const code = ROTATION_SLOT_CODES[idx]!;
    slots[code] = p;
  });

  const rawRounds = buildTemplateRounds(playerCount, shortCycleFor10);
  const matches: RotatingPartnerMatch[] = [];
  const roundByes: RotatingPartnerRoundBye[] = [];

  let matchNumber = 1;
  for (const r of rawRounds) {
    for (const m of r.matches) {
      const sA1 = ROTATION_SLOT_CODES[m.teamA[0]]!;
      const sA2 = ROTATION_SLOT_CODES[m.teamA[1]]!;
      const sB1 = ROTATION_SLOT_CODES[m.teamB[0]]!;
      const sB2 = ROTATION_SLOT_CODES[m.teamB[1]]!;

      const pA1 = orderedPlayers[m.teamA[0]]!;
      const pA2 = orderedPlayers[m.teamA[1]]!;
      const pB1 = orderedPlayers[m.teamB[0]]!;
      const pB2 = orderedPlayers[m.teamB[1]]!;

      matches.push({
        round: r.round,
        matchNumber,
        courtNumber: m.courtNumber,
        courtLabel: m.courtNumber === 1 ? 'Sân 1' : 'Sân 2',
        teamASlots: [sA1, sA2],
        teamBSlots: [sB1, sB2],
        teamAPlayerIds: [pA1.id, pA2.id],
        teamBPlayerIds: [pB1.id, pB2.id],
        teamANames: [pA1.name, pA2.name],
        teamBNames: [pB1.name, pB2.name],
      });
      matchNumber += 1;
    }

    roundByes.push({
      round: r.round,
      slotCodes: r.byeIndices.map((idx) => ROTATION_SLOT_CODES[idx]!),
      playerIds: r.byeIndices.map((idx) => orderedPlayers[idx]!.id),
      playerNames: r.byeIndices.map((idx) => orderedPlayers[idx]!.name),
    });
  }

  return {
    playerCount,
    courtCount: playerCount >= 8 ? 2 : 1,
    totalRounds: rawRounds.length,
    shortCycleFor10,
    rngSeed,
    slots,
    matches,
    roundByes,
  };
}

export function parseScarRotationConfig(raw: unknown): ScarRotationConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawCount = Number(obj.player_count ?? 8);
  const playerCount: SupportedRotationPlayerCount =
    rawCount === 6 || rawCount === 7 || rawCount === 8 || rawCount === 9 || rawCount === 10
      ? rawCount
      : 8;

  const rawSlots =
    obj.slots && typeof obj.slots === 'object' && !Array.isArray(obj.slots)
      ? (obj.slots as Record<string, unknown>)
      : {};

  const slots: Record<string, ScarRotationSlotPlayer> = {};
  for (const code of getScarRotationSlotCodes(playerCount)) {
    const val = rawSlots[code];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const rec = val as Record<string, unknown>;
      if (typeof rec.player_id === 'string' && rec.player_id) {
        slots[code] = {
          player_id: rec.player_id,
          display_name:
            typeof rec.display_name === 'string' && rec.display_name
              ? rec.display_name
              : `VĐV ${code}`,
        };
      }
    }
  }

  const rawByes =
    obj.round_byes && typeof obj.round_byes === 'object' && !Array.isArray(obj.round_byes)
      ? (obj.round_byes as Record<string, unknown>)
      : {};

  const roundByes: Record<string, ScarRotationByeEntry[]> = {};
  for (const [roundKey, list] of Object.entries(rawByes)) {
    if (!Array.isArray(list)) continue;
    roundByes[roundKey] = list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        slot_code: String(item.slot_code ?? 'A') as RotationSlotCode,
        player_id: String(item.player_id ?? ''),
        display_name: String(item.display_name ?? ''),
      }))
      .filter((item) => Boolean(item.player_id));
  }

  const shortCycle = Boolean(obj.short_cycle_for_10);
  const meta = getScarRotationPreviewMeta(playerCount, shortCycle);

  const rawCourtNames = Array.isArray(obj.court_names) ? obj.court_names : [];
  const c1 =
    typeof rawCourtNames[0] === 'string' && rawCourtNames[0].trim()
      ? rawCourtNames[0].trim()
      : 'Sân 1';
  const c2 =
    typeof rawCourtNames[1] === 'string' && rawCourtNames[1].trim()
      ? rawCourtNames[1].trim()
      : 'Sân 2';

  const replacedPlayers: ScarRotationReplacementRecord[] = Array.isArray(obj.replaced_players)
    ? obj.replaced_players
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          slot_code: String(r.slot_code ?? 'A') as RotationSlotCode,
          old_player_id: String(r.old_player_id ?? ''),
          old_display_name: String(r.old_display_name ?? ''),
          new_player_id: String(r.new_player_id ?? ''),
          new_display_name: String(r.new_display_name ?? ''),
          reason: String(r.reason ?? ''),
          replaced_at: String(r.replaced_at ?? ''),
        }))
        .filter((r) => Boolean(r.old_player_id && r.new_player_id))
    : [];

  return {
    player_count: playerCount,
    court_count: obj.court_count === 1 || obj.court_count === 2 ? obj.court_count : meta.courtCount,
    total_rounds:
      typeof obj.total_rounds === 'number' && obj.total_rounds > 0
        ? obj.total_rounds
        : meta.totalRounds,
    short_cycle_for_10: shortCycle,
    court_names: [c1, c2],
    individual_ranking_mode: normalizeRotatingRankingMode(obj.individual_ranking_mode),
    custom_tiebreak_note:
      typeof obj.custom_tiebreak_note === 'string' && obj.custom_tiebreak_note.trim()
        ? obj.custom_tiebreak_note.trim()
        : DEFAULT_ROTATING_TIEBREAK_NOTE,
    generated_at: typeof obj.generated_at === 'string' ? obj.generated_at : null,
    slots,
    round_byes: roundByes,
    replaced_players: replacedPlayers,
    assignment_mode:
      obj.assignment_mode === 'manual' || obj.assignment_mode === 'random_draw'
        ? obj.assignment_mode
        : null,
    rng_seed: typeof obj.rng_seed === 'string' ? obj.rng_seed : null,
  };
}
