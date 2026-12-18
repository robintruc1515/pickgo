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

export interface ExpiredCleanupCandidateItem {
  id: string;
  name: string;
  slug?: string | null;
  club_name?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  status?: string | null;
  teams_count?: number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

export interface ExpiredCleanupSkippedItem {
  id: string;
  name: string;
  start_date?: string | null;
  reason: string;
}

export interface ExpiredCleanupPreviewResult {
  dry_run: boolean;
  cutoff_date: string;
  purge_before: string;
  archive_grace_days: number;
  purge_after_days: number;
  to_archive_count: number;
  archived_count: number;
  archived_tournaments: ExpiredCleanupCandidateItem[];
  to_purge_count: number;
  purged_count: number;
  purged_tournaments: ExpiredCleanupCandidateItem[];
  skipped_reasons: ExpiredCleanupSkippedItem[];
}

export function getTodayIsoVietnam(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function parseIsoDayUtcMs(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const dateOnly = isoDate.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns remaining whole days before auto-archive for expired unplayed tournaments.
 * Returns `null` when protected, exempted, cancelled/completed/in_progress, or not yet expired.
 * Returns `0` when already past the grace cutoff and pending next daily cron sweep.
 */
export function computeExpiredGraceCountdown({
  startDate,
  endDate,
  status,
  autoCleanupExempt = false,
  hasStartedMatches = false,
  todayIsoVN,
  graceDays = 3,
}: {
  startDate?: string | null;
  endDate?: string | null;
  status: string;
  autoCleanupExempt?: boolean;
  hasStartedMatches?: boolean;
  todayIsoVN?: string;
  graceDays?: number;
}): number | null {
  if (autoCleanupExempt || hasStartedMatches) return null;
  const normalized = (status || '').toLowerCase();
  if (['in_progress', 'completed', 'archived', 'cancelled'].includes(normalized)) {
    return null;
  }

  const effectiveIso = endDate || startDate;
  const effectiveMs = parseIsoDayUtcMs(effectiveIso);
  const todayMs = parseIsoDayUtcMs(todayIsoVN ?? getTodayIsoVietnam());
  if (effectiveMs === null || todayMs === null) return null;

  const daysPast = Math.floor((todayMs - effectiveMs) / 86_400_000);
  if (daysPast <= 0) return null;

  if (daysPast > graceDays) return 0;
  return Math.max(1, graceDays - daysPast + 1);
}

/**
 * Computes remaining whole days before a tournament auto-archived by cron (`auto_expired_%`)
 * is permanently purged (default 7 days after `deleted_at`).
 */
export function computeAutoPurgeRemainingDays(
  deletedAt: string | null | undefined,
  deleteReason: string | null | undefined,
  purgeAfterDays = 7,
  nowMs = Date.now(),
): number | null {
  if (!deletedAt || !deleteReason || !deleteReason.startsWith('auto_expired_')) {
    return null;
  }
  const deletedMs = Date.parse(deletedAt);
  if (!Number.isFinite(deletedMs)) return null;
  const purgeAtMs = deletedMs + Math.max(1, purgeAfterDays) * 86_400_000;
  return Math.max(0, Math.ceil((purgeAtMs - nowMs) / 86_400_000));
}
