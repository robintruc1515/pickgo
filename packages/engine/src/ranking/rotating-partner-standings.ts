// ============================================================================
// PickGo Rotating Partner Individual Scoring & Ranking Engine
// ============================================================================
// Supports 3 standardized ranking modes across all rotating partner formats
// (Tournaments `random_partner_8` and Gạ Kèo Kiếm Sẹo `random_partner_rotation`):
//   1. `hybrid_mixer` (Default): Wins -> Point Difference -> Points For -> Custom
//   2. `mixer` (Pure Wins):     Wins -> Point Difference -> Custom
//   3. `americano` (Points):     Points For -> Point Difference -> Wins -> Custom
//
// Guarantees:
//   - No win bonus points added to `pointsFor`.
//   - Full match score credited intact to each player on the pair (no halving).
//   - Players with `played === 0` NEVER trigger `needsPlayoffOrDraw = true`.
// ============================================================================

export type RotatingRankingMode = 'hybrid_mixer' | 'mixer' | 'americano';

export const DEFAULT_ROTATING_RANKING_MODE: RotatingRankingMode = 'hybrid_mixer';

export const DEFAULT_ROTATING_TIEBREAK_NOTE =
  'Đối đầu trực tiếp / Bốc thăm BTC quyết định';

export interface RotatingRankingModeMeta {
  mode: RotatingRankingMode;
  emoji: string;
  title: string;
  shortTitle: string;
  badge: string | null;
  shortRule: string;
  description: string;
  decisiveMetric: 'wins' | 'pointsFor';
  recommended: boolean;
}

export const ROTATING_RANKING_MODE_META: Record<
  RotatingRankingMode,
  RotatingRankingModeMeta
> = {
  hybrid_mixer: {
    mode: 'hybrid_mixer',
    emoji: '🏆',
    title: 'Hybrid Mixer',
    shortTitle: 'Hybrid Mixer',
    badge: 'Đề xuất',
    shortRule: 'Thắng → Hiệu số → Tổng điểm ghi',
    description:
      'Ưu tiên số trận thắng, bằng trận thắng xét hiệu số điểm, sau đó xét tổng điểm ghi được.',
    decisiveMetric: 'wins',
    recommended: true,
  },
  mixer: {
    mode: 'mixer',
    emoji: '⚡',
    title: 'Mixer (Thuần trận thắng)',
    shortTitle: 'Mixer',
    badge: null,
    shortRule: 'Thắng → Hiệu số → Tiêu chí phụ BTC',
    description:
      'Thuần số trận thắng; chỉ xét hiệu số điểm khi bằng trận thắng, không xét tổng điểm ghi.',
    decisiveMetric: 'wins',
    recommended: false,
  },
  americano: {
    mode: 'americano',
    emoji: '🎯',
    title: 'Americano (Tích lũy điểm)',
    shortTitle: 'Americano',
    badge: null,
    shortRule: 'Tổng điểm ghi → Hiệu số → Số trận thắng',
    description:
      'Cộng dồn toàn bộ điểm ghi được từng trận; thắng cách biệt càng đậm hoặc ghi nhiều điểm càng có lợi.',
    decisiveMetric: 'pointsFor',
    recommended: false,
  },
};

export function normalizeRotatingRankingMode(raw: unknown): RotatingRankingMode {
  if (typeof raw !== 'string') return DEFAULT_ROTATING_RANKING_MODE;
  const clean = raw.trim().toLowerCase();
  if (clean === 'mixer' || clean === 'americano' || clean === 'hybrid_mixer') {
    return clean;
  }
  return DEFAULT_ROTATING_RANKING_MODE;
}

export function extractRotatingRankingConfig(
  rankingRules?: unknown,
  rotationConfig?: unknown,
): {
  mode: RotatingRankingMode;
  customTieBreakNote: string;
} {
  const rObj =
    rankingRules && typeof rankingRules === 'object' && !Array.isArray(rankingRules)
      ? (rankingRules as Record<string, unknown>)
      : null;
  const rotObj =
    rotationConfig && typeof rotationConfig === 'object' && !Array.isArray(rotationConfig)
      ? (rotationConfig as Record<string, unknown>)
      : null;

  const rawMode =
    rObj?.individual_ranking_mode ??
    rotObj?.individual_ranking_mode ??
    DEFAULT_ROTATING_RANKING_MODE;

  const rawNote =
    (typeof rObj?.custom_tiebreak_note === 'string' && rObj.custom_tiebreak_note.trim()
      ? rObj.custom_tiebreak_note.trim()
      : null) ??
    (typeof rotObj?.custom_tiebreak_note === 'string' && rotObj.custom_tiebreak_note.trim()
      ? rotObj.custom_tiebreak_note.trim()
      : null) ??
    (typeof rotObj?.tiebreak_note === 'string' && rotObj.tiebreak_note.trim()
      ? rotObj.tiebreak_note.trim()
      : null) ??
    DEFAULT_ROTATING_TIEBREAK_NOTE;

  return {
    mode: normalizeRotatingRankingMode(rawMode),
    customTieBreakNote: rawNote,
  };
}

export interface RotatingStandingPlayerInput {
  playerId: string;
  displayName: string;
  slotCode?: string | null;
  isReplaced?: boolean;
}

export interface RotatingStandingPrecomputedInput extends RotatingStandingPlayerInput {
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  totalScars?: number;
}

export interface RotatingStandingMatchInput {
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

export interface RotatingPlayerStanding {
  rank: number;
  playerId: string;
  displayName: string;
  slotCode: string | null;
  isReplaced: boolean;
  played: number;
  wins: number;
  losses: number;
  totalScars: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDifference: number;
  mode: RotatingRankingMode;
  needsPlayoffOrDraw: boolean;
  tieBreakNote: string | null;
}

const CONFIRMED_MATCH_STATUSES = new Set(['confirmed', 'completed', 'walkover']);

function resolveMatchTotals(m: RotatingStandingMatchInput): {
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
      if (sA > sB) setsA += 1;
      else if (sB > sA) setsB += 1;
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

function getExactTieKey(row: RotatingPlayerStanding, mode: RotatingRankingMode): string {
  if (mode === 'mixer') {
    return `${row.wins}|${row.pointDifference}`;
  }
  if (mode === 'americano') {
    return `${row.pointsFor}|${row.pointDifference}|${row.wins}`;
  }
  return `${row.wins}|${row.pointDifference}|${row.pointsFor}`;
}

function formatDiff(diff: number): string {
  return diff > 0 ? `+${diff}` : `${diff}`;
}

/**
 * Ranks pre-aggregated individual player totals using the chosen mode
 * (`hybrid_mixer`, `mixer`, or `americano`).
 * Players with `played === 0` always appear at the bottom without shared tie ranks
 * and NEVER trigger `needsPlayoffOrDraw`.
 */
export function rankRotatingPartnerTotals(
  entries: readonly RotatingStandingPrecomputedInput[],
  options?: {
    mode?: RotatingRankingMode;
    customTieBreakNote?: string;
  },
): RotatingPlayerStanding[] {
  const mode = normalizeRotatingRankingMode(options?.mode);
  const customTieBreakNote =
    options?.customTieBreakNote?.trim() || DEFAULT_ROTATING_TIEBREAK_NOTE;

  const rows: RotatingPlayerStanding[] = entries
    .filter((e) => Boolean(e.playerId))
    .map((e) => {
      const pointsFor = Math.max(0, Math.round(e.pointsFor));
      const pointsAgainst = Math.max(0, Math.round(e.pointsAgainst));
      return {
        rank: 0,
        playerId: e.playerId,
        displayName: e.displayName,
        slotCode: e.slotCode ?? null,
        isReplaced: Boolean(e.isReplaced),
        played: Math.max(0, Math.round(e.played)),
        wins: Math.max(0, Math.round(e.wins)),
        losses: Math.max(0, Math.round(e.losses)),
        totalScars: Math.max(0, Math.round(e.totalScars ?? e.losses)),
        pointsFor,
        pointsAgainst,
        pointDifference: pointsFor - pointsAgainst,
        mode,
        needsPlayoffOrDraw: false,
        tieBreakNote: null,
      };
    });

  rows.sort((a, b) => {
    // Players with played > 0 always rank before unplayed participants
    if ((a.played > 0) !== (b.played > 0)) {
      return a.played > 0 ? -1 : 1;
    }

    if (mode === 'americano') {
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
      if (b.pointDifference !== a.pointDifference) {
        return b.pointDifference - a.pointDifference;
      }
      if (b.wins !== a.wins) return b.wins - a.wins;
    } else if (mode === 'mixer') {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pointDifference !== a.pointDifference) {
        return b.pointDifference - a.pointDifference;
      }
    } else {
      // hybrid_mixer (default)
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pointDifference !== a.pointDifference) {
        return b.pointDifference - a.pointDifference;
      }
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    }

    // Deterministic visual tie-break fallback only (never resolves competitive equality)
    if (a.slotCode && b.slotCode && a.slotCode !== b.slotCode) {
      return a.slotCode.localeCompare(b.slotCode);
    }
    return a.displayName.localeCompare(b.displayName, 'vi');
  });

  // Group counts for tie detection & explanatory tieBreakNotes (only played > 0)
  const exactTieCounts = new Map<string, number>();
  const primaryMetricCounts = new Map<number, number>();
  const primarySecondaryCounts = new Map<string, number>();

  for (const r of rows) {
    if (r.played <= 0) continue;
    const exactKey = getExactTieKey(r, mode);
    exactTieCounts.set(exactKey, (exactTieCounts.get(exactKey) ?? 0) + 1);

    const primaryVal = mode === 'americano' ? r.pointsFor : r.wins;
    primaryMetricCounts.set(primaryVal, (primaryMetricCounts.get(primaryVal) ?? 0) + 1);

    const psKey =
      mode === 'americano'
        ? `${r.pointsFor}|${r.pointDifference}`
        : `${r.wins}|${r.pointDifference}`;
    primarySecondaryCounts.set(psKey, (primarySecondaryCounts.get(psKey) ?? 0) + 1);
  }

  rows.forEach((r, idx) => {
    if (r.played > 0) {
      const exactKey = getExactTieKey(r, mode);
      const isExactTie = (exactTieCounts.get(exactKey) ?? 0) > 1;
      const primaryVal = mode === 'americano' ? r.pointsFor : r.wins;
      const sharesPrimary = (primaryMetricCounts.get(primaryVal) ?? 0) > 1;
      const psKey =
        mode === 'americano'
          ? `${r.pointsFor}|${r.pointDifference}`
          : `${r.wins}|${r.pointDifference}`;
      const sharesPrimaryAndSecondary = (primarySecondaryCounts.get(psKey) ?? 0) > 1;

      if (isExactTie) {
        r.needsPlayoffOrDraw = true;
        r.tieBreakNote = customTieBreakNote;
      } else if (sharesPrimary) {
        if (mode === 'hybrid_mixer') {
          r.tieBreakNote = sharesPrimaryAndSecondary
            ? `Bằng thắng & HS • Phân định bằng Tổng điểm ghi (${r.pointsFor})`
            : `Bằng ${r.wins}T • Phân định bằng Hiệu số (${formatDiff(r.pointDifference)})`;
        } else if (mode === 'mixer') {
          r.tieBreakNote = `Bằng ${r.wins}T • Phân định bằng Hiệu số (${formatDiff(r.pointDifference)})`;
        } else {
          r.tieBreakNote = sharesPrimaryAndSecondary
            ? `Bằng điểm & HS • Phân định bằng Trận thắng (${r.wins}T)`
            : `Bằng ${r.pointsFor} điểm • Phân định bằng Hiệu số (${formatDiff(r.pointDifference)})`;
        }
      }
    }

    if (idx === 0) {
      r.rank = 1;
    } else if (r.played <= 0) {
      r.rank = idx + 1;
    } else {
      const prev = rows[idx - 1]!;
      const sameExactMetrics =
        prev.played > 0 && getExactTieKey(r, mode) === getExactTieKey(prev, mode);
      r.rank = sameExactMetrics ? prev.rank : idx + 1;
    }
  });

  return rows;
}

/**
 * Calculates individual standings from confirmed matches for any rotating partner
 * tournament (`random_partner_8`) or session (`random_partner_rotation`).
 * Full pair scores are credited intact to each player on the team (no halving, no win bonus).
 */
export function calculateRotatingPartnerStandings(
  players: readonly RotatingStandingPlayerInput[],
  matches: readonly RotatingStandingMatchInput[],
  options?: {
    mode?: RotatingRankingMode;
    customTieBreakNote?: string;
  },
): RotatingPlayerStanding[] {
  const accMap = new Map<string, RotatingStandingPrecomputedInput>();

  for (const p of players) {
    if (!p.playerId) continue;
    accMap.set(p.playerId, {
      playerId: p.playerId,
      displayName: p.displayName,
      slotCode: p.slotCode ?? null,
      isReplaced: Boolean(p.isReplaced),
      played: 0,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      totalScars: 0,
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

    const creditPlayer = (
      pid: string,
      didWin: boolean,
      scored: number,
      conceded: number,
    ) => {
      let row = accMap.get(pid);
      if (!row) {
        row = {
          playerId: pid,
          displayName: 'VĐV',
          slotCode: null,
          isReplaced: false,
          played: 0,
          wins: 0,
          losses: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          totalScars: 0,
        };
        accMap.set(pid, row);
      }
      row.played += 1;
      if (didWin) {
        row.wins += 1;
      } else {
        row.losses += 1;
        row.totalScars = (row.totalScars ?? 0) + matchScarValue;
      }
      row.pointsFor += scored;
      row.pointsAgainst += conceded;
    };

    for (const pid of sideA) {
      creditPlayer(pid, winnerSide === 'a', pointsA, pointsB);
    }
    for (const pid of sideB) {
      creditPlayer(pid, winnerSide === 'b', pointsB, pointsA);
    }
  }

  return rankRotatingPartnerTotals(Array.from(accMap.values()), options);
}
