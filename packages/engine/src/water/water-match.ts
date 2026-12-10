// ============================================================================
// PickGo Water Matches ("Kèo Nước") — Pure Domain & Formatting Helpers
// ============================================================================
// Strictly isolated from official tournament matches / standings / MMR.
// App Store & Google Play friendly sports social wording only.
// ============================================================================

export type WaterMatchFormat = 'singles' | 'doubles';
export type WaterScoringMode = 'side_out' | 'rally';
export type WaterMatchStatus =
  | 'open'
  | 'playing'
  | 'pending_confirm'
  | 'completed'
  | 'cancelled';
export type WaterTreatStatus = 'pending' | 'settled' | 'waived';
export type WaterSide = 'a' | 'b';

export interface WaterScoringRules {
  scoring_mode: WaterScoringMode;
  rally_scoring: boolean;
  best_of_sets: number;
  target_score: number;
  win_by_two: boolean;
  cap_score: number | null;
}

export interface WaterDrinkRule {
  loser_pays_for: Array<'winner' | 'referee'>;
  item_label: string;
  drink_count: number;
  estimated_cost_vnd?: number;
}

export interface WaterSetScore {
  set_number: number;
  score_a: number;
  score_b: number;
}

export interface WaterParticipantSummary {
  playerId: string;
  userId?: string | null;
  displayName: string;
  role: 'team_a' | 'team_b' | 'referee';
  treatReceivedAt?: string | null;
}

export interface WaterMatchSummaryInput {
  id: string;
  courtLabel?: string | null;
  matchFormat: WaterMatchFormat;
  status: WaterMatchStatus;
  winnerSide: WaterSide | null;
  treatStatus: WaterTreatStatus;
  sets: WaterSetScore[];
  scoringRules?: Partial<WaterScoringRules> | null;
  drinkRule: WaterDrinkRule;
  playedAt: string;
  participants: WaterParticipantSummary[];
}

export interface WaterPlayerStatRow {
  playerId: string;
  displayName: string;
  played: number;
  wins: number;
  losses: number;
  drinksWon: number;
  drinksTreated: number;
  refMatches: number;
  winRate: number;
}

export interface WaterSetCompletionCheck {
  reachedTarget: boolean;
  winByTwoWarning: boolean;
  cappedFinish: boolean;
  canFinish: boolean;
  leadingSide: WaterSide | null;
}

/**
 * Normalizes partial/legacy scoring_rules into canonical 6-field WaterScoringRules.
 */
export function normalizeWaterScoringRules(
  raw?: Partial<WaterScoringRules> | null,
): WaterScoringRules {
  const scoringMode: WaterScoringMode =
    raw?.scoring_mode === 'rally' || raw?.scoring_mode === 'side_out'
      ? raw.scoring_mode
      : raw?.rally_scoring
        ? 'rally'
        : 'side_out';
  const targetRaw = Number(raw?.target_score ?? 11);
  const targetScore =
    scoringMode === 'rally' &&
    Number.isFinite(targetRaw) &&
    targetRaw >= 11 &&
    targetRaw <= 100
      ? Math.floor(targetRaw)
      : targetRaw === 15 || targetRaw === 21
        ? targetRaw
        : 11;
  const bestOfRaw = Number(raw?.best_of_sets ?? 1);
  const bestOfSets = bestOfRaw === 3 ? 3 : 1;
  const winByTwo = Boolean(raw?.win_by_two);
  const capRaw =
    raw?.cap_score !== null && raw?.cap_score !== undefined
      ? Number(raw.cap_score)
      : null;
  const capScore =
    winByTwo && capRaw !== null && Number.isFinite(capRaw) && capRaw > targetScore && capRaw <= 50
      ? Math.floor(capRaw)
      : null;

  return {
    scoring_mode: scoringMode,
    rally_scoring: scoringMode === 'rally',
    best_of_sets: bestOfSets,
    target_score: targetScore,
    win_by_two: winByTwo,
    cap_score: capScore,
  };
}

/**
 * Suggests valid cap scores for a target_score when win_by_two is enabled.
 */
export function getWaterCapOptions(targetScore: number): Array<number | null> {
  if (targetScore === 15) return [null, 17, 20];
  if (targetScore === 21) return [null, 23, 25];
  return [null, 13, 15];
}

/**
 * Formats a concise Vietnamese rule summary for cards, live header & Zalo shares.
 */
export function formatWaterScoringRuleBadge(
  raw?: Partial<WaterScoringRules> | null,
): string {
  const r = normalizeWaterScoringRules(raw);
  const modeLabel = r.rally_scoring ? 'Rally' : 'Quốc tế (Side-out)';
  const endLabel = r.win_by_two
    ? r.cap_score
      ? `Cách 2 · Trần ${r.cap_score}`
      : 'Cách 2'
    : 'Chạm là ăn';
  const setLabel = r.best_of_sets === 3 ? ' · Bo3' : '';
  return `${modeLabel} · Chạm ${r.target_score} · ${endLabel}${setLabel}`;
}

/**
 * Computes default drink portion count:
 * - Doubles (2v2) + Referee = 3 portions
 * - Doubles (2v2) without Referee = 2 portions
 * - Singles (1v1) + Referee = 2 portions
 * - Singles (1v1) without Referee = 1 portion
 */
export function calculateWaterDrinkCount(
  format: WaterMatchFormat,
  hasReferee: boolean,
  loserPaysFor: Array<'winner' | 'referee'> = ['winner', 'referee'],
): number {
  const winnersCount = loserPaysFor.includes('winner')
    ? format === 'doubles'
      ? 2
      : 1
    : 0;
  const refCount = hasReferee && loserPaysFor.includes('referee') ? 1 : 0;
  return winnersCount + refCount;
}

/**
 * Evaluates whether the active set has reached finish condition under target_score + win_by_two + optional cap_score.
 */
export function evaluateWaterSetCompletion(
  scoreA: number,
  scoreB: number,
  rules: Pick<WaterScoringRules, 'target_score' | 'win_by_two'> & {
    cap_score?: number | null;
  },
): WaterSetCompletionCheck {
  const safeA = Math.max(0, Math.floor(scoreA));
  const safeB = Math.max(0, Math.floor(scoreB));
  const maxScore = Math.max(safeA, safeB);
  const diff = Math.abs(safeA - safeB);
  const capScore =
    typeof rules.cap_score === 'number' &&
    Number.isFinite(rules.cap_score) &&
    rules.cap_score > rules.target_score
      ? Math.floor(rules.cap_score)
      : null;

  const reachedTarget = maxScore >= rules.target_score;
  const cappedFinish = Boolean(
    rules.win_by_two && capScore !== null && maxScore >= capScore && safeA !== safeB,
  );
  const winByTwoWarning = Boolean(
    rules.win_by_two &&
      reachedTarget &&
      diff < 2 &&
      (capScore === null || maxScore < capScore),
  );
  const canFinish =
    safeA !== safeB &&
    reachedTarget &&
    (!rules.win_by_two || diff >= 2 || cappedFinish);
  const leadingSide: WaterSide | null =
    safeA > safeB ? 'a' : safeB > safeA ? 'b' : null;

  return {
    reachedTarget,
    winByTwoWarning,
    cappedFinish,
    canFinish,
    leadingSide,
  };
}

/**
 * Determines match winner across 1 or 3 sets. Returns null when tied or empty.
 */
export function determineWaterMatchWinner(
  sets: WaterSetScore[],
  bestOfSets = 1,
): WaterSide | null {
  if (!Array.isArray(sets) || sets.length === 0) return null;
  if (bestOfSets <= 1) {
    const s = sets[0];
    if (!s || s.score_a === s.score_b) return null;
    return s.score_a > s.score_b ? 'a' : 'b';
  }

  let setsA = 0;
  let setsB = 0;
  for (const s of sets) {
    if (s.score_a > s.score_b) setsA += 1;
    else if (s.score_b > s.score_a) setsB += 1;
  }
  if (setsA === setsB) return null;
  return setsA > setsB ? 'a' : 'b';
}

/**
 * Returns the recipients eligible to receive a drink treat (winners + optional referee).
 */
export function computeWaterRecipients(
  match: Pick<WaterMatchSummaryInput, 'winnerSide' | 'drinkRule' | 'participants'>,
): WaterParticipantSummary[] {
  if (!match.winnerSide) return [];
  const winnerRole = match.winnerSide === 'a' ? 'team_a' : 'team_b';
  const paysFor = match.drinkRule?.loser_pays_for ?? ['winner', 'referee'];

  const list: WaterParticipantSummary[] = [];
  if (paysFor.includes('winner')) {
    for (const p of match.participants) {
      if (p.role === winnerRole) list.push(p);
    }
  }
  if (paysFor.includes('referee')) {
    for (const p of match.participants) {
      if (p.role === 'referee') list.push(p);
    }
  }
  return list;
}

/**
 * Swaps 4 doubles players across teams for a 1-tap fair shuffle:
 * [A1, A2] + [B1, B2] -> [A1, B1] vs [A2, B2]
 */
export function shuffleDoublesPairIds(
  teamAIds: string[],
  teamBIds: string[],
): { teamAIds: string[]; teamBIds: string[] } {
  if (teamAIds.length === 2 && teamBIds.length === 2) {
    return {
      teamAIds: [teamAIds[0], teamBIds[0]],
      teamBIds: [teamAIds[1], teamBIds[1]],
    };
  }
  return { teamAIds: [...teamAIds], teamBIds: [...teamBIds] };
}

/**
 * Computes fun monthly club leaderboard rankings from completed water matches.
 */
export function computeClubWaterLeaderboard(
  matches: WaterMatchSummaryInput[],
): {
  topHunters: WaterPlayerStatRow[];
  topSponsors: WaterPlayerStatRow[];
  topReferees: WaterPlayerStatRow[];
  allStats: WaterPlayerStatRow[];
} {
  const statsMap = new Map<string, WaterPlayerStatRow>();

  const ensure = (playerId: string, displayName: string): WaterPlayerStatRow => {
    const existing = statsMap.get(playerId);
    if (existing) return existing;
    const row: WaterPlayerStatRow = {
      playerId,
      displayName,
      played: 0,
      wins: 0,
      losses: 0,
      drinksWon: 0,
      drinksTreated: 0,
      refMatches: 0,
      winRate: 0,
    };
    statsMap.set(playerId, row);
    return row;
  };

  for (const match of matches) {
    if (match.status !== 'completed' || !match.winnerSide) continue;
    const winRole = match.winnerSide === 'a' ? 'team_a' : 'team_b';
    const loseRole = match.winnerSide === 'a' ? 'team_b' : 'team_a';
    const paysFor = match.drinkRule?.loser_pays_for ?? ['winner', 'referee'];

    const winners = match.participants.filter((p) => p.role === winRole);
    const losers = match.participants.filter((p) => p.role === loseRole);
    const referees = match.participants.filter((p) => p.role === 'referee');

    for (const w of winners) {
      const s = ensure(w.playerId, w.displayName);
      s.played += 1;
      s.wins += 1;
      if (paysFor.includes('winner')) s.drinksWon += 1;
    }

    const drinkCount = Math.max(0, Number(match.drinkRule?.drink_count ?? 0));
    const sharePerLoser =
      losers.length > 0 ? Number((drinkCount / losers.length).toFixed(1)) : 0;

    for (const l of losers) {
      const s = ensure(l.playerId, l.displayName);
      s.played += 1;
      s.losses += 1;
      s.drinksTreated = Number((s.drinksTreated + sharePerLoser).toFixed(1));
    }

    for (const r of referees) {
      const s = ensure(r.playerId, r.displayName);
      s.refMatches += 1;
      if (paysFor.includes('referee')) s.drinksWon += 1;
    }
  }

  const allStats = Array.from(statsMap.values()).map((row) => ({
    ...row,
    winRate: row.played > 0 ? Math.round((row.wins / row.played) * 100) : 0,
  }));

  const topHunters = allStats
    .filter((r) => r.wins > 0)
    .sort((a, b) => b.wins - a.wins || b.drinksWon - a.drinksWon || b.winRate - a.winRate);

  const topSponsors = allStats
    .filter((r) => r.drinksTreated > 0)
    .sort((a, b) => b.drinksTreated - a.drinksTreated || b.losses - a.losses);

  const topReferees = allStats
    .filter((r) => r.refMatches > 0)
    .sort((a, b) => b.refMatches - a.refMatches || b.drinksWon - a.drinksWon);

  return {
    topHunters,
    topSponsors,
    topReferees,
    allStats,
  };
}

/**
 * Formats friendly Vietnamese Zalo share text for a Water Match.
 */
export function formatWaterZaloText(
  match: WaterMatchSummaryInput,
  clubName: string,
  detailUrl?: string,
): string {
  const teamA = match.participants.filter((p) => p.role === 'team_a');
  const teamB = match.participants.filter((p) => p.role === 'team_b');
  const referee = match.participants.find((p) => p.role === 'referee');

  const isWinnerA = match.winnerSide === 'a';
  const winners = (isWinnerA ? teamA : teamB).map((p) => p.displayName).join(' – ');
  const losers = (isWinnerA ? teamB : teamA).map((p) => p.displayName).join(' – ');

  const scoreLine = match.sets
    .map((s) => (isWinnerA ? `${s.score_a}–${s.score_b}` : `${s.score_b}–${s.score_a}`))
    .join(', ');

  const timeStr = new Date(match.playedAt).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const statusText =
    match.treatStatus === 'settled'
      ? '✅ Đã mời đủ nước'
      : match.treatStatus === 'waived'
        ? '🤝 Giao lưu miễn mời'
        : '⏳ Chờ mời nước';

  const ruleSummary = match.scoringRules
    ? formatWaterScoringRuleBadge(match.scoringRules)
    : null;

  const lines = [
    `🥤 KÈO NƯỚC PICKGO • ${clubName.toUpperCase()}`,
    `📍 ${match.courtLabel || 'Sân CLB'} • ${timeStr}`,
    ...(ruleSummary ? [`🎯 Thể thức: ${ruleSummary}`] : []),
    match.winnerSide
      ? `🏆 Thắng: ${winners} (${scoreLine})`
      : `🏓 Đội A: ${teamA.map((p) => p.displayName).join(' – ')}`,
    match.winnerSide
      ? `🤝 Thua: ${losers}`
      : `🏓 Đội B: ${teamB.map((p) => p.displayName).join(' – ')}`,
    referee ? `⚖️ Trọng tài: ${referee.displayName}` : `⚖️ Tự bắt điểm`,
    match.winnerSide
      ? `🎁 Phiếu mời: ${losers} mời ${match.drinkRule.drink_count} phần ${match.drinkRule.item_label} cho Đội thắng${referee ? ' + Trọng tài' : ''}`
      : `🎁 Kèo ${match.drinkRule.drink_count} phần ${match.drinkRule.item_label}`,
    `📌 Trạng thái: ${statusText}`,
  ];

  if (detailUrl) {
    lines.push(`👉 Xem sổ kèo: ${detailUrl}`);
  }

  return lines.join('\n');
}
