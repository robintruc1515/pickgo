'use client';

import { useMemo, useState } from 'react';
import { CupSoda, Loader2, MapPin, Minus, Plus, Sparkles, X } from 'lucide-react';
import {
  buildWaterMatchOrderSummaryNote,
  CANTEEN_CATEGORY_LABELS_VI,
  evaluateWaterMatchDrinkProgress,
  matchSuggestedCanteenItem,
  type CanteenCategory,
  type CanteenItemLite,
  type DeliveryCourtLite,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { WaterMatchView } from '@/lib/water/types';
import { buildVietQrUrl, formatVnd, type PaymentChannelInfo } from '@/components/venue/venue-types';
import { cn } from '@/lib/utils';

const QUICK_NOTE_CHIPS = ['🧊 Ướp lạnh', 'Ít đá', '🥤 Thêm ly đá', 'Phân sẵn ly'];

export interface WaterMatchDrinkOrderSheetProps {
  open: boolean;
  match: WaterMatchView | null;
  clubId: string;
  clubName: string;
  menuItems: CanteenItemLite[];
  courts: DeliveryCourtLite[];
  paymentChannel: PaymentChannelInfo | null;
  hasActiveSocialSession: boolean;
  onClose: () => void;
  onOrdered: (result: {
    orderId: string;
    waterMatchId: string;
    totalAmountVnd: number;
    deliveryLocationLabel: string;
    paymentMode: 'add_to_tab' | 'transfer_now' | 'cash_on_delivery';
  }) => void;
}

function normalizeLabel(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function WaterMatchDrinkOrderSheet({
  open,
  match,
  clubId,
  clubName,
  menuItems,
  courts,
  paymentChannel,
  hasActiveSocialSession,
  onClose,
  onOrdered,
}: WaterMatchDrinkOrderSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const winners = useMemo(() => {
    if (!match) return [];
    const winRole = match.winner_side === 'a' ? 'team_a' : 'team_b';
    return match.participants.filter((p) => p.role === winRole);
  }, [match]);

  const losers = useMemo(() => {
    if (!match) return [];
    const loseRole = match.winner_side === 'a' ? 'team_b' : 'team_a';
    return match.participants.filter((p) => p.role === loseRole);
  }, [match]);

  const referee = useMemo(() => {
    if (!match) return null;
    const includeRef = Array.isArray(match.drink_rule?.loser_pays_for)
      ? match.drink_rule.loser_pays_for.includes('referee')
      : false;
    if (!includeRef) return null;
    return match.participants.find((p) => p.role === 'referee') ?? null;
  }, [match]);

  const expectedCount = useMemo(
    () =>
      Math.max(
        1,
        Number(match?.drink_rule?.drink_count ?? winners.length + (referee ? 1 : 0)) || 1,
      ),
    [match, winners.length, referee],
  );

  const suggestedItem = useMemo(
    () => matchSuggestedCanteenItem(match?.drink_rule?.item_label, menuItems),
    [match?.drink_rule?.item_label, menuItems],
  );

  const preMatchedCourtId = useMemo(() => {
    if (!match?.court_label) return courts[0]?.id ?? null;
    const target = normalizeLabel(match.court_label);
    const exact = courts.find((c) => normalizeLabel(c.name) === target);
    if (exact) return exact.id;
    const partial = courts.find((c) => {
      const cnNorm = normalizeLabel(c.name);
      return cnNorm.includes(target) || target.includes(cnNorm);
    });
    return partial?.id ?? null;
  }, [match?.court_label, courts]);

  const [selectedCourtId, setSelectedCourtId] = useState<string | null>(preMatchedCourtId);
  const [categoryFilter, setCategoryFilter] = useState<'all' | CanteenCategory>('all');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [customNote, setCustomNote] = useState('');
  const [paymentMode, setPaymentMode] = useState<'add_to_tab' | 'transfer_now' | 'cash_on_delivery'>(
    hasActiveSocialSession ? 'add_to_tab' : 'transfer_now',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !match) return null;

  const selectedLocationLabel =
    (selectedCourtId ? courts.find((c) => c.id === selectedCourtId)?.name : null) ??
    (match.court_label?.trim() || 'Khu chờ / Quầy');

  const availableItems = menuItems.filter(
    (item) => item.is_available && (categoryFilter === 'all' || item.category === categoryFilter),
  );

  let selectedTotalQty = 0;
  let totalAmountVnd = 0;
  const orderItemsPayload: Array<{ item_id: string; quantity: number }> = [];
  for (const item of menuItems) {
    const qty = quantities[item.id] ?? 0;
    if (qty > 0) {
      selectedTotalQty += qty;
      totalAmountVnd += qty * Number(item.price_vnd ?? 0);
      orderItemsPayload.push({ item_id: item.id, quantity: qty });
    }
  }

  const progress = evaluateWaterMatchDrinkProgress(selectedTotalQty, expectedCount);

  const adjustQty = (itemId: string, delta: number) => {
    setQuantities((prev) => ({
      ...prev,
      [itemId]: Math.max(0, Math.min(20, (prev[itemId] ?? 0) + delta)),
    }));
  };

  const applyQuickSuggestion = () => {
    if (!suggestedItem) return;
    setQuantities({ [suggestedItem.id]: Math.min(20, expectedCount) });
    setError(null);
  };

  const toggleNoteChip = (chip: string) => {
    setCustomNote((prev) => {
      const trimmed = prev.trim();
      if (trimmed.includes(chip)) return trimmed;
      return trimmed ? `${trimmed}, ${chip}` : chip;
    });
  };

  const qrMemo = `Keo Nuoc ${match.court_label || clubName}`.slice(0, 50);
  const qrUrl =
    paymentMode === 'transfer_now' && totalAmountVnd > 0
      ? buildVietQrUrl(paymentChannel, totalAmountVnd, qrMemo)
      : null;

  const handleSubmit = async () => {
    if (orderItemsPayload.length === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const builtNote = buildWaterMatchOrderSummaryNote(
        winners.map((p) => p.display_name),
        referee?.display_name ?? null,
        losers.map((p) => p.display_name),
        customNote.trim() || null,
      );

      const { data, error: rpcErr } = await db.rpc('create_water_match_drink_order', {
        p_water_match_id: match.id,
        p_items: orderItemsPayload,
        p_court_id: selectedCourtId,
        p_delivery_location_label: selectedLocationLabel,
        p_note: builtNote,
        p_payment_mode: paymentMode,
      });

      if (rpcErr) {
        const msg = String(rpcErr.message || '');
        if (msg.includes('WATER_MATCH_ORDER_ALREADY_EXISTS')) {
          setError('Trận Kèo Nước này đã có đơn nước đang xử lý tại quầy.');
        } else if (msg.includes('ITEM_UNAVAILABLE')) {
          setError('Có món vừa tạm hết hàng, vui lòng chọn món khác.');
        } else if (msg.includes('CLUB_CANTEEN_NOT_ENABLED')) {
          setError('CLB hiện chưa bật chế độ quầy nước Chủ sân.');
        } else if (msg.includes('WATER_MATCH_NOT_ELIGIBLE')) {
          setError('Trận Kèo Nước này đã được chốt sổ hoặc chưa kết thúc.');
        } else {
          setError(msg || 'Không thể gửi đơn nước tới quầy.');
        }
        return;
      }

      const orderId = String(data?.order_id ?? '');
      if (orderId) {
        void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId, mode: 'new_order' }),
        }).catch(() => {});
      }

      onOrdered({
        orderId,
        waterMatchId: match.id,
        totalAmountVnd: Number(data?.total_amount_vnd ?? totalAmountVnd),
        deliveryLocationLabel: String(data?.delivery_location_label ?? selectedLocationLabel),
        paymentMode: (data?.payment_mode as 'add_to_tab' | 'transfer_now' | 'cash_on_delivery') ?? paymentMode,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/65 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Đặt nước Kèo Nước tại quầy CLB"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-[#F8FAFC] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-sm font-extrabold">
              <CupSoda className="h-4 w-4 text-[#FDE68A]" />
              <span>Đặt nước tại quầy CLB</span>
            </h3>
            <p className="truncate text-[11px] text-emerald-100/90">
              {clubName} • Tự chốt sổ khi quầy bấm Đã giao
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5">
          {/* Context & Progress Banner */}
          <div className="space-y-2 rounded-2xl border border-[#C9A227]/45 bg-[#FEF3C7]/80 p-3">
            <p className="text-xs leading-relaxed text-amber-950">
              <strong>{losers.map((p) => p.display_name).join(' – ') || 'Đội thua'}</strong> mời{' '}
              <strong>
                {expectedCount} phần {match.drink_rule.item_label}
              </strong>{' '}
              cho{' '}
              <strong>{winners.map((p) => p.display_name).join(' – ') || 'Đội thắng'}</strong>
              {referee ? (
                <>
                  {' '}
                  + TT <strong>{referee.display_name}</strong>
                </>
              ) : null}
              .
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={cn(
                  'inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-extrabold tabular-nums',
                  progress.status === 'exact'
                    ? 'bg-[#0F3D2E] text-white'
                    : progress.status === 'over'
                      ? 'bg-[#165B43]/15 text-[#0F3D2E]'
                      : 'bg-white text-amber-900 border border-amber-300',
                )}
              >
                {progress.label}
              </span>
            </div>
          </div>

          {/* 1-Tap Quick Suggestion */}
          {suggestedItem && (
            <button
              type="button"
              data-testid="water-order-quick-suggest-btn"
              onClick={applyQuickSuggestion}
              className="flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-2xl border-2 border-[#C9A227] bg-white px-3.5 py-2 text-xs font-extrabold text-[#0F3D2E] shadow-xs hover:bg-amber-50 active:scale-[0.99]"
            >
              <Sparkles className="h-4 w-4 text-[#C9A227]" />
              <span className="truncate">
                + Chọn nhanh {expectedCount} phần {suggestedItem.name} (
                {formatVnd(expectedCount * Number(suggestedItem.price_vnd ?? 0))})
              </span>
            </button>
          )}

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(['all', 'electrolyte', 'drink', 'coffee_tea', 'snack', 'gear'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'min-h-[34px] shrink-0 whitespace-nowrap rounded-full border px-3 text-[11px] font-bold transition',
                  categoryFilter === cat
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                    : 'border-slate-200 bg-white text-slate-700',
                )}
              >
                {cat === 'all' ? 'Tất cả' : CANTEEN_CATEGORY_LABELS_VI[cat]}
              </button>
            ))}
          </div>

          {/* Menu Items List */}
          <div className="space-y-2">
            {availableItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center text-xs text-slate-500">
                Không có món khả dụng trong danh mục này.
              </div>
            ) : (
              availableItems.map((item) => {
                const qty = quantities[item.id] ?? 0;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex items-center justify-between gap-2.5 rounded-2xl border bg-white p-3 transition',
                      qty > 0 ? 'border-[#0F3D2E] ring-1 ring-[#0F3D2E]/20' : 'border-slate-200',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-900">{item.name}</p>
                      <p className="text-xs font-extrabold text-[#165B43] tabular-nums">
                        {formatVnd(item.price_vnd)} / {item.unit_label}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Giảm ${item.name}`}
                        disabled={qty === 0}
                        onClick={() => adjustQty(item.id, -1)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-800 disabled:opacity-35"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-[26px] text-center text-sm font-extrabold tabular-nums text-[#0F172A]">
                        {qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Tăng ${item.name}`}
                        onClick={() => adjustQty(item.id, 1)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F3D2E] text-white"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Delivery Location Chips */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1 text-xs font-extrabold text-[#0F3D2E]">
              <MapPin className="h-3.5 w-3.5" />
              Giao ra vị trí
            </label>
            <div className="flex flex-wrap gap-1.5">
              {courts.map((c) => {
                const active = selectedCourtId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCourtId(c.id)}
                    className={cn(
                      'min-h-[38px] rounded-xl border px-3 text-xs font-bold transition',
                      active
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700',
                    )}
                  >
                    {c.name}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setSelectedCourtId(null)}
                className={cn(
                  'min-h-[38px] rounded-xl border px-3 text-xs font-bold transition',
                  selectedCourtId === null
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                    : 'border-slate-200 bg-white text-slate-700',
                )}
              >
                {match.court_label?.trim() ? match.court_label : 'Khu chờ / Quầy'}
              </button>
            </div>
          </div>

          {/* Quick Notes */}
          <div className="space-y-1.5">
            <label className="text-xs font-extrabold text-[#0F3D2E]">Ghi chú pha chế</label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => toggleNoteChip(chip)}
                  className="min-h-[34px] rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:border-[#0F3D2E]"
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="Thêm ghi chú cho quầy (không bắt buộc)..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
            />
          </div>

          {/* Payment Mode */}
          <div className="space-y-1.5">
            <label className="text-xs font-extrabold text-[#0F3D2E]">Hình thức thanh toán</label>
            <div className="space-y-2">
              {hasActiveSocialSession && (
                <button
                  type="button"
                  onClick={() => setPaymentMode('add_to_tab')}
                  className={cn(
                    'flex min-h-[46px] w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition',
                    paymentMode === 'add_to_tab'
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-700',
                  )}
                >
                  <span className="text-xs font-bold">🧾 Ghi vào sổ ca Xé vé — trả cuối ca</span>
                  <span className="text-xs font-extrabold">{paymentMode === 'add_to_tab' ? '●' : '○'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPaymentMode('transfer_now')}
                className={cn(
                  'flex min-h-[46px] w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition',
                  paymentMode === 'transfer_now'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-slate-200 bg-white text-slate-700',
                )}
              >
                <span className="text-xs font-bold">📲 Chuyển khoản QR ngay</span>
                <span className="text-xs font-extrabold">{paymentMode === 'transfer_now' ? '●' : '○'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMode('cash_on_delivery')}
                className={cn(
                  'flex min-h-[46px] w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition',
                  paymentMode === 'cash_on_delivery'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-slate-200 bg-white text-slate-700',
                )}
              >
                <span className="text-xs font-bold">💵 Tiền mặt khi giao nước</span>
                <span className="text-xs font-extrabold">{paymentMode === 'cash_on_delivery' ? '●' : '○'}</span>
              </button>
            </div>

            {qrUrl && (
              <div className="mt-2 flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-3 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrUrl} alt="VietQR thanh toán nước" className="h-44 w-44 rounded-xl object-contain" />
                <p className="mt-1.5 text-[11px] font-bold text-[#0F3D2E] tabular-nums">
                  {formatVnd(totalAmountVnd)} • Nội dung: {qrMemo}
                </p>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-[#C81E3A]">
              {error}
            </div>
          )}
        </div>

        {/* Sticky Footer CTA */}
        <div className="border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-600 tabular-nums">
              Đã chọn <strong>{selectedTotalQty}</strong> món • Giao tới{' '}
              <strong>{selectedLocationLabel}</strong>
            </span>
            <span className="text-base font-extrabold text-[#0F3D2E] tabular-nums">
              {formatVnd(totalAmountVnd)}
            </span>
          </div>
          <button
            type="button"
            data-testid="water-order-submit-btn"
            disabled={orderItemsPayload.length === 0 || submitting}
            onClick={() => void handleSubmit()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white shadow-md hover:bg-[#165B43] disabled:opacity-45"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CupSoda className="h-4 w-4 text-[#FDE68A]" />
            )}
            <span>Gửi đơn tới quầy ({formatVnd(totalAmountVnd)})</span>
          </button>
        </div>
      </div>
    </div>
  );
}
