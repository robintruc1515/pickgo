// Pure declarative Rule Evaluator for PickGo Titles v1.0 & Avatar Frames (ADR-17, ADR-18)
// Zero SQL / zero eval — whitelist operators only.

export type TitleRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
export type TitleScope = 'global' | 'club';
export type TitleProgressionType = 'progressive' | 'unique' | 'seasonal_permanent' | 'legacy';
export type RuleOperator = 'gte' | 'gt' | 'eq' | 'lte' | 'in';

export interface DeclarativeTitleRule {
  eventType: 'match.verified' | 'tournament.finalized' | 'club.activity.attendance_verified' | 'manual.approval';
  metric: string;
  operator: RuleOperator;
  threshold: number | string | Array<string | number>;
  requireVerified: boolean;
  excludeWalkover?: boolean;
  seasonWindow?: {
    seasonId: string;
    startsAt: string;
    endsAt: string;
  };
}

export interface PlayerTitleMetrics {
  playerId: string;
  isVerifiedSource: boolean;
  isWalkover?: boolean;
  eventOccurredAt?: string;
  metrics: Record<string, number | string>;
}

export interface ProgressiveLevelSpec {
  levelKey: string;
  levelOrder: number;
  threshold: number;
}

const WHITELIST_OPERATORS = new Set<RuleOperator>(['gte', 'gt', 'eq', 'lte', 'in']);

export function isValidDeclarativeRule(rule: unknown): rule is DeclarativeTitleRule {
  if (!rule || typeof rule !== 'object') return false;
  const r = rule as Record<string, unknown>;
  if (typeof r.eventType !== 'string' || typeof r.metric !== 'string') return false;
  if (typeof r.operator !== 'string' || !WHITELIST_OPERATORS.has(r.operator as RuleOperator)) return false;
  if (r.threshold === undefined || r.threshold === null) return false;
  return typeof r.requireVerified === 'boolean';
}

export function evaluateDeclarativeRule(
  rule: DeclarativeTitleRule,
  input: PlayerTitleMetrics,
): { eligible: boolean; reason?: string } {
  if (!isValidDeclarativeRule(rule)) {
    return { eligible: false, reason: 'INVALID_RULE_SCHEMA' };
  }
  if (rule.requireVerified && !input.isVerifiedSource) {
    return { eligible: false, reason: 'SOURCE_NOT_VERIFIED' };
  }
  if (rule.excludeWalkover && input.isWalkover) {
    return { eligible: false, reason: 'WALKOVER_EXCLUDED' };
  }
  if (rule.seasonWindow && input.eventOccurredAt) {
    const t = Date.parse(input.eventOccurredAt);
    const start = Date.parse(rule.seasonWindow.startsAt);
    const end = Date.parse(rule.seasonWindow.endsAt);
    if (Number.isNaN(t) || t < start || t > end) {
      return { eligible: false, reason: 'OUTSIDE_SEASON_WINDOW' };
    }
  }

  const actual = input.metrics[rule.metric];
  if (actual === undefined) {
    return { eligible: false, reason: 'METRIC_MISSING' };
  }

  switch (rule.operator) {
    case 'gte':
      return { eligible: Number(actual) >= Number(rule.threshold) };
    case 'gt':
      return { eligible: Number(actual) > Number(rule.threshold) };
    case 'lte':
      return { eligible: Number(actual) <= Number(rule.threshold) };
    case 'eq':
      return { eligible: actual === rule.threshold };
    case 'in':
      return { eligible: Array.isArray(rule.threshold) && rule.threshold.includes(actual) };
    default:
      return { eligible: false, reason: 'UNSUPPORTED_OPERATOR' };
  }
}

/** Doubles / team achievements award each player in the roster individually. */
export function expandRosterRecipients(rosterPlayerIds: string[]): string[] {
  return [...new Set(rosterPlayerIds.filter((id) => typeof id === 'string' && id.trim().length > 0))];
}

/** Progressive tier resolver (returns highest achieved level_order). */
export function resolveProgressiveTier(
  levels: ProgressiveLevelSpec[],
  currentValue: number,
): ProgressiveLevelSpec | null {
  const sorted = [...levels].sort((a, b) => a.levelOrder - b.levelOrder);
  let matched: ProgressiveLevelSpec | null = null;
  for (const lvl of sorted) {
    if (currentValue >= lvl.threshold) {
      matched = lvl;
    }
  }
  return matched;
}

/** Back-to-Back Champion streak evaluator (skips cancelled tournaments; breaks on non-win or reversed result). */
export interface FinalizedTournamentRecord {
  tournamentId: string;
  finalizedAt: string;
  status: 'finalized' | 'cancelled' | 'reversed';
  championPlayerIds: string[];
}

export function hasBackToBackChampionship(
  orderedTournaments: FinalizedTournamentRecord[],
  playerId: string,
): boolean {
  const valid = [...orderedTournaments]
    .filter((t) => t.status === 'finalized')
    .sort((a, b) => Date.parse(a.finalizedAt) - Date.parse(b.finalizedAt));

  let streak = 0;
  for (const t of valid) {
    if (t.championPlayerIds.includes(playerId)) {
      streak += 1;
      if (streak >= 2) return true;
    } else {
      streak = 0;
    }
  }
  return false;
}

/** Reevaluation when source result is corrected/invalidated. */
export function shouldRevokeOnCorrection(
  rule: DeclarativeTitleRule,
  correctedInput: PlayerTitleMetrics,
): boolean {
  return !evaluateDeclarativeRule(rule, correctedInput).eligible;
}

export function buildTitleAwardIdempotencyKey(
  definitionId: string,
  playerId: string,
  sourceEventId: string,
  ruleVersion: number,
): string {
  return `title-award:${definitionId}:player:${playerId}:src:${sourceEventId}:v${ruleVersion}`;
}

export function buildCollectorXpIdempotencyKey(
  titleAwardId: string,
  policyVersion: string,
): string {
  return `title-award:${titleAwardId}:collector-policy:${policyVersion}`;
}

/** Server-authoritative Avatar Frame helpers (ADR-18). */
export interface UnlockedFrameRecord {
  frameId: string;
  sourceAwardId: string | null;
  sourceAwardStatus: 'approved' | 'revoked' | 'pending';
}

export function canEquipFrame(
  unlockedFrames: UnlockedFrameRecord[],
  targetFrameId: string,
): boolean {
  return unlockedFrames.some(
    (f) => f.frameId === targetFrameId && (f.sourceAwardId === null || f.sourceAwardStatus === 'approved'),
  );
}

export function resolveEquippedFrameAfterRevoke(
  currentEquippedFrameId: string | null,
  remainingUnlockedFrames: UnlockedFrameRecord[],
): string | null {
  if (!currentEquippedFrameId) return null;
  return canEquipFrame(remainingUnlockedFrames, currentEquippedFrameId) ? currentEquippedFrameId : null;
}

/** 3-Tier Privacy Filter for Visitor Trophy Cabinet (Opt-in Public, ADR-18). */
export type CabinetVisibility = 'public' | 'club_only' | 'private';
export type ItemVisibility = 'inherit' | 'public' | 'club_only' | 'private';

export interface PrivacyFilterItem {
  id: string;
  clubId: string | null;
  status: 'approved' | 'granted' | 'pending' | 'revoked';
  visibility: ItemVisibility;
}

export function filterTrophyCabinetForViewer<T extends PrivacyFilterItem>(
  items: T[],
  opts: {
    cabinetVisibility: CabinetVisibility;
    isOwner: boolean;
    sharedActiveClubIds: string[];
  },
): T[] {
  if (opts.isOwner) return items;
  if (opts.cabinetVisibility === 'private') return [];

  const sharedSet = new Set(opts.sharedActiveClubIds);
  const sharesAnyClub = sharedSet.size > 0;

  if (opts.cabinetVisibility === 'club_only' && !sharesAnyClub) {
    return [];
  }

  return items.filter((item) => {
    if (item.status !== 'approved' && item.status !== 'granted') return false;
    if (item.visibility === 'private') return false;
    if (opts.cabinetVisibility === 'public') {
      if (item.visibility === 'inherit' || item.visibility === 'public') return true;
      return item.visibility === 'club_only' && sharesAnyClub && (!item.clubId || sharedSet.has(item.clubId));
    }
    // cabinetVisibility === 'club_only' & sharesAnyClub
    return (!item.clubId || sharedSet.has(item.clubId));
  });
}
