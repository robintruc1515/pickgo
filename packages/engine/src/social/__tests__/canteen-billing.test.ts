import { describe, expect, it } from 'vitest';
import {
  buildCombinedSocialVietQrMemo,
  computeSocialEntryCombinedBill,
  resolveDeliveryLocation,
  type SocialDrinkOrderLite,
} from '../canteen-billing.js';

describe('social canteen-billing engine', () => {
  const makeOrder = (
    id: string,
    entryId: string,
    total: number,
    status: SocialDrinkOrderLite['status'],
    paymentStatus: SocialDrinkOrderLite['payment_status'],
    items: Array<{ name: string; qty: number; price: number }>,
  ): SocialDrinkOrderLite => ({
    id,
    entry_id: entryId,
    status,
    payment_status: paymentStatus,
    total_amount_vnd: total,
    items: items.map((i) => ({
      item_name_snapshot: i.name,
      quantity: i.qty,
      unit_price_vnd: i.price,
      line_total_vnd: i.qty * i.price,
    })),
  });

  it('1. sums unpaid session fee and multiple non-cancelled drink orders accurately', () => {
    const bill = computeSocialEntryCombinedBill(
      { id: 'e1', fee_amount: 50000, payment_status: 'unpaid' },
      [
        makeOrder('o1', 'e1', 30000, 'delivered', 'unpaid', [
          { name: 'Revive', qty: 2, price: 15000 },
        ]),
        makeOrder('o2', 'e1', 10000, 'pending', 'unpaid', [
          { name: 'Nước suối lạnh', qty: 1, price: 10000 },
        ]),
      ],
    );

    expect(bill.sessionFeeVnd).toBe(50000);
    expect(bill.sessionFeeUnpaidVnd).toBe(50000);
    expect(bill.drinksTotalVnd).toBe(40000);
    expect(bill.drinksUnpaidVnd).toBe(40000);
    expect(bill.grandTotalVnd).toBe(90000);
    expect(bill.grandUnpaidVnd).toBe(90000);
    expect(bill.unpaidOrdersCount).toBe(2);
    expect(bill.totalItemCount).toBe(3);
  });

  it('2. excludes cancelled orders completely from totals and item summary', () => {
    const bill = computeSocialEntryCombinedBill(
      { id: 'e1', fee_amount: 50000, payment_status: 'unpaid' },
      [
        makeOrder('o1', 'e1', 30000, 'delivered', 'unpaid', [
          { name: 'Revive', qty: 2, price: 15000 },
        ]),
        makeOrder('o2', 'e1', 25000, 'cancelled', 'waived', [
          { name: 'Nước dừa tươi', qty: 1, price: 25000 },
        ]),
      ],
    );

    expect(bill.drinksTotalVnd).toBe(30000);
    expect(bill.drinksUnpaidVnd).toBe(30000);
    expect(bill.grandUnpaidVnd).toBe(80000);
    expect(bill.itemSummaryText).toBe('2 Revive');
  });

  it('3. handles pre-paid session fee with remaining unpaid drink tab', () => {
    const bill = computeSocialEntryCombinedBill(
      { id: 'e1', fee_amount: 50000, payment_status: 'paid' },
      [
        makeOrder('o1', 'e1', 35000, 'delivered', 'unpaid', [
          { name: 'Bóng Pickleball lẻ', qty: 1, price: 35000 },
        ]),
      ],
    );

    expect(bill.sessionFeeUnpaidVnd).toBe(0);
    expect(bill.drinksUnpaidVnd).toBe(35000);
    expect(bill.grandUnpaidVnd).toBe(35000);
  });

  it('4. aggregates repeated items cleanly into itemSummaryText', () => {
    const bill = computeSocialEntryCombinedBill(
      { id: 'e1', fee_amount: 50000, payment_status: 'paid' },
      [
        makeOrder('o1', 'e1', 15000, 'delivered', 'paid', [
          { name: 'Revive', qty: 1, price: 15000 },
        ]),
        makeOrder('o2', 'e1', 25000, 'delivered', 'unpaid', [
          { name: 'Revive', qty: 1, price: 15000 },
          { name: 'Nước suối lạnh', qty: 1, price: 10000 },
        ]),
      ],
    );

    expect(bill.itemSummaryText).toBe('2 Revive, 1 Nước suối lạnh');
    expect(bill.totalItemCount).toBe(3);
  });

  it('5. resolveDeliveryLocation auto-detects active playing court', () => {
    const loc = resolveDeliveryLocation(
      'e2',
      [
        {
          court_id: 'c2',
          status: 'playing',
          team_a_entry_ids: ['e1', 'e2'],
          team_b_entry_ids: ['e3', 'e4'],
        },
      ],
      [
        { id: 'c1', name: 'Sân 1' },
        { id: 'c2', name: 'Sân 2' },
      ],
    );

    expect(loc).toEqual({
      courtId: 'c2',
      label: 'Sân 2',
      autoDetected: true,
    });
  });

  it('6. resolveDeliveryLocation respects explicitCourtId override', () => {
    const loc = resolveDeliveryLocation(
      'e2',
      [
        {
          court_id: 'c2',
          status: 'playing',
          team_a_entry_ids: ['e1', 'e2'],
          team_b_entry_ids: ['e3', 'e4'],
        },
      ],
      [
        { id: 'c1', name: 'Sân 1' },
        { id: 'c2', name: 'Sân 2' },
      ],
      'c1',
    );

    expect(loc).toEqual({
      courtId: 'c1',
      label: 'Sân 1',
      autoDetected: false,
    });
  });

  it('7. resolveDeliveryLocation falls back to Khu chờ / Quầy when not on court', () => {
    const loc = resolveDeliveryLocation('e9', [], [{ id: 'c1', name: 'Sân 1' }]);
    expect(loc).toEqual({
      courtId: null,
      label: 'Khu chờ / Quầy',
      autoDetected: false,
    });
  });

  it('8. buildCombinedSocialVietQrMemo produces accent-free bank transfer memo', () => {
    expect(buildCombinedSocialVietQrMemo('Đặng Hùng HD', 50000, 30000)).toBe(
      'XEVE Dang Hung HD Ve50k Nuoc30k',
    );
    expect(buildCombinedSocialVietQrMemo('Minh Tú', 0, 20000)).toBe(
      'XEVE Minh Tu Nuoc20k',
    );
    expect(buildCombinedSocialVietQrMemo('An', 70000, 0)).toBe(
      'XEVE An Ve70k',
    );
  });
});
