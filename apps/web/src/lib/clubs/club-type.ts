export type ClubType = 'community' | 'venue_host';

export type VenuePrimaryTabKey =
  | 'social'
  | 'courts'
  | 'canteen'
  | 'revenue'
  | 'community';

export interface VenuePrimaryTabItem {
  key: VenuePrimaryTabKey;
  label: string;
  shortLabel: string;
}

export const CLUB_TYPE_META: Record<
  ClubType,
  {
    label: string;
    badgeLabel: string;
    shortLabel: string;
    description: string;
  }
> = {
  community: {
    label: 'CLB Thường (Sinh hoạt & Giải đấu)',
    badgeLabel: '🏓 CLB Thường',
    shortLabel: 'CLB Cộng đồng',
    description:
      'Hội nhóm giao lưu định kỳ, rủ kèo, kèo nước, quỹ CLB, bảo tàng ảnh & tổ chức giải đấu.',
  },
  venue_host: {
    label: 'CLB Chủ Sân (Vận hành Cụm Sân)',
    badgeLabel: '🏟️ Cụm Sân',
    shortLabel: 'CLB Chủ Sân',
    description:
      'Quản lý cụm sân vật lý, mở ca Xé vé Social, xếp sân tự động, quầy nước, đặt lịch & báo cáo doanh thu.',
  },
};

export function normalizeClubType(value: string | null | undefined): ClubType {
  return value === 'venue_host' ? 'venue_host' : 'community';
}

export function resolveClubType(
  club:
    | {
        club_type?: string | null;
        is_venue_owner?: boolean | null;
      }
    | null
    | undefined,
): ClubType {
  if (!club) return 'community';
  if (club.club_type === 'venue_host') return 'venue_host';
  if (club.club_type === 'community') return 'community';
  return club.is_venue_owner === true ? 'venue_host' : 'community';
}

export function shouldShowVenueUiForClub(clubType: ClubType): boolean {
  return clubType === 'venue_host';
}

export function getVenuePrimaryTabs(isStaff: boolean): VenuePrimaryTabItem[] {
  if (isStaff) {
    return [
      { key: 'social', label: '🏓 Xé vé & Xếp sân', shortLabel: '🏓 Xé vé' },
      { key: 'courts', label: '🏟️ Cụm sân & Đặt lịch', shortLabel: '🏟️ Cụm sân' },
      { key: 'canteen', label: '🥤 Quầy nước', shortLabel: '🥤 Quầy nước' },
      { key: 'revenue', label: '📊 Doanh thu', shortLabel: '📊 Doanh thu' },
      { key: 'community', label: '📰 Cộng đồng', shortLabel: '📰 Cộng đồng' },
    ];
  }

  return [
    { key: 'social', label: '🔥 Xé vé hôm nay', shortLabel: '🔥 Xé vé' },
    { key: 'courts', label: '🏟️ Cụm sân & Bảng giá', shortLabel: '🏟️ Cụm sân' },
    { key: 'community', label: '📰 Bảng tin & Bảo tàng', shortLabel: '📰 Cộng đồng' },
  ];
}

export function canShowWebProUpgradeCta(isAndroidPlayApp: boolean): boolean {
  return !isAndroidPlayApp;
}

export function formatClubCourtCountLabel(
  activeCourtsCount?: number | null,
  plannedCourtsCount?: number | null,
): string | null {
  const active = Number(activeCourtsCount ?? 0);
  if (Number.isFinite(active) && active > 0) {
    return `${Math.round(active)} sân`;
  }
  const planned = Number(plannedCourtsCount ?? 0);
  if (Number.isFinite(planned) && planned > 0) {
    return `Dự kiến ${Math.round(planned)} sân`;
  }
  return null;
}

export function translateClubTypeError(message: string | null | undefined): string | null {
  if (!message) return null;
  if (message.includes('ACTIVE_SOCIAL_SESSION_EXISTS')) {
    return 'Không thể chuyển về CLB Thường khi vẫn còn ca Xé vé đang mở hoặc đang diễn ra. Hãy kết thúc hoặc hủy các ca đó trước.';
  }
  if (message.includes('FORBIDDEN_CLUB_OWNER_ONLY')) {
    return 'Chỉ Chủ CLB (owner) hoặc Super Admin mới có quyền đổi loại hình CLB.';
  }
  if (message.includes('INVALID_CLUB_TYPE')) {
    return 'Loại hình CLB không hợp lệ.';
  }
  if (message.includes('23505')) {
    return 'Đường dẫn (slug) này đã được sử dụng, vui lòng chọn tên khác.';
  }
  return null;
}
