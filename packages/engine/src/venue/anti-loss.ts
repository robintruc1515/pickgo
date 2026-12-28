// Pure business-logic helpers for Venue-Host Anti-Loss Wave 1, 2 & 3
// - Wave 1: Canteen restock conversion, COGS & gross profit, idempotent stock delta, status classification
// - Wave 2: Paddle/equipment rental fee calculation (per_session vs per_hour 30-min steps)
// - Wave 3: Strict R2 shift-checklist photo path validator

export type StockRestockInputMode = 'units' | 'cases';
export type StockStatusKind = 'negative' | 'low' | 'ok';
export type StockMovementType =
  | 'restock'
  | 'sale'
  | 'sale_cancel_return'
  | 'internal_use'
  | 'damage_loss'
  | 'guest_comp'
  | 'shift_count_adjust'
  | 'manual_adjust';

export interface RestockConversionInput {
  inputMode: StockRestockInputMode;
  qtyInput: number;
  caseSize: number;
  totalCostVnd?: number | null;
}

export interface RestockConversionResult {
  unitsAdded: number;
  derivedUnitCostVnd: number | null;
}

export function computeRestockConversion(input: RestockConversionInput): RestockConversionResult {
  const qty = Math.floor(Number(input.qtyInput));
  const caseSize = Math.floor(Number(input.caseSize));

  if (!Number.isFinite(qty) || qty < 1) {
    throw new Error('INVALID_RESTOCK_QTY');
  }
  if (!Number.isFinite(caseSize) || caseSize < 1 || caseSize > 200) {
    throw new Error('INVALID_CASE_SIZE');
  }

  const unitsAdded = input.inputMode === 'cases' ? qty * caseSize : qty;
  let derivedUnitCostVnd: number | null = null;

  if (input.totalCostVnd !== undefined && input.totalCostVnd !== null) {
    const totalCost = Number(input.totalCostVnd);
    if (!Number.isFinite(totalCost) || totalCost < 0) {
      throw new Error('INVALID_TOTAL_COST');
    }
    derivedUnitCostVnd = Math.round(totalCost / unitsAdded);
  }

  return { unitsAdded, derivedUnitCostVnd };
}

export interface CanteenOrderLineCogsInput {
  quantity: number;
  unitPriceVnd: number;
  unitCostSnapshot: number;
}

export interface CanteenCogsSummaryResult {
  revenueVnd: number;
  cogsVnd: number;
  grossProfitVnd: number;
}

export function computeCanteenCogsAndGrossProfit(
  items: readonly CanteenOrderLineCogsInput[],
): CanteenCogsSummaryResult {
  let revenueVnd = 0;
  let cogsVnd = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const price = Math.max(0, Number(item.unitPriceVnd) || 0);
    const cost = Math.max(0, Number(item.unitCostSnapshot) || 0);
    revenueVnd += qty * price;
    cogsVnd += qty * cost;
  }

  return {
    revenueVnd: Math.round(revenueVnd),
    cogsVnd: Math.round(cogsVnd),
    grossProfitVnd: Math.round(revenueVnd - cogsVnd),
  };
}

export interface IdempotentStockDeltaInput {
  currentStockQty: number;
  quantity: number;
  movementType: StockMovementType;
  existingMovementKeys: ReadonlySet<string>;
  key: string;
}

export interface IdempotentStockDeltaResult {
  applied: boolean;
  qtyDelta: number;
  nextStockQty: number;
}

/**
 * Computes stock mutation with idempotency protection.
 * Intentionally allows negative stockQty so peak-hour canteen sales are never blocked.
 */
export function applyIdempotentStockDelta(
  input: IdempotentStockDeltaInput,
): IdempotentStockDeltaResult {
  const current = Math.trunc(Number(input.currentStockQty) || 0);
  const rawQty = Math.trunc(Number(input.quantity) || 0);

  if (input.existingMovementKeys.has(input.key) || rawQty === 0) {
    return { applied: false, qtyDelta: 0, nextStockQty: current };
  }

  let qtyDelta = 0;
  switch (input.movementType) {
    case 'restock':
    case 'sale_cancel_return':
      qtyDelta = Math.abs(rawQty);
      break;
    case 'sale':
    case 'internal_use':
    case 'damage_loss':
    case 'guest_comp':
      qtyDelta = -Math.abs(rawQty);
      break;
    case 'manual_adjust':
    case 'shift_count_adjust':
      qtyDelta = rawQty;
      break;
  }

  return {
    applied: true,
    qtyDelta,
    nextStockQty: current + qtyDelta,
  };
}

export function classifyStockStatus(stockQty: number, lowStockThreshold: number): StockStatusKind {
  const qty = Math.trunc(Number(stockQty) || 0);
  const threshold = Math.max(0, Math.trunc(Number(lowStockThreshold) || 0));
  if (qty < 0) return 'negative';
  if (qty <= threshold) return 'low';
  return 'ok';
}

export type AssetRentalPricingMode = 'per_session' | 'per_hour';

export interface AssetRentalFeeInput {
  pricingMode: AssetRentalPricingMode;
  unitPriceVnd: number;
  rentedAtIso: string | Date;
  returnedAtIso: string | Date;
}

export interface AssetRentalFeeResult {
  elapsedMinutes: number;
  billableHalfHourSteps: number;
  rentalFeeVnd: number;
}

/**
 * Computes equipment rental fee matching the PostgreSQL RPC logic:
 * - per_session: flat unitPriceVnd
 * - per_hour: minimum 30 min, billed in 30-min steps -> CEIL(MAX(minutes, 30) / 30) * (unitPriceVnd / 2)
 */
export function computeAssetRentalFee(input: AssetRentalFeeInput): AssetRentalFeeResult {
  const unitPrice = Math.max(0, Number(input.unitPriceVnd) || 0);
  const startMs =
    input.rentedAtIso instanceof Date
      ? input.rentedAtIso.getTime()
      : Date.parse(input.rentedAtIso);
  const endMs =
    input.returnedAtIso instanceof Date
      ? input.returnedAtIso.getTime()
      : Date.parse(input.returnedAtIso);

  const elapsedMinutes =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, (endMs - startMs) / 60_000)
      : 0;

  if (input.pricingMode === 'per_session') {
    return {
      elapsedMinutes: Math.round(elapsedMinutes),
      billableHalfHourSteps: 0,
      rentalFeeVnd: Math.round(unitPrice),
    };
  }

  const effectiveMinutes = Math.max(elapsedMinutes, 30);
  const steps = Math.ceil(effectiveMinutes / 30);
  const fee = Math.round(steps * (unitPrice / 2));

  return {
    elapsedMinutes: Math.round(elapsedMinutes),
    billableHalfHourSteps: steps,
    rentalFeeVnd: fee,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_CHECKLIST_FILE_RE = /^[A-Za-z0-9._-]+\.(webp|jpg|jpeg|png)$/i;

/**
 * Strictly validates an R2 shift-checklist photo path for a specific club:
 * Must look like: r2:club-media/<clubId>/shift-checks/<filename>.webp|jpg|jpeg|png
 */
export function isValidShiftChecklistPhotoPath(
  clubId: string,
  photoPath: string | null | undefined,
): boolean {
  if (!clubId || !UUID_RE.test(clubId)) return false;
  if (!photoPath || typeof photoPath !== 'string') return false;
  const trimmed = photoPath.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) return false;

  const prefix = `r2:club-media/${clubId.toLowerCase()}/shift-checks/`;
  if (!trimmed.toLowerCase().startsWith(prefix)) return false;

  const filename = trimmed.slice(prefix.length);
  if (!filename || filename.includes('/')) return false;

  return SAFE_CHECKLIST_FILE_RE.test(filename);
}
