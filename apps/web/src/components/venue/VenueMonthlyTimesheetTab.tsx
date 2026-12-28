'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildMonthlyPayrollSummary,
  type EvaluatedTimesheetShift,
  type TimesheetRoundingMode,
  type TimesheetShiftInput,
  type TimesheetStaffInput,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  exportVenueTimesheetCsv,
  exportVenueTimesheetXlsx,
} from '@/lib/export/export-venue-timesheet-xlsx';
import {
  translateVenueStaffError,
  VENUE_STAFF_ROLE_META,
  type VenueStaffRole,
} from '@/lib/venue/venue-staff';
import { formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

interface MonthlyTimesheetResponse {
  meta: {
    club_name: string;
    club_slug: string;
    year: number;
    month: number;
    include_unverified: boolean;
    is_read_only: boolean;
    open_shifts_count: number;
    unverified_shifts_count: number;
    anomalous_shifts_count: number;
  };
  staff_summary: TimesheetStaffInput[];
  shifts: TimesheetShiftInput[];
}

function getCurrentVnYearMonth(): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? 2026);
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 12);
  return { year, month };
}

function toVnDatetimeLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}`;
}

function vnDatetimeLocalToIso(val: string): string | null {
  if (!val || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(val)) return null;
  const iso = `${val.slice(0, 16)}:00+07:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function formatVnDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
  }).format(d);
}

function formatVnTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function formatHoursVi(hours: number): string {
  return hours.toLocaleString('vi-VN', {
    minimumFractionDigits: hours % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 2,
  });
}

export function VenueMonthlyTimesheetTab({
  clubId,
  clubSlug,
  clubName,
  hasVenueFeature,
}: {
  clubId: string;
  clubSlug: string;
  clubName: string;
  hasVenueFeature: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const initialYm = useMemo(() => getCurrentVnYearMonth(), []);
  const [year, setYear] = useState(initialYm.year);
  const [month, setMonth] = useState(initialYm.month);
  const [roundingMode, setRoundingMode] = useState<TimesheetRoundingMode>('exact_minute');
  const [includeUnverified, setIncludeUnverified] = useState(true);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [raw, setRaw] = useState<MonthlyTimesheetResponse | null>(null);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Adjust shift modal state
  const [adjustTarget, setAdjustTarget] = useState<EvaluatedTimesheetShift | null>(null);
  const [adjIn, setAdjIn] = useState('');
  const [adjOut, setAdjOut] = useState('');
  const [adjRate, setAdjRate] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);

  const loadTimesheet = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db.rpc('get_club_monthly_timesheet', {
      p_club_id: clubId,
      p_year: year,
      p_month: month,
      p_include_unverified: true,
    });
    setLoading(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setRaw(data as MonthlyTimesheetResponse);
  }, [clubId, db, month, year]);

  useEffect(() => {
    void loadTimesheet();
  }, [loadTimesheet]);

  const summary = useMemo(() => {
    return buildMonthlyPayrollSummary(raw?.shifts ?? [], raw?.staff_summary ?? [], {
      includeUnverified,
      roundingMode,
    });
  }, [raw, includeUnverified, roundingMode]);

  const isReadOnly = Boolean(raw?.meta?.is_read_only || !hasVenueFeature);
  const activeStaffWithWork = summary.staffRows.filter(
    (r) => r.counted_shifts_count > 0 || r.open_shifts_count > 0,
  ).length;

  const shiftMonth = (delta: number) => {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setMonth(nextMonth);
    setYear(nextYear);
    setExpandedUserId(null);
  };

  const handleExportXlsx = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      await exportVenueTimesheetXlsx({
        clubName: raw?.meta?.club_name || clubName,
        clubSlug: raw?.meta?.club_slug || clubSlug,
        year,
        month,
        summary,
      });
      setNotice({ type: 'ok', text: `Đã xuất file Excel chấm công Tháng ${String(month).padStart(2, '0')}/${year}!` });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể xuất file Excel.',
      });
    } finally {
      setExporting(false);
    }
  };

  const openAdjustModal = (sh: EvaluatedTimesheetShift) => {
    setAdjustTarget(sh);
    setAdjIn(toVnDatetimeLocalInput(sh.clock_in_at));
    setAdjOut(
      sh.clock_out_at
        ? toVnDatetimeLocalInput(sh.clock_out_at)
        : toVnDatetimeLocalInput(new Date().toISOString()),
    );
    setAdjRate(String(sh.appliedHourlyRateVnd || ''));
    setAdjReason(sh.adjust_reason ?? '');
  };

  const handleSaveAdjust = async () => {
    if (!adjustTarget || adjBusy) return;
    const inIso = vnDatetimeLocalToIso(adjIn);
    const outIso = vnDatetimeLocalToIso(adjOut);
    if (!inIso || !outIso) {
      setNotice({ type: 'err', text: 'Vui lòng chọn đầy đủ Giờ vào và Giờ ra hợp lệ.' });
      return;
    }
    if (!adjReason.trim()) {
      setNotice({ type: 'err', text: 'Vui lòng nhập lý do chỉnh sửa giờ ca.' });
      return;
    }
    const overrideRate = adjRate.trim() === '' ? null : Math.max(0, Number(adjRate.replace(/\D/g, '')) || 0);
    setAdjBusy(true);
    setNotice(null);
    const { error } = await db.rpc('admin_adjust_venue_shift_time', {
      p_shift_id: adjustTarget.shift_id,
      p_clock_in_at: inIso,
      p_clock_out_at: outIso,
      p_reason: adjReason.trim(),
      p_override_hourly_rate: overrideRate,
    });
    setAdjBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setAdjustTarget(null);
    setNotice({ type: 'ok', text: 'Đã chỉnh sửa giờ ca & lưu Nhật ký BTC (Audit Log)!' });
    await loadTimesheet();
  };

  return (
    <div data-testid="venue-monthly-timesheet-tab" className="space-y-3">
      {/* Top Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              aria-label="Tháng trước"
              onClick={() => shiftMonth(-1)}
              className="h-10 w-10 rounded-xl hover:bg-white flex items-center justify-center text-[#0F3D2E]"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="px-2.5 text-sm font-extrabold text-[#0F3D2E] tabular-nums whitespace-nowrap">
              Tháng {String(month).padStart(2, '0')}/{year}
            </span>
            <button
              type="button"
              aria-label="Tháng sau"
              onClick={() => shiftMonth(1)}
              className="h-10 w-10 rounded-xl hover:bg-white flex items-center justify-center text-[#0F3D2E]"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={exporting || loading}
              data-testid="export-timesheet-xlsx-btn"
              onClick={() => void handleExportXlsx()}
              className="min-h-[44px] px-4 rounded-xl bg-[#C9A227] hover:brightness-105 text-[#0F3D2E] text-xs font-black inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-4 w-4" />
              )}
              <span>Xuất Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() =>
                exportVenueTimesheetCsv({
                  clubName: raw?.meta?.club_name || clubName,
                  clubSlug: raw?.meta?.club_slug || clubSlug,
                  year,
                  month,
                  summary,
                })
              }
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
            >
              <Download className="h-3.5 w-3.5" />
              <span>.csv</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'exact_minute', label: 'Chính xác phút' },
                { key: 'round_15m', label: 'Tròn 15 phút' },
                { key: 'floor_30m', label: 'Xuống 30 phút' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRoundingMode(opt.key)}
                className={cn(
                  'min-h-[36px] px-2.5 rounded-full border text-[11px] font-bold transition',
                  roundingMode === opt.key
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="toggle-include-unverified-btn"
            onClick={() => setIncludeUnverified((v) => !v)}
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 min-h-[38px]"
          >
            <span>Gộp cả ca chờ duyệt</span>
            <span
              className={cn(
                'h-6 w-11 rounded-full p-0.5 transition flex items-center',
                includeUnverified ? 'bg-[#0F3D2E] justify-end' : 'bg-slate-300 justify-start',
              )}
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
            </span>
          </button>
        </div>
      </div>

      {isReadOnly && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950">
          🔒 Gói CLB Pro đã hết hạn — Bạn vẫn xem và xuất Excel lịch sử bình thường ở chế độ Chỉ xem.
        </div>
      )}

      {/* Warning banner for open or >14h shifts */}
      {(summary.openShiftsCount > 0 || summary.anomalousShiftsCount > 0) && (
        <div
          data-testid="timesheet-warning-banner"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-950 flex items-start gap-2.5"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706] mt-0.5" />
          <span>
            ⚠️ Có{' '}
            <strong className="tabular-nums">{summary.openShiftsCount} ca đang mở</strong> chưa kết
            ca và{' '}
            <strong className="tabular-nums">{summary.anomalousShiftsCount} ca dài trên 14 giờ</strong>{' '}
            trong tháng — hãy kiểm tra &amp; chỉnh giờ trước khi xuất bảng lương.
          </span>
        </div>
      )}

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tổng hợp bảng chấm công...
        </div>
      ) : (
        <>
          {/* 3 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-2xl bg-[#0F3D2E] p-3.5 text-white space-y-0.5 shadow-xs">
              <p className="text-[11px] font-bold text-emerald-200 inline-flex items-center gap-1">
                <Wallet className="h-3.5 w-3.5 text-[#C9A227]" />
                <span>Tổng quỹ lương tháng</span>
              </p>
              <p data-testid="timesheet-grand-total-pay" className="text-xl font-black tabular-nums">
                {formatVnd(summary.grandTotalPayVnd)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-0.5 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500">Tổng giờ làm</p>
              <p data-testid="timesheet-grand-total-hours" className="text-xl font-black text-[#0F172A] tabular-nums">
                {formatHoursVi(summary.grandTotalHours)} giờ
              </p>
              <p className="text-[10.5px] font-semibold text-slate-500 tabular-nums">
                {summary.grandTotalShifts} ca tính công
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-0.5 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500 inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5 text-[#165B43]" />
                <span>Nhân sự có công</span>
              </p>
              <p className="text-xl font-black text-[#0F172A] tabular-nums">
                {activeStaffWithWork} nhân viên
              </p>
              <p className="text-[10.5px] font-semibold text-slate-500 tabular-nums">
                {summary.unverifiedShiftsCount} ca chờ duyệt
              </p>
            </div>
          </div>

          {/* Expandable Staff Payroll List */}
          {summary.staffRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              Chưa có dữ liệu nhân sự hoặc ca trực nào trong tháng này.
            </div>
          ) : (
            <div className="space-y-2.5">
              {summary.staffRows.map((row) => {
                const isExpanded = expandedUserId === row.user_id;
                const roleMeta = VENUE_STAFF_ROLE_META[row.staff_role as VenueStaffRole];
                return (
                  <article
                    key={row.user_id}
                    data-testid={`timesheet-staff-row-${row.user_id}`}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedUserId(isExpanded ? null : row.user_id)}
                      className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-extrabold text-[#0F172A] truncate">
                            {row.display_name}
                          </span>
                          {roleMeta && (
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold',
                                roleMeta.badgeClass,
                              )}
                            >
                              {roleMeta.emoji} {roleMeta.shortLabel}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-600 tabular-nums">
                          {row.counted_shifts_count} ca • {formatHoursVi(row.total_hours)} giờ •{' '}
                          {formatVnd(row.current_hourly_rate_vnd)}/h
                          {row.open_shifts_count > 0 && (
                            <span className="ml-1.5 text-[#C81E3A] font-extrabold">
                              ({row.open_shifts_count} ca mở)
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <p className="text-sm font-black text-[#0F3D2E] tabular-nums">
                            {formatVnd(row.total_pay_vnd)}
                          </p>
                          <p className="text-[10.5px] font-semibold text-slate-400">
                            {row.shifts.length} dòng ca
                          </p>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4 text-slate-500" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-500" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-100 bg-slate-50/70 p-3 space-y-2">
                        {row.shifts.length === 0 ? (
                          <p className="py-2 text-center text-xs text-slate-500">
                            Chưa có ca trực nào trong tháng này.
                          </p>
                        ) : (
                          row.shifts.map((sh) => (
                            <div
                              key={sh.shift_id}
                              className={cn(
                                'rounded-xl border bg-white p-3 space-y-1.5 text-xs',
                                sh.isAnomalous || sh.status === 'open'
                                  ? 'border-amber-300'
                                  : 'border-slate-200',
                              )}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-extrabold text-slate-900 tabular-nums">
                                  {formatVnDateShort(sh.clock_in_at)} •{' '}
                                  {formatVnTimeShort(sh.clock_in_at)} →{' '}
                                  {sh.status === 'open'
                                    ? 'Đang mở'
                                    : formatVnTimeShort(sh.clock_out_at)}{' '}
                                  {sh.status !== 'open' && (
                                    <span className="text-[#165B43]">
                                      ({formatHoursVi(sh.billedHours)}h)
                                    </span>
                                  )}
                                </div>
                                <span
                                  className={cn(
                                    'rounded-full border px-2 py-0.5 text-[10px] font-extrabold',
                                    sh.status === 'verified'
                                      ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
                                      : sh.status === 'closed'
                                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                                        : 'bg-rose-50 text-[#C81E3A] border-rose-200',
                                  )}
                                >
                                  {sh.status === 'verified'
                                    ? '✓ Đã duyệt'
                                    : sh.status === 'closed'
                                      ? '⏳ Chờ duyệt'
                                      : '🔴 Đang mở'}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                                <span className="text-slate-600">
                                  Đơn giá: <strong>{formatVnd(sh.appliedHourlyRateVnd)}/h</strong>
                                  {sh.isAnomalous && (
                                    <span className="ml-1.5 text-[#C81E3A] font-extrabold">
                                      • &gt;14h!
                                    </span>
                                  )}
                                </span>
                                <span className="font-extrabold text-[#0F3D2E]">
                                  {sh.isCounted ? formatVnd(sh.shiftPayVnd) : 'Không tính'}
                                </span>
                              </div>

                              {sh.adjust_reason && (
                                <p className="rounded-lg bg-[#FFFBEB] border border-[#C9A227]/35 px-2 py-1 text-[11px] text-amber-950">
                                  ✏️ Lý do chỉnh giờ: {sh.adjust_reason}
                                </p>
                              )}

                              {!isReadOnly && (
                                <div className="pt-1 flex justify-end">
                                  <button
                                    type="button"
                                    data-testid={`adjust-shift-btn-${sh.shift_id}`}
                                    onClick={() => openAdjustModal(sh)}
                                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 px-3 text-[11px] font-bold text-[#0F3D2E]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                    <span>Sửa giờ</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Adjust Shift Time Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">
                Chỉnh giờ ca — {adjustTarget.display_name}
              </h3>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Giờ vào (giờ VN)</span>
              <input
                type="datetime-local"
                value={adjIn}
                onChange={(e) => setAdjIn(e.target.value)}
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Giờ ra (giờ VN)</span>
              <input
                type="datetime-local"
                value={adjOut}
                onChange={(e) => setAdjOut(e.target.value)}
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Đơn giá riêng ca này (đ, để trống nếu giữ nguyên)</span>
              <input
                type="text"
                inputMode="numeric"
                value={adjRate}
                onChange={(e) => setAdjRate(e.target.value.replace(/\D/g, ''))}
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Lý do chỉnh giờ (bắt buộc)</span>
              <input
                type="text"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="VD: Quên bấm kết ca lúc 22:00"
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            <button
              type="button"
              disabled={adjBusy}
              data-testid="confirm-adjust-shift-btn"
              onClick={() => void handleSaveAdjust()}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {adjBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Lưu chỉnh giờ &amp; Ghi nhật ký</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
