export const PLATFORM_ORDER_TYPES = [
  'club_pro_1m',
  'club_pro_6m',
  'club_pro_12m',
  'tournament_pass',
] as const;

export type PlatformOrderType = (typeof PLATFORM_ORDER_TYPES)[number];

export interface PlatformOrderPricing {
  pro_monthly_price: number;
  pro_semiannual_price: number;
  pro_annual_price: number;
  tournament_pass_price: number;
}

export const PLATFORM_ORDER_META: Record<
  PlatformOrderType,
  {
    label: string;
    shortLabel: string;
    durationDays: number;
    badge?: string;
    prefix: 'PGPRO' | 'PGPASS';
  }
> = {
  club_pro_1m: {
    label: 'CLB Pro — 1 tháng',
    shortLabel: '1 tháng',
    durationDays: 30,
    prefix: 'PGPRO',
  },
  club_pro_6m: {
    label: 'CLB Pro — 6 tháng',
    shortLabel: '6 tháng',
    durationDays: 180,
    badge: 'Tiết kiệm',
    prefix: 'PGPRO',
  },
  club_pro_12m: {
    label: 'CLB Pro — 12 tháng',
    shortLabel: '12 tháng',
    durationDays: 365,
    badge: 'Tốt nhất',
    prefix: 'PGPRO',
  },
  tournament_pass: {
    label: 'Vé Mở Lẻ 1 Giải (Tournament Pass)',
    shortLabel: '1 giải',
    durationDays: 30,
    badge: 'Mở lẻ',
    prefix: 'PGPASS',
  },
};

export function getOrderDurationDays(orderType: PlatformOrderType): number {
  return PLATFORM_ORDER_META[orderType].durationDays;
}

export function getOrderAmountVnd(
  orderType: PlatformOrderType,
  pricing: PlatformOrderPricing,
): number {
  switch (orderType) {
    case 'club_pro_1m':
      return Math.max(0, Math.round(Number(pricing.pro_monthly_price) || 0));
    case 'club_pro_6m':
      return Math.max(0, Math.round(Number(pricing.pro_semiannual_price) || 0));
    case 'club_pro_12m':
      return Math.max(0, Math.round(Number(pricing.pro_annual_price) || 0));
    case 'tournament_pass':
      return Math.max(0, Math.round(Number(pricing.tournament_pass_price) || 0));
  }
}

/**
 * Computes stacked Pro expiry date:
 * - If currentExpiresAt is in the future relative to `now`, stacks `durationDays` onto it.
 * - Otherwise (null or already expired), starts from `now`.
 */
export function computeStackedProExpiry(
  currentExpiresAt: string | Date | null | undefined,
  durationDays: number,
  now: Date = new Date(),
): Date {
  const safeDays = Math.max(1, Math.floor(Number(durationDays) || 30));
  const nowMs = now.getTime();
  let baseMs = nowMs;

  if (currentExpiresAt) {
    const parsed =
      currentExpiresAt instanceof Date
        ? currentExpiresAt.getTime()
        : Date.parse(String(currentExpiresAt));
    if (Number.isFinite(parsed) && parsed > nowMs) {
      baseMs = parsed;
    }
  }

  return new Date(baseMs + safeDays * 86_400_000);
}

/**
 * Formats a concise, bank-memo-safe transfer order code (e.g. `PGPRO84A2`, `PGPASS91C4`).
 */
export function formatOrderCode(
  orderType: PlatformOrderType,
  randomHex: string,
): string {
  const prefix = PLATFORM_ORDER_META[orderType].prefix;
  const cleaned = String(randomHex ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  const suffix = cleaned.length >= 4 ? cleaned : cleaned.padEnd(4, '0');
  return `${prefix}${suffix}`;
}
