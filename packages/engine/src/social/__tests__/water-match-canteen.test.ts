import { describe, expect, it } from 'vitest';
import type { CanteenItemLite } from '../canteen-billing.js';
import {
  buildWaterMatchOrderSummaryNote,
  evaluateWaterMatchDrinkProgress,
  matchSuggestedCanteenItem,
} from '../water-match-canteen.js';

const MOCK_MENU: CanteenItemLite[] = [
  {
    id: '1',
    name: 'Nước suối lạnh',
    category: 'drink',
    price_vnd: 10000,
    unit_label: 'chai',
    is_available: true,
  },
  {
    id: '2',
    name: 'Revive Chanh muối',
    category: 'electrolyte',
    price_vnd: 15000,
    unit_label: 'chai',
    is_available: true,
  },
  {
    id: '3',
    name: 'Pocari Sweat',
    category: 'electrolyte',
    price_vnd: 20000,
    unit_label: 'chai',
    is_available: false,
  },
  {
    id: '4',
    name: 'Nước dừa tươi',
    category: 'drink',
    price_vnd: 25000,
    unit_label: 'trái',
    is_available: true,
  },
  {
    id: '5',
    name: 'Cà phê sữa đá',
    category: 'coffee_tea',
    price_vnd: 20000,
    unit_label: 'ly',
    is_available: true,
  },
];

describe('water-match-canteen helpers', () => {
  it('matches exact and Vietnamese diacritic-insensitive item labels', () => {
    expect(matchSuggestedCanteenItem('Cà phê sữa', MOCK_MENU)?.id).toBe('5');
    expect(matchSuggestedCanteenItem('nuoc dua tuoi', MOCK_MENU)?.id).toBe('4');
  });

  it('skips out-of-stock items and matches token/alias fallback', () => {
    // Pocari is unavailable, so "Revive / Pocari" must pick Revive Chanh muối
    expect(matchSuggestedCanteenItem('Revive / Pocari', MOCK_MENU)?.id).toBe('2');
    expect(matchSuggestedCanteenItem('Pocari Sweat', MOCK_MENU)?.id).toBe('2');
  });

  it('falls back to available electrolyte/drink item for generic "Nước tự chọn"', () => {
    expect(matchSuggestedCanteenItem('Nước tự chọn', MOCK_MENU)?.id).toBe('2');
  });

  it('returns null when no menu items are available', () => {
    const outOfStock = MOCK_MENU.map((m) => ({ ...m, is_available: false }));
    expect(matchSuggestedCanteenItem('Revive', outOfStock)).toBeNull();
    expect(matchSuggestedCanteenItem('Revive', [])).toBeNull();
  });

  it('builds clean order summary notes with and without referee or custom note', () => {
    expect(
      buildWaterMatchOrderSummaryNote(['Minh', 'Hùng'], null, ['Nam', 'Tú']),
    ).toBe('Kèo Nước: Nam – Tú mời Minh – Hùng');

    expect(
      buildWaterMatchOrderSummaryNote(['Minh', 'Hùng'], 'Long', ['Nam', 'Tú'], 'Ướp lạnh'),
    ).toBe('Kèo Nước: Nam – Tú mời Minh – Hùng + TT Long • Ướp lạnh');
  });

  it('evaluates drink selection progress for empty, under, exact, and over states', () => {
    expect(evaluateWaterMatchDrinkProgress(0, 3)).toMatchObject({
      status: 'empty',
      remaining: 3,
    });
    expect(evaluateWaterMatchDrinkProgress(2, 3)).toEqual({
      status: 'under',
      selected: 2,
      expected: 3,
      remaining: 1,
      label: 'Thiếu 1 phần (2/3)',
    });
    expect(evaluateWaterMatchDrinkProgress(3, 3)).toEqual({
      status: 'exact',
      selected: 3,
      expected: 3,
      remaining: 0,
      label: 'Đã chọn 3/3 phần ✓',
    });
    expect(evaluateWaterMatchDrinkProgress(4, 3)).toEqual({
      status: 'over',
      selected: 4,
      expected: 3,
      remaining: 0,
      label: 'Đã chọn 4/3 phần (+1 thêm)',
    });
  });

  it('handles negative/NaN quantities safely', () => {
    expect(evaluateWaterMatchDrinkProgress(-2, 0)).toMatchObject({
      status: 'empty',
      selected: 0,
      expected: 1,
      remaining: 1,
    });
  });
});
