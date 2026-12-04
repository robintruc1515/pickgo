export interface TournamentCardCategoryItem {
  id: string;
  name: string;
  type: string;
  format: string;
}

export interface TournamentCardTeamRow {
  id: string;
  category_id?: string | null;
  name?: string | null;
  withdrawn?: boolean | null;
  team_roster?: Array<{ id?: string; is_active?: boolean | null }> | null;
}

const CATEGORY_TYPE_VI: Record<string, string> = {
  mens_singles: 'Đơn nam',
  womens_singles: 'Đơn nữ',
  mens_doubles: 'Đôi nam',
  womens_doubles: 'Đôi nữ',
  mixed_doubles: 'Đôi nam nữ',
  open_doubles: 'Đôi mở rộng',
};

const DOUBLES_CATEGORY_TYPES = new Set([
  'mens_doubles',
  'womens_doubles',
  'mixed_doubles',
  'open_doubles',
]);

/**
 * Format category summary text for tournament cards (mobile-friendly).
 */
export function formatCategoryDisplayLabel(
  categories?: TournamentCardCategoryItem[] | null,
): string {
  if (!categories || categories.length === 0) {
    return 'Chưa cấu hình nội dung';
  }

  const first = categories[0]!;
  const typeLabel = CATEGORY_TYPE_VI[first.type] ?? '';
  const trimmedName = first.name?.trim() ?? '';

  let primaryLabel: string;
  if (!trimmedName) {
    primaryLabel = typeLabel || '1 nội dung';
  } else if (!typeLabel) {
    primaryLabel = trimmedName;
  } else if (trimmedName.toLowerCase().includes(typeLabel.toLowerCase())) {
    primaryLabel = trimmedName;
  } else {
    primaryLabel = `${typeLabel} • ${trimmedName}`;
  }

  if (categories.length === 1) {
    return primaryLabel;
  }

  const shortFirst = typeLabel || trimmedName || 'Nội dung 1';
  return `${shortFirst} +${categories.length - 1} nội dung khác`;
}

/**
 * Compute active team count and active athlete count for a tournament.
 * Uses active `team_roster` rows when present and falls back to doubles/singles heuristics.
 */
export function summarizeTournamentParticipants(
  categories?: TournamentCardCategoryItem[] | null,
  teams?: TournamentCardTeamRow[] | null,
): { teamsCount: number; playersCount: number } {
  const catTypeById = new Map((categories ?? []).map((c) => [c.id, c.type]));
  const activeTeams = (teams ?? []).filter((t) => !t.withdrawn);
  const teamsCount = activeTeams.length;

  let playersCount = 0;
  for (const team of activeTeams) {
    const activeRoster = (team.team_roster ?? []).filter((r) => r.is_active !== false);
    if (activeRoster.length > 0) {
      playersCount += activeRoster.length;
      continue;
    }

    const catType = team.category_id ? catTypeById.get(team.category_id) : undefined;
    if (catType && DOUBLES_CATEGORY_TYPES.has(catType)) {
      playersCount += 2;
    } else if (
      team.name &&
      (team.name.includes('–') || team.name.includes('+') || team.name.includes(' - '))
    ) {
      playersCount += 2;
    } else {
      playersCount += 1;
    }
  }

  return { teamsCount, playersCount };
}
