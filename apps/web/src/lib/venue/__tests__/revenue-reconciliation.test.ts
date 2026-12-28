import { describe, expect, it } from 'vitest';
import {
  buildVenueRevenueCsv,
  computePaymentSplitPercentages,
  getPaymentMethodLabelVi,
  normalizeVenuePaymentMethod,
  type VenueRevenueSummaryPayload,
} from '../revenue-reconciliation';

describe('venue revenue reconciliation helpers', () => {
  it('normalizes payment methods and returns Vietnamese labels', () => {
    expect(normalizeVenuePaymentMethod('cash')).toBe('cash');
    expect(normalizeVenuePaymentMethod('bank_transfer')).toBe('bank_transfer');
    expect(normalizeVenuePaymentMethod('invalid')).toBe('unspecified');
    expect(normalizeVenuePaymentMethod(null)).toBe('unspecified');

    expect(getPaymentMethodLabelVi('cash')).toBe('Tiền mặt');
    expect(getPaymentMethodLabelVi('bank_transfer')).toBe('Chuyển khoản');
    expect(getPaymentMethodLabelVi('unspecified')).toBe('Chưa phân loại');
  });

  it('computes percentages summing to 100% and handles zero totals', () => {
    expect(
      computePaymentSplitPercentages({ cash_total_vnd: 0, bank_transfer_total_vnd: 0 }),
    ).toEqual({ cashPct: 0, transferPct: 0, unspecifiedPct: 0, total: 0 });

    const split = computePaymentSplitPercentages({
      cash_total_vnd: 60_000,
      bank_transfer_total_vnd: 90_000,
      unspecified_total_vnd: 0,
    });
    expect(split.cashPct).toBe(40);
    expect(split.transferPct).toBe(60);
    expect(split.unspecifiedPct).toBe(0);
    expect(split.total).toBe(150_000);
  });

  it('builds UTF-8 BOM CSV with Table 1 + Table 2 and escapes formula injection', () => {
    const payload: VenueRevenueSummaryPayload = {
      from_date: '2026-12-01',
      to_date: '2026-12-28',
      is_read_only: false,
      totals: {
        total_collected_vnd: 150_000,
        social_tickets_paid_vnd: 110_000,
        social_tickets_unpaid_vnd: 0,
        social_member_entries: 1,
        social_guest_entries: 1,
        canteen_paid_vnd: 40_000,
        canteen_unpaid_vnd: 0,
        canteen_orders_count: 1,
        court_bookings_revenue_vnd: 0,
        total_unpaid_vnd: 0,
      },
      payment_breakdown: {
        cash_total_vnd: 60_000,
        bank_transfer_total_vnd: 90_000,
        unspecified_total_vnd: 0,
        social_cash_vnd: 60_000,
        social_transfer_vnd: 50_000,
        social_unspecified_vnd: 0,
        canteen_cash_vnd: 0,
        canteen_transfer_vnd: 40_000,
        canteen_unspecified_vnd: 0,
        booking_cash_vnd: 0,
        booking_transfer_vnd: 0,
        booking_unspecified_vnd: 0,
      },
      top_canteen_items: [],
      sessions: [
        {
          session_id: 's1',
          title: 'Xé vé sáng',
          session_date: '2026-12-28',
          start_time: '06:00',
          end_time: '08:00',
          status: 'in_progress',
          entries_count: 2,
          tickets_paid_vnd: 110_000,
          tickets_unpaid_vnd: 0,
          canteen_paid_vnd: 40_000,
          canteen_unpaid_vnd: 0,
          total_collected_vnd: 150_000,
          cash_total_vnd: 60_000,
          bank_transfer_total_vnd: 90_000,
          unspecified_total_vnd: 0,
          synced_to_ledger: false,
          ledger_transaction_id: null,
        },
      ],
      transactions: [
        {
          source_type: 'social_ticket',
          record_id: 'e1',
          session_id: 's1',
          session_title: 'Xé vé sáng',
          customer_name: 'Minh Anh',
          description: 'Vé khách lẻ',
          amount_vnd: 50_000,
          payment_method: 'bank_transfer',
          payment_note: '=SUM(A1:A2) CK VCB 90k',
          occurred_at: '2026-12-28T01:00:00Z',
        },
      ],
    };

    const csv = buildVenueRevenueCsv(payload, 'CLB Test');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Tiền mặt (VND)');
    expect(csv).toContain('Chuyển khoản (VND)');
    expect(csv).toContain('BẢNG 2: CHI TIẾT GIAO DỊCH TRONG KỲ');
    expect(csv).toContain('Ghi chú thu ngân');
    expect(csv).toContain("'=SUM(A1:A2) CK VCB 90k");
    expect(csv).toContain('Chuyển khoản');
    // Only one BOM at the very start
    expect(csv.match(/\uFEFF/g)?.length).toBe(1);
  });
});
