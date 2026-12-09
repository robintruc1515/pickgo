import {
  matchesSearchQuery,
  normalizeVietnameseText,
} from './tournament-filter';

export type MatchStatusFilter = 'all' | 'pending' | 'in_progress' | 'completed';

export const UNASSIGNED_COURT_FILTER = '__unassigned__' as const;
export type MatchCourtFilter = 'all' | typeof UNASSIGNED_COURT_FILTER | string;

export interface CourtFilterOption {
  id: string;
  name: string;
  matchCount: number;
  hasLive: boolean;
  isUnassigned?: boolean;
}

export interface CourtFilterSource {
  id: string;
  name: string;
  is_active?: boolean;
  status?: string | null;
}

export interface MatchFilterableItem {
  id: string;
  category_id?: string | null;
  round: number;
  team1_id: string | null;
  team2_id: string | null;
  status: string | null | undefined;
  court_id?: string | null;
}

export interface MatchFilterOptions {
  search?: string | null;
  statusFilter?: MatchStatusFilter;
  roundFilter?: number | 'all';
  courtFilter?: MatchCourtFilter;
  onlyMine?: boolean;
  myTeamIds?: Set<string> | null;
  teamMap?: Map<string, string> | null;
  rosterByTeam?: Map<string, string[]> | null;
  teamMembersByTeam?: Map<string, Array<{ name?: string | null; nickname?: string | null }>> | null;
  courtMap?: Map<string, string> | null;
  categoryMap?: Map<string, string> | null;
}

/**
 * Normalize Vietnamese text safely for case- and diacritic-insensitive matching.
 */
export function safeNormalizeVi(input: unknown): string {
  return normalizeVietnameseText(input);
}

/**
 * Match a raw match status against one of the UI filter pills.
 */
export function matchesStatusFilter(
  status: unknown,
  filter: MatchStatusFilter,
): boolean {
  if (filter === 'all') return true;
  const normStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (filter === 'pending') {
    return (
      normStatus === '' ||
      normStatus === 'pending' ||
      normStatus === 'scheduled' ||
      normStatus === 'calling'
    );
  }
  if (filter === 'in_progress') {
    return (
      normStatus === 'in_progress' ||
      normStatus === 'live' ||
      normStatus === 'submitted'
    );
  }
  return (
    normStatus === 'completed' ||
    normStatus === 'confirmed' ||
    normStatus === 'walkover'
  );
}

function collectTeamSearchFields(
  teamId: string | null | undefined,
  teamMap?: Map<string, string> | null,
  rosterByTeam?: Map<string, string[]> | null,
  teamMembersByTeam?: Map<string, Array<{ name?: string | null; nickname?: string | null }>> | null,
): unknown[] {
  if (!teamId) return [];
  const fields: unknown[] = [teamMap?.get(teamId) ?? ''];

  const rosterNames = rosterByTeam?.get(teamId);
  if (Array.isArray(rosterNames)) {
    fields.push(rosterNames);
  }

  const members = teamMembersByTeam?.get(teamId);
  if (Array.isArray(members)) {
    for (const member of members) {
      fields.push(member?.name ?? '', member?.nickname ?? '');
    }
  }

  return fields;
}

/**
 * Filter tournament matches safely against search query, status pill, round pill,
 * and "My matches" toggle without throwing on null/undefined fields or missing maps.
 */
export function filterMatchesSafely<T extends MatchFilterableItem>(
  matches: T[] | null | undefined,
  options: MatchFilterOptions,
): T[] {
  const safeMatches = Array.isArray(matches) ? matches : [];
  if (safeMatches.length === 0) return [];

  const {
    search = '',
    statusFilter = 'all',
    roundFilter = 'all',
    courtFilter = 'all',
    onlyMine = false,
    myTeamIds,
    teamMap,
    rosterByTeam,
    teamMembersByTeam,
    courtMap,
    categoryMap,
  } = options;

  return safeMatches.filter((m) => {
    if (!m) return false;

    if (onlyMine && myTeamIds && myTeamIds.size > 0) {
      const isMine =
        Boolean(m.team1_id && myTeamIds.has(m.team1_id)) ||
        Boolean(m.team2_id && myTeamIds.has(m.team2_id));
      if (!isMine) return false;
    }

    if (roundFilter !== 'all' && m.round !== roundFilter) {
      return false;
    }

    if (courtFilter && courtFilter !== 'all') {
      if (courtFilter === UNASSIGNED_COURT_FILTER) {
        if (m.court_id) return false;
      } else if (m.court_id !== courtFilter) {
        return false;
      }
    }

    if (!matchesStatusFilter(m.status, statusFilter)) {
      return false;
    }

    if (normalizeVietnameseText(search)) {
      const searchFields: unknown[] = [
        ...collectTeamSearchFields(m.team1_id, teamMap, rosterByTeam, teamMembersByTeam),
        ...collectTeamSearchFields(m.team2_id, teamMap, rosterByTeam, teamMembersByTeam),
        m.court_id ? (courtMap?.get(m.court_id) ?? '') : '',
        m.category_id ? (categoryMap?.get(m.category_id) ?? '') : '',
        Number.isFinite(m.round) ? [`v${m.round}`, `vong ${m.round}`] : '',
      ];
      if (!matchesSearchQuery(search, searchFields)) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Natural sort for Vietnamese court labels so "Sân 2" comes before "Sân 10".
 */
export function compareCourtNamesNaturally(a: string, b: string): number {
  return a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
}

/**
 * Collect operational tournament courts and any courts referenced in matches,
 * sorted naturally (Sân 1..Sân 10), plus "Chưa xếp sân" if needed.
 */
export function buildCourtFilterOptions(
  matches: ReadonlyArray<Pick<MatchFilterableItem, 'court_id' | 'status'>>,
  courts: ReadonlyArray<CourtFilterSource> = [],
  courtMap?: Map<string, string> | null,
): CourtFilterOption[] {
  const counts = new Map<string, { total: number; hasLive: boolean }>();
  let unassignedCount = 0;
  let unassignedLive = false;

  for (const m of matches) {
    if (!m) continue;
    const isLive = matchesStatusFilter(m.status, 'in_progress');
    if (!m.court_id) {
      unassignedCount += 1;
      if (isLive) unassignedLive = true;
      continue;
    }
    const prev = counts.get(m.court_id) ?? { total: 0, hasLive: false };
    prev.total += 1;
    if (isLive) prev.hasLive = true;
    counts.set(m.court_id, prev);
  }

  const candidateNames = new Map<string, string>();
  for (const c of courts) {
    if (!c?.id) continue;
    const isOperational =
      c.is_active !== false && c.status !== 'maintenance' && c.status !== 'disabled';
    if (isOperational || counts.has(c.id)) {
      candidateNames.set(c.id, c.name || courtMap?.get(c.id) || 'Sân');
    }
  }
  for (const courtId of counts.keys()) {
    if (!candidateNames.has(courtId)) {
      candidateNames.set(courtId, courtMap?.get(courtId) || 'Sân');
    }
  }

  const sortedCourts: CourtFilterOption[] = Array.from(candidateNames.entries())
    .map(([id, name]) => {
      const stat = counts.get(id);
      return {
        id,
        name,
        matchCount: stat?.total ?? 0,
        hasLive: Boolean(stat?.hasLive),
      };
    })
    .sort((a, b) => compareCourtNamesNaturally(a.name, b.name));

  if (unassignedCount > 0) {
    sortedCourts.push({
      id: UNASSIGNED_COURT_FILTER,
      name: 'Chưa xếp sân',
      matchCount: unassignedCount,
      hasLive: unassignedLive,
      isUnassigned: true,
    });
  }

  return sortedCourts;
}

const STATUS_HEADER_LABELS: Record<MatchStatusFilter, string> = {
  all: '',
  pending: 'Chờ đấu',
  in_progress: 'Đang đấu',
  completed: 'Đã xong',
};

export function formatScheduleZaloHeader({
  tournamentName,
  matchCount,
  courtLabel,
  roundFilter = 'all',
  statusFilter = 'all',
  search = '',
  onlyMine = false,
}: {
  tournamentName?: string | null;
  matchCount: number;
  courtLabel?: string | null;
  roundFilter?: number | 'all';
  statusFilter?: MatchStatusFilter;
  search?: string | null;
  onlyMine?: boolean;
}): string {
  const cleanTournament = tournamentName?.trim() ?? '';
  const cleanSearch = search?.trim() ?? '';
  const filterParts: string[] = [];

  if (courtLabel?.trim()) filterParts.push(courtLabel.trim());
  if (roundFilter !== 'all') filterParts.push(`V${roundFilter}`);
  if (statusFilter !== 'all' && STATUS_HEADER_LABELS[statusFilter]) {
    filterParts.push(STATUS_HEADER_LABELS[statusFilter]);
  }
  if (onlyMine) filterParts.push('Trận của tôi');
  if (cleanSearch) filterParts.push(`"${cleanSearch}"`);

  if (filterParts.length > 0) {
    const scope = filterParts.join(' • ');
    const tourSuffix = cleanTournament ? ` (${cleanTournament})` : '';
    return `📍 Lịch thi đấu — ${scope}${tourSuffix} • ${matchCount} trận`;
  }

  return cleanTournament
    ? `🎾 LỊCH THI ĐẤU — ${cleanTournament} (${matchCount} TRẬN)`
    : `🎾 LỊCH THI ĐẤU (${matchCount} TRẬN)`;
}
