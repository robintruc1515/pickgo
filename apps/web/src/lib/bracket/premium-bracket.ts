import type { BracketMatchItem, BracketTeamItem } from '@/lib/draw/group-draw-types';
import { formatVietnamTimeHm } from '../tournaments/schedule-timeline';

export type BracketCardTier = 'early' | 'semifinal' | 'final' | 'third_place';
export type BracketArenaTheme = 'arena' | 'light';

export interface BracketWingColumn {
  round: number;
  matches: BracketMatchItem[];
}

export interface BracketWingLayout {
  roundNumbers: number[];
  finalRound: number;
  leftWingRounds: BracketWingColumn[];
  rightWingRounds: BracketWingColumn[];
  finalMatch: BracketMatchItem | null;
  thirdPlaceMatch: BracketMatchItem | null;
}

export interface BracketCardRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type BracketConnectorGradientId =
  | 'cyan-to-gold'
  | 'gold-to-cyan'
  | 'cyan-solid'
  | 'gold-highlight';

export interface BracketSvgConnector {
  id: string;
  path: string;
  gradientId: BracketConnectorGradientId;
  isHighlighted: boolean;
  isActive: boolean;
  isDimmed: boolean;
  isDashed?: boolean;
}

/**
 * Prevents placeholder "TBD" leaks on bracket cards and PNG exports.
 */
export function sanitizeBracketSlotLabel(
  label: string | null | undefined,
  fallback = 'Chờ xác định',
): string {
  if (!label) return fallback;
  const trimmed = label.trim();
  if (!trimmed || /^tbd$/i.test(trimmed)) return fallback;
  return trimmed;
}

/**
 * Determines visual importance tier for a Knockout match card.
 */
export function resolveBracketCardTier(
  match: BracketMatchItem,
  finalRound: number,
): BracketCardTier {
  if (match.bracket_meta?.is_third_place) return 'third_place';

  const code = (match.bracket_meta?.match_code ?? '').trim().toUpperCase();
  const round = match.bracket_round ?? match.round;

  if (code === 'CK' || code === 'KO-FINAL' || round === finalRound) {
    return 'final';
  }
  if (round === finalRound - 1 || /^(BK|SF)\d*$/i.test(code)) {
    return 'semifinal';
  }
  return 'early';
}

/**
 * Subtle seasonal accent check: December tournaments or Christmas-themed names.
 */
export function isFestiveBracketTournament(
  tournamentName: string | null | undefined,
  startDate: string | null | undefined,
): boolean {
  if (startDate) {
    if (/^\d{4}-12-\d{2}/.test(startDate) || /\/12\/\d{4}/.test(startDate)) {
      return true;
    }
  }
  if (tournamentName) {
    return /christmas|noel|giáng sinh|giang sinh|xmas/i.test(tournamentName);
  }
  return false;
}

/**
 * Dynamic participant badge text from active teams/members (no hardcoding).
 */
export function formatBracketParticipantBadge(
  teams: BracketTeamItem[],
  opts?: {
    teamSize?: number | null;
    isTeamBattle?: boolean;
    categoryType?: string | null;
  },
): string {
  const activeTeams = teams.filter((t) => !t.withdrawn);
  const teamCount = activeTeams.length;
  const uniquePlayerIds = new Set<string>();
  for (const t of activeTeams) {
    for (const m of t.members ?? []) {
      if (m.player_id) uniquePlayerIds.add(m.player_id);
    }
  }

  const inferredSize =
    opts?.teamSize && opts.teamSize > 0
      ? opts.teamSize
      : opts?.isTeamBattle
        ? 4
        : opts?.categoryType === 'singles'
          ? 1
          : 2;

  const playerCount = uniquePlayerIds.size > 0 ? uniquePlayerIds.size : teamCount * inferredSize;

  if (opts?.isTeamBattle || (opts?.teamSize ?? 0) >= 4) {
    return `${teamCount} TEAM • ${playerCount} VĐV`;
  }
  if (opts?.categoryType === 'singles' || opts?.teamSize === 1) {
    return `${teamCount} VĐV`;
  }
  return `${teamCount} ĐỘI • ${playerCount} VĐV`;
}

/**
 * Builds symmetric left/right wings + central Championship & 3rd Place matches.
 * Supports 4-team (SF->F), 8-team (QF->SF->F), and 16-team (R16->QF->SF->F) scales.
 */
export function buildBracketWingColumns(koMatches: BracketMatchItem[]): BracketWingLayout {
  const roundNumbers = Array.from(
    new Set(koMatches.map((m) => m.bracket_round ?? m.round)),
  ).sort((a, b) => a - b);

  const finalRound = roundNumbers[roundNumbers.length - 1] ?? 1;

  const splitByWing = (r: number, wing: 'left' | 'right'): BracketMatchItem[] => {
    const roundMatches = koMatches
      .filter((m) => (m.bracket_round ?? m.round) === r && !m.bracket_meta?.is_third_place)
      .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
    const hasExplicitWings = roundMatches.some((m) => Boolean(m.bracket_meta?.bracket_wing));
    if (hasExplicitWings) {
      return roundMatches.filter((m) => m.bracket_meta?.bracket_wing === wing);
    }
    const half = Math.ceil(roundMatches.length / 2);
    return wing === 'left' ? roundMatches.slice(0, half) : roundMatches.slice(half);
  };

  const leftWingRounds = roundNumbers
    .filter((r) => r < finalRound)
    .map((r) => ({ round: r, matches: splitByWing(r, 'left') }))
    .filter((col) => col.matches.length > 0);

  const rightWingRounds = roundNumbers
    .filter((r) => r < finalRound)
    .reverse()
    .map((r) => ({ round: r, matches: splitByWing(r, 'right') }))
    .filter((col) => col.matches.length > 0);

  const finalMatch =
    koMatches.find(
      (m) => m.bracket_meta?.match_code === 'CK' || m.bracket_meta?.match_code === 'KO-FINAL',
    ) ??
    koMatches.find(
      (m) => (m.bracket_round ?? m.round) === finalRound && !m.bracket_meta?.is_third_place,
    ) ??
    null;

  const thirdPlaceMatch = koMatches.find((m) => Boolean(m.bracket_meta?.is_third_place)) ?? null;

  return {
    roundNumbers,
    finalRound,
    leftWingRounds,
    rightWingRounds,
    finalMatch,
    thirdPlaceMatch,
  };
}

/**
 * Generates an orthogonal SVG connector path with rounded elbows.
 * Preserves a tiny 0.5px vertical delta when flat so SVG objectBoundingBox gradients stay visible.
 */
export function buildRoundedOrthogonalPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius = 10,
): string {
  const safeY2 = Math.abs(x2 - x1) >= 1 && Math.abs(y2 - y1) < 0.5 ? y1 + 0.5 : y2;
  const dx = x2 - x1;
  const dy = safeY2 - y1;
  const midX = x1 + dx / 2;
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  const r = Math.min(radius, Math.abs(dx) / 2, Math.abs(dy) / 2);

  if (r < 1) {
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} H ${midX.toFixed(1)} V ${safeY2.toFixed(1)} H ${x2.toFixed(1)}`;
  }

  const preCornerX = midX - dirX * r;
  const postCornerX = midX + dirX * r;
  const firstCornerY = y1 + dirY * r;
  const secondCornerY = safeY2 - dirY * r;

  return [
    `M ${x1.toFixed(1)} ${y1.toFixed(1)}`,
    `H ${preCornerX.toFixed(1)}`,
    `Q ${midX.toFixed(1)} ${y1.toFixed(1)} ${midX.toFixed(1)} ${firstCornerY.toFixed(1)}`,
    `V ${secondCornerY.toFixed(1)}`,
    `Q ${midX.toFixed(1)} ${safeY2.toFixed(1)} ${postCornerX.toFixed(1)} ${safeY2.toFixed(1)}`,
    `H ${x2.toFixed(1)}`,
  ].join(' ');
}

function resolveDownstreamMatch(
  source: BracketMatchItem,
  candidates: BracketMatchItem[],
  sourceIndex: number,
): BracketMatchItem | null {
  const byFeederId = candidates.find(
    (c) => c.feeder_match1_id === source.id || c.feeder_match2_id === source.id,
  );
  if (byFeederId) return byFeederId;

  const nextCode = source.bracket_meta?.winner_next_match_code;
  if (nextCode) {
    const byCode = candidates.find((c) => c.bracket_meta?.match_code === nextCode);
    if (byCode) return byCode;
  }

  return candidates[Math.floor(sourceIndex / 2)] ?? candidates[0] ?? null;
}

function isMatchProgressedOrLive(m: BracketMatchItem): boolean {
  return m.status === 'in_progress' || m.status === 'completed' || m.status === 'walkover';
}

export interface ComputeBracketConnectorsInput {
  leftWingRounds: BracketWingColumn[];
  rightWingRounds: BracketWingColumn[];
  finalMatch: BracketMatchItem | null;
  thirdPlaceMatch: BracketMatchItem | null;
  rects: Map<string, BracketCardRect>;
  highlightedMatchIds: Set<string>;
}

/**
 * Builds luminous SVG connectors between symmetric wings, Championship match, and 3rd place divider.
 */
export function computeBracketConnectors({
  leftWingRounds,
  rightWingRounds,
  finalMatch,
  thirdPlaceMatch,
  rects,
  highlightedMatchIds,
}: ComputeBracketConnectorsInput): BracketSvgConnector[] {
  const connectors: BracketSvgConnector[] = [];
  const hasHighlight = highlightedMatchIds.size > 0;

  const pushConnector = (
    id: string,
    src: BracketMatchItem,
    dst: BracketMatchItem,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    baseGrad: BracketConnectorGradientId,
  ) => {
    const isHighlighted =
      hasHighlight && highlightedMatchIds.has(src.id) && highlightedMatchIds.has(dst.id);
    const isActive = isMatchProgressedOrLive(src);
    connectors.push({
      id,
      path: buildRoundedOrthogonalPath(x1, y1, x2, y2),
      gradientId: isHighlighted ? 'gold-highlight' : baseGrad,
      isHighlighted,
      isActive,
      isDimmed: hasHighlight && !isHighlighted,
    });
  };

  // Left wing inner progressions (outer rounds -> Semifinal)
  for (let i = 0; i < leftWingRounds.length - 1; i++) {
    const currCol = leftWingRounds[i]!;
    const nextCol = leftWingRounds[i + 1]!;
    currCol.matches.forEach((src, idx) => {
      const dst = resolveDownstreamMatch(src, nextCol.matches, idx);
      if (!dst) return;
      const r1 = rects.get(src.id);
      const r2 = rects.get(dst.id);
      if (!r1 || !r2) return;
      pushConnector(
        `L-${src.id}-${dst.id}`,
        src,
        dst,
        r1.left + r1.width,
        r1.top + r1.height / 2,
        r2.left,
        r2.top + r2.height / 2,
        'cyan-solid',
      );
    });
  }

  // Left Semifinal -> Final left edge
  if (finalMatch && leftWingRounds.length > 0) {
    const sfCol = leftWingRounds[leftWingRounds.length - 1]!;
    const rFinal = rects.get(finalMatch.id);
    if (rFinal) {
      for (const src of sfCol.matches) {
        const rSrc = rects.get(src.id);
        if (!rSrc) continue;
        pushConnector(
          `LF-${src.id}-${finalMatch.id}`,
          src,
          finalMatch,
          rSrc.left + rSrc.width,
          rSrc.top + rSrc.height / 2,
          rFinal.left,
          rFinal.top + rFinal.height / 2,
          'cyan-to-gold',
        );
      }
    }
  }

  // Right Semifinal <- Final right edge (drawn left-to-right for accurate gold->cyan gradient)
  if (finalMatch && rightWingRounds.length > 0) {
    const sfCol = rightWingRounds[0]!;
    const rFinal = rects.get(finalMatch.id);
    if (rFinal) {
      for (const src of sfCol.matches) {
        const rSrc = rects.get(src.id);
        if (!rSrc) continue;
        pushConnector(
          `RF-${finalMatch.id}-${src.id}`,
          src,
          finalMatch,
          rFinal.left + rFinal.width,
          rFinal.top + rFinal.height / 2,
          rSrc.left,
          rSrc.top + rSrc.height / 2,
          'gold-to-cyan',
        );
      }
    }
  }

  // Right wing progressions (Semifinal on left -> outer rounds on right)
  for (let i = 0; i < rightWingRounds.length - 1; i++) {
    const innerCol = rightWingRounds[i]!;
    const outerCol = rightWingRounds[i + 1]!;
    outerCol.matches.forEach((src, idx) => {
      const dst = resolveDownstreamMatch(src, innerCol.matches, idx);
      if (!dst) return;
      const rDst = rects.get(dst.id);
      const rSrc = rects.get(src.id);
      if (!rDst || !rSrc) return;
      pushConnector(
        `R-${dst.id}-${src.id}`,
        src,
        dst,
        rDst.left + rDst.width,
        rDst.top + rDst.height / 2,
        rSrc.left,
        rSrc.top + rSrc.height / 2,
        'cyan-solid',
      );
    });
  }

  // Dashed golden vertical separator from bottom of Final to top of 3rd Place match
  if (finalMatch && thirdPlaceMatch) {
    const rFinal = rects.get(finalMatch.id);
    const rThird = rects.get(thirdPlaceMatch.id);
    if (rFinal && rThird && rThird.top > rFinal.top + rFinal.height) {
      const xCenter = rFinal.left + rFinal.width / 2;
      const yStart = rFinal.top + rFinal.height + 6;
      const yEnd = rThird.top - 6;
      const isHighlighted = hasHighlight && highlightedMatchIds.has(thirdPlaceMatch.id);
      connectors.push({
        id: `THIRD-${finalMatch.id}-${thirdPlaceMatch.id}`,
        path: `M ${xCenter.toFixed(1)} ${yStart.toFixed(1)} L ${(xCenter + 0.5).toFixed(1)} ${yEnd.toFixed(1)}`,
        gradientId: 'gold-highlight',
        isHighlighted,
        isActive: false,
        isDimmed: hasHighlight && !isHighlighted,
        isDashed: true,
      });
    }
  }

  return connectors;
}

/**
 * Formats a compact bracket card metadata line: "BK1 • Sân 1 • 14:42".
 * Uses Vietnam timezone (Asia/Ho_Chi_Minh) with fallback to HH:mm inside slot_label.
 */
export function formatBracketMatchMetaLine(
  match: Pick<BracketMatchItem, 'match_index' | 'court_name' | 'scheduled_time' | 'bracket_meta'>,
  fallbackTimeIso?: string | null,
): string {
  const code =
    typeof match.bracket_meta?.match_code === 'string' && match.bracket_meta.match_code.trim()
      ? match.bracket_meta.match_code.trim()
      : `T${match.match_index}`;
  const parts: string[] = [code];

  const court = match.court_name?.trim();
  if (court) parts.push(court);

  const iso = match.scheduled_time ?? fallbackTimeIso ?? null;
  let timeHm = formatVietnamTimeHm(iso);
  if (!timeHm && typeof match.bracket_meta?.slot_label === 'string') {
    const matched = match.bracket_meta.slot_label.match(/\b(\d{1,2}:\d{2})\b/);
    if (matched?.[1]) timeHm = matched[1];
  }
  if (timeHm) parts.push(timeHm);

  return parts.join(' • ');
}

/**
 * Computes left-to-right orthogonal SVG connectors across linear round columns
 * (used by the mobile Round-by-Round Peek track).
 * 3rd-place matches are intentionally excluded so they remain detached from the winner tree.
 */
export function computeLinearBracketConnectors(
  roundColumns: BracketWingColumn[],
  rects: Map<string, BracketCardRect>,
  highlightedMatchIds: Set<string>,
): BracketSvgConnector[] {
  const connectors: BracketSvgConnector[] = [];
  const hasHighlight = highlightedMatchIds.size > 0;

  for (let i = 0; i < roundColumns.length - 1; i++) {
    const currCol = roundColumns[i]!;
    const nextCol = roundColumns[i + 1]!;
    const winnerTargets = nextCol.matches.filter((m) => !m.bracket_meta?.is_third_place);
    if (winnerTargets.length === 0) continue;

    currCol.matches
      .filter((m) => !m.bracket_meta?.is_third_place)
      .forEach((src, idx) => {
        const dst = resolveDownstreamMatch(src, winnerTargets, idx);
        if (!dst) return;
        const r1 = rects.get(src.id);
        const r2 = rects.get(dst.id);
        if (!r1 || !r2) return;

        const isHighlighted =
          hasHighlight && highlightedMatchIds.has(src.id) && highlightedMatchIds.has(dst.id);
        const isActive =
          src.status === 'completed' || src.status === 'walkover' || Boolean(src.winner_id);

        connectors.push({
          id: `LIN-${src.id}-${dst.id}`,
          path: buildRoundedOrthogonalPath(
            r1.left + r1.width,
            r1.top + r1.height / 2,
            r2.left,
            r2.top + r2.height / 2,
            10,
          ),
          gradientId: isHighlighted ? 'gold-highlight' : isActive ? 'cyan-to-gold' : 'cyan-solid',
          isHighlighted,
          isActive,
          isDimmed: hasHighlight && !isHighlighted,
        });
      });
  }

  return connectors;
}
