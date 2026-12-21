export const TOURNAMENT_NAME_MIN_LENGTH = 3;
export const TOURNAMENT_NAME_MAX_LENGTH = 120;

export function normalizeTournamentNameInput(raw: string | null | undefined): string {
  return (raw ?? '').trim().replace(/\s+/g, ' ');
}

export interface TournamentNameValidationResult {
  valid: boolean;
  cleaned: string;
  unchanged: boolean;
  error: string | null;
}

export function validateTournamentNameInput(
  raw: string | null | undefined,
  currentName: string,
): TournamentNameValidationResult {
  const cleaned = normalizeTournamentNameInput(raw);
  const normalizedCurrent = normalizeTournamentNameInput(currentName);

  if (!cleaned) {
    return {
      valid: false,
      cleaned,
      unchanged: false,
      error: 'Vui lòng nhập tên giải đấu.',
    };
  }

  if (cleaned.length < TOURNAMENT_NAME_MIN_LENGTH) {
    return {
      valid: false,
      cleaned,
      unchanged: false,
      error: `Tên giải đấu phải có ít nhất ${TOURNAMENT_NAME_MIN_LENGTH} ký tự.`,
    };
  }

  if (cleaned.length > TOURNAMENT_NAME_MAX_LENGTH) {
    return {
      valid: false,
      cleaned,
      unchanged: false,
      error: `Tên giải đấu tối đa ${TOURNAMENT_NAME_MAX_LENGTH} ký tự.`,
    };
  }

  return {
    valid: true,
    cleaned,
    unchanged: cleaned === normalizedCurrent,
    error: null,
  };
}

export function translateRenameTournamentError(message: string): string {
  if (message.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY') || message.includes('row-level security')) {
    return 'Chỉ Trưởng BTC, Điều phối viên, Ban Quản trị CLB hoặc Super Admin mới có quyền đổi tên giải.';
  }
  if (message.includes('INVALID_TOURNAMENT_NAME')) {
    return `Tên giải đấu phải từ ${TOURNAMENT_NAME_MIN_LENGTH} đến ${TOURNAMENT_NAME_MAX_LENGTH} ký tự.`;
  }
  if (message.includes('CANNOT_RENAME_ARCHIVED_TOURNAMENT')) {
    return 'Không thể đổi tên giải đấu đã lưu trữ hoặc đã bị xóa.';
  }
  if (message.includes('TOURNAMENT_NOT_FOUND')) {
    return 'Không tìm thấy giải đấu cần cập nhật.';
  }
  return `Không thể đổi tên giải: ${message}`;
}
