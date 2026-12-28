import { describe, expect, it } from 'vitest';
import {
  buildMonthlyPayrollSummary,
  calculateShiftMinutesAndPay,
  sanitizeExcelCell,
  type TimesheetShiftInput,
  type TimesheetStaffInput,
} from '../timesheet-payroll';

const STAFF_B: TimesheetStaffInput = {
  user_id: 'u-b',
  staff_id: 's-b',
  display_name: 'Trần Phục Vụ',
  staff_role: 'server',
  display_title: 'Ca chiều',
  status: 'active',
  current_hourly_rate_vnd: 30_000,
};

describe('timesheet-payroll engine', () => {
  it('calculates a normal daytime shift accurately in exact_minute mode', () => {
    const res = calculateShiftMinutesAndPay(
      '2026-12-28T09:00:00Z',
      '2026-12-28T11:30:00Z',
      25_000,
      'exact_minute',
    );
    expect(res.durationMinutes).toBe(150);
    expect(res.billedHours).toBe(2.5);
    expect(res.payVnd).toBe(62_500);
    expect(res.isAnomalous).toBe(false);
  });

  it('handles overnight shifts cleanly across midnight (21:00 -> 01:30 = 4.5h)', () => {
    const res = calculateShiftMinutesAndPay(
      '2026-12-28T14:00:00Z', // 21:00 VN
      '2026-12-28T18:30:00Z', // 01:30 VN next day
      30_000,
      'exact_minute',
    );
    expect(res.durationMinutes).toBe(270);
    expect(res.billedHours).toBe(4.5);
    expect(res.payVnd).toBe(135_000);
  });

  it('supports round_15m and floor_30m rounding modes', () => {
    // 1h 22m = 82 min
    const exact = calculateShiftMinutesAndPay(
      '2026-12-28T01:00:00Z',
      '2026-12-28T02:22:00Z',
      30_000,
      'exact_minute',
    );
    const round15 = calculateShiftMinutesAndPay(
      '2026-12-28T01:00:00Z',
      '2026-12-28T02:22:00Z',
      30_000,
      'round_15m',
    );
    const floor30 = calculateShiftMinutesAndPay(
      '2026-12-28T01:00:00Z',
      '2026-12-28T02:22:00Z',
      30_000,
      'floor_30m',
    );
    expect(exact.billedMinutes).toBe(82);
    expect(round15.billedMinutes).toBe(75);
    expect(round15.billedHours).toBe(1.25);
    expect(round15.payVnd).toBe(37_500);
    expect(floor30.billedMinutes).toBe(60);
    expect(floor30.billedHours).toBe(1);
    expect(floor30.payVnd).toBe(30_000);
  });

  it('flags anomalous shifts longer than 14 hours (> 840 minutes)', () => {
    const res = calculateShiftMinutesAndPay(
      '2026-12-28T00:00:00Z',
      '2026-12-28T15:00:00Z',
      25_000,
    );
    expect(res.durationMinutes).toBe(900);
    expect(res.isAnomalous).toBe(true);
  });

  it('preserves hourly_rate_snapshot across mid-month wage change (2x25k + 2x30k = 110k)', () => {
    const shifts: TimesheetShiftInput[] = [
      {
        shift_id: '1',
        user_id: 'u-b',
        display_name: 'Trần Phục Vụ',
        staff_role: 'server',
        status: 'verified',
        clock_in_at: '2026-12-10T01:00:00Z',
        clock_out_at: '2026-12-10T03:00:00Z',
        hourly_rate_vnd: 25_000,
        cash_variance_vnd: 0,
        handover_note: null,
        adjust_reason: null,
      },
      {
        shift_id: '2',
        user_id: 'u-b',
        display_name: 'Trần Phục Vụ',
        staff_role: 'server',
        status: 'verified',
        clock_in_at: '2026-12-20T01:00:00Z',
        clock_out_at: '2026-12-20T03:00:00Z',
        hourly_rate_vnd: 30_000,
        cash_variance_vnd: 0,
        handover_note: null,
        adjust_reason: null,
      },
    ];
    const summary = buildMonthlyPayrollSummary(shifts, [STAFF_B], {
      includeUnverified: true,
      roundingMode: 'exact_minute',
    });
    expect(summary.grandTotalHours).toBe(4);
    expect(summary.grandTotalPayVnd).toBe(110_000);
  });

  it('excludes open shifts from payroll totals and counts them in warnings', () => {
    const shifts: TimesheetShiftInput[] = [
      {
        shift_id: 'open-1',
        user_id: 'u-b',
        display_name: 'Trần Phục Vụ',
        staff_role: 'server',
        status: 'open',
        clock_in_at: '2026-12-28T01:00:00Z',
        clock_out_at: null,
        hourly_rate_vnd: 30_000,
        cash_variance_vnd: null,
        handover_note: null,
        adjust_reason: null,
      },
    ];
    const summary = buildMonthlyPayrollSummary(shifts, [STAFF_B], {
      includeUnverified: true,
      roundingMode: 'exact_minute',
    });
    expect(summary.openShiftsCount).toBe(1);
    expect(summary.grandTotalShifts).toBe(0);
    expect(summary.grandTotalHours).toBe(0);
    expect(summary.grandTotalPayVnd).toBe(0);
  });

  it('toggles closed (unverified) shifts based on includeUnverified option', () => {
    const shifts: TimesheetShiftInput[] = [
      {
        shift_id: 'closed-1',
        user_id: 'u-b',
        display_name: 'Trần Phục Vụ',
        staff_role: 'server',
        status: 'closed',
        clock_in_at: '2026-12-28T01:00:00Z',
        clock_out_at: '2026-12-28T03:00:00Z',
        hourly_rate_vnd: 25_000,
        cash_variance_vnd: 0,
        handover_note: null,
        adjust_reason: null,
      },
    ];
    const withUnverified = buildMonthlyPayrollSummary(shifts, [STAFF_B], {
      includeUnverified: true,
      roundingMode: 'exact_minute',
    });
    const verifiedOnly = buildMonthlyPayrollSummary(shifts, [STAFF_B], {
      includeUnverified: false,
      roundingMode: 'exact_minute',
    });
    expect(withUnverified.unverifiedShiftsCount).toBe(1);
    expect(withUnverified.grandTotalPayVnd).toBe(50_000);
    expect(verifiedOnly.unverifiedShiftsCount).toBe(1);
    expect(verifiedOnly.grandTotalPayVnd).toBe(0);
    expect(verifiedOnly.grandTotalShifts).toBe(0);
  });

  it('neutralizes Excel/CSV formula injection characters', () => {
    expect(sanitizeExcelCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeExcelCell('+1+1')).toBe("'+1+1");
    expect(sanitizeExcelCell('-100')).toBe("'-100");
    expect(sanitizeExcelCell('@cmd')).toBe("'@cmd");
    expect(sanitizeExcelCell('  =HYPERLINK("http://x")')).toBe('\'  =HYPERLINK("http://x")');
    expect(sanitizeExcelCell('Bình thường')).toBe('Bình thường');
    expect(sanitizeExcelCell(25_000)).toBe(25_000);
    expect(sanitizeExcelCell(null)).toBe('');
  });
});
