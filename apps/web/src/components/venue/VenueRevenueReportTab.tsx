'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coffee,
  Download,
  Loader2,
  Ticket,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { buildUtf8BomCsv } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

type RangePreset = 'today' | '7d' | 'month' | 'custom';

interface RevenueSummaryPayload {
  from_date: string;
  to_date: string;
  is_read_only: boolean;
  totals: {
    total_collected_vnd: number;
    social_tickets_paid_vnd: number;
    social_tickets_unpaid_vnd: number;
    social_member_entries: number;
    social_guest_entries: number;
    canteen_paid_vnd: number;
    canteen_unpaid_vnd: number;
    canteen_orders_count: number;
    court_bookings_revenue_vnd: number;
    total_unpaid_vnd: number;
  };
  top_canteen_items: Array<{
    item_name: string;
    qty: number;
    revenue_vnd: number;
  }>;
  sessions: Array<{
    session_id: string;
    title: string;
    session_date: string;
    start_time: string;
    end_time: string;
    status: string;
    entries_count: number;
    tickets_paid_vnd: number;
    tickets_unpaid_vnd: number;
    canteen_paid_vnd: number;
    canteen_unpaid_vnd: number;
    total_collected_vnd: number;
    synced_to_ledger: boolean;
    ledger_transaction_id: string | null;
  }>;
}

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
  const [data, setData] = useState<RevenueSummaryPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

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
      setData(res as RevenueSummaryPayload);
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
    const headers = [
      'Ngày',
      'Khung giờ',
      'Tên ca Xé vé',
      'Số lượt khách',
      'Vé xé đã thu (VND)',
      'Vé xé chưa thu (VND)',
      'Quầy nước đã thu (VND)',
      'Quầy nước chưa thu (VND)',
      'Tổng đã thu (VND)',
      'Đã vào Sổ Quỹ',
    ];
    const rows = data.sessions.map((s) => [
      s.session_date,
      `${s.start_time} - ${s.end_time}`,
      s.title,
      s.entries_count,
      s.tickets_paid_vnd,
      s.tickets_unpaid_vnd,
      s.canteen_paid_vnd,
      s.canteen_unpaid_vnd,
      s.total_collected_vnd,
      s.synced_to_ledger ? 'Đã vào Sổ Quỹ' : 'Chưa đồng bộ',
    ]);
    rows.push([
      'TỔNG CỘNG',
      `${data.from_date} → ${data.to_date}`,
      clubName,
      data.totals.social_member_entries + data.totals.social_guest_entries,
      data.totals.social_tickets_paid_vnd,
      data.totals.social_tickets_unpaid_vnd,
      data.totals.canteen_paid_vnd,
      data.totals.canteen_unpaid_vnd,
      data.totals.total_collected_vnd,
      '',
    ]);
    const csv = buildUtf8BomCsv(headers, rows);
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

  const totals = data?.totals;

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
            disabled={!data || data.sessions.length === 0}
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
              <p className="text-[10px] text-emerald-100/80">
                Vé xé + Quầy nước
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
                          disabled={!canSyncLedger || data.is_read_only || syncingId === s.session_id || s.total_collected_vnd <= 0}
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
        </>
      ) : null}
    </div>
  );
}
