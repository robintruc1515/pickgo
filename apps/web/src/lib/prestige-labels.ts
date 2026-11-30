export interface RarityMeta {
  label: string;
  badgeClass: string;
}

export const RARITY_META: Record<string, RarityMeta> = {
  common: {
    label: 'Phổ thông',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  uncommon: {
    label: 'Không phổ biến',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  rare: {
    label: 'Hiếm',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  epic: {
    label: 'Sử thi',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
  legendary: {
    label: 'Huyền thoại',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  mythic: {
    label: 'Thần thoại',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-300',
  },
};

export function getRarityMeta(rarity: string | null | undefined): RarityMeta {
  const key = (rarity ?? 'common').toLowerCase();
  return RARITY_META[key] ?? {
    label: 'Phổ thông',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

export const CELEBRATION_EVENT_LABELS: Record<string, string> = {
  ACHIEVEMENT_APPROVED: 'Xác minh thành tích',
  TITLE_UNLOCKED: 'Mở khóa danh hiệu',
  AWARD_GRANTED: 'Nhận Cup / Danh hiệu CLB',
  TROPHY_AWARDED: 'Trao Cup giải đấu',
  FRAME_UNLOCKED: 'Mở khóa khung Avatar',
  CHAMPION_MOMENT: 'Khoảnh khắc Vô địch',
};

export function getCelebrationEventLabel(eventType: string | null | undefined): string {
  if (!eventType) return 'Khoảnh khắc vinh danh';
  return CELEBRATION_EVENT_LABELS[eventType] ?? eventType;
}

export const CELEBRATION_STATUS_META: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'danger' | 'info' }
> = {
  acknowledged: { label: 'Đã xem', variant: 'success' },
  pending: { label: 'Mới', variant: 'warning' },
  shown: { label: 'Đang hiển thị', variant: 'info' },
  skipped: { label: 'Đã bỏ qua', variant: 'info' },
  failed: { label: 'Lỗi', variant: 'danger' },
};

export function getCelebrationStatusMeta(status: string | null | undefined) {
  const key = (status ?? 'pending').toLowerCase();
  return (
    CELEBRATION_STATUS_META[key] ?? {
      label: 'Mới',
      variant: 'warning' as const,
    }
  );
}

export const CLUB_ROLE_LABELS: Record<string, string> = {
  owner: 'Chủ CLB',
  admin: 'Phó nhóm',
  treasurer: 'Thủ quỹ',
  staff: 'Ban quản trị',
  captain: 'Đội trưởng',
  member: 'Thành viên',
};

export function getClubRoleLabel(role: string | null | undefined): string {
  if (!role) return 'Thành viên';
  return CLUB_ROLE_LABELS[role.toLowerCase()] ?? role;
}
