import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind classes safely */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Slugify text – handle Vietnamese diacritics */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/* ------------------------------------------------------------------ */
/* Vietnamese labels                                                   */
/* ------------------------------------------------------------------ */

export const CATEGORY_TYPE_LABELS: Record<string, string> = {
  mens_singles: 'Nam Đơn',
  womens_singles: 'Nữ Đơn',
  mens_doubles: 'Nam Đôi',
  womens_doubles: 'Đôi Nữ',
  mixed_doubles: 'Đôi Nam Nữ',
};

export const FORMAT_LABELS: Record<string, string> = {
  round_robin: 'Round Robin',
  knockout: 'Loại trực tiếp',
  round_robin_knockout: 'Vòng bảng + Loại trực tiếp',
  kings_court: "Vua Sân (King's Court)",
  club_dual_meet: 'Giao Lưu 2 CLB + Team Battle',
  team_round_robin: 'Đồng đội Đa nội dung',
  random_partner_8: 'Xoay Vòng 8 VĐV (Random Partner)',
};

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Nháp',
  registration: 'Mở đăng ký',
  registration_closed: 'Khóa đăng ký',
  in_progress: 'Đang diễn ra',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
};

export const ROLE_LABELS: Record<string, string> = {
  owner: 'Chủ CLB',
  admin: 'Quản trị',
  member: 'Thành viên',
};

export function isRandomPartner8Format(
  event?: { format?: string | null; format_type?: string | null } | null,
): boolean {
  if (!event) return false;
  const fmt = (event.format_type ?? event.format ?? '').toLowerCase().trim();
  return fmt === 'random_partner_8';
}

export function isClubVsClubBattleFormat(
  event?: {
    format?: string | null;
    format_type?: string | null;
    club_battle_config?: unknown;
    team_battle_config?: unknown;
  } | null,
): boolean {
  if (!event) return false;
  const fmt = (event.format_type ?? event.format ?? '').toLowerCase().trim();
  if (fmt === 'club_vs_club_battle') return true;
  if (
    event.club_battle_config &&
    typeof event.club_battle_config === 'object' &&
    !Array.isArray(event.club_battle_config)
  ) {
    const cfg = event.club_battle_config as {
      enabled?: unknown;
      format_preset?: unknown;
    };
    if (
      cfg.enabled === true &&
      (cfg.format_preset === undefined ||
        cfg.format_preset === null ||
        cfg.format_preset === 'club_vs_club_battle')
    ) {
      return true;
    }
  }
  if (
    event.team_battle_config &&
    typeof event.team_battle_config === 'object' &&
    !Array.isArray(event.team_battle_config)
  ) {
    const cfg = event.team_battle_config as {
      enabled?: unknown;
      format_preset?: unknown;
    };
    if (cfg.enabled === true && cfg.format_preset === 'club_vs_club_battle') {
      return true;
    }
  }
  return false;
}

export function isClubVsClubBattleCategory(
  cat?: { club_battle_config?: unknown; team_battle_config?: unknown } | null,
): boolean {
  if (!cat) return false;
  for (const raw of [cat.club_battle_config, cat.team_battle_config]) {
    if (!raw || typeof raw !== 'object') continue;
    const cfg = raw as { enabled?: unknown; format_preset?: unknown };
    if (cfg.enabled === true && cfg.format_preset === 'club_vs_club_battle') {
      return true;
    }
  }
  return false;
}

export function isMlbMlpCategory(
  cat?: { team_battle_config?: unknown } | null,
): boolean {
  if (!cat || !cat.team_battle_config || typeof cat.team_battle_config !== 'object') {
    return false;
  }
  const cfg = cat.team_battle_config as { enabled?: unknown; format_preset?: unknown };
  return cfg.enabled === true && cfg.format_preset === 'mlb_mlp';
}

export function isTeamBattle4Category(
  cat?: { team_battle_config?: unknown; club_battle_config?: unknown } | null,
): boolean {
  if (isClubVsClubBattleCategory(cat)) return false;
  if (!cat || !cat.team_battle_config || typeof cat.team_battle_config !== 'object') {
    return false;
  }
  return (cat.team_battle_config as { enabled?: unknown }).enabled === true;
}

export function isTeamSquadEvent(
  event?: {
    format?: string | null;
    format_type?: string | null;
    team_size?: number | null;
    team_battle_config?: unknown;
    club_battle_config?: unknown;
  } | null,
): boolean {
  if (!event || isClubVsClubBattleCategory(event)) return false;
  if (isMlbMlpCategory(event) || isTeamBattle4Category(event)) return true;
  if (typeof event.team_size === 'number' && event.team_size >= 4) return true;
  const fmt = (event.format_type ?? event.format ?? '').toLowerCase().trim();
  return (
    fmt === 'team_battle' ||
    fmt === 'team_battle_4' ||
    fmt === 'mlb_mlp' ||
    fmt === 'team_round_robin'
  );
}

export function hasTeamBattleFormat(
  tournament?: { template_type?: string | null; meta?: unknown } | null,
  events?: Array<{
    format?: string | null;
    format_type?: string | null;
    team_battle_config?: unknown;
    club_battle_config?: unknown;
  }> | null,
): boolean {
  const tpl = tournament?.template_type?.toLowerCase() ?? '';
  if (
    tpl === 'club_dual_meet' ||
    tpl === 'club_vs_club_battle' ||
    tpl === 'team_battle' ||
    tpl === 'team_battle_4' ||
    tpl === 'mlb_mlp'
  ) {
    return true;
  }
  return (events ?? []).some((e) => {
    if (isClubVsClubBattleCategory(e) || isTeamBattle4Category(e)) return true;
    const fmt = (e.format_type ?? e.format ?? '').toLowerCase();
    return (
      fmt === 'team_battle' ||
      fmt === 'club_dual_meet' ||
      fmt === 'club_vs_club_battle' ||
      fmt === 'mlb_mlp'
    );
  });
}

/**
 * Format ISO date string (YYYY-MM-DD or full ISO timestamp) to Vietnamese DD/MM/YYYY
 * without UTC timezone day-shift bugs.
 */
export function formatDateVN(dateStr?: string | null): string {
  if (!dateStr) return '';
  const trimmed = dateStr.trim();
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoDateMatch) {
    return `${isoDateMatch[3]}/${isoDateMatch[2]}/${isoDateMatch[1]}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}
