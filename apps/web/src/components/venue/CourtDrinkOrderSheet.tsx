'use client';

import { useMemo, useState } from 'react';
import { Loader2, MapPin, Minus, Plus, X } from 'lucide-react';
import {
  CANTEEN_CATEGORY_LABELS_VI,
  resolveDeliveryLocation,
  type CanteenCategory,
  type CanteenItemLite,
  type DeliveryActiveMatchLite,
  type DeliveryCourtLite,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

const QUICK_NOTE_CHIPS = ['🧊 Ướp lạnh', 'Ít đá', 'Không đá', '🥤 Thêm ly đá'];

interface CourtDrinkOrderSheetProps {
  clubId: string;
  sessionId: string;
  entryId: string | null;
  customerName?: string | null;
  courts: DeliveryCourtLite[];
  activeMatches: DeliveryActiveMatchLite[];
  menuItems: CanteenItemLite[];
  initialCourtId?: string | null;
  onClose: () => void;
  onOrdered: (result: { orderId: string; totalAmountVnd: number; deliveryLabel: string }) => void;
}

export function CourtDrinkOrderSheet({
  clubId,
  sessionId,
  entryId,
  customerName,
  courts,
  activeMatches,
  menuItems,
  initialCourtId = null,
  onClose,
  onOrdered,
}: CourtDrinkOrderSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const autoLocation = useMemo(
    () => resolveDeliveryLocation(entryId, activeMatches, courts, initialCourtId),
    [entryId, activeMatches, courts, initialCourtId],
  );

  const [selectedCourtId, setSelectedCourtId] = useState<string | null>(autoLocation.courtId);
  const [categoryFilter, setCategoryFilter] = useState<'all' | CanteenCategory>('all');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [paymentMode, setPaymentMode] = useState<'add_to_tab' | 'transfer_now'>('add_to_tab');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedLocationLabel = useMemo(() => {
    if (!selectedCourtId) return 'Khu chờ / Quầy';
    return courts.find((c) => c.id === selectedCourtId)?.name ?? 'Khu chờ / Quầy';
  }, [selectedCourtId, courts]);

  const availableItems = useMemo(
    () =>
      menuItems.filter(
        (i) => i.is_available && (categoryFilter === 'all' || i.category === categoryFilter),
      ),
    [menuItems, categoryFilter],
  );

  const cartSummary = useMemo(() => {
    let count = 0;
    let total = 0;
    const payload: Array<{ item_id: string; quantity: number }> = [];
    for (const item of menuItems) {
      const q = quantities[item.id] ?? 0;
      if (q > 0) {
        count += q;
        total += q * Number(item.price_vnd ?? 0);
        payload.push({ item_id: item.id, quantity: q });
      }
    }
    return { count, total, payload };
  }, [menuItems, quantities]);

  const adjustQty = (itemId: string, delta: number) => {
    setQuantities((prev) => {
      const nextVal = Math.max(0, Math.min(20, (prev[itemId] ?? 0) + delta));
      return { ...prev, [itemId]: nextVal };
    });
  };

  const appendNoteChip = (chip: string) => {
    setNote((prev) => (prev.includes(chip) ? prev : prev.trim() ? `${prev.trim()}, ${chip}` : chip));
  };

  const handleSubmit = async () => {
    if (cartSummary.count === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await db.rpc('create_social_drink_order', {
        p_session_id: sessionId,
        p_items: cartSummary.payload,
        p_entry_id: entryId,
        p_customer_name: customerName || null,
        p_court_id: selectedCourtId,
        p_delivery_location_label: selectedLocationLabel,
        p_note: note.trim() || null,
        p_payment_mode: paymentMode,
      });

      if (rpcErr) {
        setError(
          rpcErr.message.includes('ITEM_UNAVAILABLE')
            ? 'Có món vừa hết hàng, vui lòng chọn món khác.'
            : rpcErr.message.includes('ORDER_LIMIT_EXCEEDED')
              ? 'Bạn đã đạt giới hạn 20 đơn nước trong ca này.'
              : rpcErr.message,
        );
        return;
      }

      const orderId = String(data?.order_id ?? '');
      // Non-blocking Web Push to canteen/host staff
      if (orderId) {
        void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId }),
          keepalive: true,
        }).catch(() => {});
      }

      onOrdered({
        orderId,
        totalAmountVnd: Number(data?.total_amount_vnd ?? cartSummary.total),
        deliveryLabel: String(data?.delivery_location_label ?? selectedLocationLabel),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      data-testid="court-drink-order-sheet"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#0F3D2E] text-white px-4 py-3.5 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-base font-extrabold">🥤 Gọi nước ra sân</h3>
            <p className="text-[11px] text-emerald-100/85 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-[#FDE68A]" />
              Giao ra: <strong className="text-white">{selectedLocationLabel}</strong>
              {autoLocation.autoDetected && selectedCourtId === autoLocation.courtId && (
                <span className="text-[#FDE68A]">(tự nhận diện)</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[42px] min-h-[42px] rounded-full hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-4 space-y-3.5 overflow-y-auto flex-1">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {error}
            </div>
          )}

          {/* Location chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {courts.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCourtId(c.id)}
                className={cn(
                  'min-h-[36px] px-3 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition',
                  selectedCourtId === c.id
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200',
                )}
              >
                📍 {c.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedCourtId(null)}
              className={cn(
                'min-h-[36px] px-3 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition',
                selectedCourtId === null
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-slate-50 text-slate-700 border-slate-200',
              )}
            >
              Khu chờ / Quầy
            </button>
          </div>

          {/* Category filter pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'min-h-[34px] px-3 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0',
                categoryFilter === 'all' ? 'bg-[#165B43] text-white' : 'bg-slate-100 text-slate-600',
              )}
            >
              Tất cả
            </button>
            {(['drink', 'electrolyte', 'coffee_tea', 'gear'] as CanteenCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'min-h-[34px] px-3 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0',
                  categoryFilter === cat ? 'bg-[#165B43] text-white' : 'bg-slate-100 text-slate-600',
                )}
              >
                {CANTEEN_CATEGORY_LABELS_VI[cat]}
              </button>
            ))}
          </div>

          {/* Menu list */}
          <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 bg-white">
            {availableItems.map((item) => {
              const qty = quantities[item.id] ?? 0;
              return (
                <div key={item.id} className="p-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">{item.name}</div>
                    <div className="text-xs font-extrabold tabular-nums text-[#0F3D2E]">
                      {formatVnd(item.price_vnd)} / {item.unit_label}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => adjustQty(item.id, -1)}
                      disabled={qty === 0}
                      className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center disabled:opacity-30"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-5 text-center text-sm font-extrabold tabular-nums">
                      {qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustQty(item.id, 1)}
                      className="w-10 h-10 rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quick note chips */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => appendNoteChip(chip)}
                  className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 text-[11px] font-semibold text-slate-700"
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú thêm cho quầy..."
              className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base"
            />
          </div>

          {/* Payment mode pills */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPaymentMode('add_to_tab')}
              className={cn(
                'min-h-[42px] px-2.5 rounded-xl border text-[11.5px] font-bold transition',
                paymentMode === 'add_to_tab'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'border-slate-200 bg-white text-slate-600',
              )}
            >
              🧾 Ghi sổ gộp vé cuối ca
            </button>
            <button
              type="button"
              onClick={() => setPaymentMode('transfer_now')}
              className={cn(
                'min-h-[42px] px-2.5 rounded-xl border text-[11.5px] font-bold transition',
                paymentMode === 'transfer_now'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'border-slate-200 bg-white text-slate-600',
              )}
            >
              📱 Chuyển khoản ngay
            </button>
          </div>
        </div>

        {/* Sticky footer */}
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="text-[11px] font-semibold text-slate-500">
              {cartSummary.count} món đã chọn
            </div>
            <div className="text-base font-extrabold tabular-nums text-[#0F3D2E]">
              {formatVnd(cartSummary.total)}
            </div>
          </div>
          <button
            type="button"
            disabled={cartSummary.count === 0 || submitting}
            data-testid="submit-drink-order-btn"
            onClick={() => void handleSubmit()}
            className="min-h-[48px] px-5 rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-sm font-extrabold inline-flex items-center gap-2 disabled:opacity-50"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>🥤 Gửi đơn ra sân</span>
          </button>
        </div>
      </div>
    </div>
  );
}
