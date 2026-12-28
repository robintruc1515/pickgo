export type VenueStaffRole = 'venue_manager' | 'court_host' | 'cashier' | 'server';

export type VenuePermissionKey =
  | 'manage_courts'
  | 'manage_social_sessions'
  | 'manage_checkin'
  | 'collect_payments'
  | 'serve_orders'
  | 'manage_canteen_menu'
  | 'manage_bookings'
  | 'view_revenue_reports'
  | 'manage_staff';

export type VenueWorkspaceTabKey =
  | 'social'
  | 'checkin'
  | 'courts'
  | 'bookings'
  | 'canteen'
  | 'revenue'
  | 'staff'
  | 'shifts'
  | 'community';

export interface VenueActiveShiftLite {
  id: string;
  status: 'open' | 'closed' | 'verified';
  role_snapshot: string;
  clock_in_at: string;
  opening_cash_vnd: number;
}

export interface VenueAccessContext {
  is_venue_host_club: boolean;
  is_venue_staff: boolean;
  is_owner_or_admin: boolean;
  staff_id: string | null;
  staff_role: VenueStaffRole | null;
  display_title: string | null;
  permissions: VenuePermissionKey[];
  permissions_override: Partial<Record<VenuePermissionKey, boolean>>;
  active_shift: VenueActiveShiftLite | null;
}

export interface VenueStaffMemberRow {
  id: string;
  club_id: string;
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  staff_role: VenueStaffRole;
  display_title: string | null;
  permissions_override: Partial<Record<VenuePermissionKey, boolean>>;
  status: 'active' | 'inactive';
  hired_note: string | null;
  hourly_rate_vnd?: number | null;
  created_at: string;
  deactivated_at: string | null;
  active_shift: {
    id: string;
    clock_in_at: string;
    opening_cash_vnd: number;
  } | null;
}

export interface VenueStaffInviteRow {
  id: string;
  staff_role: VenueStaffRole;
  display_title: string | null;
  permissions_override: Partial<Record<VenuePermissionKey, boolean>>;
  expires_at: string;
  max_uses: number;
  used_count: number;
  revoked_at: string | null;
  created_at: string;
}

export interface VenueShiftCashMovementRow {
  id: string;
  direction: 'cash_in' | 'cash_out';
  amount_vnd: number;
  category: 'petty_expense' | 'change_float' | 'owner_drop' | 'other';
  note: string;
  created_by: string;
  created_at: string;
}

export interface VenueShiftRecordRow {
  id: string;
  user_id: string;
  staff_name: string;
  avatar_url: string | null;
  role_snapshot: string;
  status: 'open' | 'closed' | 'verified';
  clock_in_at: string;
  clock_out_at: string | null;
  opening_cash_vnd: number;
  expected_cash_vnd: number | null;
  counted_cash_vnd: number | null;
  cash_variance_vnd: number | null;
  cash_collected_vnd: number;
  bank_transfer_collected_vnd: number;
  cash_in_vnd: number;
  cash_out_vnd: number;
  handover_note: string | null;
  adjusted_at?: string | null;
  adjust_reason?: string | null;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  verify_note: string | null;
  inventory_counts?: {
    items_counted: number;
    variance_items_count: number;
    unadjusted_count: number;
    total_variance_value_vnd: number | null;
    counts: Array<{
      item_id: string;
      item_name: string;
      unit_label: string;
      count_stage: 'open' | 'close';
      system_qty: number;
      actual_qty: number;
      variance_qty: number;
      adjusted: boolean;
      variance_value_vnd: number | null;
    }>;
  } | null;
  checklist_summary?: {
    open_done: number;
    close_done: number;
    close_total: number;
    close_required_missing: number;
    photos_count: number;
    items: Array<{
      stage: 'open' | 'close';
      title: string;
      is_checked: boolean;
      photo_path: string | null;
      note: string | null;
    }>;
  } | null;
}

export interface VenueShiftLiveSummary {
  shift_id: string;
  club_id: string;
  user_id: string;
  role_snapshot: string;
  status: 'open' | 'closed' | 'verified';
  clock_in_at: string;
  clock_out_at: string | null;
  opening_cash_vnd: number;
  cash_collected_vnd: number;
  bank_transfer_collected_vnd: number;
  cash_in_vnd: number;
  cash_out_vnd: number;
  expected_cash_vnd: number;
  counted_cash_vnd: number | null;
  cash_variance_vnd: number | null;
  handover_note: string | null;
  orders_served_count: number;
  transactions_count: number;
  movements: VenueShiftCashMovementRow[];
}

export interface VenueWorkspaceTabItem {
  key: VenueWorkspaceTabKey;
  label: string;
  shortLabel: string;
}

export const ALL_VENUE_PERMISSIONS: readonly VenuePermissionKey[] = [
  'manage_courts',
  'manage_social_sessions',
  'manage_checkin',
  'collect_payments',
  'serve_orders',
  'manage_canteen_menu',
  'manage_bookings',
  'view_revenue_reports',
  'manage_staff',
] as const;

export const ROLE_DEFAULT_PERMISSIONS: Record<VenueStaffRole, readonly VenuePermissionKey[]> = {
  venue_manager: ALL_VENUE_PERMISSIONS,
  court_host: ['manage_courts', 'manage_social_sessions', 'manage_checkin'],
  cashier: ['manage_checkin', 'collect_payments', 'serve_orders', 'manage_bookings'],
  server: ['serve_orders'],
};

export const VENUE_STAFF_ROLE_META: Record<
  VenueStaffRole,
  {
    label: string;
    shortLabel: string;
    emoji: string;
    description: string;
    badgeClass: string;
    unlockedSummary: string[];
  }
> = {
  venue_manager: {
    label: 'Quản lý sân',
    shortLabel: 'Quản lý',
    emoji: '🧑‍💼',
    description: 'Toàn quyền vận hành cụm sân, xếp sân, quầy nước, doanh thu & nhân sự cấp dưới.',
    badgeClass: 'bg-[#0F3D2E]/10 text-[#0F3D2E] border-[#0F3D2E]/30',
    unlockedSummary: [
      'Mở & điều phối ca Xé vé, xếp sân tự động',
      'Quản lý cụm sân, menu quầy nước & thu tiền',
      'Xem báo cáo doanh thu & duyệt bàn giao ca trực',
    ],
  },
  court_host: {
    label: 'Điều phối sân',
    shortLabel: 'Điều phối',
    emoji: '🏓',
    description: 'Mở ca Xé vé, check-in người chơi, xếp sân & quản lý tình trạng sân.',
    badgeClass: 'bg-emerald-50 text-[#165B43] border-emerald-200',
    unlockedSummary: [
      'Mở ca Xé vé & check-in khách vào sân',
      'Gợi ý & xếp trận 2v2 tự động theo Bậc Vợt / PVNA',
      'Chấm công & theo dõi ca trực cá nhân',
    ],
  },
  cashier: {
    label: 'Thu ngân',
    shortLabel: 'Thu ngân',
    emoji: '💰',
    description: 'Check-in, thu vé xé / tiền nước (Tiền mặt & CK), mở ca & kiểm két bàn giao.',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
    unlockedSummary: [
      'Thu vé xé Social & đơn nước (Tiền mặt / Chuyển khoản)',
      'Xử lý đơn nước tại quầy & ghi chú thu ngân',
      'Mở ca trực, ghi chi lẻ & kiểm két bàn giao cuối ca',
    ],
  },
  server: {
    label: 'Phục vụ',
    shortLabel: 'Phục vụ',
    emoji: '🥤',
    description: 'Giao diện chữ lớn 1 tay: nhận đơn, giao nước tận sân & báo hết món nhanh.',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    unlockedSummary: [
      'Nhận thông báo & giao đơn nước tận từng sân',
      'Tạo đơn hộ khách vãng lai & báo tạm hết món',
      'Chấm công ca trực cá nhân',
    ],
  },
};

export const VENUE_PERMISSION_META: Record<
  VenuePermissionKey,
  { label: string; shortLabel: string; description: string }
> = {
  manage_courts: {
    label: 'Quản lý cụm sân',
    shortLabel: 'Quản lý sân',
    description: 'Thêm/sửa sân và đổi trạng thái trống / bảo trì.',
  },
  manage_social_sessions: {
    label: 'Điều phối Xé vé & Xếp sân',
    shortLabel: 'Xếp sân',
    description: 'Mở ca Xé vé mới, xếp trận & nhập tỷ số.',
  },
  manage_checkin: {
    label: 'Check-in người chơi',
    shortLabel: 'Check-in',
    description: 'Thêm khách vãng lai và tick check-in vào ca.',
  },
  collect_payments: {
    label: 'Thu tiền Mặt / CK',
    shortLabel: 'Thu tiền',
    description: 'Thu vé xé, thu đơn nước & ghi chú thu ngân.',
  },
  serve_orders: {
    label: 'Nhận & giao đơn nước',
    shortLabel: 'Giao nước',
    description: 'Xử lý đơn nước, tạo đơn hộ khách & báo hết món.',
  },
  manage_canteen_menu: {
    label: 'Sửa menu & giá quầy nước',
    shortLabel: 'Menu & giá',
    description: 'Thêm món mới, cập nhật giá bán hoặc ẩn món.',
  },
  manage_bookings: {
    label: 'Quản lý đặt sân giờ',
    shortLabel: 'Đặt sân giờ',
    description: 'Xem và xử lý lịch đặt sân theo giờ (khi bật).',
  },
  view_revenue_reports: {
    label: 'Xem báo cáo doanh thu',
    shortLabel: 'Doanh thu',
    description: 'Xem tổng hợp doanh thu, đối soát Mặt/CK & xuất CSV.',
  },
  manage_staff: {
    label: 'Quản lý nhân sự & duyệt ca',
    shortLabel: 'Nhân sự',
    description: 'Mời/khóa nhân viên cấp dưới & duyệt bàn giao két.',
  },
};

export const CASH_MOVEMENT_CATEGORY_LABELS: Record<
  'petty_expense' | 'change_float' | 'owner_drop' | 'other',
  string
> = {
  petty_expense: 'Chi lẻ mua đồ (đá, ly...)',
  change_float: 'Bổ sung tiền lẻ',
  owner_drop: 'Nộp két cho chủ sân',
  other: 'Khác',
};

export const EMPTY_VENUE_ACCESS: VenueAccessContext = {
  is_venue_host_club: false,
  is_venue_staff: false,
  is_owner_or_admin: false,
  staff_id: null,
  staff_role: null,
  display_title: null,
  permissions: [],
  permissions_override: {},
  active_shift: null,
};

export function normalizeVenueAccess(raw: unknown): VenueAccessContext {
  if (!raw || typeof raw !== 'object') return EMPTY_VENUE_ACCESS;
  const obj = raw as Record<string, unknown>;
  const permsRaw = Array.isArray(obj.permissions) ? obj.permissions : [];
  const validPerms = permsRaw.filter((p): p is VenuePermissionKey =>
    typeof p === 'string' && (ALL_VENUE_PERMISSIONS as readonly string[]).includes(p),
  );
  const roleRaw = obj.staff_role;
  const staffRole: VenueStaffRole | null =
    roleRaw === 'venue_manager' ||
    roleRaw === 'court_host' ||
    roleRaw === 'cashier' ||
    roleRaw === 'server'
      ? roleRaw
      : null;

  const shiftRaw = obj.active_shift as Record<string, unknown> | null | undefined;
  const activeShift: VenueActiveShiftLite | null =
    shiftRaw && typeof shiftRaw.id === 'string'
      ? {
          id: shiftRaw.id,
          status:
            shiftRaw.status === 'closed' || shiftRaw.status === 'verified'
              ? shiftRaw.status
              : 'open',
          role_snapshot: String(shiftRaw.role_snapshot ?? ''),
          clock_in_at: String(shiftRaw.clock_in_at ?? ''),
          opening_cash_vnd: Number(shiftRaw.opening_cash_vnd ?? 0),
        }
      : null;

  return {
    is_venue_host_club: obj.is_venue_host_club === true,
    is_venue_staff: obj.is_venue_staff === true,
    is_owner_or_admin: obj.is_owner_or_admin === true,
    staff_id: typeof obj.staff_id === 'string' ? obj.staff_id : null,
    staff_role: staffRole,
    display_title: typeof obj.display_title === 'string' ? obj.display_title : null,
    permissions: validPerms,
    permissions_override:
      obj.permissions_override && typeof obj.permissions_override === 'object'
        ? (obj.permissions_override as Partial<Record<VenuePermissionKey, boolean>>)
        : {},
    active_shift: activeShift,
  };
}

export function hasAccessPermission(
  access: VenueAccessContext | null | undefined,
  permission: VenuePermissionKey,
): boolean {
  if (!access || !access.is_venue_host_club) return false;
  if (access.is_owner_or_admin) return true;
  if (!access.is_venue_staff) return false;
  return access.permissions.includes(permission);
}

export function isAnyVenueOperator(access: VenueAccessContext | null | undefined): boolean {
  return Boolean(access && (access.is_owner_or_admin || access.is_venue_staff));
}

export function resolveVenueWorkspaceTabs(
  access: VenueAccessContext | null | undefined,
): VenueWorkspaceTabItem[] {
  if (!access || (!access.is_owner_or_admin && !access.is_venue_staff)) {
    return [
      { key: 'social', label: '🔥 Xé vé hôm nay', shortLabel: '🔥 Xé vé' },
      { key: 'courts', label: '🏟️ Cụm sân & Bảng giá', shortLabel: '🏟️ Cụm sân' },
      { key: 'community', label: '📰 Bảng tin & Bảo tàng', shortLabel: '📰 Cộng đồng' },
    ];
  }

  // Owner / Admin / venue_manager
  if (access.is_owner_or_admin || access.staff_role === 'venue_manager') {
    return [
      { key: 'social', label: '🏓 Xé vé & Xếp sân', shortLabel: '🏓 Xé vé' },
      { key: 'courts', label: '🏟️ Cụm sân & Đặt lịch', shortLabel: '🏟️ Cụm sân' },
      { key: 'canteen', label: '🥤 Quầy nước', shortLabel: '🥤 Quầy nước' },
      { key: 'revenue', label: '📊 Doanh thu', shortLabel: '📊 Doanh thu' },
      { key: 'staff', label: '👷 Nhân sự', shortLabel: '👷 Nhân sự' },
      { key: 'community', label: '📰 Cộng đồng', shortLabel: '📰 Cộng đồng' },
    ];
  }

  if (access.staff_role === 'court_host') {
    return [
      { key: 'social', label: '🏓 Xé vé & Xếp sân', shortLabel: '🏓 Xé vé' },
      { key: 'courts', label: '🏟️ Sân', shortLabel: '🏟️ Sân' },
      { key: 'shifts', label: '⏱ Ca trực', shortLabel: '⏱ Ca trực' },
      { key: 'community', label: '📰 Cộng đồng', shortLabel: '📰 Cộng đồng' },
    ];
  }

  if (access.staff_role === 'cashier') {
    return [
      { key: 'checkin', label: '🎟️ Thu vé', shortLabel: '🎟️ Thu vé' },
      { key: 'canteen', label: '🥤 Đơn nước', shortLabel: '🥤 Đơn nước' },
      { key: 'bookings', label: '📅 Đặt sân', shortLabel: '📅 Đặt sân' },
      { key: 'shifts', label: '💰 Ca trực & Kiểm két', shortLabel: '💰 Kiểm két' },
    ];
  }

  // server
  return [
    { key: 'canteen', label: '🥤 Đơn nước', shortLabel: '🥤 Đơn nước' },
    { key: 'courts', label: '🏟️ Sơ đồ sân', shortLabel: '🏟️ Sơ đồ sân' },
    { key: 'shifts', label: '⏱ Ca trực', shortLabel: '⏱ Ca trực' },
  ];
}

export function getDefaultVenueTab(
  access: VenueAccessContext | null | undefined,
): VenueWorkspaceTabKey {
  if (!access || (!access.is_owner_or_admin && !access.is_venue_staff)) return 'social';
  if (access.is_owner_or_admin || access.staff_role === 'venue_manager') return 'social';
  if (access.staff_role === 'court_host') return 'social';
  if (access.staff_role === 'cashier') return 'checkin';
  return 'canteen';
}

export function formatCashVarianceVi(varianceVnd: number | null | undefined): {
  label: string;
  tone: 'match' | 'short' | 'over';
  badgeClass: string;
} {
  const v = Math.round(Number(varianceVnd ?? 0));
  if (v === 0) {
    return {
      label: '🟢 Khớp 0đ',
      tone: 'match',
      badgeClass: 'bg-emerald-50 text-[#0F3D2E] border-emerald-200',
    };
  }
  if (v < 0) {
    return {
      label: `🔴 Thiếu ${v.toLocaleString('vi-VN')}đ`,
      tone: 'short',
      badgeClass: 'bg-rose-50 text-[#C81E3A] border-rose-200',
    };
  }
  return {
    label: `🟡 Thừa +${v.toLocaleString('vi-VN')}đ`,
    tone: 'over',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  };
}

export function formatShiftClockTimeVi(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function buildStaffInviteZaloShareText(
  clubName: string,
  role: VenueStaffRole,
  inviteUrl: string,
): string {
  const meta = VENUE_STAFF_ROLE_META[role];
  return `Mời bạn tham gia đội ngũ vận hành sân ${clubName} với vai trò ${meta.emoji} ${meta.label}.\nBấm link để nhận việc ngay trên PickGo (hiệu lực 7 ngày):\n${inviteUrl}`;
}

export function translateVenueStaffError(message: string | null | undefined): string | null {
  if (!message) return null;
  if (message.includes('FEATURE_REQUIRES_PRO')) {
    return 'Tính năng này yêu cầu gói CLB Pro còn hạn (hoặc đang trong 7 ngày dùng thử).';
  }
  if (message.includes('VENUE_HOST_ONLY')) {
    return 'Tính năng nhân sự sân chỉ dành cho CLB Chủ Sân.';
  }
  if (message.includes('STAFF_HAS_OPEN_SHIFT')) {
    return 'Nhân viên đang có ca trực mở. Hãy xác nhận đóng ca tự động khi tạm khóa.';
  }
  if (message.includes('ALREADY_IN_OPEN_SHIFT')) {
    return 'Bạn đang có một ca trực chưa kết thúc tại cụm sân này.';
  }
  if (message.includes('FORBIDDEN_CANNOT_ASSIGN_VENUE_MANAGER')) {
    return 'Chỉ Chủ CLB hoặc Admin mới có quyền bổ nhiệm Quản lý sân.';
  }
  if (message.includes('FORBIDDEN_CANNOT_MANAGE_OWNER_OR_ADMIN')) {
    return 'Không thể thay đổi quyền của Chủ CLB hoặc Admin.';
  }
  if (message.includes('FORBIDDEN_CANNOT_MANAGE_VENUE_MANAGER')) {
    return 'Chỉ Chủ CLB hoặc Admin mới có quyền chỉnh sửa Quản lý sân khác.';
  }
  if (message.includes('FORBIDDEN_COLLECT_PAYMENTS')) {
    return 'Bạn chưa được cấp quyền thu tiền. Vui lòng nhờ Quản lý sân hỗ trợ.';
  }
  if (message.includes('FORBIDDEN_SERVE_ORDERS')) {
    return 'Bạn chưa được cấp quyền xử lý đơn nước.';
  }
  if (message.includes('FORBIDDEN_MANAGE_STAFF')) {
    return 'Bạn không có quyền quản lý nhân sự.';
  }
  if (message.includes('INVITE_EXPIRED')) {
    return 'Link mời này đã hết hạn. Vui lòng nhờ Chủ sân tạo link mới.';
  }
  if (message.includes('INVITE_REVOKED')) {
    return 'Link mời này đã bị thu hồi.';
  }
  if (message.includes('INVITE_MAX_USES_REACHED')) {
    return 'Link mời này đã được sử dụng hết số lượt cho phép.';
  }
  if (message.includes('INVITE_NOT_FOUND')) {
    return 'Không tìm thấy link mời hợp lệ.';
  }
  if (message.includes('NOTE_REQUIRED')) {
    return 'Vui lòng nhập ghi chú lý do chi lẻ / nộp két.';
  }
  if (message.includes('ITEM_UNAVAILABLE')) {
    return 'Một số món vừa hết hàng. Vui lòng chọn món khác.';
  }
  if (message.includes('REASON_REQUIRED')) {
    return 'Vui lòng nhập lý do chỉnh sửa giờ ca.';
  }
  if (message.includes('INVALID_SHIFT_TIME_RANGE')) {
    return 'Giờ ra phải sau giờ vào và tổng thời lượng ca không vượt quá 24 giờ.';
  }
  if (message.includes('FORBIDDEN_OWNER_OR_ADMIN_ONLY')) {
    return 'Chỉ Chủ CLB hoặc Admin mới có quyền xem bảng lương, sửa đơn giá hoặc chỉnh giờ ca.';
  }
  if (message.includes('INVALID_HOURLY_RATE')) {
    return 'Đơn giá lương/giờ phải lớn hơn hoặc bằng 0.';
  }
  return null;
}
