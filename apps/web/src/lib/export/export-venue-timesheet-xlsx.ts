import {
  buildUtf8BomCsv,
  sanitizeExcelCell,
  type MonthlyPayrollSummaryResult,
} from '@tournament-os/engine';
import { VENUE_STAFF_ROLE_META, type VenueStaffRole } from '../venue/venue-staff';

export interface ExportVenueTimesheetParams {
  clubName: string;
  clubSlug: string;
  year: number;
  month: number;
  summary: MonthlyPayrollSummaryResult;
}

const SHIFT_STATUS_LABELS_VI: Record<'open' | 'closed' | 'verified', string> = {
  open: 'Đang mở (chưa kết ca)',
  closed: 'Chờ duyệt',
  verified: 'Đã duyệt',
};

function getRoleLabelVi(role: string): string {
  if (role in VENUE_STAFF_ROLE_META) {
    return VENUE_STAFF_ROLE_META[role as VenueStaffRole].label;
  }
  return role === 'owner_admin' ? 'Chủ / Admin CLB' : role;
}

function formatVnDateOnly(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

function formatVnTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function safeSlugPart(slug: string): string {
  return (slug || 'clb').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'clb';
}

export function buildVenueTimesheetFilename(
  clubSlug: string,
  year: number,
  month: number,
  ext: 'xlsx' | 'csv',
): string {
  return `Cham-cong-luong-${safeSlugPart(clubSlug)}-T${pad2(month)}-${year}.${ext}`;
}

export function buildVenueTimesheetSheetRows(params: ExportVenueTimesheetParams): {
  summaryAoa: Array<Array<string | number>>;
  detailAoa: Array<Array<string | number>>;
} {
  const { clubName, year, month, summary } = params;
  const titleText = `BẢNG CHẤM CÔNG & TÍNH LƯƠNG NHÂN VIÊN — ${clubName.toUpperCase()} — THÁNG ${pad2(month)}/${year}`;

  const summaryAoa: Array<Array<string | number>> = [
    [sanitizeExcelCell(titleText)],
    [],
    [
      'STT',
      'Nhân viên',
      'Vai trò',
      'Chức danh',
      'Số ca tính công',
      'Tổng giờ làm (giờ)',
      'Đơn giá/giờ (đ)',
      'Thành tiền (đ)',
      'Ghi chú',
    ],
  ];

  summary.staffRows.forEach((row, idx) => {
    const notes: string[] = [];
    if (row.open_shifts_count > 0) notes.push(`${row.open_shifts_count} ca chưa đóng`);
    if (row.closed_shifts_count > 0) notes.push(`${row.closed_shifts_count} ca chờ duyệt`);
    if (row.status === 'inactive') notes.push('Đã tạm khóa');
    summaryAoa.push([
      idx + 1,
      sanitizeExcelCell(row.display_name),
      sanitizeExcelCell(getRoleLabelVi(row.staff_role)),
      sanitizeExcelCell(row.display_title ?? ''),
      row.counted_shifts_count,
      row.total_hours,
      row.current_hourly_rate_vnd,
      row.total_pay_vnd,
      sanitizeExcelCell(notes.join(' • ')),
    ]);
  });

  summaryAoa.push([
    '',
    'TỔNG CỘNG',
    '',
    '',
    summary.grandTotalShifts,
    summary.grandTotalHours,
    '',
    summary.grandTotalPayVnd,
    '',
  ]);

  const detailAoa: Array<Array<string | number>> = [
    [
      'Ngày',
      'Nhân viên',
      'Vai trò',
      'Giờ vào',
      'Giờ ra',
      'Thời lượng (giờ)',
      'Đơn giá áp dụng (đ)',
      'Tiền ca (đ)',
      'Trạng thái ca',
      'Chênh lệch két (đ)',
      'Ghi chú / Lý do chỉnh giờ',
    ],
  ];

  for (const sh of summary.evaluatedShifts) {
    const noteParts: string[] = [];
    if (sh.isAnomalous) noteParts.push('Cảnh báo > 14 giờ');
    if (sh.adjust_reason) noteParts.push(`Chỉnh giờ: ${String(sanitizeExcelCell(sh.adjust_reason))}`);
    if (sh.handover_note) noteParts.push(String(sanitizeExcelCell(sh.handover_note)));
    detailAoa.push([
      formatVnDateOnly(sh.clock_in_at),
      sanitizeExcelCell(sh.display_name),
      sanitizeExcelCell(getRoleLabelVi(sh.staff_role)),
      formatVnTimeOnly(sh.clock_in_at),
      sh.clock_out_at ? formatVnTimeOnly(sh.clock_out_at) : 'Chưa kết ca',
      sh.billedHours,
      sh.appliedHourlyRateVnd,
      sh.isCounted ? sh.shiftPayVnd : 0,
      SHIFT_STATUS_LABELS_VI[sh.status] ?? sh.status,
      sh.cash_variance_vnd !== null && sh.cash_variance_vnd !== undefined
        ? sh.cash_variance_vnd
        : '',
      sanitizeExcelCell(noteParts.join(' | ')),
    ]);
  }

  return { summaryAoa, detailAoa };
}

/**
 * Generates an .xlsx binary buffer lazily importing `xlsx` so First Load JS grows by 0 KB.
 */
export async function buildVenueTimesheetWorkbookBuffer(
  params: ExportVenueTimesheetParams,
): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const { summaryAoa, detailAoa } = buildVenueTimesheetSheetRows(params);

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }];
  wsSummary['!cols'] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 15 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
  ];

  const wsDetail = XLSX.utils.aoa_to_sheet(detailAoa);
  wsDetail['!cols'] = [
    { wch: 13 },
    { wch: 22 },
    { wch: 15 },
    { wch: 10 },
    { wch: 12 },
    { wch: 15 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 36 },
  ];

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Tong_hop_luong');
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Chi_tiet_ca_truc');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export async function exportVenueTimesheetXlsx(params: ExportVenueTimesheetParams): Promise<void> {
  const bytes = await buildVenueTimesheetWorkbookBuffer(params);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildVenueTimesheetFilename(params.clubSlug, params.year, params.month, 'xlsx');
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportVenueTimesheetCsv(params: ExportVenueTimesheetParams): void {
  const { summaryAoa, detailAoa } = buildVenueTimesheetSheetRows(params);
  const headers = (summaryAoa[2] ?? []).map(String);
  const rows = summaryAoa.slice(3).map((r) => r.map((c) => (c === '' ? '' : c)));
  const detailHeaders = (detailAoa[0] ?? []).map(String);
  const detailRows = detailAoa.slice(1).map((r) => r.map((c) => (c === '' ? '' : c)));
  const part1 = buildUtf8BomCsv(headers, rows);
  const part2 = buildUtf8BomCsv(detailHeaders, detailRows).replace(/^\uFEFF/, '');
  const full = `${part1}\r\n\r\n"CHI TIẾT CA TRỰC"\r\n${part2}`;
  const blob = new Blob([full], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildVenueTimesheetFilename(params.clubSlug, params.year, params.month, 'csv');
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
