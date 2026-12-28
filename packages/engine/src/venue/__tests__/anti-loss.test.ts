import { describe, expect, it } from 'vitest';
import {
  applyIdempotentStockDelta,
  classifyStockStatus,
  computeAssetRentalFee,
  computeCanteenCogsAndGrossProfit,
  computeRestockConversion,
  isValidShiftChecklistPhotoPath,
} from '../anti-loss.js';

describe('venue anti-loss pure helpers', () => {
  describe('computeRestockConversion', () => {
    it('converts cases to units and computes derived unit cost (INV-01)', () => {
      const res = computeRestockConversion({
        inputMode: 'cases',
        qtyInput: 2,
        caseSize: 24,
        totalCostVnd: 480_000,
      });
      expect(res.unitsAdded).toBe(48);
      expect(res.derivedUnitCostVnd).toBe(10_000);
    });

    it('handles unit restock without cost input', () => {
      const res = computeRestockConversion({
        inputMode: 'units',
        qtyInput: 15,
        caseSize: 24,
      });
      expect(res.unitsAdded).toBe(15);
      expect(res.derivedUnitCostVnd).toBeNull();
    });

    it('rejects invalid qty or caseSize', () => {
      expect(() =>
        computeRestockConversion({ inputMode: 'cases', qtyInput: 0, caseSize: 24 }),
      ).toThrow('INVALID_RESTOCK_QTY');
      expect(() =>
        computeRestockConversion({ inputMode: 'cases', qtyInput: 1, caseSize: 250 }),
      ).toThrow('INVALID_CASE_SIZE');
    });
  });

  describe('computeCanteenCogsAndGrossProfit', () => {
    it('computes revenue, COGS and gross profit from historical unit_cost_snapshot (INV-01)', () => {
      const res = computeCanteenCogsAndGrossProfit([
        { quantity: 3, unitPriceVnd: 20_000, unitCostSnapshot: 10_000 },
      ]);
      expect(res.revenueVnd).toBe(60_000);
      expect(res.cogsVnd).toBe(30_000);
      expect(res.grossProfitVnd).toBe(30_000);
    });

    it('preserves old snapshots when prices change later', () => {
      const res = computeCanteenCogsAndGrossProfit([
        { quantity: 2, unitPriceVnd: 20_000, unitCostSnapshot: 10_000 },
        { quantity: 1, unitPriceVnd: 25_000, unitCostSnapshot: 14_000 },
      ]);
      expect(res.revenueVnd).toBe(65_000);
      expect(res.cogsVnd).toBe(34_000);
      expect(res.grossProfitVnd).toBe(31_000);
    });
  });

  describe('applyIdempotentStockDelta', () => {
    it('deducts once and skips duplicate delivery key (INV-01)', () => {
      const keys = new Set<string>();
      const first = applyIdempotentStockDelta({
        currentStockQty: 48,
        quantity: 3,
        movementType: 'sale',
        existingMovementKeys: keys,
        key: 'order-1:item-revive:sale',
      });
      expect(first).toEqual({ applied: true, qtyDelta: -3, nextStockQty: 45 });
      keys.add('order-1:item-revive:sale');

      const second = applyIdempotentStockDelta({
        currentStockQty: 45,
        quantity: 3,
        movementType: 'sale',
        existingMovementKeys: keys,
        key: 'order-1:item-revive:sale',
      });
      expect(second).toEqual({ applied: false, qtyDelta: 0, nextStockQty: 45 });
    });

    it('allows negative stock so peak-hour sales are never blocked', () => {
      const res = applyIdempotentStockDelta({
        currentStockQty: 1,
        quantity: 3,
        movementType: 'sale',
        existingMovementKeys: new Set(),
        key: 'order-2:item-revive:sale',
      });
      expect(res).toEqual({ applied: true, qtyDelta: -3, nextStockQty: -2 });
      expect(classifyStockStatus(res.nextStockQty, 6)).toBe('negative');
      expect(classifyStockStatus(4, 6)).toBe('low');
      expect(classifyStockStatus(10, 6)).toBe('ok');
    });

    it('restores stock on sale_cancel_return', () => {
      const res = applyIdempotentStockDelta({
        currentStockQty: 45,
        quantity: 3,
        movementType: 'sale_cancel_return',
        existingMovementKeys: new Set(),
        key: 'order-1:item-revive:sale_cancel_return',
      });
      expect(res).toEqual({ applied: true, qtyDelta: 3, nextStockQty: 48 });
    });
  });

  describe('computeAssetRentalFee', () => {
    it('returns flat fee for per_session regardless of duration', () => {
      const res = computeAssetRentalFee({
        pricingMode: 'per_session',
        unitPriceVnd: 30_000,
        rentedAtIso: '2026-12-28T01:00:00Z',
        returnedAtIso: '2026-12-28T04:10:00Z',
      });
      expect(res.rentalFeeVnd).toBe(30_000);
    });

    it('charges minimum 30 min (1 half-hour step) for per_hour', () => {
      const res = computeAssetRentalFee({
        pricingMode: 'per_hour',
        unitPriceVnd: 100_000,
        rentedAtIso: '2026-12-28T01:00:00Z',
        returnedAtIso: '2026-12-28T01:12:00Z',
      });
      expect(res.billableHalfHourSteps).toBe(1);
      expect(res.rentalFeeVnd).toBe(50_000);
    });

    it('rounds up to next 30-min step for per_hour', () => {
      const res = computeAssetRentalFee({
        pricingMode: 'per_hour',
        unitPriceVnd: 100_000,
        rentedAtIso: '2026-12-28T01:00:00Z',
        returnedAtIso: '2026-12-28T02:05:00Z', // 65 min -> 3 steps * 50k = 150k
      });
      expect(res.billableHalfHourSteps).toBe(3);
      expect(res.rentalFeeVnd).toBe(150_000);
    });
  });

  describe('isValidShiftChecklistPhotoPath', () => {
    const clubId = '11111111-2222-3333-4444-555555555555';
    const otherClubId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

    it('accepts valid R2 path scoped to the exact club', () => {
      expect(
        isValidShiftChecklistPhotoPath(
          clubId,
          `r2:club-media/${clubId}/shift-checks/shift-abc-123.webp`,
        ),
      ).toBe(true);
      expect(
        isValidShiftChecklistPhotoPath(
          clubId,
          `r2:club-media/${clubId}/shift-checks/photo_1.jpg`,
        ),
      ).toBe(true);
    });

    it('rejects other clubs, traversal, external URLs and missing prefix', () => {
      expect(
        isValidShiftChecklistPhotoPath(
          clubId,
          `r2:club-media/${otherClubId}/shift-checks/shift-abc.webp`,
        ),
      ).toBe(false);
      expect(
        isValidShiftChecklistPhotoPath(
          clubId,
          `r2:club-media/${clubId}/shift-checks/../secret.webp`,
        ),
      ).toBe(false);
      expect(
        isValidShiftChecklistPhotoPath(clubId, 'https://evil.example.com/photo.webp'),
      ).toBe(false);
      expect(
        isValidShiftChecklistPhotoPath(
          clubId,
          `club-media/${clubId}/shift-checks/photo.webp`,
        ),
      ).toBe(false);
      expect(isValidShiftChecklistPhotoPath(clubId, '')).toBe(false);
    });
  });
});
