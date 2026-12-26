'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Lock,
  MessageCircle,
  Ticket,
  Upload,
  X,
} from 'lucide-react';
import {
  buildVietQrUrl,
  getOrderAmountVnd,
  PLATFORM_ORDER_META,
  type PlatformOrderType,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  CLUB_FEATURE_CATALOG,
  type ClubPlanConfigRow,
} from '@/lib/clubs/club-entitlements';
import { inferBankBinFromName } from '@/lib/tournaments/payment-qr';
import { cn } from '@/lib/utils';

interface BillingSettings {
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  pro_monthly_price: number;
  pro_semiannual_price: number;
  pro_annual_price: number;
  tournament_pass_price: number;
  support_zalo_url: string | null;
  support_note: string | null;
}

interface OrderRow {
  id: string;
  order_code: string;
  order_type: PlatformOrderType;
  club_id: string;
  tournament_id: string | null;
  duration_days: number;
  amount_vnd: number;
  status: 'pending_payment' | 'pending_review' | 'approved' | 'rejected' | 'cancelled';
  payment_proof_path: string | null;
  review_note: string | null;
  created_at: string;
}

interface ClubTournamentOption {
  id: string;
  name: string;
  start_date: string | null;
}

const fmtVnd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

const ORDER_STATUS_LABEL: Record<OrderRow['status'], { label: string; cls: string }> = {
  pending_payment: { label: 'Chờ chuyển khoản', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  pending_review: { label: 'Chờ duyệt', cls: 'bg-amber-100 text-amber-900 border-amber-200' },
  approved: { label: 'Đã kích hoạt', cls: 'bg-emerald-100 text-[#0F3D2E] border-emerald-200' },
  rejected: { label: 'Bị từ chối', cls: 'bg-rose-100 text-[#C81E3A] border-rose-200' },
  cancelled: { label: 'Đã hủy', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export interface ClubUpgradeModalProps {
  open: boolean;
  onClose: () => void;
  clubId: string;
  clubName?: string | null;
  defaultTab?: 'pro' | 'pass';
  defaultTournamentId?: string | null;
  onOrderSubmitted?: () => void;
}

export function ClubUpgradeModal({
  open,
  onClose,
  clubId,
  clubName = null,
  defaultTab = 'pro',
  defaultTournamentId = null,
  onOrderSubmitted,
}: ClubUpgradeModalProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const isAndroidApp = useIsAndroidPlayApp();
  const [loading, setLoading] = useState(true);
  const [planConfigs, setPlanConfigs] = useState<ClubPlanConfigRow[]>([]);
  const [billing, setBilling] = useState<BillingSettings | null>(null);
  const [tournaments, setTournaments] = useState<ClubTournamentOption[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderRow[]>([]);

  const [modeTab, setModeTab] = useState<'pro' | 'pass'>(defaultTab);
  const [selectedOrderType, setSelectedOrderType] = useState<PlatformOrderType>(
    defaultTab === 'pass' ? 'tournament_pass' : 'club_pro_6m',
  );
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>(defaultTournamentId ?? '');
  const [requesterNote, setRequesterNote] = useState('');

  const [activeOrder, setActiveOrder] = useState<OrderRow | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [submittedDone, setSubmittedDone] = useState(false);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [plansRes, billingRes, toursRes, ordersRes] = await Promise.all([
      db.from('club_plan_configs').select('*').in('plan_code', ['free', 'pro']),
      db.from('platform_billing_settings').select('*').eq('id', 1).maybeSingle(),
      db
        .from('tournaments')
        .select('id, name, start_date')
        .eq('club_id', clubId)
        .is('deleted_at', null)
        .order('start_date', { ascending: false })
        .limit(20),
      db
        .from('platform_subscription_orders')
        .select('id, order_code, order_type, club_id, tournament_id, duration_days, amount_vnd, status, payment_proof_path, review_note, created_at')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    setPlanConfigs((plansRes.data ?? []) as ClubPlanConfigRow[]);
    if (billingRes.data) {
      setBilling(billingRes.data as BillingSettings);
    }
    const tourList = (toursRes.data ?? []) as ClubTournamentOption[];
    setTournaments(tourList);
    if (!selectedTournamentId && tourList[0]?.id) {
      setSelectedTournamentId(defaultTournamentId ?? tourList[0].id);
    }
    setRecentOrders((ordersRes.data ?? []) as OrderRow[]);
    setLoading(false);
  }, [clubId, db, defaultTournamentId, selectedTournamentId]);

  useEffect(() => {
    if (!open) return;
    setModeTab(defaultTab);
    setSelectedOrderType(defaultTab === 'pass' ? 'tournament_pass' : 'club_pro_6m');
    setActiveOrder(null);
    setSubmittedDone(false);
    setProofFile(null);
    setProofPreview(null);
    setErrorMsg(null);
    void loadContext();
  }, [open, defaultTab, loadContext]);

  useEffect(() => {
    return () => {
      if (proofPreview) URL.revokeObjectURL(proofPreview);
    };
  }, [proofPreview]);

  if (!open) return null;

  if (isAndroidApp) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
        onClick={onClose}
      >
        <div
          className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-3 text-center"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-sm font-extrabold text-[#0F3D2E]">
            Gói hiện tại của CLB
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
            Để tuân thủ chính sách Google Play, việc nâng cấp gói CLB Pro và Tournament Pass được quản lý trực tiếp trên trình duyệt web tại pickgo.live.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] text-xs font-bold text-white"
          >
            Đã hiểu
          </button>
        </div>
      </div>
    );
  }

  const freePlan = planConfigs.find((p) => p.plan_code === 'free');
  const proPlan = planConfigs.find((p) => p.plan_code === 'pro');
  const pricing: BillingSettings = billing ?? {
    bank_code: '',
    bank_name: '',
    account_number: '',
    account_holder: '',
    pro_monthly_price: 199000,
    pro_semiannual_price: 990000,
    pro_annual_price: 1790000,
    tournament_pass_price: 299000,
    support_zalo_url: null,
    support_note: null,
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCreateOrder = async () => {
    setErrorMsg(null);
    if (selectedOrderType === 'tournament_pass' && !selectedTournamentId) {
      setErrorMsg('Vui lòng chọn giải đấu cần mở lẻ tính năng Pro.');
      return;
    }
    setBusy(true);
    const { data, error } = await db.rpc('create_platform_upgrade_order', {
      p_club_id: clubId,
      p_order_type: selectedOrderType,
      p_tournament_id: selectedOrderType === 'tournament_pass' ? selectedTournamentId : null,
      p_note: requesterNote.trim() || null,
    });
    setBusy(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    const order = (data?.order ?? null) as OrderRow | null;
    if (order) {
      setActiveOrder(order);
      if (data?.billing_settings) {
        setBilling((prev) => ({
          ...pricing,
          ...(prev ?? {}),
          ...(data.billing_settings as Partial<BillingSettings>),
        }));
      }
      setRecentOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)].slice(0, 5));
    }
  };

  const handleFileChange = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn tệp hình ảnh (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg('Ảnh biên lai tối đa 6 MB.');
      return;
    }
    setErrorMsg(null);
    if (proofPreview) URL.revokeObjectURL(proofPreview);
    setProofFile(file);
    setProofPreview(URL.createObjectURL(file));
  };

  const handleSubmitProof = async () => {
    if (!activeOrder) return;
    setErrorMsg(null);
    if (!proofFile) {
      setErrorMsg('Vui lòng tải ảnh chụp biên lai chuyển khoản trước khi gửi duyệt.');
      return;
    }

    setBusy(true);
    const ext = proofFile.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp';
    const path = `platform-billing/${activeOrder.id}/proof-${Date.now()}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from('private-financials')
      .upload(path, proofFile, {
        upsert: false,
        contentType: proofFile.type || 'image/webp',
      });

    if (uploadErr) {
      setBusy(false);
      setErrorMsg(`Tải ảnh biên lai thất bại: ${uploadErr.message}`);
      return;
    }

    const { data, error: submitErr } = await db.rpc('submit_platform_order_proof', {
      p_order_id: activeOrder.id,
      p_payment_proof_path: path,
      p_note: requesterNote.trim() || null,
    });
    setBusy(false);

    if (submitErr) {
      setErrorMsg(`Gửi duyệt thất bại: ${submitErr.message}`);
      return;
    }

    const updated = (data ?? { ...activeOrder, status: 'pending_review', payment_proof_path: path }) as OrderRow;
    setActiveOrder(updated);
    setRecentOrders((prev) => [updated, ...prev.filter((o) => o.id !== updated.id)].slice(0, 5));
    setSubmittedDone(true);
    onOrderSubmitted?.();
  };

  const bankBin =
    (pricing.bank_code && /^\d{6}$/.test(pricing.bank_code) ? pricing.bank_code : null) ||
    inferBankBinFromName(pricing.bank_code) ||
    inferBankBinFromName(pricing.bank_name) ||
    '';

  const qrUrl =
    activeOrder && bankBin && pricing.account_number
      ? buildVietQrUrl({
          bankBin,
          accountNo: pricing.account_number,
          accountName: pricing.account_holder,
          amount: Number(activeOrder.amount_vnd),
          description: activeOrder.order_code,
        })
      : null;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Nâng cấp CLB Pro"
    >
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#C9A227]/30 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#C9A227] text-[#0F3D2E]">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold truncate">
                Nâng cấp CLB Pro &amp; Vé Giải
              </h2>
              {clubName && (
                <p className="text-xs text-emerald-100/85 truncate">{clubName}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F3D2E]" />
              <span>Đang tải bảng giá gói CLB Pro...</span>
            </div>
          ) : submittedDone && activeOrder ? (
            <div className="space-y-4 py-3 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                <Clock className="h-8 w-8" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-extrabold text-[#0F3D2E]">
                  ⏳ Đã gửi xác nhận — Chờ duyệt
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Đơn <strong className="font-extrabold text-[#0F172A] tabular-nums">{activeOrder.order_code}</strong> ({fmtVnd(activeOrder.amount_vnd)}) đã được gửi tới Super Admin PickGo. Thời gian duyệt thường trong <strong>5–15 phút</strong>.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {pricing.support_zalo_url && (
                  <a
                    href={pricing.support_zalo_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Nhắn Zalo hỗ trợ duyệt nhanh
                    <ExternalLink className="h-3.5 w-3.5 opacity-80" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Đóng cửa sổ
                </button>
              </div>
            </div>
          ) : activeOrder ? (
            /* Step 2: VietQR & Upload Proof */
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-slate-600">
                    {PLATFORM_ORDER_META[activeOrder.order_type].label}
                  </p>
                  <p className="text-base font-extrabold text-[#0F3D2E] tabular-nums">
                    {fmtVnd(activeOrder.amount_vnd)}
                  </p>
                </div>
                <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0F3D2E] border border-emerald-200 tabular-nums">
                  {activeOrder.order_code}
                </span>
              </div>

              {qrUrl ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-[#C9A227]/35 bg-[#FFFDF7] p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrUrl}
                    alt={`Mã VietQR ${activeOrder.order_code}`}
                    className="h-56 w-56 rounded-xl bg-white object-contain border border-slate-200"
                  />
                  <p className="text-[11px] font-semibold text-slate-600 text-center">
                    Quét bằng App Ngân hàng — tự động điền đúng số tiền &amp; nội dung
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  Admin PickGo chưa cập nhật số tài khoản VietQR tự động. Vui lòng chụp lại mã đơn{' '}
                  <strong>{activeOrder.order_code}</strong> và liên hệ Zalo hỗ trợ.
                </div>
              )}

              {/* Bank info + copy buttons */}
              {pricing.account_number && (
                <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Ngân hàng</span>
                    <span className="font-bold text-slate-900">
                      {pricing.bank_name || pricing.bank_code}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Số tài khoản</span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('stk', pricing.account_number)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white px-2.5 font-extrabold text-[#0F3D2E] border border-slate-200 tabular-nums"
                    >
                      <span>{pricing.account_number}</span>
                      {copiedKey === 'stk' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-slate-500" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Chủ tài khoản</span>
                    <span className="font-bold text-slate-900 uppercase">
                      {pricing.account_holder}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Nội dung CK</span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('memo', activeOrder.order_code)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0F3D2E] px-2.5 font-extrabold text-[#FDE68A] tabular-nums"
                    >
                      <span>{activeOrder.order_code}</span>
                      {copiedKey === 'memo' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Proof upload */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold text-slate-700">
                  Tải ảnh chụp biên lai chuyển khoản (bảo mật riêng tư)
                </label>
                <label className="flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#0F3D2E]/30 bg-emerald-50/40 px-4 py-3 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50">
                  <Upload className="h-4 w-4" />
                  <span>{proofFile ? proofFile.name : 'Chọn ảnh biên lai chuyển khoản'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  />
                </label>
                {proofPreview && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={proofPreview}
                    alt="Xem trước biên lai"
                    className="max-h-48 w-full rounded-xl border border-slate-200 object-contain bg-slate-50"
                  />
                )}
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                  {errorMsg}
                </p>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSubmitProof()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>✓ Tôi đã chuyển khoản</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setActiveOrder(null)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Chọn lại gói khác
                </button>
              </div>
            </div>
          ) : (
            /* Step 1: Comparison & Plan Picker */
            <div className="space-y-4">
              {/* Mode tabs */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setModeTab('pro');
                    setSelectedOrderType('club_pro_6m');
                  }}
                  className={cn(
                    'min-h-[44px] rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5',
                    modeTab === 'pro'
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white/60',
                  )}
                >
                  <Crown className="h-4 w-4 text-[#C9A227]" />
                  <span>Gói CLB Pro</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModeTab('pass');
                    setSelectedOrderType('tournament_pass');
                  }}
                  className={cn(
                    'min-h-[44px] rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5',
                    modeTab === 'pass'
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white/60',
                  )}
                >
                  <Ticket className="h-4 w-4 text-[#C9A227]" />
                  <span>Mở lẻ 1 Giải</span>
                </button>
              </div>

              {modeTab === 'pro' ? (
                <>
                  {/* Compact 2-column Free vs Pro comparison */}
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <div className="grid grid-cols-12 bg-slate-50 px-3 py-2 text-[11px] font-extrabold text-slate-600 border-b border-slate-200">
                      <span className="col-span-6">Tính năng nổi bật</span>
                      <span className="col-span-3 text-center">Free</span>
                      <span className="col-span-3 text-center text-[#0F3D2E]">💎 Pro</span>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {CLUB_FEATURE_CATALOG.slice(0, 6).map((f) => {
                        const freeOn = freePlan?.features?.[f.key] === true;
                        const proOn = proPlan ? proPlan.features?.[f.key] === true : true;
                        return (
                          <div key={f.key} className="grid grid-cols-12 items-center px-3 py-2">
                            <span className="col-span-6 pr-2 text-[11px] font-semibold text-slate-700 leading-snug">
                              {f.label}
                            </span>
                            <span className="col-span-3 flex justify-center">
                              {freeOn ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <Lock className="h-3.5 w-3.5 text-slate-300" />
                              )}
                            </span>
                            <span className="col-span-3 flex justify-center">
                              {proOn ? (
                                <CheckCircle2 className="h-4 w-4 text-[#0F3D2E]" />
                              ) : (
                                <Lock className="h-3.5 w-3.5 text-slate-300" />
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Billing cycle cards */}
                  <div className="space-y-2">
                    {(['club_pro_1m', 'club_pro_6m', 'club_pro_12m'] as const).map((code) => {
                      const meta = PLATFORM_ORDER_META[code];
                      const amount = getOrderAmountVnd(code, pricing);
                      const active = selectedOrderType === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setSelectedOrderType(code)}
                          className={cn(
                            'flex min-h-[56px] w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition',
                            active
                              ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-2 ring-[#0F3D2E]/15'
                              : 'border-slate-200 bg-white hover:bg-slate-50',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-extrabold text-[#0F172A]">
                                {meta.label}
                              </span>
                              {meta.badge && (
                                <span className="rounded-full bg-[#C9A227]/20 px-2 py-0.5 text-[10px] font-extrabold text-[#8A6D0B]">
                                  {meta.badge}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              +{meta.durationDays} ngày (tự cộng dồn nếu còn hạn)
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                              {fmtVnd(amount)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="space-y-3 rounded-2xl border border-[#C9A227]/40 bg-[#FFFDF7] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-[#0F3D2E]">
                        🎟️ Vé Mở Lẻ 1 Giải (Tournament Pass)
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Mở khóa không giới hạn sân &amp; đầy đủ thể lệ Pro cho đúng 1 giải đấu của CLB.
                      </p>
                    </div>
                    <span className="text-sm font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                      {fmtVnd(getOrderAmountVnd('tournament_pass', pricing))}
                    </span>
                  </div>

                  {tournaments.length === 0 ? (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      CLB chưa có giải đấu nào. Hãy tạo giải nháp trước rồi quay lại mua Vé Mở Lẻ.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-700">
                        Chọn giải đấu áp dụng
                      </label>
                      <select
                        value={selectedTournamentId}
                        onChange={(e) => setSelectedTournamentId(e.target.value)}
                        className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold text-slate-900"
                      >
                        {tournaments.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-600">
                  Ghi chú cho Admin (tuỳ chọn)
                </label>
                <input
                  type="text"
                  value={requesterNote}
                  onChange={(e) => setRequesterNote(e.target.value)}
                  placeholder="VD: Đã hẹn qua Zalo với Admin..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                  {errorMsg}
                </p>
              )}

              <button
                type="button"
                disabled={busy || (modeTab === 'pass' && tournaments.length === 0)}
                onClick={() => void handleCreateOrder()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Tạo mã VietQR thanh toán</span>
              </button>

              {recentOrders.length > 0 && (
                <div className="space-y-2 border-t border-slate-100 pt-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                    Đơn gần đây của CLB
                  </p>
                  <div className="space-y-1.5">
                    {recentOrders.map((o) => {
                      const st = ORDER_STATUS_LABEL[o.status] ?? ORDER_STATUS_LABEL.pending_payment;
                      return (
                        <div
                          key={o.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate tabular-nums">
                              {o.order_code} • {fmtVnd(o.amount_vnd)}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">
                              {PLATFORM_ORDER_META[o.order_type]?.shortLabel ?? o.order_type}
                              {o.review_note ? ` • ${o.review_note}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-bold', st.cls)}>
                              {st.label}
                            </span>
                            {(o.status === 'pending_payment' || o.status === 'rejected') && (
                              <button
                                type="button"
                                onClick={() => setActiveOrder(o)}
                                className="min-h-[32px] rounded-lg bg-[#0F3D2E] px-2 text-[10px] font-bold text-white"
                              >
                                Thanh toán
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
