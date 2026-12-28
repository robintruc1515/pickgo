'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  CheckCircle2,
  Coffee,
  Download,
  Loader2,
  Pencil,
  Ticket,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  buildVenueRevenueCsv,
  computePaymentSplitPercentages,
  formatVnTimestampShort,
  PAYMENT_METHOD_META,
  VENUE_SOURCE_LABELS,
  type VenuePaymentMethod,
  type VenueRevenueSourceType,
  type VenueRevenueSummaryPayload,
  type VenueRevenueTransactionRow,
} from '@/lib/venue/revenue-reconciliation';
import { cn } from '@/lib/utils';

const VenuePaymentCollectSheet = dynamic(
  () => import('./VenuePaymentCollectSheet').then((m) => m.VenuePaymentCollectSheet),
  { ssr: false },
);

type RangePreset = 'today' | '7d' | 'month' | 'custom';
type MethodFilter = 'all' | VenuePaymentMethod;
type SourceFilter = 'all' | VenueRevenueSourceType;

const fmtVnd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

function getVnDateStr(offsetDays = 0): string {
  const now = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function getMonthStartVn(): string {
  const today = getVnDateStr(0);
  return `${today.slice(0, 7)}-01`;
}

export function VenueRevenueReportTab({
  clubId,
  clubName,
  canSyncLedger,
}: {
  clubId: string;
  clubName: string;
  canSyncLedger: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [preset, setPreset] = useState<RangePreset>('month');
  const [fromDate, setFromDate] = useState<string>(() => getMonthStartVn());
  const [toDate, setToDate] = useState<string>(() => getVnDateStr(0));
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<VenueRevenueSummaryPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const [methodFilter, setMethodFilter] = useState<MethodFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [editTx, setEditTx] = useState<VenueRevenueTransactionRow | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const loadSummary = useCallback(
    async (f: string, t: string) => {
      setLoading(true);
      setErrorMsg(null);
      const { data: res, error } = await db.rpc('get_club_venue_revenue_summary', {
        p_club_id: clubId,
        p_from_date: f,
        p_to_date: t,
      });
      setLoading(false);
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setData(res as VenueRevenueSummaryPayload);
    },
    [clubId, db],
  );

  useEffect(() => {
    void loadSummary(fromDate, toDate);
  }, [fromDate, toDate, loadSummary]);

  const applyPreset = (p: RangePreset) => {
    setPreset(p);
    const today = getVnDateStr(0);
    if (p === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (p === '7d') {
      setFromDate(getVnDateStr(-6));
      setToDate(today);
    } else if (p === 'month') {
      setFromDate(getMonthStartVn());
      setToDate(today);
    }
  };

  const handleSyncSession = async (sessionId: string, title: string) => {
    setSyncingId(sessionId);
    setNotice(null);
    setErrorMsg(null);
    const { data: res, error } = await db.rpc('sync_social_session_revenue_to_club_ledger', {
      p_session_id: sessionId,
    });
    setSyncingId(null);
    if (error) {
      setErrorMsg(
        error.message.includes('NO_COLLECTED_REVENUE_TO_SYNC')
          ? `Ca "${title}" chưa có khoản thu đã thanh toán để đẩy sang Sổ Quỹ.`
          : error.message.includes('FEATURE_REQUIRES_PRO')
            ? 'Tính năng đẩy Sổ Quỹ yêu cầu gói CLB Pro còn hạn.'
            : `Lỗi đẩy Sổ Quỹ: ${error.message}`,
      );
      return;
    }
    if (res?.already_synced) {
      setNotice(`Ca "${title}" đã được ghi nhận vào Sổ Quỹ trước đó.`);
    } else {
      setNotice(
        `Đã đẩy ${fmtVnd(Number(res?.total_paid_vnd ?? 0))} của ca "${title}" sang Sổ Quỹ CLB!`,
      );
    }
    await loadSummary(fromDate, toDate);
  };

  const handleExportCsv = () => {
    if (!data) return;
    const csv = buildVenueRevenueCsv(data, clubName);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `doanh-thu-${fromDate}-${toDate}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveTxPayment = async ({
    paymentMethod,
    paymentNote,
  }: {
    paymentMethod: 'cash' | 'bank_transfer';
    paymentNote: string;
  }) => {
    if (!editTx) return;
    setEditBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const { error } = await db.rpc('update_venue_transaction_payment', {
      p_club_id: clubId,
      p_source_type: editTx.source_type,
      p_record_id: editTx.record_id,
      p_payment_method: paymentMethod,
      p_payment_note: paymentNote || null,
    });
    setEditBusy(false);
    if (error) {
      setErrorMsg(
        error.message.includes('FEATURE_REQUIRES_PRO')
          ? 'Tính năng chỉnh sửa phương thức thanh toán yêu cầu gói CLB Pro còn hạn.'
          : `Không thể cập nhật: ${error.message}`,
      );
      return;
    }
    setNotice(
      `Đã cập nhật "${editTx.customer_name}" → ${PAYMENT_METHOD_META[paymentMethod].label}!`,
    );
    setEditTx(null);
    await loadSummary(fromDate, toDate);
  };

  const totals = data?.totals;
  const breakdown = data?.payment_breakdown;
  const split = useMemo(
    () =>
      computePaymentSplitPercentages({
        cash_total_vnd: breakdown?.cash_total_vnd ?? 0,
        bank_transfer_total_vnd: breakdown?.bank_transfer_total_vnd ?? 0,
        unspecified_total_vnd: breakdown?.unspecified_total_vnd ?? 0,
      }),
    [breakdown],
  );

  const filteredTransactions = useMemo(() => {
    const all = data?.transactions ?? [];
    return all.filter((tx) => {
      if (methodFilter !== 'all' && tx.payment_method !== methodFilter) return false;
      if (sourceFilter !== 'all' && tx.source_type !== sourceFilter) return false;
      return true;
    });
  }, [data?.transactions, methodFilter, sourceFilter]);

  const canEditPayments = canSyncLedger && !data?.is_read_only;

  return (
    <div className="space-y-4">
      {/* Period filter + Export CSV */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'today', label: 'Hôm nay' },
                { key: '7d', label: '7 ngày' },
                { key: 'month', label: 'Tháng này' },
                { key: 'custom', label: 'Tùy chọn' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => applyPreset(opt.key)}
                className={cn(
                  'min-h-[40px] rounded-xl border px-3 text-xs font-bold transition',
                  preset === opt.key
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={
              !data || (data.sessions.length === 0 && (data.transactions?.length ?? 0) === 0)
            }
            onClick={handleExportCsv}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#0F3D2E] hover:brightness-105 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Xuất Excel (.csv)</span>
          </button>
        </div>

        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="space-y-1 text-[11px] font-bold text-slate-600">
              <span>Từ ngày</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 text-base font-semibold text-slate-900"
              />
            </label>
            <label className="space-y-1 text-[11px] font-bold text-slate-600">
              <span>Đến ngày</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-2.5 text-base font-semibold text-slate-900"
              />
            </label>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-[#C81E3A]">
          {errorMsg}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#0F3D2E]">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tổng hợp doanh thu...
        </div>
      ) : totals ? (
        <>
          {/* 2x2 KPI Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="rounded-2xl bg-[#0F3D2E] p-3.5 text-white shadow-xs space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-200">
                <TrendingUp className="h-3.5 w-3.5 text-[#C9A227]" />
                <span>Tổng đã thu</span>
              </div>
              <p className="text-lg sm:text-xl font-extrabold tabular-nums">
                {fmtVnd(totals.total_collected_vnd)}
              </p>
              <p className="text-[10px] text-emerald-100/80 tabular-nums">
                Vé xé + Quầy nước
                {(totals.rental_total ?? 0) > 0
                  ? ` + Thuê đồ ${fmtVnd(totals.rental_total ?? 0)}`
                  : ''}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                <Ticket className="h-3.5 w-3.5 text-[#0F3D2E]" />
                <span>Vé Xé Social</span>
              </div>
              <p className="text-lg sm:text-xl font-extrabold text-[#0F172A] tabular-nums">
                {fmtVnd(totals.social_tickets_paid_vnd)}
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                {totals.social_member_entries} TV • {totals.social_guest_entries} khách lẻ
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                <Coffee className="h-3.5 w-3.5 text-[#C9A227]" />
                <span>Quầy Nước Sân</span>
              </div>
              <p className="text-lg sm:text-xl font-extrabold text-[#0F172A] tabular-nums">
                {fmtVnd(totals.canteen_paid_vnd)}
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                {totals.canteen_orders_count} đơn trong kỳ
              </p>
              {(totals.canteen_cogs_vnd ?? 0) > 0 && (
                <p
                  data-testid="canteen-gross-profit-line"
                  className="text-[10.5px] font-extrabold text-[#165B43] tabular-nums pt-0.5 border-t border-slate-100"
                >
                  Lãi gộp: {fmtVnd(totals.canteen_gross_profit_vnd ?? 0)} (Giá vốn:{' '}
                  {fmtVnd(totals.canteen_cogs_vnd ?? 0)})
                </p>
              )}
              {(totals.inventory_shrinkage_vnd ?? 0) > 0 && (
                <p className="text-[10px] font-bold text-[#C81E3A] tabular-nums">
                  ⚠️ Hao hụt / lệch tủ: -{fmtVnd(totals.inventory_shrinkage_vnd ?? 0)}
                </p>
              )}
            </div>

            <div
              className={cn(
                'rounded-2xl border p-3.5 shadow-xs space-y-1',
                totals.total_unpaid_vnd > 0
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-white',
              )}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
                <Wallet className="h-3.5 w-3.5" />
                <span>Công nợ chưa thu</span>
              </div>
              <p className="text-lg sm:text-xl font-extrabold text-amber-950 tabular-nums">
                {fmtVnd(totals.total_unpaid_vnd)}
              </p>
              <p className="text-[10px] text-amber-800/80 tabular-nums">
                Đặt sân giờ: {fmtVnd(totals.court_bookings_revenue_vnd)}
              </p>
            </div>
          </div>

          {/* Reconciliation Card: Cash vs Bank Transfer */}
          {breakdown && (
            <div
              data-testid="venue-payment-reconciliation-card"
              className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                  💳 Đối soát Tiền mặt &amp; Chuyển khoản
                </h3>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {fmtVnd(split.total)}
                </span>
              </div>

              {/* Progress Bar */}
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 flex">
                {split.cashPct > 0 && (
                  <div
                    className="h-full bg-[#165B43] transition-all"
                    style={{ width: `${split.cashPct}%` }}
                    title={`Tiền mặt: ${split.cashPct}%`}
                  />
                )}
                {split.transferPct > 0 && (
                  <div
                    className="h-full bg-sky-600 transition-all"
                    style={{ width: `${split.transferPct}%` }}
                    title={`Chuyển khoản: ${split.transferPct}%`}
                  />
                )}
                {split.unspecifiedPct > 0 && (
                  <div
                    className="h-full bg-[#C9A227] transition-all"
                    style={{ width: `${split.unspecifiedPct}%` }}
                    title={`Chưa phân loại: ${split.unspecifiedPct}%`}
                  />
                )}
              </div>

              {/* 2 Tiles: Cash vs Bank Transfer */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#0F3D2E]">
                    <span>💵 Tiền mặt (kiểm két)</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums border border-emerald-200">
                      {split.cashPct}%
                    </span>
                  </div>
                  <p className="text-lg font-extrabold text-[#0F3D2E] tabular-nums">
                    {fmtVnd(breakdown.cash_total_vnd)}
                  </p>
                  <p className="text-[11px] text-emerald-900/80 tabular-nums">
                    Vé: {fmtVnd(breakdown.social_cash_vnd)} • Nước:{' '}
                    {fmtVnd(breakdown.canteen_cash_vnd)}
                  </p>
                </div>

                <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-sky-950">
                    <span>🏦 Chuyển khoản (sao kê)</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums border border-sky-200">
                      {split.transferPct}%
                    </span>
                  </div>
                  <p className="text-lg font-extrabold text-sky-950 tabular-nums">
                    {fmtVnd(breakdown.bank_transfer_total_vnd)}
                  </p>
                  <p className="text-[11px] text-sky-900/80 tabular-nums">
                    Vé: {fmtVnd(breakdown.social_transfer_vnd)} • Nước:{' '}
                    {fmtVnd(breakdown.canteen_transfer_vnd)}
                  </p>
                </div>
              </div>

              {breakdown.unspecified_total_vnd > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11.5px] font-semibold text-amber-950 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
                  <span>
                    Có <strong className="tabular-nums">{fmtVnd(breakdown.unspecified_total_vnd)}</strong>{' '}
                    ({split.unspecifiedPct}%) giao dịch cũ chưa phân loại Tiền mặt / Chuyển khoản.
                    {canEditPayments && ' Bấm "Ghi chú / Đổi PT" ở sổ chi tiết bên dưới để cập nhật.'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Top 5 Canteen Items */}
          {data.top_canteen_items.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-xs">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                🥤 Top 5 món bán chạy
              </h3>
              <div className="divide-y divide-slate-100">
                {data.top_canteen_items.map((item, idx) => (
                  <div
                    key={item.item_name}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <span className="font-bold text-slate-800 truncate">
                      {idx + 1}. {item.item_name}
                    </span>
                    <span className="shrink-0 font-bold text-[#0F3D2E] tabular-nums">
                      {item.qty} phần • {fmtVnd(item.revenue_vnd)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Compact Staff Performance Card */}
          {(data.by_staff?.length ?? 0) > 0 && (
            <div
              data-testid="venue-staff-performance-card"
              className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5 shadow-xs"
            >
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                👷 Hiệu suất nhân sự trong kỳ
              </h3>
              <div className="divide-y divide-slate-100">
                {(data.by_staff ?? []).map((st) => (
                  <div
                    key={st.user_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-extrabold text-slate-900 truncate">{st.staff_name}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {st.transactions_count} GD thu • {st.orders_served_count} đơn đã giao
                      </p>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <p className="font-extrabold text-[#0F3D2E]">
                        {fmtVnd(st.total_collected_vnd)}
                      </p>
                      <p className="text-[10.5px] text-slate-500">
                        TM {fmtVnd(st.cash_collected_vnd)} • CK {fmtVnd(st.bank_transfer_collected_vnd)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Per-session ledger sync list */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
              📋 Chốt từng ca &amp; Đẩy Sổ Quỹ CLB
            </h3>
            {data.sessions.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                Chưa có ca Xé vé nào trong khoảng ngày đã chọn.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.sessions.map((s) => (
                  <div
                    key={s.session_id}
                    className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-[#0F172A] truncate">
                          {s.title}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {s.session_date} • {s.start_time}–{s.end_time} • {s.entries_count} khách
                        </p>
                      </div>
                      <span className="text-sm font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                        {fmtVnd(s.total_collected_vnd)}
                      </span>
                    </div>

                    {/* Per-session cash vs transfer split pills */}
                    {s.total_collected_vnd > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-bold text-[#0F3D2E]">
                          💵 Tiền mặt: {fmtVnd(s.cash_total_vnd ?? 0)}
                        </span>
                        <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 font-bold text-sky-900">
                          🏦 Chuyển khoản: {fmtVnd(s.bank_transfer_total_vnd ?? 0)}
                        </span>
                        {(s.unspecified_total_vnd ?? 0) > 0 && (
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-bold text-amber-900">
                            ❔ Chưa rõ: {fmtVnd(s.unspecified_total_vnd)}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[11px]">
                      <div className="text-slate-600 tabular-nums">
                        Vé: <strong>{fmtVnd(s.tickets_paid_vnd)}</strong> • Nước:{' '}
                        <strong>{fmtVnd(s.canteen_paid_vnd)}</strong>
                        {s.tickets_unpaid_vnd + s.canteen_unpaid_vnd > 0 && (
                          <span className="ml-1.5 text-amber-700 font-bold">
                            (Chưa thu {fmtVnd(s.tickets_unpaid_vnd + s.canteen_unpaid_vnd)})
                          </span>
                        )}
                      </div>

                      {s.synced_to_ledger ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Đã vào Sổ Quỹ
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            !canSyncLedger ||
                            data.is_read_only ||
                            syncingId === s.session_id ||
                            s.total_collected_vnd <= 0
                          }
                          onClick={() => void handleSyncSession(s.session_id, s.title)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[11px] font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
                        >
                          {syncingId === s.session_id && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>📥 Đẩy sang Sổ Quỹ</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Transaction Ledger Section */}
          <div
            data-testid="venue-transactions-ledger"
            className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                🧾 Sổ chi tiết giao dịch trong kỳ ({filteredTransactions.length})
              </h3>
            </div>

            {/* Method & Source Filter Pills */}
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'all', label: 'Tất cả PT' },
                    { key: 'cash', label: '💵 Tiền mặt' },
                    { key: 'bank_transfer', label: '🏦 Chuyển khoản' },
                    { key: 'unspecified', label: '❔ Chưa rõ' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setMethodFilter(opt.key)}
                    className={cn(
                      'min-h-[36px] rounded-full border px-3 text-[11px] font-bold transition',
                      methodFilter === opt.key
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: 'all', label: 'Mọi nguồn' },
                    { key: 'social_ticket', label: 'Vé xé' },
                    { key: 'canteen_order', label: 'Quầy nước' },
                    { key: 'asset_rental', label: 'Cho thuê đồ' },
                    { key: 'court_booking', label: 'Đặt sân giờ' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setSourceFilter(opt.key)}
                    className={cn(
                      'min-h-[32px] rounded-full border px-2.5 text-[10.5px] font-bold transition',
                      sourceFilter === opt.key
                        ? 'bg-[#C9A227]/20 text-[#0F3D2E] border-[#C9A227]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredTransactions.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-500">
                Không có giao dịch đã thu nào khớp bộ lọc.
              </p>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="space-y-2 sm:hidden">
                  {filteredTransactions.map((tx) => {
                    const meta = PAYMENT_METHOD_META[tx.payment_method] ?? PAYMENT_METHOD_META.unspecified;
                    return (
                      <div
                        key={`${tx.source_type}-${tx.record_id}`}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#0F172A] truncate">
                              {tx.customer_name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {VENUE_SOURCE_LABELS[tx.source_type]} • {tx.description}
                            </p>
                          </div>
                          <span className="text-xs font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                            {fmtVnd(tx.amount_vnd)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                                meta.badgeClass,
                              )}
                            >
                              {meta.emoji} {meta.shortLabel}
                            </span>
                            <span className="text-[10.5px] text-slate-500 tabular-nums">
                              {formatVnTimestampShort(tx.occurred_at)}
                            </span>
                          </div>
                          {canEditPayments && (
                            <button
                              type="button"
                              onClick={() => setEditTx(tx)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-[#0F3D2E] hover:bg-emerald-50"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Ghi chú / Đổi PT</span>
                            </button>
                          )}
                        </div>

                        {tx.recorded_by_name && (
                          <p className="text-[10.5px] font-semibold text-slate-500">
                            Thu bởi: <span className="text-[#0F3D2E]">{tx.recorded_by_name}</span>
                          </p>
                        )}
                        {tx.payment_note && (
                          <p className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-1.5 text-[11px] text-slate-700">
                            📝 {tx.payment_note}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-2 font-bold">Thời gian</th>
                        <th className="py-2 pr-2 font-bold">Khách / Nội dung</th>
                        <th className="py-2 pr-2 font-bold">Nguồn</th>
                        <th className="py-2 pr-2 font-bold">Phương thức &amp; Ghi chú</th>
                        <th className="py-2 pr-2 text-right font-bold">Số tiền</th>
                        {canEditPayments && <th className="py-2 text-right font-bold">Thao tác</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTransactions.map((tx) => {
                        const meta = PAYMENT_METHOD_META[tx.payment_method] ?? PAYMENT_METHOD_META.unspecified;
                        return (
                          <tr key={`${tx.source_type}-${tx.record_id}`} className="align-top">
                            <td className="py-2.5 pr-2 whitespace-nowrap text-slate-500 tabular-nums">
                              {formatVnTimestampShort(tx.occurred_at)}
                            </td>
                            <td className="py-2.5 pr-2">
                              <p className="font-bold text-slate-900">{tx.customer_name}</p>
                              <p className="text-[11px] text-slate-500">{tx.description}</p>
                            </td>
                            <td className="py-2.5 pr-2 whitespace-nowrap text-slate-700">
                              <p className="font-semibold">{VENUE_SOURCE_LABELS[tx.source_type]}</p>
                              {tx.session_title && (
                                <p className="text-[10.5px] text-slate-400 truncate max-w-[140px]">
                                  {tx.session_title}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-2">
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                                  meta.badgeClass,
                                )}
                              >
                                {meta.emoji} {meta.label}
                              </span>
                              {tx.recorded_by_name && (
                                <p className="text-[10.5px] font-semibold text-slate-500 mt-0.5">
                                  Thu bởi: <span className="text-[#0F3D2E]">{tx.recorded_by_name}</span>
                                </p>
                              )}
                              {tx.payment_note && (
                                <p className="text-[11px] text-slate-600 mt-1 max-w-[220px]">
                                  📝 {tx.payment_note}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-2 text-right font-extrabold text-[#0F3D2E] tabular-nums whitespace-nowrap">
                              {fmtVnd(tx.amount_vnd)}
                            </td>
                            {canEditPayments && (
                              <td className="py-2.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setEditTx(tx)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-[#0F3D2E] hover:bg-emerald-50"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>Đổi PT</span>
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      ) : null}

      <VenuePaymentCollectSheet
        open={Boolean(editTx)}
        onClose={() => {
          if (!editBusy) setEditTx(null);
        }}
        title={editTx ? `Sửa PT / Ghi chú — ${editTx.customer_name}` : ''}
        subtitle={
          editTx
            ? `${VENUE_SOURCE_LABELS[editTx.source_type]} • ${editTx.description}`
            : undefined
        }
        amountVnd={editTx?.amount_vnd ?? 0}
        initialMethod={editTx?.payment_method ?? 'bank_transfer'}
        initialNote={editTx?.payment_note ?? ''}
        mode="edit"
        busy={editBusy}
        onConfirm={handleSaveTxPayment}
      />
    </div>
  );
}
