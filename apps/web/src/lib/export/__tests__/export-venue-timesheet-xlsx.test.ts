import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildMonthlyPayrollSummary } from '@tournament-os/engine';
import {
  buildVenueTimesheetFilename,
  buildVenueTimesheetWorkbookBuffer,
} from '../export-venue-timesheet-xlsx';

describe('export-venue-timesheet-xlsx', () => {
  it('generates a valid 2-sheet .xlsx workbook with Vietnamese text, exact totals, and sanitized formulas', async () => {
    const summary = buildMonthlyPayrollSummary(
      [
        {
          shift_id: 's1',
          user_id: 'u1',
          display_name: 'Nguyễn Minh Quân',
          staff_role: 'cashier',
          status: 'verified',
          clock_in_at: '2026-12-10T01:00:00Z',
          clock_out_at: '2026-12-10T03:00:00Z',
          hourly_rate_vnd: 25_000,
          cash_variance_vnd: -10_000,
          handover_note: '=SUM(A1:A5)',
          adjust_reason: 'Quên bấm kết ca',
        },
        {
          shift_id: 's2',
          user_id: 'u1',
          display_name: 'Nguyễn Minh Quân',
          staff_role: 'cashier',
          status: 'verified',
          clock_in_at: '2026-12-20T01:00:00Z',
          clock_out_at: '2026-12-20T03:00:00Z',
          hourly_rate_vnd: 30_000,
          cash_variance_vnd: 0,
          handover_note: 'Khớp két',
          adjust_reason: null,
        },
      ],
      [
        {
          user_id: 'u1',
          staff_id: 'st1',
          display_name: 'Nguyễn Minh Quân',
          staff_role: 'cashier',
          display_title: 'Thu ngân ca chiều',
          status: 'active',
          current_hourly_rate_vnd: 30_000,
        },
      ],
      { includeUnverified: true, roundingMode: 'exact_minute' },
    );

    const bytes = await buildVenueTimesheetWorkbookBuffer({
      clubName: 'CLB Sân Pickleball Đà Nẵng',
      clubSlug: 'pickgo-arena',
      year: 2026,
      month: 12,
      summary,
    });

    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Tong_hop_luong', 'Chi_tiet_ca_truc']);

    const sheet1 = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets['Tong_hop_luong']!, {
      header: 1,
    });
    expect(String(sheet1[0]?.[0])).toContain('THÁNG 12/2026');
    expect(sheet1[3]?.[1]).toBe('Nguyễn Minh Quân');
    expect(sheet1[3]?.[5]).toBe(4);
    expect(sheet1[3]?.[7]).toBe(110_000);
    expect(sheet1[4]?.[1]).toBe('TỔNG CỘNG');
    expect(sheet1[4]?.[5]).toBe(4);
    expect(sheet1[4]?.[7]).toBe(110_000);

    const sheet2 = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets['Chi_tiet_ca_truc']!, {
      header: 1,
    });
    expect(sheet2[1]?.[1]).toBe('Nguyễn Minh Quân');
    expect(String(sheet2[1]?.[10])).toContain("'=SUM(A1:A5)");
    expect(buildVenueTimesheetFilename('pickgo-arena', 2026, 12, 'xlsx')).toBe(
      'Cham-cong-luong-pickgo-arena-T12-2026.xlsx',
    );
  });
});
