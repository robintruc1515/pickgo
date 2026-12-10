export interface GuestPlayerDeleteImpact {
  player_id: string;
  player_name: string;
  club_id: string | null;
  is_archived: boolean;
  is_ghost: boolean;
  matches_count: number;
  teams_count: number;
  tournaments_count: number;
  registrations_count: number;
  awards_count: number;
  finance_count: number;
  attendance_count: number;
  other_clubs_count: number;
  can_hard_delete: boolean;
}

export function canManageGuestPlayerDeletion({
  role,
  isPlatformAdmin = false,
}: {
  role?: 'owner' | 'admin' | 'member' | string | null;
  isPlatformAdmin?: boolean;
}): boolean {
  if (isPlatformAdmin) return true;
  return role === 'owner' || role === 'admin';
}

export function buildGuestDeleteImpactLines(
  impact: Partial<GuestPlayerDeleteImpact> | null | undefined,
): string[] {
  if (!impact) return [];
  const lines: string[] = [];

  if ((impact.matches_count ?? 0) > 0) {
    lines.push(`${impact.matches_count} trận đấu`);
  }
  if ((impact.tournaments_count ?? 0) > 0) {
    lines.push(`${impact.tournaments_count} giải đấu`);
  } else if ((impact.teams_count ?? 0) > 0) {
    lines.push(`${impact.teams_count} đội / kèo thi đấu`);
  }
  if ((impact.registrations_count ?? 0) > 0) {
    lines.push(`${impact.registrations_count} đơn đăng ký giải`);
  }
  if ((impact.awards_count ?? 0) > 0) {
    lines.push(`${impact.awards_count} cúp / danh hiệu`);
  }
  if ((impact.finance_count ?? 0) > 0) {
    lines.push(`${impact.finance_count} bản ghi quỹ / lệ phí`);
  }
  if ((impact.attendance_count ?? 0) > 0) {
    lines.push(`${impact.attendance_count} lượt điểm danh sinh hoạt`);
  }
  if ((impact.other_clubs_count ?? 0) > 0) {
    lines.push(`${impact.other_clubs_count} CLB khác`);
  }

  return lines;
}
