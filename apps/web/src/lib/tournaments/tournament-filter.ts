export type TeamLinkFilter = 'all' | 'linked' | 'unlinked';
export type TeamGenderFilter = 'all' | 'male' | 'female';
export type TeamFeeFilter = 'all' | 'paid' | 'unpaid';
export type RegistrationStatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

export function normalizeTeamFeeStatus(
  raw?: string | null,
): 'unpaid' | 'partial' | 'paid' | 'waived' {
  const token = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (token === 'paid' || token === 'partial' || token === 'waived') {
    return token;
  }
  return 'unpaid';
}

export function isTeamFeeSettled(raw?: string | null): boolean {
  const status = normalizeTeamFeeStatus(raw);
  return status === 'paid' || status === 'waived';
}

export interface TeamFilterMember {
  name?: string | null;
  nickname?: string | null;
  gender?: string | null;
  player_id?: string | null;
  profile_id?: string | null;
}

export interface TeamFilterableItem {
  id: string;
  name?: string | null;
  seed?: number | null;
  gender?: string | null;
  withdrawn?: boolean | null;
  fee_status?: string | null;
  members?: TeamFilterMember[] | null;
}

export interface FilteredTeamEntry<T extends TeamFilterableItem> {
  team: T;
  originalIndex: number;
}

export interface RegistrationFilterableItem {
  id: string;
  category_id?: string | null;
  player_name?: string | null;
  partner_name?: string | null;
  preferred_partner_name?: string | null;
  phone?: string | null;
  preferred_partner_phone?: string | null;
  notes?: string | null;
  status?: string | null;
}

/**
 * Safely normalize any Vietnamese text into lowercase ASCII without diacritics
 * and collapsed whitespace. Never throws on null, undefined, or non-strings.
 */
export function normalizeVietnameseText(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  return trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectNormalizedStrings(value: unknown, out: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    const norm = normalizeVietnameseText(value);
    if (norm) out.push(norm);
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectNormalizedStrings(item, out);
    }
  }
}

/**
 * Null-safe case- and diacritic-insensitive search across one or more candidate fields.
 */
export function matchesSearchQuery(
  query: unknown,
  fields: ReadonlyArray<unknown>,
): boolean {
  const normQuery = normalizeVietnameseText(query);
  if (!normQuery) return true;
  if (!Array.isArray(fields) || fields.length === 0) return false;

  const chunks: string[] = [];
  for (const field of fields) {
    collectNormalizedStrings(field, chunks);
  }
  if (chunks.length === 0) return false;

  return chunks.join(' ').includes(normQuery);
}

function splitTeamNameSafe(teamName: string | null | undefined): string[] {
  const trimmed = (teamName ?? '').trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(/\s*(?:\s[-–—/&+]\s|[-–—/&+])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : [trimmed];
}

function normalizeGenderToken(raw: string | null | undefined): 'male' | 'female' | null {
  const norm = normalizeVietnameseText(raw);
  if (norm === 'male' || norm === 'nam' || norm === 'm') return 'male';
  if (norm === 'female' || norm === 'nu' || norm === 'f') return 'female';
  return null;
}

/**
 * Filter tournament teams/pairs safely across linked players, Ghost Players,
 * singles/doubles rosters, seed/slot numbers, account link status, and gender.
 */
export function filterTournamentTeams<T extends TeamFilterableItem>(
  teams: T[] | null | undefined,
  options: {
    search?: string | null;
    linkFilter?: TeamLinkFilter;
    genderFilter?: TeamGenderFilter;
    feeFilter?: TeamFeeFilter;
  },
): Array<FilteredTeamEntry<T>> {
  const safeTeams = Array.isArray(teams) ? teams : [];
  if (safeTeams.length === 0) return [];

  const {
    search = '',
    linkFilter = 'all',
    genderFilter = 'all',
    feeFilter = 'all',
  } = options;

  const results: Array<FilteredTeamEntry<T>> = [];

  for (let i = 0; i < safeTeams.length; i += 1) {
    const team = safeTeams[i];
    if (!team) continue;
    const originalIndex = i + 1;

    const members = Array.isArray(team.members) ? team.members : [];
    const splitNames = members.length > 0 ? [] : splitTeamNameSafe(team.name);

    const linkedCount = members.filter((mb) => Boolean(mb?.profile_id)).length;
    const totalPlayers = members.length > 0 ? members.length : Math.max(splitNames.length, 1);

    if (linkFilter === 'linked' && (totalPlayers === 0 || linkedCount < totalPlayers)) {
      continue;
    }
    if (linkFilter === 'unlinked' && linkedCount >= totalPlayers) {
      continue;
    }

    if (genderFilter !== 'all') {
      const memberGenders = members
        .map((mb) => normalizeGenderToken(mb?.gender))
        .filter((g): g is 'male' | 'female' => g !== null);
      const teamGender = normalizeGenderToken(team.gender);
      const effectiveGenders =
        memberGenders.length > 0 ? memberGenders : teamGender ? [teamGender] : [];
      if (!effectiveGenders.includes(genderFilter)) {
        continue;
      }
    }

    if (feeFilter === 'paid' && !isTeamFeeSettled(team.fee_status)) {
      continue;
    }
    if (feeFilter === 'unpaid' && isTeamFeeSettled(team.fee_status)) {
      continue;
    }

    const searchFields: unknown[] = [
      team.name ?? '',
      String(originalIndex),
      `#${originalIndex}`,
      team.seed ? `#${team.seed}` : null,
      splitNames,
      members.flatMap((mb) => [mb?.name ?? '', mb?.nickname ?? '']),
    ];

    if (!matchesSearchQuery(search, searchFields)) {
      continue;
    }

    results.push({ team, originalIndex });
  }

  return results;
}

/**
 * Filter tournament registration rows safely across player/partner names,
 * category names, notes, status, and optional BTC-visible phone numbers.
 */
export function filterTournamentRegistrations<T extends RegistrationFilterableItem>(
  registrations: T[] | null | undefined,
  options: {
    search?: string | null;
    statusFilter?: RegistrationStatusFilter;
    categoryMap?: Map<string, string> | null;
    includePhone?: boolean;
  },
): T[] {
  const safeRegs = Array.isArray(registrations) ? registrations : [];
  if (safeRegs.length === 0) return [];

  const {
    search = '',
    statusFilter = 'all',
    categoryMap,
    includePhone = false,
  } = options;

  return safeRegs.filter((r) => {
    if (!r) return false;
    const statusNorm = typeof r.status === 'string' ? r.status.trim().toLowerCase() : 'pending';
    if (statusFilter !== 'all' && statusNorm !== statusFilter) {
      return false;
    }

    const categoryName = r.category_id ? (categoryMap?.get(r.category_id) ?? '') : '';
    return matchesSearchQuery(search, [
      r.player_name ?? '',
      r.partner_name ?? '',
      r.preferred_partner_name ?? '',
      r.notes ?? '',
      categoryName,
      includePhone ? (r.phone ?? '') : '',
      includePhone ? (r.preferred_partner_phone ?? '') : '',
    ]);
  });
}
