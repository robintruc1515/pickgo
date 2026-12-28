'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatVnd, type ClubCourtRow, type SocialSessionEntryRow } from './venue-types';
import { cn } from '@/lib/utils';

export type RentalCollateralType =
  | 'none'
  | 'cash_deposit'
  | 'id_card_held'
  | 'driver_license_held'
  | 'vehicle_key_held'
  | 'regular_member';

export const COLLATERAL_LABELS: Record<RentalCollateralType, string> = {
  none: 'Không giữ vật đảm bảo',
  cash_deposit: '💵 Đặt cọc tiền mặt',
  id_card_held: '🪪 Giữ CCCD tại quầy',
  driver_license_held: '🪪 Giữ GPLX tại quầy',
  vehicle_key_held: '🔑 Giữ chìa khóa xe',
  regular_member: '⭐ Khách quen / Thành viên',
};

const CATEGORY_LABELS: Record<string, string> = {
  paddle: 'Vợt Pickleball',
  ball_machine: 'Máy bắn bóng',
  net_accessory: 'Phụ kiện / Lưới',
  other: 'Thiết bị khác',
};

const ASSET_STATUS_META: Record<string, { label: string; cls: string }> = {
  available: { label: 'Sẵn sàng', cls: 'bg-[#ECFDF5] text-[#0F3D2E] border-emerald-200' },
  rented: { label: 'Đang cho thuê', cls: 'bg-amber-50 text-amber-900 border-amber-300' },
  maintenance: { label: 'Bảo trì', cls: 'bg-rose-50 text-[#C81E3A] border-rose-200' },
  lost: { label: 'Đã mất', cls: 'bg-slate-200 text-slate-700 border-slate-300' },
  retired: { label: 'Ngừng dùng', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

interface RentalAssetRow {
  id: string;
  asset_code: string;
  name: string;
  category: 'paddle' | 'ball_machine' | 'net_accessory' | 'other';
  pricing_mode: 'per_session' | 'per_hour';
  rental_fee_vnd: number;
  default_deposit_vnd: number;
  replacement_value_vnd: number;
  status: 'available' | 'rented' | 'maintenance' | 'lost' | 'retired';
  condition_note: string | null;
  is_active: boolean;
}

interface ActiveRentalRow {
  id: string;
  asset_id: string;
  asset_code: string;
  asset_name: string;
  category: string;
  entry_id: string | null;
  session_id: string | null;
  court_id: string | null;
  court_name: string | null;
  renter_name: string;
  collateral_type: RentalCollateralType;
  deposit_amount_vnd: number;
  pricing_mode: 'per_session' | 'per_hour';
  unit_price_vnd: number;
  rented_at: string;
  issue_note: string | null;
  estimated_fee_vnd: number;
  is_overdue_3h: boolean;
}

interface RecentRentalRow {
  id: string;
  asset_code: string;
  asset_name: string;
  renter_name: string;
  collateral_type: RentalCollateralType;
  status: 'returned' | 'damaged' | 'lost';
  rented_at: string;
  returned_at: string | null;
  rental_fee_total_vnd: number;
  damage_fee_vnd: number;
  payment_status: string;
  payment_method: string;
  return_note: string | null;
}

interface RentalsOverviewPayload {
  is_read_only: boolean;
  summary: {
    active_count: number;
    available_count: number;
    overdue_3h_count: number;
    active_cash_deposits_held_vnd: number;
  };
  assets: RentalAssetRow[];
  active_rentals: ActiveRentalRow[];
  recent_rentals: RecentRentalRow[];
}

function formatElapsedVi(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return 'Vừa giao';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} phút trước`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h${rem > 0 ? `${rem}p` : ''} trước`;
}

interface VenueAssetRentalsTabProps {
  clubId: string;
  courts: ClubCourtRow[];
  sessionEntries?: SocialSessionEntryRow[];
  activeSessionId?: string | null;
  canManageAssets: boolean;
  canCollectPayments: boolean;
  hasVenueFeature: boolean;
  onRentalsChanged?: () => void;
}

export function VenueAssetRentalsTab({
  clubId,
  courts,
  sessionEntries = [],
  activeSessionId = null,
  canManageAssets,
  canCollectPayments,
  hasVenueFeature,
  onRentalsChanged,
}: VenueAssetRentalsTabProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<RentalsOverviewPayload | null>(null);
  const [viewMode, setViewMode] = useState<'active' | 'assets' | 'history'>('active');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Batch create modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchPrefix, setBatchPrefix] = useState('VOT');
  const [batchCount, setBatchCount] = useState('10');
  const [batchCategory, setBatchCategory] = useState<'paddle' | 'ball_machine' | 'net_accessory' | 'other'>('paddle');
  const [batchPricing, setBatchPricing] = useState<'per_session' | 'per_hour'>('per_session');
  const [batchFee, setBatchFee] = useState('30000');
  const [batchBusy, setBatchBusy] = useState(false);

  // Issue rental modal
  const [issueOpen, setIssueOpen] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string>('');
  const [renterName, setRenterName] = useState('');
  const [selectedCourtId, setSelectedCourtId] = useState('');
  const [collateralType, setCollateralType] = useState<RentalCollateralType>('id_card_held');
  const [depositAmount, setDepositAmount] = useState('');
  const [issueNote, setIssueNote] = useState('');
  const [issueBusy, setIssueBusy] = useState(false);

  // Return & settle modal
  const [returnTarget, setReturnTarget] = useState<ActiveRentalRow | null>(null);
  const [returnStatus, setReturnStatus] = useState<'returned' | 'damaged' | 'lost'>('returned');
  const [damageFee, setDamageFee] = useState('0');
  const [refundDeposit, setRefundDeposit] = useState(true);
  const [collectPayment, setCollectPayment] = useState(true);
  const [payMethod, setPayMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [payNote, setPayNote] = useState('');
  const [returnNote, setReturnNote] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);

  const loadRentals = useCallback(async () => {
    setLoading(true);
    const { data: res, error } = await db.rpc('list_club_venue_rentals', {
      p_club_id: clubId,
    });
    setLoading(false);
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    setData(res as RentalsOverviewPayload);
  }, [clubId, db]);

  useEffect(() => {
    void loadRentals();
  }, [loadRentals]);

  const isReadOnly = !hasVenueFeature || Boolean(data?.is_read_only);
  const availableAssets = useMemo(
    () => (data?.assets ?? []).filter((a) => a.is_active && a.status === 'available'),
    [data?.assets],
  );

  const handleBatchCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (batchBusy || isReadOnly) return;
    const count = Math.min(50, Math.max(1, Number(batchCount) || 1));
    setBatchBusy(true);
    setNotice(null);
    const { data: res, error } = await db.rpc('upsert_venue_rental_asset', {
      p_club_id: clubId,
      p_batch_prefix: batchPrefix.trim().toUpperCase() || 'VOT',
      p_batch_count: count,
      p_category: batchCategory,
      p_pricing_mode: batchPricing,
      p_rental_fee_vnd: Math.max(0, Number(batchFee.replace(/\D/g, '')) || 0),
    });
    setBatchBusy(false);
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã tạo nhanh ${res?.created_count ?? count} tài sản cho thuê!`,
    });
    setBatchOpen(false);
    await loadRentals();
  };

  const handleIssueRental = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issueBusy || isReadOnly) return;
    if (selectedAssetIds.length === 0) {
      setNotice({ type: 'err', text: 'Vui lòng chọn ít nhất 1 vợt/thiết bị.' });
      return;
    }
    if (!renterName.trim()) {
      setNotice({ type: 'err', text: 'Vui lòng nhập tên khách thuê.' });
      return;
    }
    setIssueBusy(true);
    setNotice(null);
    const { data: res, error } = await db.rpc('issue_venue_asset_rental', {
      p_club_id: clubId,
      p_asset_ids: selectedAssetIds,
      p_renter_name: renterName.trim(),
      p_collateral_type: collateralType,
      p_deposit_amount_vnd:
        collateralType === 'cash_deposit'
          ? Math.max(0, Number(depositAmount.replace(/\D/g, '')) || 0)
          : 0,
      p_entry_id: selectedEntryId || null,
      p_session_id: activeSessionId || null,
      p_court_id: selectedCourtId || null,
      p_note: issueNote.trim() || null,
    });
    setIssueBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: error.message.includes('ASSET_NOT_AVAILABLE')
          ? 'Thiết bị này đang được khách khác thuê rồi!'
          : error.message,
      });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã giao ${res?.issued_count ?? selectedAssetIds.length} thiết bị cho ${renterName.trim()}!`,
    });
    setIssueOpen(false);
    setSelectedAssetIds([]);
    setSelectedEntryId('');
    setRenterName('');
    setDepositAmount('');
    setIssueNote('');
    await loadRentals();
    onRentalsChanged?.();
  };

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget || returnBusy || isReadOnly) return;
    setReturnBusy(true);
    setNotice(null);
    const { data: res, error } = await db.rpc('return_and_settle_venue_asset_rental', {
      p_rental_id: returnTarget.id,
      p_return_status: returnStatus,
      p_damage_fee_vnd: Math.max(0, Number(damageFee.replace(/\D/g, '')) || 0),
      p_collect_payment: canCollectPayments && collectPayment,
      p_payment_method: payMethod,
      p_payment_note: payNote.trim() || null,
      p_refund_deposit: refundDeposit,
      p_return_note: returnNote.trim() || null,
    });
    setReturnBusy(false);
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã nhận lại ${returnTarget.asset_code} — Tổng phí: ${formatVnd(Number(res?.total_due_vnd ?? 0))}.`,
    });
    setReturnTarget(null);
    await loadRentals();
    onRentalsChanged?.();
  };

  const openReturn = (r: ActiveRentalRow) => {
    setReturnTarget(r);
    setReturnStatus('returned');
    setDamageFee('0');
    setRefundDeposit(r.deposit_amount_vnd > 0);
    setCollectPayment(canCollectPayments);
    setPayMethod('cash');
    setPayNote('');
    setReturnNote('');
  };

  const toggleSelectAsset = (id: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const duePreview = returnTarget
    ? returnTarget.estimated_fee_vnd + Math.max(0, Number(damageFee.replace(/\D/g, '')) || 0)
    : 0;

  return (
    <div className="space-y-3" data-testid="venue-asset-rentals-tab">
      {isReadOnly && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950">
          Chế độ chỉ xem: Gói CLB Pro đã hết hạn — gia hạn để tiếp tục giao/nhận đồ cho thuê.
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

      {/* Privacy Notice */}
      <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/70 px-3 py-2 text-[11px] font-semibold text-[#0F3D2E] flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#165B43]" />
        <span>Chỉ đánh dấu loại giấy tờ đang giữ — không chụp ảnh CCCD khách.</span>
      </div>

      {/* KPI Tiles */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 space-y-0.5">
          <p className="text-[10.5px] font-bold text-amber-900">Đang cho thuê</p>
          <p className="text-lg font-black text-amber-950 tabular-nums">
            {data?.summary.active_count ?? 0}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3 space-y-0.5">
          <p className="text-[10.5px] font-bold text-[#0F3D2E]">Sẵn sàng</p>
          <p className="text-lg font-black text-[#0F3D2E] tabular-nums">
            {data?.summary.available_count ?? 0}
          </p>
        </div>
        <div
          className={cn(
            'rounded-2xl border p-3 space-y-0.5',
            (data?.summary.overdue_3h_count ?? 0) > 0
              ? 'border-rose-300 bg-rose-50'
              : 'border-slate-200 bg-white',
          )}
        >
          <p className="text-[10.5px] font-bold text-[#C81E3A]">Quá 3h chưa trả</p>
          <p className="text-lg font-black text-[#C81E3A] tabular-nums">
            {data?.summary.overdue_3h_count ?? 0}
          </p>
        </div>
      </div>

      {(data?.summary.active_cash_deposits_held_vnd ?? 0) > 0 && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-950 tabular-nums">
          💵 Tiền cọc đang tạm giữ tại quầy: {formatVnd(data?.summary.active_cash_deposits_held_vnd ?? 0)}
        </div>
      )}

      {/* Action Buttons */}
      {!isReadOnly && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={availableAssets.length === 0}
            data-testid="open-issue-rental-btn"
            onClick={() => setIssueOpen(true)}
            className="min-h-[46px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-[#C9A227]" />
            <span>+ Giao đồ thuê</span>
          </button>
          {canManageAssets && (
            <button
              type="button"
              data-testid="open-batch-assets-btn"
              onClick={() => setBatchOpen(true)}
              className="min-h-[46px] rounded-2xl border border-[#C9A227] bg-[#FFFBEB] text-amber-950 text-xs font-black inline-flex items-center justify-center gap-1.5"
            >
              <Zap className="h-4 w-4 text-[#C9A227]" />
              <span>+ Tạo nhanh vợt thuê</span>
            </button>
          )}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { key: 'active', label: `Đang thuê (${data?.active_rentals.length ?? 0})` },
              { key: 'assets', label: `Danh mục (${data?.assets.length ?? 0})` },
              { key: 'history', label: 'Lịch sử' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setViewMode(tab.key)}
              className={cn(
                'min-h-[38px] rounded-full border px-3 text-xs font-bold whitespace-nowrap shrink-0',
                viewMode === tab.key
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadRentals()}
          className="min-h-[38px] min-w-[38px] rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-600 shrink-0"
          aria-label="Làm mới danh sách thuê"
        >
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </button>
      </div>

      {/* Content */}
      {loading && !data ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tải danh sách cho thuê...
        </div>
      ) : viewMode === 'active' ? (
        (data?.active_rentals.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
            Hiện chưa có vợt / thiết bị nào đang cho thuê.
          </div>
        ) : (
          <div className="space-y-2.5">
            {data?.active_rentals.map((r) => (
              <article
                key={r.id}
                data-testid={`active-rental-card-${r.asset_code}`}
                className={cn(
                  'rounded-2xl border bg-white p-3.5 space-y-2.5 shadow-xs',
                  r.is_overdue_3h ? 'border-rose-300 bg-rose-50/30' : 'border-slate-200',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="rounded-lg bg-[#0F3D2E] px-2 py-0.5 text-xs font-black text-[#FDE68A] tabular-nums">
                        {r.asset_code}
                      </span>
                      <span className="text-sm font-extrabold text-[#0F172A] truncate">
                        {r.renter_name}
                      </span>
                      {r.is_overdue_3h && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-[#C81E3A]">
                          <AlertTriangle className="h-3 w-3" />
                          Quá 3h
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{r.court_name ? `📍 ${r.court_name}` : r.asset_name}</span>
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        <Clock className="h-3 w-3" />
                        {formatElapsedVi(r.rented_at)}
                      </span>
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-sm font-black text-[#0F3D2E]">
                      {formatVnd(r.estimated_fee_vnd)}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {r.pricing_mode === 'per_hour' ? 'Tính giờ (30p)' : 'Trọn buổi'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                    {COLLATERAL_LABELS[r.collateral_type]}
                    {r.collateral_type === 'cash_deposit' && r.deposit_amount_vnd > 0
                      ? ` (${formatVnd(r.deposit_amount_vnd)})`
                      : ''}
                  </span>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => openReturn(r)}
                      className="min-h-[42px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3.5 text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#C9A227]" />
                      <span>↩ Nhận lại &amp; Tính tiền</span>
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )
      ) : viewMode === 'assets' ? (
        (data?.assets.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2 text-xs text-slate-500">
            <p>Chưa có vợt hoặc thiết bị cho thuê nào.</p>
            {canManageAssets && !isReadOnly && (
              <p className="font-bold text-[#0F3D2E]">
                Nhấn <strong>+ Tạo nhanh vợt thuê</strong> để khởi tạo hàng loạt VOT-01 → VOT-10.
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data?.assets.map((a) => {
              const meta = ASSET_STATUS_META[a.status] ?? ASSET_STATUS_META.available;
              return (
                <div
                  key={a.id}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black text-xs text-[#0F3D2E] tabular-nums">
                        {a.asset_code}
                      </span>
                      <span className="text-xs font-bold text-slate-800 truncate">{a.name}</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 tabular-nums mt-0.5">
                      {CATEGORY_LABELS[a.category]} • {formatVnd(a.rental_fee_vnd)}/
                      {a.pricing_mode === 'per_hour' ? 'giờ' : 'buổi'}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold shrink-0',
                      meta.cls,
                    )}
                  >
                    {meta.label}
                  </span>
                </div>
              );
            })}
          </div>
        )
      ) : (data?.recent_rentals.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
          Chưa có lịch sử trả đồ nào.
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
          {data?.recent_rentals.map((r) => (
            <div key={r.id} className="p-3 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-bold text-slate-900 truncate">
                  {r.asset_code} • {r.renter_name}
                </p>
                <p className="text-[10.5px] text-slate-500">
                  {r.status === 'returned'
                    ? '✓ Đã trả bình thường'
                    : r.status === 'damaged'
                      ? '⚠️ Hư hỏng'
                      : '✕ Đã mất'}
                  {r.payment_status === 'paid'
                    ? ` • Đã thu (${r.payment_method === 'cash' ? 'Tiền mặt' : 'CK'})`
                    : ' • Chưa thu'}
                </p>
              </div>
              <span className="font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                {formatVnd(r.rental_fee_total_vnd + r.damage_fee_vnd)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Batch Create Modal */}
      {batchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => setBatchOpen(false)}
        >
          <form
            onSubmit={handleBatchCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                Tạo nhanh thiết bị cho thuê
              </h4>
              <button
                type="button"
                onClick={() => setBatchOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Tiền tố mã</span>
                <input
                  type="text"
                  value={batchPrefix}
                  onChange={(e) => setBatchPrefix(e.target.value.toUpperCase())}
                  placeholder="VOT"
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-extrabold uppercase"
                />
              </label>
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Số lượng</span>
                <input
                  type="number"
                  min="1"
                  max="50"
                  inputMode="numeric"
                  value={batchCount}
                  onChange={(e) => setBatchCount(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-extrabold tabular-nums"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Loại thiết bị</span>
                <select
                  value={batchCategory}
                  onChange={(e) =>
                    setBatchCategory(e.target.value as 'paddle' | 'ball_machine' | 'net_accessory' | 'other')
                  }
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-2.5 text-base"
                >
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Cách tính phí</span>
                <select
                  value={batchPricing}
                  onChange={(e) => setBatchPricing(e.target.value as 'per_session' | 'per_hour')}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-2.5 text-base"
                >
                  <option value="per_session">Trọn buổi</option>
                  <option value="per_hour">Theo giờ (bước 30p)</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Đơn giá thuê (đ)</span>
              <input
                type="text"
                inputMode="numeric"
                value={batchFee}
                onChange={(e) => setBatchFee(e.target.value.replace(/\D/g, ''))}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-extrabold tabular-nums"
              />
            </label>
            <button
              type="submit"
              disabled={batchBusy}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {batchBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Tạo {batchCount} mã {batchPrefix}-01..</span>
            </button>
          </form>
        </div>
      )}

      {/* Issue Rental Modal */}
      {issueOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => setIssueOpen(false)}
        >
          <form
            onSubmit={handleIssueRental}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">+ Giao đồ cho thuê</h4>
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-700">
                Chọn thiết bị sẵn sàng ({selectedAssetIds.length} đã chọn)
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {availableAssets.map((a) => {
                  const picked = selectedAssetIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggleSelectAsset(a.id)}
                      className={cn(
                        'min-h-[40px] rounded-xl border px-3 text-xs font-extrabold tabular-nums',
                        picked
                          ? 'bg-[#0F3D2E] text-[#FDE68A] border-[#0F3D2E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200',
                      )}
                    >
                      {a.asset_code} ({formatVnd(a.rental_fee_vnd)})
                    </button>
                  );
                })}
              </div>
            </div>

            {sessionEntries.length > 0 && (
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                <span>Gắn vào khách Xé vé (để cảnh báo quên trả vợt khi thu tiền)</span>
                <select
                  value={selectedEntryId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedEntryId(id);
                    const found = sessionEntries.find((en) => en.id === id);
                    if (found) setRenterName(found.display_name);
                  }}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-2.5 text-base"
                >
                  <option value="">-- Khách lẻ ngoài ca --</option>
                  {sessionEntries
                    .filter((e) => e.checkin_status !== 'cancelled')
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.display_name}
                      </option>
                    ))}
                </select>
              </label>
            )}

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Tên khách thuê *</span>
              <input
                type="text"
                required
                value={renterName}
                onChange={(e) => setRenterName(e.target.value)}
                placeholder="VD: Anh Tuấn"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Sân đang chơi (tùy chọn)</span>
              <select
                value={selectedCourtId}
                onChange={(e) => setSelectedCourtId(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-2.5 text-base"
              >
                <option value="">-- Chưa chọn sân --</option>
                {courts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <p className="text-xs font-bold text-slate-700">
                Vật đảm bảo <span className="font-normal text-slate-500">(không chụp CCCD)</span>
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(COLLATERAL_LABELS) as RentalCollateralType[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCollateralType(key)}
                    className={cn(
                      'min-h-[42px] rounded-xl border px-2.5 text-[11px] font-bold text-left',
                      collateralType === key
                        ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                        : 'bg-white border-slate-200 text-slate-700',
                    )}
                  >
                    {COLLATERAL_LABELS[key]}
                  </button>
                ))}
              </div>
            </div>

            {collateralType === 'cash_deposit' && (
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                <span>Số tiền đặt cọc (đ)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value.replace(/\D/g, ''))}
                  placeholder="VD: 100000"
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-extrabold tabular-nums"
                />
              </label>
            )}

            <input
              type="text"
              value={issueNote}
              onChange={(e) => setIssueNote(e.target.value)}
              placeholder="Ghi chú tình trạng vợt lúc giao..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-base"
            />

            <button
              type="submit"
              disabled={issueBusy}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {issueBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Xác nhận giao đồ</span>
            </button>
          </form>
        </div>
      )}

      {/* Return & Settle Modal */}
      {returnTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => setReturnTarget(null)}
        >
          <form
            onSubmit={handleConfirmReturn}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-base font-extrabold text-[#0F3D2E]">
                  Nhận lại {returnTarget.asset_code} — {returnTarget.renter_name}
                </h4>
                <p className="text-xs text-slate-500">
                  {COLLATERAL_LABELS[returnTarget.collateral_type]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { key: 'returned', label: '✓ Bình thường' },
                  { key: 'damaged', label: '⚠️ Hư hỏng' },
                  { key: 'lost', label: '✕ Bị mất' },
                ] as const
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setReturnStatus(s.key)}
                  className={cn(
                    'min-h-[42px] rounded-xl border text-xs font-bold',
                    returnStatus === s.key
                      ? s.key === 'returned'
                        ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                        : 'bg-rose-50 border-[#C81E3A] text-[#C81E3A]'
                      : 'bg-white border-slate-200 text-slate-600',
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {returnStatus !== 'returned' && (
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                <span>Phí bồi thường hư hỏng / mất (đ)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={damageFee}
                  onChange={(e) => setDamageFee(e.target.value.replace(/\D/g, ''))}
                  className="w-full min-h-[46px] rounded-xl border border-rose-300 px-3 text-base font-extrabold tabular-nums"
                />
              </label>
            )}

            <div className="rounded-xl bg-[#0F3D2E] px-4 py-3 text-white flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-100">Tổng phí thuê</span>
              <span className="text-lg font-black text-[#FDE68A] tabular-nums">
                {formatVnd(duePreview)}
              </span>
            </div>

            {returnTarget.deposit_amount_vnd > 0 && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={refundDeposit}
                  onChange={(e) => setRefundDeposit(e.target.checked)}
                  className="h-4 w-4 accent-[#0F3D2E]"
                />
                <span>Đã hoàn lại tiền cọc {formatVnd(returnTarget.deposit_amount_vnd)}</span>
              </label>
            )}

            {canCollectPayments && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="flex items-center gap-2 text-xs font-bold text-[#0F3D2E]">
                  <input
                    type="checkbox"
                    checked={collectPayment}
                    onChange={(e) => setCollectPayment(e.target.checked)}
                    className="h-4 w-4 accent-[#0F3D2E]"
                  />
                  <span>Thu tiền ngay vào ca trực</span>
                </label>
                {collectPayment && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayMethod('cash')}
                      className={cn(
                        'min-h-[42px] rounded-xl border text-xs font-extrabold',
                        payMethod === 'cash'
                          ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                          : 'bg-white border-slate-200 text-slate-600',
                      )}
                    >
                      💵 Tiền mặt
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('bank_transfer')}
                      className={cn(
                        'min-h-[42px] rounded-xl border text-xs font-extrabold',
                        payMethod === 'bank_transfer'
                          ? 'bg-sky-50 border-sky-700 text-sky-950'
                          : 'bg-white border-slate-200 text-slate-600',
                      )}
                    >
                      🏦 Chuyển khoản
                    </button>
                  </div>
                )}
              </div>
            )}

            <input
              type="text"
              value={returnNote}
              onChange={(e) => setReturnNote(e.target.value)}
              placeholder="Ghi chú khi nhận lại (tùy chọn)"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-base"
            />

            <button
              type="submit"
              disabled={returnBusy}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {returnBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />
              )}
              <span>Xác nhận đã nhận lại đồ</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
