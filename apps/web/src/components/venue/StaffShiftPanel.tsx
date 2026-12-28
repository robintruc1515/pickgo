'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Play,
  Plus,
  Square,
  Wallet,
  X,
} from 'lucide-react';
import { SmartImage } from '@/components/ui/smart-image';
import { uploadShiftChecklistPhoto } from '@/lib/venue/shift-checklist-client';
import { createClient } from '@/lib/supabase/client';
import {
  CASH_MOVEMENT_CATEGORY_LABELS,
  formatCashVarianceVi,
  formatShiftClockTimeVi,
  translateVenueStaffError,
  VENUE_STAFF_ROLE_META,
  type VenueActiveShiftLite,
  type VenueShiftLiveSummary,
  type VenueStaffRole,
} from '@/lib/venue/venue-staff';
import { formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

interface StaffShiftPanelProps {
  clubId: string;
  initialActiveShift: VenueActiveShiftLite | null;
  hasVenueFeature: boolean;
  onShiftChanged?: (next: VenueActiveShiftLite | null) => void;
}

const QUICK_FLOAT_CHIPS = [0, 200_000, 500_000, 1_000_000] as const;

export function StaffShiftPanel({
  clubId,
  initialActiveShift,
  hasVenueFeature,
  onShiftChanged,
}: StaffShiftPanelProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [activeShift, setActiveShift] = useState<VenueActiveShiftLite | null>(initialActiveShift);
  const [summary, setSummary] = useState<VenueShiftLiveSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Clock-in form
  const [openingCashInput, setOpeningCashInput] = useState('200000');
  const [clockingIn, setClockingIn] = useState(false);

  // Cash movement modal
  const [movOpen, setMovOpen] = useState(false);
  const [movDir, setMovDir] = useState<'cash_out' | 'cash_in'>('cash_out');
  const [movCat, setMovCat] = useState<'petty_expense' | 'change_float' | 'owner_drop' | 'other'>(
    'petty_expense',
  );
  const [movAmount, setMovAmount] = useState('');
  const [movNote, setMovNote] = useState('');
  const [movBusy, setMovBusy] = useState(false);

  // Clock-out modal
  const [clockOutOpen, setClockOutOpen] = useState(false);
  const [countedCashInput, setCountedCashInput] = useState('');
  const [handoverNote, setHandoverNote] = useState('');
  const [clockingOut, setClockingOut] = useState(false);

  // Tracked canteen inventory items for end-of-shift stocktake (no cost prices exposed)
  const [trackedItems, setTrackedItems] = useState<
    Array<{ id: string; name: string; unit_label: string; stock_qty: number }>
  >([]);
  const [actualCounts, setActualCounts] = useState<Record<string, string>>({});

  // Open/Close shift photo checklists (R2-backed)
  type ShiftChecklistItem = {
    template_id: string;
    stage: 'open' | 'close';
    title: string;
    description: string | null;
    require_photo: boolean;
    is_required: boolean;
    sort_order: number;
    is_checked: boolean;
    photo_path: string | null;
    note: string | null;
  };
  const [checklistItems, setChecklistItems] = useState<ShiftChecklistItem[]>([]);
  const [openChecklistExpanded, setOpenChecklistExpanded] = useState(true);
  const [savingOpenChecklist, setSavingOpenChecklist] = useState(false);
  const [uploadingTplId, setUploadingTplId] = useState<string | null>(null);
  const [closeStep, setCloseStep] = useState<1 | 2 | 3>(1);

  const loadChecklistState = useCallback(
    async (shiftId: string) => {
      const { data } = await db.rpc('get_venue_shift_checklist_state', {
        p_shift_id: shiftId,
      });
      if (Array.isArray(data?.items)) {
        setChecklistItems(data.items as ShiftChecklistItem[]);
      }
    },
    [db],
  );

  useEffect(() => {
    if (activeShift?.id && activeShift.status === 'open') {
      void loadChecklistState(activeShift.id);
    } else {
      setChecklistItems([]);
    }
  }, [activeShift?.id, activeShift?.status, loadChecklistState]);

  const handleToggleChecklistItem = (tplId: string) => {
    setChecklistItems((prev) =>
      prev.map((it) => (it.template_id === tplId ? { ...it, is_checked: !it.is_checked } : it)),
    );
  };

  const handleChecklistPhotoPick = async (tplId: string, file: File | undefined) => {
    if (!file || !activeShift?.id) return;
    setUploadingTplId(tplId);
    setNotice(null);
    try {
      const r2Path = await uploadShiftChecklistPhoto({
        clubId,
        shiftId: activeShift.id,
        rawFile: file,
      });
      setChecklistItems((prev) =>
        prev.map((it) =>
          it.template_id === tplId ? { ...it, photo_path: r2Path, is_checked: true } : it,
        ),
      );
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải ảnh thất bại.',
      });
    } finally {
      setUploadingTplId(null);
    }
  };

  const handleSaveOpenChecklist = async () => {
    if (!activeShift?.id || savingOpenChecklist) return;
    const openRows = checklistItems.filter((it) => it.stage === 'open');
    if (openRows.length === 0) return;
    setSavingOpenChecklist(true);
    setNotice(null);
    const { data, error } = await db.rpc('submit_venue_shift_checklist', {
      p_shift_id: activeShift.id,
      p_stage: 'open',
      p_items: openRows.map((it) => ({
        template_id: it.template_id,
        is_checked: it.is_checked,
        photo_path: it.photo_path,
        note: it.note,
      })),
    });
    setSavingOpenChecklist(false);
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    if (Array.isArray(data?.items)) {
      setChecklistItems((prev) => [
        ...prev.filter((x) => x.stage !== 'open'),
        ...(data.items as ShiftChecklistItem[]),
      ]);
    }
    setNotice({ type: 'ok', text: 'Đã lưu Checklist Mở ca!' });
  };

  const loadTrackedInventoryForCount = useCallback(async () => {
    if (!hasVenueFeature) return;
    const { data } = await db.rpc('get_club_canteen_inventory_overview', {
      p_club_id: clubId,
    });
    const list = Array.isArray(data?.items)
      ? (data.items as Array<{
          id: string;
          name: string;
          unit_label: string;
          stock_qty: number;
          track_inventory: boolean;
        }>)
          .filter((x) => x.track_inventory)
          .map((x) => ({
            id: x.id,
            name: x.name,
            unit_label: x.unit_label,
            stock_qty: Number(x.stock_qty ?? 0),
          }))
      : [];
    setTrackedItems(list);
    setActualCounts((prev) => {
      const next = { ...prev };
      for (const it of list) {
        if (next[it.id] === undefined) next[it.id] = String(Math.max(0, it.stock_qty));
      }
      return next;
    });
  }, [clubId, db, hasVenueFeature]);

  // Personal monthly timesheet summary (strictly self-only)
  const [myMonthly, setMyMonthly] = useState<{
    year: number;
    month: number;
    shifts_count: number;
    total_hours: number;
    current_hourly_rate_vnd: number;
    estimated_pay_vnd: number;
  } | null>(null);

  const loadMyMonthlySummary = useCallback(async () => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const year = Number(parts.find((p) => p.type === 'year')?.value ?? 2026);
    const month = Number(parts.find((p) => p.type === 'month')?.value ?? 12);
    const { data } = await db.rpc('get_my_monthly_timesheet_summary', {
      p_club_id: clubId,
      p_year: year,
      p_month: month,
    });
    if (data && typeof data === 'object') {
      setMyMonthly(data);
    }
  }, [clubId, db]);

  useEffect(() => {
    void loadMyMonthlySummary();
  }, [loadMyMonthlySummary]);

  const loadSummary = useCallback(
    async (shiftId: string) => {
      setLoading(true);
      const { data, error } = await db.rpc('get_venue_shift_live_summary', {
        p_shift_id: shiftId,
      });
      setLoading(false);
      if (error) {
        setNotice({
          type: 'err',
          text: translateVenueStaffError(error.message) ?? error.message,
        });
        return;
      }
      if (data) setSummary(data as VenueShiftLiveSummary);
    },
    [db],
  );

  useEffect(() => {
    if (activeShift?.id && activeShift.status === 'open') {
      void loadSummary(activeShift.id);
    }
  }, [activeShift?.id, activeShift?.status, loadSummary]);

  const handleClockIn = async () => {
    if (!hasVenueFeature || clockingIn) return;
    const opening = Math.max(0, Number(openingCashInput.replace(/\D/g, '')) || 0);
    setClockingIn(true);
    setNotice(null);
    const { data, error } = await db.rpc('clock_in_venue_shift', {
      p_club_id: clubId,
      p_opening_cash_vnd: opening,
    });
    setClockingIn(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    const nextShift: VenueActiveShiftLite = {
      id: data.id,
      status: 'open',
      role_snapshot: data.role_snapshot,
      clock_in_at: data.clock_in_at,
      opening_cash_vnd: Number(data.opening_cash_vnd ?? opening),
    };
    setActiveShift(nextShift);
    onShiftChanged?.(nextShift);
    setNotice({ type: 'ok', text: '▶ Đã mở ca trực! Mọi giao dịch bạn thu sẽ tự gắn vào ca này.' });
  };

  const handleAddMovement = async () => {
    if (!activeShift || movBusy) return;
    const amount = Number(movAmount.replace(/\D/g, '')) || 0;
    if (amount <= 0 || !movNote.trim()) {
      setNotice({ type: 'err', text: 'Vui lòng nhập số tiền (> 0) và lý do chi lẻ / nộp két.' });
      return;
    }
    setMovBusy(true);
    setNotice(null);
    const { error } = await db.rpc('add_venue_shift_cash_movement', {
      p_shift_id: activeShift.id,
      p_direction: movDir,
      p_amount_vnd: amount,
      p_category: movCat,
      p_note: movNote.trim(),
    });
    setMovBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setMovAmount('');
    setMovNote('');
    setMovOpen(false);
    setNotice({ type: 'ok', text: 'Đã ghi biến động tiền mặt trong két!' });
    await loadSummary(activeShift.id);
  };

  const handleClockOut = async () => {
    if (!activeShift || clockingOut) return;
    const counted = Math.max(0, Number(countedCashInput.replace(/\D/g, '')) || 0);
    const closeRows = checklistItems.filter((it) => it.stage === 'close');
    const missingCloseRequired = closeRows.filter(
      (it) => it.is_required && !(it.is_checked && (!it.require_photo || Boolean(it.photo_path))),
    ).length;

    if (missingCloseRequired > 0 && !handoverNote.trim()) {
      setNotice({
        type: 'err',
        text: `Còn ${missingCloseRequired} mục đóng ca bắt buộc chưa hoàn tất. Vui lòng hoàn thành ở Bước 1 hoặc nhập lý do bàn giao khẩn cấp.`,
      });
      return;
    }

    setClockingOut(true);
    setNotice(null);

    if (closeRows.length > 0 && hasVenueFeature) {
      const { error: chkErr } = await db.rpc('submit_venue_shift_checklist', {
        p_shift_id: activeShift.id,
        p_stage: 'close',
        p_items: closeRows.map((it) => ({
          template_id: it.template_id,
          is_checked: it.is_checked,
          photo_path: it.photo_path,
          note: it.note,
        })),
      });
      if (chkErr) {
        setClockingOut(false);
        setNotice({ type: 'err', text: chkErr.message });
        return;
      }
    }

    if (trackedItems.length > 0) {
      const countsPayload = trackedItems
        .filter((it) => actualCounts[it.id] !== undefined && actualCounts[it.id] !== '')
        .map((it) => ({
          item_id: it.id,
          actual_qty: Math.max(0, Number(actualCounts[it.id].replace(/\D/g, '')) || 0),
        }));
      if (countsPayload.length > 0) {
        const { error: invErr } = await db.rpc('submit_shift_inventory_count', {
          p_shift_id: activeShift.id,
          p_count_stage: 'close',
          p_counts: countsPayload,
          p_apply_adjustment: false,
        });
        if (invErr) {
          setClockingOut(false);
          setNotice({
            type: 'err',
            text: translateVenueStaffError(invErr.message) ?? invErr.message,
          });
          return;
        }
      }
    }

    const { data, error } = await db.rpc('clock_out_venue_shift', {
      p_shift_id: activeShift.id,
      p_counted_cash_vnd: counted,
      p_handover_note: handoverNote.trim() || null,
    });
    setClockingOut(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    // Fire best-effort Web Push notification to venue managers / owners
    void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'shift_handover', shiftId: activeShift.id }),
    }).catch(() => {});

    const varianceInfo = formatCashVarianceVi(data?.cash_variance_vnd);
    setClockOutOpen(false);
    setActiveShift(null);
    setSummary(null);
    setCountedCashInput('');
    setHandoverNote('');
    onShiftChanged?.(null);
    void loadMyMonthlySummary();
    setNotice({
      type: 'ok',
      text: `Đã gửi bàn giao ca! Chênh lệch: ${varianceInfo.label}. Quản lý đã nhận thông báo chờ duyệt.`,
    });
  };

  const openChecklistRows = checklistItems.filter((it) => it.stage === 'open');
  const openChecklistDone = openChecklistRows.filter(
    (it) => it.is_checked && (!it.require_photo || Boolean(it.photo_path)),
  ).length;
  const closeChecklistRows = checklistItems.filter((it) => it.stage === 'close');
  const closeChecklistDone = closeChecklistRows.filter(
    (it) => it.is_checked && (!it.require_photo || Boolean(it.photo_path)),
  ).length;
  const closeMissingRequired = closeChecklistRows.filter(
    (it) => it.is_required && !(it.is_checked && (!it.require_photo || Boolean(it.photo_path))),
  ).length;

  const expectedCash = Number(summary?.expected_cash_vnd ?? activeShift?.opening_cash_vnd ?? 0);
  const previewCounted = Math.max(0, Number(countedCashInput.replace(/\D/g, '')) || 0);
  const previewVariance = countedCashInput.trim() === '' ? null : previewCounted - expectedCash;
  const previewVarianceMeta =
    previewVariance !== null ? formatCashVarianceVi(previewVariance) : null;

  return (
    <div data-testid="staff-shift-panel" className="space-y-3">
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

      {!activeShift ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="h-12 w-12 shrink-0 rounded-2xl bg-[#0F3D2E] text-[#FDE68A] flex items-center justify-center">
              <Clock className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#0F3D2E]">Mở ca trực &amp; Nhận két</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Nhập tiền lẻ đầu ca để hệ thống tự tính tiền mặt lý thuyết khi bàn giao két cuối ca.
              </p>
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-slate-700">Tiền lẻ đầu ca (đ)</span>
            <input
              type="text"
              inputMode="numeric"
              value={openingCashInput}
              onChange={(e) => setOpeningCashInput(e.target.value.replace(/\D/g, ''))}
              placeholder="0"
              className="w-full min-h-[50px] rounded-2xl border border-slate-300 bg-slate-50 px-4 text-lg font-extrabold text-[#0F172A] tabular-nums"
            />
          </label>

          <div className="grid grid-cols-4 gap-2">
            {QUICK_FLOAT_CHIPS.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setOpeningCashInput(String(amt))}
                className={cn(
                  'min-h-[42px] rounded-xl border text-xs font-extrabold tabular-nums transition',
                  Number(openingCashInput || 0) === amt
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                )}
              >
                {amt === 0 ? '0đ' : `${amt / 1000}k`}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!hasVenueFeature || clockingIn}
            data-testid="clock-in-shift-btn"
            onClick={() => void handleClockIn()}
            className="w-full min-h-[52px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {clockingIn ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Play className="h-4 w-4 text-[#C9A227] fill-[#C9A227]" />
            )}
            <span>▶ Bắt đầu ca trực</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Active Shift Banner */}
          <div className="rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] p-4 text-white space-y-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/25 border border-emerald-300/40 px-2.5 py-0.5 text-[11px] font-extrabold text-[#A7F3D0]">
                🟢 Đang trong ca từ {formatShiftClockTimeVi(activeShift.clock_in_at)}
              </span>
              <span className="text-[11px] font-bold text-[#FDE68A]">
                {VENUE_STAFF_ROLE_META[activeShift.role_snapshot as VenueStaffRole]?.label ??
                  'Nhân sự'}
              </span>
            </div>

            <div className="rounded-2xl bg-white/10 border border-white/15 p-3.5">
              <p className="text-[11px] font-bold text-emerald-100">
                Tiền mặt lý thuyết trong két
              </p>
              <p
                data-testid="expected-cash-display"
                className="text-2xl font-black text-[#FDE68A] tabular-nums mt-0.5"
              >
                {loading && !summary ? '...' : formatVnd(expectedCash)}
              </p>
            </div>
          </div>

          {/* 2x2 Live Tiles */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-0.5">
              <p className="text-[11px] font-bold text-slate-500">Tiền lẻ đầu ca</p>
              <p className="text-base font-extrabold text-[#0F172A] tabular-nums">
                {formatVnd(summary?.opening_cash_vnd ?? activeShift.opening_cash_vnd)}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3 space-y-0.5">
              <p className="text-[11px] font-bold text-[#0F3D2E]">💵 Thu Tiền mặt</p>
              <p className="text-base font-extrabold text-[#0F3D2E] tabular-nums">
                {formatVnd(summary?.cash_collected_vnd ?? 0)}
              </p>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3 space-y-0.5">
              <p className="text-[11px] font-bold text-sky-900">🏦 Thu Chuyển khoản</p>
              <p className="text-base font-extrabold text-sky-950 tabular-nums">
                {formatVnd(summary?.bank_transfer_collected_vnd ?? 0)}
              </p>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 space-y-0.5">
              <p className="text-[11px] font-bold text-[#C81E3A]">💸 Chi lẻ / Rút két</p>
              <p className="text-base font-extrabold text-[#C81E3A] tabular-nums">
                {formatVnd(summary?.cash_out_vnd ?? 0)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-600 tabular-nums">
            <span>Giao dịch đã thu: {summary?.transactions_count ?? 0}</span>
            <span>Đơn nước đã giao: {summary?.orders_served_count ?? 0}</span>
            {(summary?.cash_in_vnd ?? 0) > 0 && (
              <span className="text-[#0F3D2E]">Nạp lẻ: +{formatVnd(summary?.cash_in_vnd ?? 0)}</span>
            )}
          </div>

          {/* Open-shift Checklist Card */}
          {openChecklistRows.length > 0 && hasVenueFeature && (
            <div
              data-testid="open-shift-checklist-card"
              className="rounded-2xl border border-emerald-200 bg-white p-3.5 space-y-2.5 shadow-xs"
            >
              <button
                type="button"
                onClick={() => setOpenChecklistExpanded((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <span className="text-xs font-extrabold text-[#0F3D2E]">
                  ✅ Checklist Mở ca ({openChecklistDone}/{openChecklistRows.length})
                </span>
                <span className="text-[11px] font-bold text-[#165B43]">
                  {openChecklistExpanded ? 'Thu gọn' : 'Mở rộng'}
                </span>
              </button>
              {openChecklistExpanded && (
                <div className="space-y-2 pt-1">
                  {openChecklistRows.map((it) => (
                    <div
                      key={it.template_id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                    >
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={it.is_checked}
                          onChange={() => handleToggleChecklistItem(it.template_id)}
                          className="h-5 w-5 accent-[#0F3D2E] mt-0.5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900">{it.title}</p>
                          {it.description && (
                            <p className="text-[10.5px] text-slate-500 mt-0.5">{it.description}</p>
                          )}
                        </div>
                      </label>
                      {it.require_photo && (
                        <div className="flex items-center gap-2 pl-7">
                          <label className="min-h-[38px] rounded-xl bg-[#0F3D2E] text-white px-3 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer">
                            {uploadingTplId === it.template_id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Camera className="h-3.5 w-3.5 text-[#C9A227]" />
                            )}
                            <span>{it.photo_path ? 'Chụp lại' : '📷 Chụp ảnh'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                void handleChecklistPhotoPick(it.template_id, f);
                              }}
                            />
                          </label>
                          {it.photo_path && (
                            <div className="h-10 w-10 rounded-lg overflow-hidden border border-emerald-300 shrink-0">
                              <SmartImage src={it.photo_path} alt={it.title} className="h-full w-full object-cover" />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={savingOpenChecklist}
                    onClick={() => void handleSaveOpenChecklist()}
                    className="w-full min-h-[42px] rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                  >
                    {savingOpenChecklist && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Lưu tiến độ Checklist Mở ca</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={!hasVenueFeature}
              data-testid="open-cash-movement-btn"
              onClick={() => setMovOpen(true)}
              className="min-h-[48px] rounded-2xl border border-[#C9A227] bg-[#FFFBEB] text-amber-950 text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>+ Ghi chi lẻ / Rút két</span>
            </button>
            <button
              type="button"
              disabled={!hasVenueFeature}
              data-testid="open-clock-out-btn"
              onClick={() => {
                setCountedCashInput(String(expectedCash));
                void loadTrackedInventoryForCount();
                if (activeShift?.id) void loadChecklistState(activeShift.id);
                setCloseStep(closeChecklistRows.length > 0 ? 1 : trackedItems.length > 0 ? 2 : 3);
                setClockOutOpen(true);
              }}
              className="min-h-[48px] rounded-2xl bg-[#C81E3A] hover:brightness-105 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5 fill-white" />
              <span>⏹ Kết thúc ca &amp; Bàn giao két</span>
            </button>
          </div>

          {/* Recent Petty Cash Movements */}
          {(summary?.movements?.length ?? 0) > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                Nhật ký biến động tiền mặt trong ca
              </h4>
              <div className="divide-y divide-slate-100">
                {summary?.movements.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="flex items-start gap-2 min-w-0">
                      {m.direction === 'cash_in' ? (
                        <ArrowDownCircle className="h-4 w-4 text-[#165B43] shrink-0 mt-0.5" />
                      ) : (
                        <ArrowUpCircle className="h-4 w-4 text-[#C81E3A] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate">{m.note}</p>
                        <p className="text-[10.5px] text-slate-500">
                          {CASH_MOVEMENT_CATEGORY_LABELS[m.category]} •{' '}
                          {formatShiftClockTimeVi(m.created_at)}
                        </p>
                      </div>
                    </div>
                    <span
                      className={cn(
                        'font-extrabold tabular-nums shrink-0',
                        m.direction === 'cash_in' ? 'text-[#0F3D2E]' : 'text-[#C81E3A]',
                      )}
                    >
                      {m.direction === 'cash_in' ? '+' : '-'}
                      {formatVnd(m.amount_vnd)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Personal Monthly Timesheet Card (Self-only — zero cross-staff leak) */}
      {myMonthly && (
        <div
          data-testid="my-monthly-timesheet-card"
          className="rounded-2xl border border-emerald-200 bg-[#ECFDF5] px-4 py-3 text-xs font-bold text-[#0F3D2E] tabular-nums"
        >
          📅 Công tháng {String(myMonthly.month).padStart(2, '0')}/{myMonthly.year} của bạn:{' '}
          <strong>{myMonthly.shifts_count} ca</strong> •{' '}
          <strong>{Number(myMonthly.total_hours).toLocaleString('vi-VN')} giờ</strong>
          {(myMonthly.current_hourly_rate_vnd > 0 || myMonthly.estimated_pay_vnd > 0) && (
            <>
              {' '}
              • Tạm tính{' '}
              <strong className="text-[#165B43]">
                {formatVnd(myMonthly.estimated_pay_vnd)}
              </strong>
            </>
          )}
        </div>
      )}

      {/* Cash Movement Sheet */}
      {movOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">
                Ghi chi lẻ / Nạp tiền lẻ két
              </h3>
              <button
                type="button"
                onClick={() => setMovOpen(false)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMovDir('cash_out');
                  setMovCat('petty_expense');
                }}
                className={cn(
                  'min-h-[44px] rounded-xl border text-xs font-extrabold',
                  movDir === 'cash_out'
                    ? 'bg-rose-50 text-[#C81E3A] border-[#C81E3A]'
                    : 'bg-white text-slate-600 border-slate-200',
                )}
              >
                💸 Chi lẻ / Rút két
              </button>
              <button
                type="button"
                onClick={() => {
                  setMovDir('cash_in');
                  setMovCat('change_float');
                }}
                className={cn(
                  'min-h-[44px] rounded-xl border text-xs font-extrabold',
                  movDir === 'cash_in'
                    ? 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]'
                    : 'bg-white text-slate-600 border-slate-200',
                )}
              >
                💵 Nạp thêm tiền lẻ
              </button>
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Phân loại</span>
              <select
                value={movCat}
                onChange={(e) =>
                  setMovCat(
                    e.target.value as 'petty_expense' | 'change_float' | 'owner_drop' | 'other',
                  )
                }
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
              >
                <option value="petty_expense">{CASH_MOVEMENT_CATEGORY_LABELS.petty_expense}</option>
                <option value="change_float">{CASH_MOVEMENT_CATEGORY_LABELS.change_float}</option>
                <option value="owner_drop">{CASH_MOVEMENT_CATEGORY_LABELS.owner_drop}</option>
                <option value="other">{CASH_MOVEMENT_CATEGORY_LABELS.other}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Số tiền (đ)</span>
              <input
                type="text"
                inputMode="numeric"
                value={movAmount}
                onChange={(e) => setMovAmount(e.target.value.replace(/\D/g, ''))}
                placeholder="VD: 30000"
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base font-bold text-slate-900 tabular-nums"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Ghi chú lý do (bắt buộc)</span>
              <input
                type="text"
                value={movNote}
                onChange={(e) => setMovNote(e.target.value)}
                placeholder="VD: Mua 2 bao đá bi — 30.000đ"
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            <button
              type="button"
              disabled={movBusy}
              onClick={() => void handleAddMovement()}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {movBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Lưu biến động tiền két</span>
            </button>
          </div>
        </div>
      )}

      {/* 3-Step Clock-Out Wizard Sheet */}
      {clockOutOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wallet className="h-5 w-5 text-[#0F3D2E]" />
                <div>
                  <h3 className="text-base font-extrabold text-[#0F3D2E]">
                    Đóng ca &amp; Bàn giao két
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500">
                    {closeStep === 1
                      ? `Bước 1/3: Checklist Đóng ca (${closeChecklistDone}/${closeChecklistRows.length})`
                      : closeStep === 2
                        ? `Bước 2/3: Kiểm tủ nước cuối ca (${trackedItems.length} món)`
                        : 'Bước 3/3: Kiểm két tiền mặt & Gửi bàn giao'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setClockOutOpen(false)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Stepper bar */}
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { s: 1 as const, label: '1. Đóng ca' },
                { s: 2 as const, label: trackedItems.length > 0 ? '2. Kiểm tủ' : '2. Bỏ qua' },
                { s: 3 as const, label: '3. Kiểm két' },
              ].map((st) => (
                <button
                  key={st.s}
                  type="button"
                  disabled={st.s === 2 && trackedItems.length === 0}
                  onClick={() => setCloseStep(st.s)}
                  className={cn(
                    'min-h-[34px] rounded-full text-[11px] font-extrabold border transition disabled:opacity-40',
                    closeStep === st.s
                      ? 'bg-[#0F3D2E] text-[#FDE68A] border-[#0F3D2E]'
                      : 'bg-slate-50 text-slate-600 border-slate-200',
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {/* STEP 1: Close Checklist with R2 Rear Camera */}
            {closeStep === 1 && (
              <div className="space-y-2.5" data-testid="clockout-step-1-checklist">
                {closeChecklistRows.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-500 text-center">
                    Chưa có mẫu checklist đóng ca. Nhấn Tiếp tục để sang kiểm két.
                  </p>
                ) : (
                  closeChecklistRows.map((it) => {
                    const done = it.is_checked && (!it.require_photo || Boolean(it.photo_path));
                    return (
                      <div
                        key={it.template_id}
                        className={cn(
                          'rounded-2xl border p-3 space-y-2',
                          done ? 'border-emerald-300 bg-[#ECFDF5]/60' : 'border-slate-200 bg-white',
                        )}
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={it.is_checked}
                            onChange={() => handleToggleChecklistItem(it.template_id)}
                            className="h-5 w-5 accent-[#0F3D2E] mt-0.5 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-extrabold text-slate-900">
                              {it.title}
                              {it.require_photo && (
                                <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                  Cần ảnh
                                </span>
                              )}
                            </p>
                            {it.description && (
                              <p className="text-[10.5px] text-slate-500 mt-0.5">{it.description}</p>
                            )}
                          </div>
                        </label>
                        {it.require_photo && (
                          <div className="flex items-center gap-2.5 pl-7">
                            <label className="min-h-[42px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3.5 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                              {uploadingTplId === it.template_id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Camera className="h-4 w-4 text-[#C9A227]" />
                              )}
                              <span>
                                {uploadingTplId === it.template_id
                                  ? 'Đang tải...'
                                  : it.photo_path
                                    ? 'Chụp lại ảnh'
                                    : '📷 Chụp ảnh'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  void handleChecklistPhotoPick(it.template_id, f);
                                }}
                              />
                            </label>
                            {it.photo_path && (
                              <div className="h-12 w-12 rounded-xl overflow-hidden border-2 border-emerald-400 shrink-0">
                                <SmartImage src={it.photo_path} alt={it.title} className="h-full w-full object-cover" />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {closeMissingRequired > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-950 flex items-start gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                    <span>
                      Còn {closeMissingRequired} mục bắt buộc chưa xong. Nếu sự cố (mất mạng/hỏng camera), bạn vẫn có thể đóng ca khẩn cấp ở Bước 3 kèm lý do.
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setCloseStep(trackedItems.length > 0 ? 2 : 3)}
                  className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-1.5"
                >
                  <span>{trackedItems.length > 0 ? 'Tiếp: Kiểm tủ nước' : 'Tiếp: Kiểm két tiền'}</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* STEP 2: Shift Inventory Count (auto-skipped if no tracked items) */}
            {closeStep === 2 && (
              <div className="space-y-3" data-testid="shift-close-inventory-section">
                <p className="text-xs font-extrabold text-[#0F3D2E]">
                  🧊 Kiểm tủ nước cuối ca ({trackedItems.length} món)
                </p>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {trackedItems.map((it) => {
                    const valStr = actualCounts[it.id] ?? '';
                    const actual = valStr === '' ? it.stock_qty : Number(valStr.replace(/\D/g, '')) || 0;
                    const diff = actual - it.stock_qty;
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate">{it.name}</p>
                          <p className="text-[10.5px] text-slate-500 tabular-nums">
                            Máy ghi: {it.stock_qty} {it.unit_label} •{' '}
                            <span
                              className={cn(
                                'font-extrabold',
                                diff === 0 ? 'text-[#165B43]' : diff < 0 ? 'text-[#C81E3A]' : 'text-amber-800',
                              )}
                            >
                              {diff === 0 ? 'Khớp' : diff < 0 ? `Thiếu ${diff}` : `Thừa +${diff}`}
                            </span>
                          </p>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`Thực đếm ${it.name}`}
                          value={valStr}
                          onChange={(e) =>
                            setActualCounts((prev) => ({
                              ...prev,
                              [it.id]: e.target.value.replace(/\D/g, ''),
                            }))
                          }
                          className="w-20 min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 text-center text-base font-extrabold tabular-nums"
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCloseStep(1)}
                    className="min-h-[48px] rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Quay lại</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCloseStep(3)}
                    className="min-h-[48px] rounded-2xl bg-[#0F3D2E] text-white text-xs font-black inline-flex items-center justify-center gap-1"
                  >
                    <span>Tiếp: Kiểm két</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: Cash Count & Submit Handover */}
            {closeStep === 3 && (
              <div className="space-y-3.5">
                {closeMissingRequired > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-950">
                    ⚠️ Đang thiếu {closeMissingRequired} mục đóng ca bắt buộc — bắt buộc nhập lý do bên dưới để đóng ca khẩn cấp.
                  </div>
                )}

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Tiền mặt lý thuyết trong két:</span>
                    <strong className="text-[#0F3D2E]">{formatVnd(expectedCash)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Chuyển khoản đã thu (không nằm trong két):</span>
                    <strong className="text-sky-900">
                      {formatVnd(summary?.bank_transfer_collected_vnd ?? 0)}
                    </strong>
                  </div>
                </div>

                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  <span>Tiền mặt thực đếm (đ)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value.replace(/\D/g, ''))}
                    className="w-full min-h-[50px] rounded-2xl border-2 border-[#0F3D2E]/40 px-4 text-lg font-black text-[#0F172A] tabular-nums"
                  />
                </label>

                {previewVarianceMeta && (
                  <div
                    data-testid="clockout-variance-badge"
                    className={cn(
                      'rounded-xl border px-3.5 py-2.5 text-sm font-black text-center tabular-nums',
                      previewVarianceMeta.badgeClass,
                    )}
                  >
                    Chênh lệch: {previewVarianceMeta.label}
                  </div>
                )}

                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  <span>
                    Ghi chú bàn giao{' '}
                    {closeMissingRequired > 0 ? '(bắt buộc lý do đóng ca khẩn cấp)' : '(tùy chọn)'}
                  </span>
                  <textarea
                    rows={2}
                    value={handoverNote}
                    onChange={(e) => setHandoverNote(e.target.value)}
                    placeholder="VD: Đã tắt đèn LED & khóa cổng; còn thiếu 10k do trả nhầm..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900"
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setCloseStep(trackedItems.length > 0 ? 2 : 1)}
                    className="min-h-[52px] rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Quay lại</span>
                  </button>
                  <button
                    type="button"
                    disabled={clockingOut}
                    data-testid="confirm-clock-out-btn"
                    onClick={() => void handleClockOut()}
                    className="col-span-2 min-h-[52px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {clockingOut ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5 text-[#C9A227]" />
                    )}
                    <span>✓ Gửi bàn giao ca</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
