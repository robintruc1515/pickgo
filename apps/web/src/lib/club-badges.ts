export type BadgeGroup =
  | 'champion'
  | 'performance'
  | 'participation'
  | 'community'
  | 'leadership'
  | 'special';

export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary';

export const BADGE_GROUP_LABELS: Record<BadgeGroup, string> = {
  champion: 'Vô địch & Podium',
  performance: 'Phong độ',
  participation: 'Chuyên cần',
  community: 'Cộng đồng',
  leadership: 'Điều hành',
  special: 'Đặc biệt',
};

export const BADGE_RARITY_META: Record<
  BadgeRarity,
  { label: string; badgeClass: string; cardClass: string }
> = {
  common: {
    label: 'Phổ thông',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    cardClass: 'border-slate-200/80 bg-white',
  },
  rare: {
    label: 'Hiếm',
    badgeClass: 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]/20',
    cardClass: 'border-[#0F3D2E]/20 bg-[#ECFDF5]/30',
  },
  epic: {
    label: 'Sử thi',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
    cardClass: 'border-purple-200/80 bg-purple-50/25',
  },
  legendary: {
    label: 'Huyền thoại',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-300',
    cardClass: 'border-amber-300/80 bg-amber-50/30',
  },
};
