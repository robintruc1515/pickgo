export const CLUB_FEATURE_KEYS = [
  'social_feed_chat',
  'basic_tournaments',
  'club_finance_pro',
  'board_tasks_advanced_roles',
  'tournament_pro_ops',
  'club_live_rooms',
  'club_leaderboard_balanced_pairs',
  'awards_titles_custom',
  'dropin_open_play',
  'memory_vault_extended',
] as const;

export type ClubFeatureKey = (typeof CLUB_FEATURE_KEYS)[number];
export type ClubPlanCode = 'free' | 'pro' | 'enterprise';
export type ClubEntitlementStatus = 'active' | 'trial' | 'grace' | 'expired' | 'suspended';

export interface ClubFeatureMeta {
  key: ClubFeatureKey;
  label: string;
  description: string;
  defaultPro: boolean;
}

export const CLUB_FEATURE_CATALOG: ClubFeatureMeta[] = [
  {
    key: 'social_feed_chat',
    label: 'Tường nhà, Stories, Chat & Lịch sân',
    description: 'Đăng bài, Stories 24h, chat nhóm CLB, bình chọn và điểm danh sân cơ bản.',
    defaultPro: false,
  },
  {
    key: 'basic_tournaments',
    label: 'Tổ chức giải đấu cơ bản',
    description: 'Tạo giải Vòng tròn / Knockout, nhập tỷ số và chia sẻ bảng điểm Live.',
    defaultPro: false,
  },
  {
    key: 'club_finance_pro',
    label: 'Quỹ CLB Pro & AI OCR chuyển khoản',
    description: 'Sổ cái bất biến Append-only, duyệt chi 2 cấp, QR MoMo động & AI đọc bill.',
    defaultPro: true,
  },
  {
    key: 'board_tasks_advanced_roles',
    label: 'Ban điều hành 7 vai trò & Giao việc',
    description: 'Phân quyền chi tiết BĐH (Thủ quỹ, Tổ trọng tài, Media...) & bảng công việc.',
    defaultPro: true,
  },
  {
    key: 'tournament_pro_ops',
    label: 'Giải đấu Pro (Team Battle, TV, OBS)',
    description: 'Team Battle 4 VĐV / MLB / 2 CLB, Trọng tài đa sân, TV Board & OBS Overlay.',
    defaultPro: true,
  },
  {
    key: 'club_live_rooms',
    label: 'Phòng Livestream Cổ Vũ nội bộ CLB',
    description: 'Phát trực tiếp trận giao lưu CLB kèm bảng tỷ số tương tác và bình luận.',
    defaultPro: true,
  },
  {
    key: 'club_leaderboard_balanced_pairs',
    label: 'BXH riêng CLB & Chia cặp cân trình',
    description: 'Bảng xếp hạng theo mùa, kỹ năng ẩn & tự động ghép kèo cân bằng 4 người.',
    defaultPro: true,
  },
  {
    key: 'awards_titles_custom',
    label: 'Cúp, Danh hiệu & Vinh danh CLB',
    description: 'Bộ sưu tập huy hiệu riêng CLB, Hall of Fame và xét phong danh hiệu.',
    defaultPro: true,
  },
  {
    key: 'dropin_open_play',
    label: 'Vé vãng lai Open Play theo buổi',
    description: 'Mở bán vé khách vãng lai theo buổi chơi và đối soát thu tiền tự động.',
    defaultPro: true,
  },
  {
    key: 'memory_vault_extended',
    label: 'Bảo tàng Kỷ niệm dung lượng lớn',
    description: 'Lưu trữ album ảnh kỷ niệm chất lượng cao và lịch sử các mùa giải.',
    defaultPro: true,
  },
];

export const CLUB_FEATURE_META_MAP: Record<ClubFeatureKey, ClubFeatureMeta> = Object.fromEntries(
  CLUB_FEATURE_CATALOG.map((item) => [item.key, item]),
) as Record<ClubFeatureKey, ClubFeatureMeta>;

export type ClubLimitKey =
  | 'max_members'
  | 'max_active_tournaments'
  | 'max_courts_per_tournament'
  | 'max_storage_mb';

export const CLUB_LIMIT_CATALOG: Array<{ key: ClubLimitKey; label: string; unit: string }> = [
  { key: 'max_members', label: 'Số thành viên tối đa', unit: 'thành viên' },
  { key: 'max_active_tournaments', label: 'Số giải đấu đang mở', unit: 'giải' },
  { key: 'max_courts_per_tournament', label: 'Số sân tối đa mỗi giải', unit: 'sân' },
  { key: 'max_storage_mb', label: 'Dung lượng lưu trữ', unit: 'MB' },
];

export interface ClubEffectiveEntitlements {
  club_id: string;
  plan_code: ClubPlanCode;
  effective_plan: ClubPlanCode;
  display_name: string;
  monthly_price_vnd: number;
  status: ClubEntitlementStatus;
  starts_at: string;
  expires_at: string | null;
  is_expired: boolean;
  features: Partial<Record<ClubFeatureKey, boolean>>;
  limits: Partial<Record<ClubLimitKey, number>>;
  feature_overrides: Partial<Record<ClubFeatureKey, boolean>>;
  limit_overrides: Partial<Record<ClubLimitKey, number>>;
  admin_note: string | null;
  updated_at: string;
}

export interface ClubPlanConfigRow {
  plan_code: ClubPlanCode;
  display_name: string;
  monthly_price_vnd: number;
  features: Record<ClubFeatureKey, boolean>;
  limits: Record<ClubLimitKey, number>;
  updated_at: string;
  clubs_count?: number;
}

export interface AdminClubEntitlementItem {
  club_id: string;
  club_name: string;
  club_slug: string;
  logo_url: string | null;
  created_at: string;
  active_members_count: number;
  plan_code: ClubPlanCode;
  effective_plan: ClubPlanCode;
  status: ClubEntitlementStatus;
  expires_at: string | null;
  is_expired: boolean;
  is_expiring_or_expired: boolean;
  overrides_count: number;
  feature_overrides: Partial<Record<ClubFeatureKey, boolean>>;
  limit_overrides: Partial<Record<ClubLimitKey, number>>;
  effective_features: Partial<Record<ClubFeatureKey, boolean>>;
  effective_limits: Partial<Record<ClubLimitKey, number>>;
  admin_note: string | null;
  updated_at: string;
}

export interface AdminClubsEntitlementsPayload {
  plan_configs: ClubPlanConfigRow[];
  counts: {
    all: number;
    pro: number;
    free: number;
    expiring_or_expired: number;
  };
  items: AdminClubEntitlementItem[];
}

export function isClubFeatureEnabled(
  entitlements: ClubEffectiveEntitlements | null | undefined,
  feature: ClubFeatureKey,
): boolean {
  if (!entitlements?.features) return false;
  return entitlements.features[feature] === true;
}

export function getRemainingDays(expiresAt: string | null | undefined): number | null {
  if (!expiresAt) return null;
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return null;
  const diff = ts - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export function formatClubExpiryDateVN(expiresAt: string | null | undefined): string {
  if (!expiresAt) return 'Không thời hạn';
  const d = new Date(expiresAt);
  if (Number.isNaN(d.getTime())) return 'Không rõ';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
