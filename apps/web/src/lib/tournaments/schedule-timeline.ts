import { compareCourtNamesNaturally } from './match-filter';

export interface TimelineSortableMatch {
  id: string;
  category_id: string;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  status: string;
  court_id: string | null;
  court_label?: string | null;
  scheduled_time: string | null;
  bracket_meta?: Record<string, unknown> | null;
}

export interface TimelineCourtSource {
  id: string;
  name: string;
  display_order?: number | null;
}

export interface TimelineSlotGroup<T extends TimelineSortableMatch> {
  key: string;
  isUnscheduled: boolean;
  timeLabel: string;
  turnLabel: string | null;
  dateKey: string | null;
  hasLive: boolean;
  courtCount: number;
  badgeText: string;
  matches: T[];
}

const vnTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const vnDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Format an ISO timestamp as HH:mm in Vietnam timezone (Asia/Ho_Chi_Minh),
 * preventing UTC/local hydration shifts between SSR and client browsers.
 */
export function formatVietnamTimeHm(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = vnTimeFormatter.formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '';
  if (!hour || !minute) return vnTimeFormatter.format(d);
  return `${hour}:${minute}`;
}

export function formatVietnamDateKey(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return vnDateFormatter.format(d);
}

/**
 * Map court IDs to their numeric display_order (falling back to array index + 1).
 */
export function buildCourtOrderMap(
  courts: ReadonlyArray<TimelineCourtSource> = [],
): Map<string, number> {
  const map = new Map<string, number>();
  courts.forEach((c, idx) => {
    if (!c?.id) return;
    const order =
      typeof c.display_order === 'number' && Number.isFinite(c.display_order)
        ? c.display_order
        : idx + 1;
    map.set(c.id, order);
  });
  return map;
}

function getParsedTimeMs(iso: string | null | undefined): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

function getCourtDisplayName(
  match: Pick<TimelineSortableMatch, 'court_id' | 'court_label'>,
  courtNameMap?: Map<string, string> | null,
): string {
  if (match.court_id) {
    const mapped = courtNameMap?.get(match.court_id);
    if (mapped) return mapped;
  }
  if (typeof match.court_label === 'string' && match.court_label.trim()) {
    return match.court_label.trim();
  }
  return '';
}

/**
 * Sort matches strictly by:
 * 1) scheduled_time ASC NULLS LAST
 * 2) court display_order ASC (then natural Vietnamese court name, unassigned last)
 * 3) round ASC
 * 4) match_index ASC
 */
export function sortMatchesChronologically<T extends TimelineSortableMatch>(
  matches: ReadonlyArray<T>,
  courtOrderMap?: Map<string, number> | null,
  courtNameMap?: Map<string, string> | null,
): T[] {
  return [...matches].sort((a, b) => {
    const ta = getParsedTimeMs(a.scheduled_time);
    const tb = getParsedTimeMs(b.scheduled_time);
    if (ta !== tb) return ta - tb;

    const oa =
      a.court_id && courtOrderMap?.has(a.court_id)
        ? courtOrderMap.get(a.court_id)!
        : Number.POSITIVE_INFINITY;
    const ob =
      b.court_id && courtOrderMap?.has(b.court_id)
        ? courtOrderMap.get(b.court_id)!
        : Number.POSITIVE_INFINITY;
    if (oa !== ob) return oa - ob;

    const na = getCourtDisplayName(a, courtNameMap);
    const nb = getCourtDisplayName(b, courtNameMap);
    if (na && nb && na !== nb) {
      return compareCourtNamesNaturally(na, nb);
    }
    if (na && !nb) return -1;
    if (!na && nb) return 1;

    const ra = Number.isFinite(a.round) ? a.round : 0;
    const rb = Number.isFinite(b.round) ? b.round : 0;
    if (ra !== rb) return ra - rb;

    const ia = Number.isFinite(a.match_index) ? a.match_index : 0;
    const ib = Number.isFinite(b.match_index) ? b.match_index : 0;
    return ia - ib;
  });
}

export function isMatchLiveStatus(status: string | null | undefined): boolean {
  const norm = typeof status === 'string' ? status.trim().toLowerCase() : '';
  return norm === 'in_progress' || norm === 'calling' || norm === 'live';
}

function formatTurnLabelFromMeta(
  bracketMeta: Record<string, unknown> | null | undefined,
): string | null {
  const raw = bracketMeta?.turn_code;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^L0*(\d+)$/i.exec(trimmed);
  if (match) return `Lượt ${match[1]}`;
  return trimmed;
}

/**
 * Group chronologically sorted matches into timeline slots keyed by Vietnam date + HH:mm.
 * Unscheduled matches (scheduled_time == null) are collected in one final group.
 */
export function groupMatchesIntoTimelineSlots<T extends TimelineSortableMatch>(
  matches: ReadonlyArray<T>,
  courtOrderMap?: Map<string, number> | null,
  courtNameMap?: Map<string, string> | null,
  slotNumberMap?: Map<string, number> | null,
): TimelineSlotGroup<T>[] {
  const sorted = sortMatchesChronologically(matches, courtOrderMap, courtNameMap);
  const groups = new Map<string, TimelineSlotGroup<T>>();
  let unscheduled: TimelineSlotGroup<T> | null = null;

  for (const m of sorted) {
    const timeLabel = formatVietnamTimeHm(m.scheduled_time);
    const dateKey = formatVietnamDateKey(m.scheduled_time);
    const isUnscheduled = !m.scheduled_time || !timeLabel;

    if (isUnscheduled) {
      if (!unscheduled) {
        unscheduled = {
          key: 'unscheduled',
          isUnscheduled: true,
          timeLabel: 'Chưa xếp khung giờ',
          turnLabel: null,
          dateKey: null,
          hasLive: false,
          courtCount: 0,
          badgeText: '0 trận',
          matches: [],
        };
      }
      unscheduled.matches.push(m);
      if (isMatchLiveStatus(m.status)) unscheduled.hasLive = true;
      continue;
    }

    const key = `${dateKey}|${timeLabel}`;
    let group = groups.get(key);
    if (!group) {
      const metaTurn = formatTurnLabelFromMeta(m.bracket_meta);
      const fallbackSlot = m.scheduled_time ? slotNumberMap?.get(m.scheduled_time) : null;
      group = {
        key,
        isUnscheduled: false,
        timeLabel,
        turnLabel: metaTurn ?? (fallbackSlot ? `Lượt ${fallbackSlot}` : null),
        dateKey,
        hasLive: false,
        courtCount: 0,
        badgeText: '',
        matches: [],
      };
      groups.set(key, group);
    } else if (!group.turnLabel) {
      const metaTurn = formatTurnLabelFromMeta(m.bracket_meta);
      if (metaTurn) group.turnLabel = metaTurn;
    }

    group.matches.push(m);
    if (isMatchLiveStatus(m.status)) group.hasLive = true;
  }

  const finalizeGroup = (g: TimelineSlotGroup<T>): TimelineSlotGroup<T> => {
    const distinctCourts = new Set<string>();
    for (const m of g.matches) {
      const label = getCourtDisplayName(m, courtNameMap) || m.court_id || '';
      if (label) distinctCourts.add(label);
    }
    const courtCount = distinctCourts.size;
    const badgeText =
      courtCount > 0 ? `${courtCount} sân` : `${g.matches.length} trận`;
    return {
      ...g,
      courtCount,
      badgeText,
    };
  };

  const result = Array.from(groups.values()).map(finalizeGroup);
  if (unscheduled) {
    result.push({
      ...unscheduled,
      courtCount: 0,
      badgeText: `${unscheduled.matches.length} trận`,
    });
  }
  return result;
}

/**
 * Resolve a compact single-line display label for side A/B of a match.
 * Uses real team name when assigned; falls back to knockout source_label_a/b.
 */
export function resolveTeamDisplayLabel(
  match: Pick<TimelineSortableMatch, 'team1_id' | 'team2_id' | 'bracket_meta'>,
  side: 'a' | 'b',
  teamMap: Map<string, string>,
  rosterByTeam?: Map<string, string[]> | null,
): string {
  const teamId = side === 'a' ? match.team1_id : match.team2_id;
  if (teamId) {
    const explicit = teamMap.get(teamId)?.trim();
    if (explicit) return explicit;
    const roster = rosterByTeam?.get(teamId)?.filter(Boolean) ?? [];
    if (roster.length > 0) return roster.join(' – ');
    return 'TBD';
  }

  const sourceKey = side === 'a' ? 'source_label_a' : 'source_label_b';
  const sourceLabel = match.bracket_meta?.[sourceKey];
  if (typeof sourceLabel === 'string' && sourceLabel.trim()) {
    return sourceLabel.trim();
  }
  return 'Chờ kết quả';
}

/**
 * Resolve category + optional knockout round label (e.g. "Đôi Nam A • Bán kết").
 */
export function resolveMatchCategoryBadge(
  match: Pick<TimelineSortableMatch, 'category_id' | 'bracket_meta'>,
  categoryMap?: Map<string, string> | null,
): string {
  const catName = categoryMap?.get(match.category_id)?.trim() ?? '';
  const stage = match.bracket_meta?.stage;
  const roundName =
    typeof match.bracket_meta?.round_name === 'string'
      ? match.bracket_meta.round_name.trim()
      : '';

  if (stage === 'knockout' && roundName) {
    return catName ? `${catName} • ${roundName}` : roundName;
  }
  return catName;
}

export function getMatchRefereeLabel(
  match: Pick<TimelineSortableMatch, 'bracket_meta'>,
): string | null {
  const ref = match.bracket_meta?.referee_label;
  if (typeof ref === 'string' && ref.trim()) {
    return ref.trim();
  }
  return null;
}
