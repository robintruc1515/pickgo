// ============================================================================
// Social Court-Side Canteen Billing Engine (Pure TypeScript)
// ============================================================================

export type CanteenCategory =
  | 'drink'
  | 'electrolyte'
  | 'coffee_tea'
  | 'snack'
  | 'gear';

export const CANTEEN_CATEGORY_LABELS_VI: Record<CanteenCategory, string> = {
  drink: 'Nước giải khát',
  electrolyte: 'Điện giải',
  coffee_tea: 'Cà phê & Trà',
  snack: 'Đồ ăn nhẹ',
  gear: 'Bóng & Phụ kiện',
};

export interface CanteenItemLite {
  id: string;
  name: string;
  category: CanteenCategory;
  price_vnd: number;
  unit_label: string;
  image_url?: string | null;
  is_available: boolean;
  track_inventory?: boolean;
  case_size?: number;
  stock_qty?: number;
  low_stock_threshold?: number;
  cost_price_vnd?: number | null;
}

export interface SocialDrinkOrderItemLite {
  item_id?: string | null;
  item_name_snapshot: string;
  unit_price_vnd: number;
  quantity: number;
  line_total_vnd: number;
}

export interface SocialDrinkOrderLite {
  id: string;
  entry_id?: string | null;
  status: 'pending' | 'preparing' | 'delivering' | 'delivered' | 'cancelled';
  payment_status: 'unpaid' | 'paid' | 'waived';
  total_amount_vnd: number;
  items?: SocialDrinkOrderItemLite[];
}

export interface SocialEntryBillInput {
  id: string;
  fee_amount: number;
  payment_status: 'unpaid' | 'pending_review' | 'paid' | 'waived';
}

export interface SocialEntryCombinedBill {
  entryId: string;
  sessionFeeVnd: number;
  sessionFeeUnpaidVnd: number;
  drinksTotalVnd: number;
  drinksUnpaidVnd: number;
  grandTotalVnd: number;
  grandUnpaidVnd: number;
  unpaidOrdersCount: number;
  totalItemCount: number;
  itemSummaryText: string;
}

export interface ResolvedDeliveryLocation {
  courtId: string | null;
  label: string;
  autoDetected: boolean;
}

export interface DeliveryCourtLite {
  id: string;
  name: string;
}

export interface DeliveryActiveMatchLite {
  court_id: string;
  status: 'calling' | 'playing' | 'completed' | 'cancelled';
  team_a_entry_ids: string[];
  team_b_entry_ids: string[];
}

export function computeSocialEntryCombinedBill(
  entry: SocialEntryBillInput,
  orders: SocialDrinkOrderLite[],
): SocialEntryCombinedBill {
  const sessionFeeVnd = Math.max(0, Math.round(Number(entry.fee_amount ?? 0)));
  const sessionFeeUnpaidVnd =
    entry.payment_status === 'paid' || entry.payment_status === 'waived'
      ? 0
      : sessionFeeVnd;

  const entryOrders = orders.filter(
    (o) => o.entry_id === entry.id && o.status !== 'cancelled',
  );

  let drinksTotalVnd = 0;
  let drinksUnpaidVnd = 0;
  let unpaidOrdersCount = 0;
  let totalItemCount = 0;
  const qtyByName = new Map<string, number>();

  for (const order of entryOrders) {
    const amt = Math.max(0, Math.round(Number(order.total_amount_vnd ?? 0)));
    drinksTotalVnd += amt;
    if (order.payment_status === 'unpaid') {
      drinksUnpaidVnd += amt;
      unpaidOrdersCount += 1;
    }
    for (const item of order.items ?? []) {
      const q = Math.max(0, Math.round(Number(item.quantity ?? 0)));
      if (q > 0) {
        totalItemCount += q;
        const name = String(item.item_name_snapshot ?? '').trim();
        if (name) {
          qtyByName.set(name, (qtyByName.get(name) ?? 0) + q);
        }
      }
    }
  }

  const itemSummaryText = Array.from(qtyByName.entries())
    .map(([name, qty]) => `${qty} ${name}`)
    .join(', ');

  return {
    entryId: entry.id,
    sessionFeeVnd,
    sessionFeeUnpaidVnd,
    drinksTotalVnd,
    drinksUnpaidVnd,
    grandTotalVnd: sessionFeeVnd + drinksTotalVnd,
    grandUnpaidVnd: sessionFeeUnpaidVnd + drinksUnpaidVnd,
    unpaidOrdersCount,
    totalItemCount,
    itemSummaryText,
  };
}

export function resolveDeliveryLocation(
  entryId: string | null | undefined,
  activeCourtMatches: DeliveryActiveMatchLite[],
  courts: DeliveryCourtLite[],
  explicitCourtId?: string | null,
): ResolvedDeliveryLocation {
  const courtMap = new Map(courts.map((c) => [c.id, c]));

  if (explicitCourtId) {
    const explicit = courtMap.get(explicitCourtId);
    if (explicit) {
      return {
        courtId: explicit.id,
        label: explicit.name,
        autoDetected: false,
      };
    }
  }

  if (entryId) {
    const playingMatch = activeCourtMatches.find(
      (m) =>
        (m.status === 'playing' || m.status === 'calling') &&
        (m.team_a_entry_ids.includes(entryId) || m.team_b_entry_ids.includes(entryId)),
    );
    if (playingMatch) {
      const court = courtMap.get(playingMatch.court_id);
      if (court) {
        return {
          courtId: court.id,
          label: court.name,
          autoDetected: true,
        };
      }
    }
  }

  return {
    courtId: null,
    label: 'Khu chờ / Quầy',
    autoDetected: false,
  };
}

function stripDiacriticsBankSafe(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatKCompact(amountVnd: number): string {
  const n = Math.max(0, Math.round(amountVnd));
  if (n >= 1000 && n % 1000 === 0) {
    return `${n / 1000}k`;
  }
  return `${n}`;
}

export function buildCombinedSocialVietQrMemo(
  customerName: string,
  sessionFeeUnpaid: number,
  drinksUnpaid: number,
): string {
  const cleanName = stripDiacriticsBankSafe(customerName).slice(0, 18) || 'Khach';
  const parts = ['XEVE', cleanName];
  if (sessionFeeUnpaid > 0) {
    parts.push(`Ve${formatKCompact(sessionFeeUnpaid)}`);
  }
  if (drinksUnpaid > 0) {
    parts.push(`Nuoc${formatKCompact(drinksUnpaid)}`);
  }
  return parts.join(' ').slice(0, 50);
}
