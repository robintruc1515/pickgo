import { formatVietnamHHMM } from './team-battle-frames';

export interface CourtQueueCandidate<T> {
  item: T;
  courtId: string | null;
  status: string | null | undefined;
  hasBothTeams: boolean;
  scheduledAt: string | null | undefined;
  scheduleSlotCode?: string | null;
  isGroupStage: boolean;
  slotOrder?: number | null;
  round?: number | null;
  matchIndex?: number | null;
  hasDraft?: boolean;
  queuePriority?: number | null;
}

const TERMINAL_STATUSES = new Set([
  'confirmed',
  'completed',
  'cancelled',
  'walkover',
  'forfeit',
]);

export function isTerminalCourtQueueStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return TERMINAL_STATUSES.has(status.toLowerCase());
}

export function getCourtQueueStatusRank(
  status: string | null | undefined,
  hasDraft = false,
): number {
  switch ((status ?? '').toLowerCase()) {
    case 'in_progress':
      return 0;
    case 'calling':
      return 1;
    case 'submitted':
      return 2;
    case 'scheduled':
    case 'pending':
    default:
      return hasDraft ? 2 : 3;
  }
}

export function getScheduleSlotRank(
  code: string | null | undefined,
): [number, number, string] {
  const trimmed = (code ?? '').trim().toUpperCase();
  if (!trimmed) return [5, 0, ''];

  const kMatch = /^K(\d+)$/i.exec(trimmed);
  if (kMatch) {
    return [0, Number.parseInt(kMatch[1], 10), trimmed];
  }

  const semiMatch = /^(QF|TK|BK|SF)(\d*)$/i.exec(trimmed);
  if (semiMatch) {
    const prefix = semiMatch[1].toUpperCase();
    const num = semiMatch[2] ? Number.parseInt(semiMatch[2], 10) : 0;
    const base = prefix === 'QF' || prefix === 'TK' ? 100 : 200;
    return [1, base + num, trimmed];
  }

  if (/^(KO-?3RD|3RD|H3)/i.test(trimmed)) {
    return [2, 0, trimmed];
  }

  if (/^(KO-?FINAL|FINAL|CK)/i.test(trimmed)) {
    return [3, 0, trimmed];
  }

  return [4, 0, trimmed];
}

export function compareScheduleSlotCode(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const rankA = getScheduleSlotRank(a);
  const rankB = getScheduleSlotRank(b);
  if (rankA[0] !== rankB[0]) return rankA[0] - rankB[0];
  if (rankA[1] !== rankB[1]) return rankA[1] - rankB[1];
  return rankA[2].localeCompare(rankB[2], undefined, { numeric: true });
}

function parseScheduledAtMs(scheduledAt: string | null | undefined): number {
  if (!scheduledAt) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(scheduledAt);
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

export function compareCourtQueueItems<T>(
  a: CourtQueueCandidate<T>,
  b: CourtQueueCandidate<T>,
): number {
  const statusDiff =
    getCourtQueueStatusRank(a.status, Boolean(a.hasDraft)) -
    getCourtQueueStatusRank(b.status, Boolean(b.hasDraft));
  if (statusDiff !== 0) return statusDiff;

  const readyDiff = (a.hasBothTeams ? 0 : 1) - (b.hasBothTeams ? 0 : 1);
  if (readyDiff !== 0) return readyDiff;

  const prioA =
    typeof a.queuePriority === 'number' && Number.isFinite(a.queuePriority)
      ? a.queuePriority
      : Number.POSITIVE_INFINITY;
  const prioB =
    typeof b.queuePriority === 'number' && Number.isFinite(b.queuePriority)
      ? b.queuePriority
      : Number.POSITIVE_INFINITY;
  if (prioA !== prioB) return prioA - prioB;

  const timeA = parseScheduledAtMs(a.scheduledAt);
  const timeB = parseScheduledAtMs(b.scheduledAt);
  if (timeA !== timeB) return timeA - timeB;

  const slotDiff = compareScheduleSlotCode(a.scheduleSlotCode, b.scheduleSlotCode);
  if (slotDiff !== 0) return slotDiff;

  const stageDiff = (a.isGroupStage ? 0 : 1) - (b.isGroupStage ? 0 : 1);
  if (stageDiff !== 0) return stageDiff;

  const slotOrderDiff = (a.slotOrder ?? 999) - (b.slotOrder ?? 999);
  if (slotOrderDiff !== 0) return slotOrderDiff;

  const roundDiff = (a.round ?? 999) - (b.round ?? 999);
  if (roundDiff !== 0) return roundDiff;

  return (a.matchIndex ?? 999) - (b.matchIndex ?? 999);
}

export function selectCourtLiveQueue<T>(
  candidates: CourtQueueCandidate<T>[],
  courtId: string,
): T[] {
  return candidates
    .filter((c) => c.courtId === courtId && !isTerminalCourtQueueStatus(c.status))
    .sort(compareCourtQueueItems)
    .map((c) => c.item);
}

export function formatScheduleSlotBadge(
  scheduledAt: string | null | undefined,
  scheduleSlotCode: string | null | undefined,
): string {
  const hhmm = formatVietnamHHMM(scheduledAt);
  const code = (scheduleSlotCode ?? '').trim();
  if (hhmm && code) return `${hhmm} • ${code}`;
  return hhmm || code;
}
