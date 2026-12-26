'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Landmark,
  Loader2,
  Save,
  X,
  XCircle,
} from 'lucide-react';
import { PLATFORM_ORDER_META, type PlatformOrderType } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { VIETNAM_POPULAR_BANKS } from '@/lib/tournaments/payment-qr';
import { cn } from '@/lib/utils';

interface AdminOrderItem {
  id: string;
  order_code: string;
  order_type: PlatformOrderType;
  club_id: string;
  club_name: string;
  club_slug: string;
  tournament_id: string | null;
  tournament_name: string | null;
  duration_days: number;
  amount_vnd: number;
  status: 'pending_payment' | 'pending_review' | 'approved' | 'rejected' | 'cancelled';
  payment_proof_path: string | null;
  requester_name: string;
  requester_note: string | null;
  review_note: string | null;
  created_at: string;
}

interface BillingSettingsForm {
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  pro_monthly_price: string;
  pro_semiannual_price: string;
  pro_annual_price: string;
  tournament_pass_price: string;
  support_zalo_url: string;
  support_note: string;
}

const fmtVnd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

const STATUS_BADGE: Record<AdminOrderItem['status'], { label: string; cls: string }> = {
  pending_payment: { label: 'Chờ CK', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  pending_review: { label: 'Chờ duyệt', cls: 'bg-amber-100 text-amber-900 border-amber-200' },
  approved: { label: 'Đã duyệt', cls: 'bg-emerald-100 text-[#0F3D2E] border-emerald-200' },
  rejected: { label: 'Từ chối', cls: 'bg-rose-100 text-[#C81E3A] border-rose-200' },
  cancelled: { label: 'Đã hủy', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export function AdminBillingOrdersSection({
  mode,
  onToast,
  onOrderCountChange,
  onApproved,
}: {
  mode: 'orders' | 'billing_settings';
  onToast: (kind: 'success' | 'error', msg: string) => void;
  onOrderCountChange?: (pendingCount: number) => void;
  onApproved?: () => Promise<void> | void;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [statusFilter, setStatusFilter] = useState<'pending_review' | 'all'>('pending_review');
  const [orders, setOrders] = useState<AdminOrderItem[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [proofPreviewLabel, setProofPreviewLabel] = useState<string>('');
  const [rejectTarget, setRejectTarget] = useState<AdminOrderItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [form, setForm] = useState<BillingSettingsForm>({
    bank_code: 'MB',
    bank_name: 'MB Bank',
    account_number: '',
    account_holder: '',
    pro_monthly_price: '199000',
    pro_semiannual_price: '990000',
    pro_annual_price: '1790000',
    tournament_pass_price: '299000',
    support_zalo_url: '',
    support_note: '',
  });
  const [savingForm, setSavingForm] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    const { data, error } = await db.rpc('admin_list_platform_subscription_orders', {
      p_status: statusFilter,
      p_limit: 50,
    });
    setLoadingOrders(false);
    if (error) {
      onToast('error', `Không tải được đơn nâng cấp: ${error.message}`);
      return;
    }
    const items = (data?.items ?? []) as AdminOrderItem[];
    setOrders(items);
    onOrderCountChange?.(Number(data?.pending_review_count ?? 0));
  }, [db, onOrderCountChange, onToast, statusFilter]);

  const loadSettings = useCallback(async () => {
    const { data } = await db
      .from('platform_billing_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (data) {
      setForm({
        bank_code: String(data.bank_code ?? ''),
        bank_name: String(data.bank_name ?? ''),
        account_number: String(data.account_number ?? ''),
        account_holder: String(data.account_holder ?? ''),
        pro_monthly_price: String(data.pro_monthly_price ?? 199000),
        pro_semiannual_price: String(data.pro_semiannual_price ?? 990000),
        pro_annual_price: String(data.pro_annual_price ?? 1790000),
        tournament_pass_price: String(data.tournament_pass_price ?? 299000),
        support_zalo_url: String(data.support_zalo_url ?? ''),
        support_note: String(data.support_note ?? ''),
      });
    }
  }, [db]);

  useEffect(() => {
    if (mode === 'orders') {
      void loadOrders();
    } else {
      void loadSettings();
    }
  }, [mode, loadOrders, loadSettings]);

  const handleViewProof = async (order: AdminOrderItem) => {
    if (!order.payment_proof_path) return;
    const { data, error } = await supabase.storage
      .from('private-financials')
      .createSignedUrl(order.payment_proof_path, 300);
    if (error || !data?.signedUrl) {
      onToast('error', `Không mở được ảnh biên lai: ${error?.message ?? 'Lỗi không xác định'}`);
      return;
    }
    setProofPreviewLabel(`${order.order_code} • ${order.club_name}`);
    setProofPreviewUrl(data.signedUrl);
  };

  const handleApprove = async (order: AdminOrderItem) => {
    setBusyId(order.id);
    const { error } = await db.rpc('admin_review_platform_upgrade_order', {
      p_order_id: order.id,
      p_decision: 'approve',
      p_review_note: null,
    });
    setBusyId(null);
    if (error) {
      onToast('error', `Duyệt đơn thất bại: ${error.message}`);
      return;
    }
    onToast('success', `Đã kích hoạt đơn ${order.order_code} cho ${order.club_name}!`);
    await Promise.all([loadOrders(), onApproved?.()]);
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) {
      onToast('error', 'Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).');
      return;
    }
    setBusyId(rejectTarget.id);
    const { error } = await db.rpc('admin_review_platform_upgrade_order', {
      p_order_id: rejectTarget.id,
      p_decision: 'reject',
      p_review_note: rejectReason.trim(),
    });
    setBusyId(null);
    if (error) {
      onToast('error', `Từ chối thất bại: ${error.message}`);
      return;
    }
    onToast('success', `Đã từ chối đơn ${rejectTarget.order_code}.`);
    setRejectTarget(null);
    setRejectReason('');
    await loadOrders();
  };

  const handleSaveSettings = async () => {
    setSavingForm(true);
    const num = (v: string) => Math.max(0, Number(v.replace(/[^0-9]/g, '')) || 0);
    const { error } = await db.rpc('admin_update_platform_billing_settings', {
      p_bank_code: form.bank_code,
      p_bank_name: form.bank_name,
      p_account_number: form.account_number,
      p_account_holder: form.account_holder,
      p_pro_monthly_price: num(form.pro_monthly_price),
      p_pro_semiannual_price: num(form.pro_semiannual_price),
      p_pro_annual_price: num(form.pro_annual_price),
      p_tournament_pass_price: num(form.tournament_pass_price),
      p_support_zalo_url: form.support_zalo_url || null,
      p_support_note: form.support_note || null,
    });
    setSavingForm(false);
    if (error) {
      onToast('error', `Lưu cấu hình thanh toán thất bại: ${error.message}`);
      return;
    }
    onToast('success', 'Đã lưu thông tin ngân hàng & bảng giá gói Pro!');
  };

  if (mode === 'billing_settings') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex items-center gap-2 text-[#0F3D2E]">
          <Landmark className="h-5 w-5 text-[#C9A227]" />
          <h3 className="text-base font-extrabold">Ngân hàng nhận thanh toán &amp; Bảng giá</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Ngân hàng</label>
            <select
              value={form.bank_code}
              onChange={(e) => {
                const opt = VIETNAM_POPULAR_BANKS.find((b) => b.code === e.target.value);
                setForm((p) => ({
                  ...p,
                  bank_code: e.target.value,
                  bank_name: opt?.shortName ?? e.target.value,
                }));
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base"
            >
              {VIETNAM_POPULAR_BANKS.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.shortName} ({b.code})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Số tài khoản</label>
            <input
              type="text"
              value={form.account_number}
              onChange={(e) => setForm((p) => ({ ...p, account_number: e.target.value }))}
              placeholder="VD: 0123456789"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base tabular-nums"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-bold text-slate-600">Tên chủ tài khoản</label>
            <input
              type="text"
              value={form.account_holder}
              onChange={(e) => setForm((p) => ({ ...p, account_holder: e.target.value }))}
              placeholder="NGUYEN VAN A"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base uppercase"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Giá CLB Pro 1 tháng (đ)</label>
            <input
              type="number"
              value={form.pro_monthly_price}
              onChange={(e) => setForm((p) => ({ ...p, pro_monthly_price: e.target.value }))}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Giá CLB Pro 6 tháng (đ)</label>
            <input
              type="number"
              value={form.pro_semiannual_price}
              onChange={(e) => setForm((p) => ({ ...p, pro_semiannual_price: e.target.value }))}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Giá CLB Pro 12 tháng (đ)</label>
            <input
              type="number"
              value={form.pro_annual_price}
              onChange={(e) => setForm((p) => ({ ...p, pro_annual_price: e.target.value }))}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600">Giá Vé Mở Lẻ 1 Giải (đ)</label>
            <input
              type="number"
              value={form.tournament_pass_price}
              onChange={(e) => setForm((p) => ({ ...p, tournament_pass_price: e.target.value }))}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base tabular-nums"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-bold text-slate-600">Link Zalo hỗ trợ (tuỳ chọn)</label>
            <input
              type="url"
              value={form.support_zalo_url}
              onChange={(e) => setForm((p) => ({ ...p, support_zalo_url: e.target.value }))}
              placeholder="https://zalo.me/..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={savingForm}
          onClick={() => void handleSaveSettings()}
          className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-5 text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60"
        >
          {savingForm ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>Lưu cấu hình thanh toán</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter('pending_review')}
          className={cn(
            'min-h-[40px] rounded-xl px-3.5 text-xs font-bold border transition',
            statusFilter === 'pending_review'
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-white text-slate-600 border-slate-200',
          )}
        >
          Chờ duyệt
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={cn(
            'min-h-[40px] rounded-xl px-3.5 text-xs font-bold border transition',
            statusFilter === 'all'
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-white text-slate-600 border-slate-200',
          )}
        >
          Tất cả đơn
        </button>
      </div>

      {loadingOrders ? (
        <div className="py-10 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tải danh sách đơn...
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
          Hiện không có đơn nâng cấp nào ở mục này.
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((o) => {
            const st = STATUS_BADGE[o.status] ?? STATUS_BADGE.pending_payment;
            const canReview = o.status === 'pending_review' || o.status === 'pending_payment';
            return (
              <div
                key={o.id}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[#0F172A] truncate">
                      {o.club_name}
                    </p>
                    <p className="text-xs text-slate-600">
                      {PLATFORM_ORDER_META[o.order_type]?.label ?? o.order_type}
                      {o.tournament_name ? ` • ${o.tournament_name}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Mã CK: <strong>{o.order_code}</strong> • Người gửi: {o.requester_name}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                      {fmtVnd(o.amount_vnd)}
                    </p>
                    <span className={cn('inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold', st.cls)}>
                      {st.label}
                    </span>
                  </div>
                </div>

                {(o.requester_note || o.review_note) && (
                  <p className="rounded-xl bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                    {o.requester_note && <span>Ghi chú: {o.requester_note}. </span>}
                    {o.review_note && <span>Phản hồi Admin: {o.review_note}</span>}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {o.payment_proof_path && (
                    <button
                      type="button"
                      onClick={() => void handleViewProof(o)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Xem ảnh bill</span>
                    </button>
                  )}
                  {canReview && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void handleApprove(o)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43] disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Duyệt &amp; Kích hoạt</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => {
                          setRejectTarget(o);
                          setRejectReason('');
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-[#C81E3A] hover:bg-rose-100 disabled:opacity-60"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Từ chối</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bill preview modal */}
      {proofPreviewUrl && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-md rounded-3xl bg-white overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <span className="text-xs font-extrabold text-slate-800 truncate">
                {proofPreviewLabel}
              </span>
              <button
                type="button"
                onClick={() => setProofPreviewUrl(null)}
                aria-label="Đóng"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={proofPreviewUrl}
                alt={proofPreviewLabel}
                className="max-h-[70dvh] w-full rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Reject reason modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 space-y-3 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#C81E3A]">
              Từ chối đơn {rejectTarget.order_code}
            </h3>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Nhập lý do từ chối (vd: chưa nhận được tiền, sai nội dung CK)..."
              className="w-full rounded-xl border border-slate-300 p-3 text-base text-slate-900"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyId === rejectTarget.id}
                onClick={() => void handleConfirmReject()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#C81E3A] text-xs font-bold text-white disabled:opacity-60"
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
