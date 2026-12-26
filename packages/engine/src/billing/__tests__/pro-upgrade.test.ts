import { describe, expect, it } from 'vitest';
import {
  computeStackedProExpiry,
  formatOrderCode,
  getOrderAmountVnd,
  getOrderDurationDays,
} from '../pro-upgrade';

describe('billing/pro-upgrade', () => {
  const now = new Date('2026-12-26T00:00:00.000Z');

  it('returns exact duration days for each order type', () => {
    expect(getOrderDurationDays('club_pro_1m')).toBe(30);
    expect(getOrderDurationDays('club_pro_6m')).toBe(180);
    expect(getOrderDurationDays('club_pro_12m')).toBe(365);
    expect(getOrderDurationDays('tournament_pass')).toBe(30);
  });

  it('stacks duration onto future expires_at without losing remaining days', () => {
    const current = '2027-01-10T00:00:00.000Z';
    const next = computeStackedProExpiry(current, 30, now);
    expect(next.toISOString()).toBe('2027-02-09T00:00:00.000Z');
  });

  it('starts from now when current expires_at is expired or null', () => {
    const expired = '2026-12-01T00:00:00.000Z';
    expect(computeStackedProExpiry(expired, 30, now).toISOString()).toBe(
      '2027-01-25T00:00:00.000Z',
    );
    expect(computeStackedProExpiry(null, 180, now).toISOString()).toBe(
      '2027-06-24T00:00:00.000Z',
    );
    expect(computeStackedProExpiry('invalid-date', 365, now).toISOString()).toBe(
      '2027-12-26T00:00:00.000Z',
    );
  });

  it('formats bank-safe order codes for Pro and Tournament Pass', () => {
    expect(formatOrderCode('club_pro_1m', '84a2f9')).toBe('PGPRO84A2F9');
    expect(formatOrderCode('tournament_pass', '91c4')).toBe('PGPASS91C4');
    expect(formatOrderCode('club_pro_12m', 'ab-1')).toBe('PGPROAB10');
  });

  it('reads prices cleanly from platform billing config', () => {
    const pricing = {
      pro_monthly_price: 199000,
      pro_semiannual_price: 990000,
      pro_annual_price: 1790000,
      tournament_pass_price: 299000,
    };
    expect(getOrderAmountVnd('club_pro_1m', pricing)).toBe(199000);
    expect(getOrderAmountVnd('club_pro_6m', pricing)).toBe(990000);
    expect(getOrderAmountVnd('club_pro_12m', pricing)).toBe(1790000);
    expect(getOrderAmountVnd('tournament_pass', pricing)).toBe(299000);
  });
});
