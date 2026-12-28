import { buildUtf8BomCsv } from '@tournament-os/engine';

export type VenuePaymentMethod = 'cash' | 'bank_transfer' | 'unspecified';
export type VenueRevenueSourceType = 'social_ticket' | 'canteen_order' | 'asset_rental' | 'court_booking';

export interface VenuePaymentBreakdown {
  cash_total_vnd: number;
  bank_transfer_total_vnd: number;
  unspecified_total_vnd: number;
  social_cash_vnd: number;
  social_transfer_vnd: number;
  social_unspecified_vnd: number;
  canteen_cash_vnd: number;
  canteen_transfer_vnd: number;
  canteen_unspecified_vnd: number;
  booking_cash_vnd: number;
  booking_transfer_vnd: number;
  booking_unspecified_vnd: number;
}

export interface VenueRevenueSessionRow {
  session_id: string;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  status: string;
  entries_count: number;
  tickets_paid_vnd: number;
  tickets_unpaid_vnd: number;
  canteen_paid_vnd: number;
  canteen_unpaid_vnd: number;
  total_collected_vnd: number;
  cash_total_vnd: number;
  bank_transfer_total_vnd: number;
  unspecified_total_vnd: number;
  synced_to_ledger: boolean;
  ledger_transaction_id: string | null;
}

export interface VenueRevenueTransactionRow {
  source_type: VenueRevenueSourceType;
  record_id: string;
  session_id: string | null;
  session_title: string | null;
  customer_name: string;
  description: string;
  amount_vnd: number;
  payment_method: VenuePaymentMethod;
  payment_note: string | null;
  recorded_by_name?: string | null;
  occurred_at: string;
}

export interface VenueRevenueStaffRow {
  user_id: string;
  staff_name: string;
  transactions_count: number;
  cash_collected_vnd: number;
  bank_transfer_collected_vnd: number;
  total_collected_vnd: number;
  orders_served_count: number;
}

export interface VenueRevenueSummaryPayload {
  from_date: string;
  to_date: string;
  is_read_only: boolean;
  totals: {
    total_collected_vnd: number;
    social_tickets_paid_vnd: number;
    social_tickets_unpaid_vnd: number;
    social_member_entries: number;
    social_guest_entries: number;
    canteen_paid_vnd: number;
    canteen_unpaid_vnd: number;
    canteen_orders_count: number;
    canteen_cogs_vnd?: number;
    canteen_gross_profit_vnd?: number;
    inventory_shrinkage_vnd?: number;
    low_stock_items_count?: number;
    negative_stock_items_count?: number;
    rental_total?: number;
    rental_cash?: number;
    rental_transfer?: number;
    active_rentals_count?: number;
    active_cash_deposits_held_vnd?: number;
    court_bookings_revenue_vnd: number;
    total_unpaid_vnd: number;
  };
  payment_breakdown?: VenuePaymentBreakdown;
  top_canteen_items: Array<{
    item_name: string;
    qty: number;
    revenue_vnd: number;
  }>;
  sessions: VenueRevenueSessionRow[];
  transactions?: VenueRevenueTransactionRow[];
  by_staff?: VenueRevenueStaffRow[];
}

export const PAYMENT_METHOD_META: Record<
  VenuePaymentMethod,
  { label: string; shortLabel: string; emoji: string; badgeClass: string }
> = {
  cash: {
    label: 'Tiền mặt',
    shortLabel: 'Tiền mặt',
    emoji: '💵',
    badgeClass: 'bg-emerald-100 text-[#0F3D2E] border-emerald-200',
  },
  bank_transfer: {
    label: 'Chuyển khoản',
    shortLabel: 'CK',
    emoji: '🏦',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-200',
  },
  unspecified: {
    label: 'Chưa phân loại',
    shortLabel: 'Chưa rõ',
    emoji: '❔',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
};

export const VENUE_SOURCE_LABELS: Record<VenueRevenueSourceType, string> = {
  social_ticket: 'Vé xé Social',
  canteen_order: 'Quầy nước',
  asset_rental: 'Cho thuê đồ',
  court_booking: 'Đặt sân giờ',
};

export function normalizeVenuePaymentMethod(value: string | null | undefined): VenuePaymentMethod {
  if (value === 'cash' || value === 'bank_transfer' || value === 'unspecified') return value;
  return 'unspecified';
}

export function getPaymentMethodLabelVi(method: VenuePaymentMethod | string | null | undefined): string {
  const key = normalizeVenuePaymentMethod(method);
  return PAYMENT_METHOD_META[key].label;
}

export function computePaymentSplitPercentages(breakdown: {
  cash_total_vnd: number;
  bank_transfer_total_vnd: number;
  unspecified_total_vnd?: number;
}): {
  cashPct: number;
  transferPct: number;
  unspecifiedPct: number;
  total: number;
} {
  const cash = Math.max(0, Number(breakdown.cash_total_vnd) || 0);
  const transfer = Math.max(0, Number(breakdown.bank_transfer_total_vnd) || 0);
  const unspecified = Math.max(0, Number(breakdown.unspecified_total_vnd ?? 0) || 0);
  const total = cash + transfer + unspecified;
  if (total <= 0) {
    return { cashPct: 0, transferPct: 0, unspecifiedPct: 0, total: 0 };
  }
  const cashPct = Math.round((cash / total) * 100);
  const transferPct = Math.round((transfer / total) * 100);
  const unspecifiedPct = Math.max(0, 100 - cashPct - transferPct);
  return { cashPct, transferPct, unspecifiedPct, total };
}

export function formatVnTimestampShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/**
 * Generates a UTF-8 BOM CSV with formula-injection protection containing:
 * - Table 1: Per-session summary (with Cash / Bank Transfer / Unspecified columns)
 * - Table 2: Detailed paid transactions (with Payment Method & Cashier Note)
 */
export function buildVenueRevenueCsv(data: VenueRevenueSummaryPayload, clubName: string): string {
  const breakdown: VenuePaymentBreakdown = data.payment_breakdown ?? {
    cash_total_vnd: 0,
    bank_transfer_total_vnd: 0,
    unspecified_total_vnd: data.totals.total_collected_vnd,
    social_cash_vnd: 0,
    social_transfer_vnd: 0,
    social_unspecified_vnd: data.totals.social_tickets_paid_vnd,
    canteen_cash_vnd: 0,
    canteen_transfer_vnd: 0,
    canteen_unspecified_vnd: data.totals.canteen_paid_vnd,
    booking_cash_vnd: 0,
    booking_transfer_vnd: 0,
    booking_unspecified_vnd: data.totals.court_bookings_revenue_vnd,
  };

  const sessionHeaders = [
    'Ngày',
    'Khung giờ',
    'Tên ca Xé vé',
    'Số lượt khách',
    'Vé xé đã thu (VND)',
    'Vé xé chưa thu (VND)',
    'Quầy nước đã thu (VND)',
    'Quầy nước chưa thu (VND)',
    'Tiền mặt (VND)',
    'Chuyển khoản (VND)',
    'Chưa phân loại (VND)',
    'Tổng đã thu (VND)',
    'Đã vào Sổ Quỹ',
  ];

  const sessionRows: Array<Array<string | number | null>> = data.sessions.map((s) => [
    s.session_date,
    `${s.start_time} - ${s.end_time}`,
    s.title,
    s.entries_count,
    s.tickets_paid_vnd,
    s.tickets_unpaid_vnd,
    s.canteen_paid_vnd,
    s.canteen_unpaid_vnd,
    s.cash_total_vnd ?? 0,
    s.bank_transfer_total_vnd ?? 0,
    s.unspecified_total_vnd ?? 0,
    s.total_collected_vnd,
    s.synced_to_ledger ? 'Đã vào Sổ Quỹ' : 'Chưa đồng bộ',
  ]);

  sessionRows.push([
    'TỔNG CỘNG',
    `${data.from_date} → ${data.to_date}`,
    clubName,
    data.totals.social_member_entries + data.totals.social_guest_entries,
    data.totals.social_tickets_paid_vnd,
    data.totals.social_tickets_unpaid_vnd,
    data.totals.canteen_paid_vnd,
    data.totals.canteen_unpaid_vnd,
    breakdown.cash_total_vnd,
    breakdown.bank_transfer_total_vnd,
    breakdown.unspecified_total_vnd,
    data.totals.total_collected_vnd,
    '',
  ]);

  const txHeaders = [
    'Thời gian',
    'Loại giao dịch',
    'Ca / Nguồn',
    'Khách hàng',
    'Nội dung',
    'Số tiền (VND)',
    'Phương thức',
    'Thu bởi',
    'Ghi chú thu ngân',
  ];

  const txRows: Array<Array<string | number | null>> = (data.transactions ?? []).map((tx) => [
    formatVnTimestampShort(tx.occurred_at),
    VENUE_SOURCE_LABELS[tx.source_type] ?? tx.source_type,
    tx.session_title ?? '',
    tx.customer_name,
    tx.description,
    tx.amount_vnd,
    getPaymentMethodLabelVi(tx.payment_method),
    tx.recorded_by_name ?? '',
    tx.payment_note ?? '',
  ]);

  const table1Csv = buildUtf8BomCsv(sessionHeaders, sessionRows);
  const table2WithoutBom = buildUtf8BomCsv(txHeaders, txRows).replace(/^\uFEFF/, '');

  return `${table1Csv}\r\n\r\n"BẢNG 2: CHI TIẾT GIAO DỊCH TRONG KỲ"\r\n${table2WithoutBom}`;
}
