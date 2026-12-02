import { getRarityMeta } from '@/lib/prestige-labels';

export type TitleCategoryGroup = 'tournament' | 'social_club';

export interface TitleViEntry {
  key: string;
  name: string;
  description: string;
  category: TitleCategoryGroup;
  rarity: string;
}

export const TITLE_VI_BY_KEY: Record<string, TitleViEntry> = {
  // Nhóm 1: 14 Danh hiệu Giải Đấu Chính Thức
  tournament_1: {
    key: 'tournament_1',
    name: 'Chào Sân Giải Đấu',
    description: 'Tham gia giải đấu Pickleball đầu tiên trên hệ thống PickGo.',
    category: 'tournament',
    rarity: 'common',
  },
  first_win: {
    key: 'first_win',
    name: 'Chiến Thắng Mở Màn',
    description: 'Giành chiến thắng đầu tiên trong một trận đấu chính thức.',
    category: 'tournament',
    rarity: 'common',
  },
  matches_10: {
    key: 'matches_10',
    name: 'Tân Binh Sân Bóng',
    description: 'Hoàn thành 10 trận đấu chính thức trên sân Pickleball.',
    category: 'tournament',
    rarity: 'common',
  },
  matches_50: {
    key: 'matches_50',
    name: 'Tay Vợt Bền Bỉ',
    description: 'Hoàn thành 50 trận đấu chính thức với phong độ ổn định.',
    category: 'tournament',
    rarity: 'uncommon',
  },
  matches_100: {
    key: 'matches_100',
    name: 'Chiến Binh Trăm Trận',
    description: 'Cán mốc 100 trận đấu chính thức đầy bản lĩnh trên sân.',
    category: 'tournament',
    rarity: 'rare',
  },
  tournament_10: {
    key: 'tournament_10',
    name: 'Lão Làng Giải Đấu',
    description: 'Góp mặt tại 10 giải đấu Pickleball chính thức.',
    category: 'tournament',
    rarity: 'rare',
  },
  finalist_5: {
    key: 'finalist_5',
    name: 'Gương Mặt Chung Kết',
    description: '5 lần góp mặt ở trận Chung kết các giải đấu.',
    category: 'tournament',
    rarity: 'epic',
  },
  champion: {
    key: 'champion',
    name: 'Nhà Vô Địch',
    description: 'Đăng quang ngôi Vô địch giải đấu Pickleball.',
    category: 'tournament',
    rarity: 'legendary',
  },
  champion_gold: {
    key: 'champion_gold',
    name: 'Nhà Vô Địch',
    description: 'Đăng quang ngôi Vô địch giải đấu Pickleball.',
    category: 'tournament',
    rarity: 'legendary',
  },
  wins_100: {
    key: 'wins_100',
    name: 'Bách Chiến Bách Thắng',
    description: 'Cán mốc 100 chiến thắng chính thức trên hệ thống.',
    category: 'tournament',
    rarity: 'legendary',
  },
  mvp: {
    key: 'mvp',
    name: 'VĐV Xuất Sắc Nhất',
    description: 'Được vinh danh VĐV Xuất Sắc Nhất giải đấu.',
    category: 'tournament',
    rarity: 'epic',
  },
  fair_play: {
    key: 'fair_play',
    name: 'Tinh Thần Thượng Võ',
    description: 'Lan tỏa văn hóa thi đấu đẹp, tôn trọng đối thủ và trọng tài.',
    category: 'tournament',
    rarity: 'rare',
  },
  back_to_back: {
    key: 'back_to_back',
    name: 'Bảo Vệ Ngôi Vương',
    description: 'Vô địch liên tiếp 2 mùa giải — bản lĩnh giữ cúp đỉnh cao.',
    category: 'tournament',
    rarity: 'legendary',
  },
  club_legend: {
    key: 'club_legend',
    name: 'Công Thần CLB',
    description: 'Đóng góp bền bỉ và tạo dấu ấn biểu tượng tại Câu lạc bộ.',
    category: 'tournament',
    rarity: 'epic',
  },
  hall_of_fame: {
    key: 'hall_of_fame',
    name: 'Đại Sảnh Danh Vọng',
    description: 'Vinh danh huyền thoại tại Đại Sảnh Danh Vọng PickGo.',
    category: 'tournament',
    rarity: 'mythic',
  },

  // Nhóm 2: 10 Danh hiệu Giao Lưu & Chất Riêng Pickleball
  water_hunter: {
    key: 'water_hunter',
    name: 'Vua Săn Nước',
    description: 'Thắng từ 10 trận Kèo Nước giao lưu tại CLB.',
    category: 'social_club',
    rarity: 'epic',
  },
  water_sponsor: {
    key: 'water_sponsor',
    name: 'Mạnh Thường Quân',
    description: 'Mời từ 15 phần nước giao lưu trở lên cho anh em CLB.',
    category: 'social_club',
    rarity: 'uncommon',
  },
  people_referee: {
    key: 'people_referee',
    name: 'Trọng Tài Quốc Dân',
    description: 'Bắt chính công tâm từ 10 trận Kèo Nước tại CLB.',
    category: 'social_club',
    rarity: 'rare',
  },
  early_bird: {
    key: 'early_bird',
    name: 'Vua Gáy Sớm',
    description: 'Tham gia check-in sớm từ 10 buổi đánh sáng tại CLB.',
    category: 'social_club',
    rarity: 'uncommon',
  },
  iron_attendance: {
    key: 'iron_attendance',
    name: 'Tay Vợt Chuyên Cần',
    description: 'Tham gia tích cực từ 20 buổi sinh hoạt giao lưu CLB.',
    category: 'social_club',
    rarity: 'common',
  },
  dink_master: {
    key: 'dink_master',
    name: 'Thánh Dink Bếp',
    description: 'Bậc thầy bỏ nhỏ tinh tế khu vực Kitchen.',
    category: 'social_club',
    rarity: 'rare',
  },
  smash_king: {
    key: 'smash_king',
    name: 'Cú Đập Sấm Sét',
    description: 'Chuyên gia đập bóng kết liễu uy lực trên sân.',
    category: 'social_club',
    rarity: 'rare',
  },
  kitchen_guardian: {
    key: 'kitchen_guardian',
    name: 'Lá Chắn Khu Bếp',
    description: 'Phòng thủ cứu bóng kiên cường sát vạch Kitchen.',
    category: 'social_club',
    rarity: 'rare',
  },
  clutch_comeback: {
    key: 'clutch_comeback',
    name: 'Vua Lội Ngược Dòng',
    description: 'Lật kèo ngoạn mục khi bị dẫn điểm sâu.',
    category: 'social_club',
    rarity: 'epic',
  },
  soul_of_club: {
    key: 'soul_of_club',
    name: 'Linh Hồn Sân Bóng',
    description: 'Giữ lửa năng lượng tích cực và kết nối anh em CLB.',
    category: 'social_club',
    rarity: 'legendary',
  },
};

export const MANUAL_CLUB_SOCIAL_TITLES: TitleViEntry[] = [
  TITLE_VI_BY_KEY.dink_master!,
  TITLE_VI_BY_KEY.smash_king!,
  TITLE_VI_BY_KEY.kitchen_guardian!,
  TITLE_VI_BY_KEY.clutch_comeback!,
  TITLE_VI_BY_KEY.soul_of_club!,
];

const ENGLISH_TO_VI_FALLBACK: Record<string, string> = {
  'tournament debut': 'Chào Sân Giải Đấu',
  'first victory': 'Chiến Thắng Mở Màn',
  '10 matches played': 'Tân Binh Sân Bóng',
  'rookie competitor': 'Tân Binh Sân Bóng',
  '50 matches played': 'Tay Vợt Bền Bỉ',
  '100 matches played': 'Chiến Binh Trăm Trận',
  '10 tournaments': 'Lão Làng Giải Đấu',
  '5x finalist': 'Gương Mặt Chung Kết',
  'the champion': 'Nhà Vô Địch',
  champion: 'Nhà Vô Địch',
  '100 wins': 'Bách Chiến Bách Thắng',
  'most valuable player': 'VĐV Xuất Sắc Nhất',
  'fair play spirit': 'Tinh Thần Thượng Võ',
  'back-to-back champion': 'Bảo Vệ Ngôi Vương',
  'club legend': 'Công Thần CLB',
  'hall of fame': 'Đại Sảnh Danh Vọng',
};

export function localizeTitleName(key?: string | null, rawName?: string | null): string {
  const k = (key ?? '').trim().toLowerCase();
  if (k && TITLE_VI_BY_KEY[k]) {
    return TITLE_VI_BY_KEY[k].name;
  }
  const trimmed = (rawName ?? '').trim();
  if (trimmed) {
    const mapped = ENGLISH_TO_VI_FALLBACK[trimmed.toLowerCase()];
    if (mapped) return mapped;
    return trimmed;
  }
  return 'Danh hiệu PickGo';
}

export function getTitleCategoryGroup(
  key?: string | null,
  rawCategory?: string | null,
): TitleCategoryGroup {
  const k = (key ?? '').trim().toLowerCase();
  if (k && TITLE_VI_BY_KEY[k]) {
    return TITLE_VI_BY_KEY[k].category;
  }
  if (rawCategory === 'social_club') return 'social_club';
  return 'tournament';
}

export function getRarityViLabel(rarity?: string | null): string {
  return getRarityMeta(rarity).label;
}

export function getRarityDotClass(rarity?: string | null): string {
  switch ((rarity ?? 'common').toLowerCase()) {
    case 'uncommon':
      return 'bg-emerald-500';
    case 'rare':
      return 'bg-sky-500';
    case 'epic':
      return 'bg-[#C81E3A]';
    case 'legendary':
      return 'bg-[#C9A227]';
    case 'mythic':
      return 'bg-rose-600';
    default:
      return 'bg-slate-400';
  }
}

const TIER_VI_MAP: Record<string, string> = {
  club: 'Cấp CLB',
  internal: 'Nội bộ CLB',
  inter_club: 'Liên CLB',
  city: 'Cấp Thành phố',
  national: 'Toàn quốc',
  open: 'Mở rộng',
};

export function getTierViLabel(tierKey?: string | null, tierName?: string | null): string {
  const k = (tierKey ?? '').trim().toLowerCase();
  if (k && TIER_VI_MAP[k]) return TIER_VI_MAP[k];
  if (tierName && !/^(club|internal|inter_club|city|national|open)$/i.test(tierName.trim())) {
    return tierName.trim();
  }
  return 'Cấp CLB';
}

export function getScopeViLabel(scopeType?: string | null, clubName?: string | null): string {
  if (scopeType === 'global') return 'Toàn PickGo';
  return clubName?.trim() || 'CLB';
}

export interface PlacementMeta {
  label: string;
  badgeClass: string;
  cardClass: string;
}

export function getPlacementMeta(placement?: number | null): PlacementMeta {
  if (placement === 1) {
    return {
      label: 'VÔ ĐỊCH',
      badgeClass: 'bg-[#C9A227] text-white',
      cardClass: 'border-[#E6D5A7] bg-[#FFFDF5]',
    };
  }
  if (placement === 2) {
    return {
      label: 'Á QUÂN',
      badgeClass: 'bg-slate-600 text-white',
      cardClass: 'border-slate-300 bg-[#F8FAFC]',
    };
  }
  if (placement === 3) {
    return {
      label: 'HẠNG BA',
      badgeClass: 'bg-amber-700 text-white',
      cardClass: 'border-amber-400/50 bg-[#FFFBF2]',
    };
  }
  return {
    label: `HẠNG ${placement ?? '—'}`,
    badgeClass: 'bg-[#0F3D2E] text-white',
    cardClass: 'border-slate-200 bg-white',
  };
}

export function formatMonthYearVi(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `Tháng ${month}/${year}`;
}

export interface GroupedEarnedTitle<T> {
  groupKey: string;
  titleKey: string;
  titleName: string;
  categoryGroup: TitleCategoryGroup;
  rarity: string;
  scopeType: 'global' | 'club';
  primaryScopeLabel: string;
  count: number;
  latestAwardedAt: string | null;
  items: T[];
}

export function groupEarnedTitles<T>(
  items: T[],
  getFields: (item: T) => {
    key?: string | null;
    name?: string | null;
    category?: string | null;
    rarity?: string | null;
    scopeType: 'global' | 'club';
    clubName?: string | null;
    awardedAt?: string | null;
  },
): GroupedEarnedTitle<T>[] {
  const map = new Map<string, GroupedEarnedTitle<T>>();

  for (const item of items) {
    const f = getFields(item);
    const localizedName = localizeTitleName(f.key, f.name);
    const normalizedKey = (f.key || localizedName).trim().toLowerCase();
    const existing = map.get(normalizedKey);
    const scopeLabel = getScopeViLabel(f.scopeType, f.clubName);
    const categoryGroup = getTitleCategoryGroup(f.key, f.category);

    if (!existing) {
      map.set(normalizedKey, {
        groupKey: normalizedKey,
        titleKey: f.key || normalizedKey,
        titleName: localizedName,
        categoryGroup,
        rarity: f.rarity || 'common',
        scopeType: f.scopeType,
        primaryScopeLabel: scopeLabel,
        count: 1,
        latestAwardedAt: f.awardedAt ?? null,
        items: [item],
      });
    } else {
      existing.count += 1;
      existing.items.push(item);
      if (f.awardedAt && (!existing.latestAwardedAt || f.awardedAt > existing.latestAwardedAt)) {
        existing.latestAwardedAt = f.awardedAt;
      }
    }
  }

  return Array.from(map.values());
}
