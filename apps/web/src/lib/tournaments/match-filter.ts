import {
  matchesSearchQuery,
  normalizeVietnameseText,
} from './tournament-filter';

export type MatchStatusFilter = 'all' | 'pending' | 'in_progress' | 'completed';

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
