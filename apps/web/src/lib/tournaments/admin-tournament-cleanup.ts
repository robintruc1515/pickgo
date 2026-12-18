export interface TournamentDeleteImpact {
  tournament_id: string;
  tournament_name: string;
  slug: string;
  club_id: string | null;
  club_name: string | null;
  creator_name: string | null;
  status: string;
  start_date: string | null;
  created_at: string;
  deleted_at: string | null;
  delete_reason: string | null;
  logo_url: string | null;
  events_count: number;
  teams_count: number;
  registrations_count: number;
  total_matches_count: number;
  confirmed_matches_count: number;
  financial_entries_count: number;
  awards_count: number;
  orphan_ghosts_count: number;
  can_hard_delete: boolean;
  is_likely_junk: boolean;
  block_hard_delete_reasons: string[];
}

export interface TournamentCleanupTarget {
  id: string;
  name: string;
  slug?: string | null;
  clubName?: string | null;
}

export interface TournamentDeleteResult {
  mode: 'hard_delete' | 'archive' | 'restore';
  tournament_id: string;
  tournament_name: string;
  cleaned_ghosts_count?: number;
  logo_url?: string | null;
  deleted_at?: string | null;
}

export interface TournamentDeleteGuardState {
  canHardDelete: boolean;
  requiresExactNameConfirmation: boolean;
  isLikelyJunk: boolean;
  defaultCleanupGhosts: boolean;
}

export const TOURNAMENT_DELETE_REASON_CHIPS = [
  'Giải test / diễn tập',
  'Tạo trùng / nhầm',
  'Giải bỏ trống không đấu',
] as const;

export function evaluateTournamentDeleteGuard(
  impact: Pick<
    TournamentDeleteImpact,
    'can_hard_delete' | 'teams_count' | 'is_likely_junk'
  >,
): TournamentDeleteGuardState {
  const canHardDelete = Boolean(impact.can_hard_delete);
  const requiresExactNameConfirmation = canHardDelete && impact.teams_count > 0;
  return {
    canHardDelete,
    requiresExactNameConfirmation,
    isLikelyJunk: Boolean(impact.is_likely_junk),
    defaultCleanupGhosts: canHardDelete && impact.teams_count === 0,
  };
}

export function isExactTournamentNameMatch(
  input: string,
  expectedName: string,
): boolean {
  const cleanExpected = expectedName.trim();
  if (!cleanExpected) return false;
  return input.trim() === cleanExpected;
}

/**
 * Safely extracts a Supabase Storage object path inside `public-assets`
 * ONLY when it belongs to `tournament-logos/<tournamentId>/...`.
 */
export function extractPublicAssetLogoPath(
  logoUrl: string | null | undefined,
  tournamentId: string,
): string | null {
  if (!logoUrl || !tournamentId) return null;
  const trimmed = logoUrl.trim();
  if (!trimmed) return null;
  const prefix = `tournament-logos/${tournamentId}/`;
  if (trimmed.startsWith(prefix)) {
    return trimmed;
  }
  const marker = `/public-assets/${prefix}`;
  const idx = trimmed.indexOf(marker);
  if (idx !== -1) {
    const rawPath = trimmed.slice(idx + '/public-assets/'.length);
    return rawPath.split('?')[0] || null;
  }
  return null;
}

export function translateTournamentDeleteRpcError(rawMessage: string): string {
  const msg = rawMessage || '';
  if (msg.includes('FORBIDDEN_PLATFORM_ADMIN_ONLY')) {
    return 'Chỉ Super Admin mới có quyền xóa vĩnh viễn, lưu trữ hoặc khôi phục giải đấu.';
  }
  if (msg.includes('TOURNAMENT_NOT_FOUND')) {
    return 'Không tìm thấy giải đấu này hoặc giải đã bị xóa trước đó.';
  }
  if (msg.includes('CANNOT_HARD_DELETE_HAS_CONFIRMED_MATCHES')) {
    return 'Không thể xóa vĩnh viễn giải đã có trận đấu được chốt kết quả. Hãy dùng Lưu trữ / Ẩn giải.';
  }
  if (msg.includes('CANNOT_HARD_DELETE_HAS_FINANCIAL_RECORDS')) {
    return 'Không thể xóa vĩnh viễn giải đã phát sinh bản ghi sổ quỹ / lệ phí. Hãy dùng Lưu trữ / Ẩn giải.';
  }
  if (msg.includes('CANNOT_HARD_DELETE_HAS_AWARDS')) {
    return 'Không thể xóa vĩnh viễn giải đã trao cúp / danh hiệu. Hãy dùng Lưu trữ / Ẩn giải.';
  }
  return msg || 'Không thể thực hiện thao tác. Vui lòng thử lại.';
}
