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
  'venue_court_management',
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
  {
    key: 'venue_court_management',
    label: 'Cụm Sân & Điều Hành Xé Vé',
    description:
      'Quản lý cụm sân vật lý, mở ca Xé vé Social, xếp sân theo Bậc Vợt / PVNA, màn hình TV, nhập Poll Zalo & gọi nước ra sân.',
    defaultPro: true,
  },
];

export const CLUB_FEATURE_META_MAP: Record<ClubFeatureKey, ClubFeatureMeta> = Object.fromEntries(
  CLUB_FEATURE_CATALOG.map((item) => [item.key, item]),
) as Record<ClubFeatureKey, ClubFeatureMeta>;

export const TOURNAMENT_FORMAT_KEYS = [
  'round_robin',
  'knockout',
  'rr_to_ko',
  'americano',
  'kings_court',
  'team_battle_4',
  'mlb_mlp',
  'club_vs_club_battle',
] as const;

export type TournamentFormatKey = (typeof TOURNAMENT_FORMAT_KEYS)[number];

export interface TournamentFormatMeta {
  key: TournamentFormatKey;
  label: string;
  description: string;
  defaultPro: boolean;
}

export const TOURNAMENT_FORMAT_CATALOG: TournamentFormatMeta[] = [
  {
    key: 'round_robin',
    label: 'Vòng tròn (Round Robin)',
    description: 'Đánh vòng tròn tính điểm xếp hạng cho đơn hoặc đôi.',
    defaultPro: false,
  },
  {
    key: 'knockout',
    label: 'Loại trực tiếp (Knockout)',
    description: 'Nhánh đấu loại trực tiếp nhanh gọn tới Chung kết.',
    defaultPro: false,
  },
  {
    key: 'rr_to_ko',
    label: 'Chia bảng → Knockout',
    description: 'Đấu vòng bảng chọn đội vào Tứ kết, Bán kết, Chung kết.',
    defaultPro: false,
  },
  {
    key: 'americano',
    label: 'Xoay vòng / Americano (Random Partner)',
    description: 'Xoay vòng đồng đội không trùng cặp, xếp hạng cá nhân.',
    defaultPro: true,
  },
  {
    key: 'kings_court',
    label: "Vua sân (King's Court)",
    description: 'Lên/xuống sân liên tục theo kết quả, thưởng chuỗi Sân Vua.',
    defaultPro: true,
  },
  {
    key: 'team_battle_4',
    label: 'Đồng đội 4 VĐV (Team Battle)',
    description: '4 VĐV/đội (2 Nam – 2 Nữ), Vòng bảng 3 ND / KO 4 ND + Final Battle.',
    defaultPro: true,
  },
  {
    key: 'mlb_mlp',
    label: 'MLB / MLP Team Format (4–6 VĐV)',
    description: '4 trận đôi + Dreambreaker luân phiên 4đ, BXH 3-2-1-0.',
    defaultPro: true,
  },
  {
    key: 'club_vs_club_battle',
    label: 'Giao lưu 2 CLB + Team Battle (Rally)',
    description: 'Đấu chéo nhiều nội dung giữa 2 CLB + Rally Battle cộng điểm.',
    defaultPro: true,
  },
];

export const TOURNAMENT_FORMAT_META_MAP: Record<TournamentFormatKey, TournamentFormatMeta> =
  Object.fromEntries(TOURNAMENT_FORMAT_CATALOG.map((item) => [item.key, item])) as Record<
    TournamentFormatKey,
    TournamentFormatMeta
  >;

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
  is_trial?: boolean;
  trial_started_at?: string | null;
  trial_days_remaining?: number;
  trial_expired?: boolean;
  features: Partial<Record<ClubFeatureKey, boolean>>;
  limits: Partial<Record<ClubLimitKey, number>>;
  allowed_tournament_formats?: Partial<Record<TournamentFormatKey, boolean>>;
  feature_overrides: Partial<Record<ClubFeatureKey, boolean>>;
  limit_overrides: Partial<Record<ClubLimitKey, number>>;
  format_overrides?: Partial<Record<TournamentFormatKey, boolean>>;
  active_tournaments_count?: number;
  admin_note: string | null;
  updated_at: string;
}

export interface ClubPlanConfigRow {
  plan_code: ClubPlanCode;
  display_name: string;
  monthly_price_vnd: number;
  features: Record<ClubFeatureKey, boolean>;
  limits: Record<ClubLimitKey, number>;
  allowed_tournament_formats?: Partial<Record<TournamentFormatKey, boolean>>;
  updated_at: string;
  clubs_count?: number;
}

export interface AdminClubEntitlementItem {
  club_id: string;
  club_name: string;
  club_slug: string;
  logo_url: string | null;
  club_type?: 'community' | 'venue_host';
  created_at: string;
  active_members_count: number;
  plan_code: ClubPlanCode;
  effective_plan: ClubPlanCode;
  status: ClubEntitlementStatus;
  expires_at: string | null;
  is_expired: boolean;
  is_trial?: boolean;
  trial_days_remaining?: number;
  trial_expired?: boolean;
  is_expiring_or_expired: boolean;
  overrides_count: number;
  feature_overrides: Partial<Record<ClubFeatureKey, boolean>>;
  limit_overrides: Partial<Record<ClubLimitKey, number>>;
  format_overrides?: Partial<Record<TournamentFormatKey, boolean>>;
  effective_features: Partial<Record<ClubFeatureKey, boolean>>;
  effective_limits: Partial<Record<ClubLimitKey, number>>;
  allowed_tournament_formats?: Partial<Record<TournamentFormatKey, boolean>>;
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

export function normalizeTournamentFormatKey(input: {
  format?: string | null;
  templateType?: string | null;
  teamBattleConfig?: unknown;
  clubBattleConfig?: unknown;
}): TournamentFormatKey {
  if (
    input.clubBattleConfig &&
    typeof input.clubBattleConfig === 'object' &&
    !Array.isArray(input.clubBattleConfig)
  ) {
    const cb = input.clubBattleConfig as { enabled?: unknown; format_preset?: unknown };
    if (
      cb.enabled === true &&
      (cb.format_preset === undefined ||
        cb.format_preset === null ||
        cb.format_preset === 'club_vs_club_battle')
    ) {
      return 'club_vs_club_battle';
    }
  }

  if (
    input.teamBattleConfig &&
    typeof input.teamBattleConfig === 'object' &&
    !Array.isArray(input.teamBattleConfig)
  ) {
    const tb = input.teamBattleConfig as { enabled?: unknown; format_preset?: unknown };
    if (tb.enabled === true) {
      const preset = String(tb.format_preset ?? '').trim().toLowerCase();
      if (preset === 'club_vs_club_battle') return 'club_vs_club_battle';
      if (preset === 'mlb_mlp') return 'mlb_mlp';
      return 'team_battle_4';
    }
  }

  const candidates = [input.format, input.templateType];
  for (const raw of candidates) {
    const val = String(raw ?? '').trim().toLowerCase();
    if (!val) continue;
    switch (val) {
      case 'round_robin':
      case 'internal_round_robin':
        return 'round_robin';
      case 'knockout':
        return 'knockout';
      case 'round_robin_knockout':
      case 'rr_to_ko':
      case 'group_knockout':
        return 'rr_to_ko';
      case 'americano':
      case 'random_partner_8':
      case 'random_partner_rotation':
        return 'americano';
      case 'kings_court':
        return 'kings_court';
      case 'team_battle_4':
      case 'team_round_robin':
        return 'team_battle_4';
      case 'mlb_mlp':
        return 'mlb_mlp';
      case 'club_dual_meet':
      case 'club_vs_club_battle':
        return 'club_vs_club_battle';
      default:
        break;
    }
  }

  return 'round_robin';
}

export function isClubTournamentFormatAllowed(
  entitlements: ClubEffectiveEntitlements | null | undefined,
  formatKey: TournamentFormatKey,
): boolean {
  if (!entitlements?.allowed_tournament_formats) return false;
  return entitlements.allowed_tournament_formats[formatKey] === true;
}

export function getClubPlanLimit(
  entitlements: ClubEffectiveEntitlements | null | undefined,
  key: ClubLimitKey,
): number | null {
  const raw = entitlements?.limits?.[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return raw;
}

export function translateClubEntitlementError(rawMessage: string): string | null {
  const msg = String(rawMessage ?? '');
  if (msg.includes('FEATURE_REQUIRES_PRO')) {
    return 'Tính năng Cụm Sân & Điều Hành Xé Vé chỉ dành cho CLB Trả phí (Pro). Liên hệ Admin PickGo để nâng cấp.';
  }
  const formatMatch = /TOURNAMENT_FORMAT_REQUIRES_PRO:\s*([a-z0-9_]+)/i.exec(msg);
  if (formatMatch || msg.includes('TOURNAMENT_FORMAT_REQUIRES_PRO')) {
    const rawKey = formatMatch?.[1]?.toLowerCase() as TournamentFormatKey | undefined;
    const label = rawKey && TOURNAMENT_FORMAT_META_MAP[rawKey]?.label;
    return label
      ? `Thể lệ ${label} đang dành cho CLB Trả phí (Pro). Liên hệ Admin PickGo để mở khóa cho CLB của bạn.`
      : 'Thể lệ này đang dành cho CLB Trả phí (Pro). Liên hệ Admin PickGo để mở khóa cho CLB của bạn.';
  }

  if (msg.includes('CLUB_PLAN_LIMIT_EXCEEDED')) {
    const activeMatch = /max_active_tournaments=(\d+)/i.exec(msg);
    if (activeMatch) {
      return `CLB đã đạt giới hạn tối đa ${activeMatch[1]} giải đấu đang mở của gói hiện tại. Vui lòng hoàn tất giải cũ hoặc nâng cấp lên CLB Pro.`;
    }
    const courtsMatch = /max_courts_per_tournament=(\d+)/i.exec(msg);
    if (courtsMatch) {
      return `Gói hiện tại của CLB hỗ trợ tối đa ${courtsMatch[1]} sân mỗi giải đấu. Vui lòng giảm số sân hoặc nâng cấp lên CLB Pro.`;
    }
    return 'CLB đã đạt giới hạn định mức của gói hiện tại. Vui lòng nâng cấp lên CLB Pro.';
  }

  return null;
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
