'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import type { CanteenItemLite } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { PAYMENT_METHOD_META } from '@/lib/venue/revenue-reconciliation';
import { translateVenueStaffError } from '@/lib/venue/venue-staff';
import { formatVnd, type ClubCourtRow } from './venue-types';
import type { SocialDrinkOrderFull } from './SocialCourtBoardClient';
import { cn } from '@/lib/utils';

interface ServerOrderBoardProps {
  clubId: string;
  sessionId: string | null;
  orders: SocialDrinkOrderFull[];
  courts: ClubCourtRow[];
  canteenItems: CanteenItemLite[];
  canServeOrders: boolean;
  canCollectPayments: boolean;
  canManageMenu: boolean;
  onOrdersChanged: () => Promise<void> | void;
  onItemsChanged?: (next: CanteenItemLite[]) => void;
  onCollectOrder?: (order: SocialDrinkOrderFull, mode: 'collect' | 'edit') => void;
}

function playNewOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1174, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
    window.setTimeout(() => void ctx.close().catch(() => {}), 450);
  } catch {
    // Ignore audio errors on locked autoplay browsers
  }
}

function formatAgoVi(iso: string, nowMs: number): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Vừa xong';
  const min = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (min < 1) return 'Vừa xong';
  if (min < 60) return `${min} phút trước`;
  const h = Math.floor(min / 60);
  return `${h} giờ ${min % 60}p trước`;
}

function getOrderSourceBadge(source?: string | null): { label: string; className: string } {
  if (source === 'water_match') {
    return {
      label: '🥤 Kèo Nước',
      className: 'bg-amber-100 text-amber-950 border-amber-300',
    };
  }
  if (source === 'walk_in') {
    return {
      label: '🚶 Khách lẻ',
      className: 'bg-slate-100 text-slate-800 border-slate-300',
    };
  }
  return {
    label: '🎟️ Xé vé',
    className: 'bg-emerald-100 text-[#0F3D2E] border-emerald-200',
  };
}

export function ServerOrderBoard({
  clubId,
  sessionId,
  orders,
  courts,
  canteenItems,
  canServeOrders,
  canCollectPayments,
  onOrdersChanged,
  onItemsChanged,
  onCollectOrder,
}: ServerOrderBoardProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [view, setView] = useState<'orders' | 'stock'>('orders');
  const [chimeEnabled, setChimeEnabled] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [walkinOpen, setWalkinOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Walk-in composer state
  const [customerName, setCustomerName] = useState('Khách vãng lai');
  const [selectedCourtId, setSelectedCourtId] = useState<string>('');
  const [locationLabel, setLocationLabel] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [submittingWalkin, setSubmittingWalkin] = useState(false);

  const prevPendingIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Detect newly arrived pending orders from existing Realtime prop updates (zero new channels!)
  useEffect(() => {
    const currentPending = new Set(orders.filter((o) => o.status === 'pending').map((o) => o.id));
    if (prevPendingIdsRef.current === null) {
      prevPendingIdsRef.current = currentPending;
      return;
    }
    let hasNew = false;
    for (const id of currentPending) {
      if (!prevPendingIdsRef.current.has(id)) {
        hasNew = true;
        break;
      }
    }
    prevPendingIdsRef.current = currentPending;
    if (hasNew && chimeEnabled) {
      playNewOrderChime();
    }
  }, [orders, chimeEnabled]);

  const pendingCount = useMemo(
    () => orders.filter((o) => o.status === 'pending').length,
    [orders],
  );
  const deliveringCount = useMemo(
    () => orders.filter((o) => o.status === 'preparing' || o.status === 'delivering').length,
    [orders],
  );

  const handleTransitionStatus = async (
    order: SocialDrinkOrderFull,
    nextStatus: 'delivering' | 'delivered',
  ) => {
    if (!canServeOrders || busyOrderId) return;
    setBusyOrderId(order.id);
    setNotice(null);
    const { data, error } = await db.rpc('update_social_drink_order_status', {
      p_order_id: order.id,
      p_status: nextStatus,
    });
    setBusyOrderId(null);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    if (nextStatus === 'delivered' && data?.water_match_auto_settled) {
      setNotice({
        type: 'ok',
        text: `Đã giao tại ${order.delivery_location_label} & tự động chốt sổ Kèo Nước!`,
      });
      void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id, mode: 'water_match_delivered' }),
      }).catch(() => {});
    }
    await onOrdersChanged();
  };

  const handleToggleItemStock = async (item: CanteenItemLite) => {
    if (!canServeOrders || busyItemId) return;
    setBusyItemId(item.id);
    setNotice(null);
    const nextAvail = !item.is_available;
    const { error } = await db.rpc('toggle_club_canteen_item_availability', {
      p_item_id: item.id,
      p_is_available: nextAvail,
    });
    setBusyItemId(null);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    const updated = canteenItems.map((it) =>
      it.id === item.id ? { ...it, is_available: nextAvail } : it,
    );
    onItemsChanged?.(updated);
    setNotice({
      type: 'ok',
      text: `${item.name}: ${nextAvail ? 'Đã mở bán lại' : 'Đã báo tạm hết'}.`,
    });
  };

  const cartItems = useMemo(
    () =>
      Object.entries(cart)
        .filter(([, q]) => q > 0)
        .map(([itemId, quantity]) => ({
          item: canteenItems.find((i) => i.id === itemId),
          quantity,
        }))
        .filter((x): x is { item: CanteenItemLite; quantity: number } => Boolean(x.item)),
    [cart, canteenItems],
  );
  const cartTotal = useMemo(
    () => cartItems.reduce((sum, x) => sum + Number(x.item.price_vnd) * x.quantity, 0),
    [cartItems],
  );

  const handleSubmitWalkin = async () => {
    if (cartItems.length === 0 || submittingWalkin) return;
    setSubmittingWalkin(true);
    setNotice(null);
    const { data, error } = await db.rpc('create_venue_walkin_drink_order', {
      p_club_id: clubId,
      p_items: cartItems.map((x) => ({ item_id: x.item.id, quantity: x.quantity })),
      p_session_id: sessionId,
      p_customer_name: customerName.trim() || 'Khách vãng lai',
      p_court_id: selectedCourtId || null,
      p_delivery_location_label: locationLabel.trim() || null,
      p_note: orderNote.trim() || null,
      p_payment_mode: 'cash_on_delivery',
    });
    setSubmittingWalkin(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    if (data?.order_id) {
      void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: data.order_id, mode: 'new_order' }),
      }).catch(() => {});
    }
    setCart({});
    setOrderNote('');
    setLocationLabel('');
    setSelectedCourtId('');
    setCustomerName('Khách vãng lai');
    setWalkinOpen(false);
    setNotice({ type: 'ok', text: 'Đã tạo đơn nước mới!' });
    await onOrdersChanged();
  };

  return (
    <div data-testid="server-order-board" className="space-y-3">
      {/* Top Status Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center rounded-full bg-rose-50 border border-rose-200 px-3 py-1 text-xs font-extrabold text-[#C81E3A] tabular-nums">
              Chờ làm ({pendingCount})
            </span>
            <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-300 px-3 py-1 text-xs font-extrabold text-amber-950 tabular-nums">
              Đang giao ({deliveringCount})
            </span>
          </div>

          <button
            type="button"
            data-testid="toggle-order-chime-btn"
            onClick={() => {
              const next = !chimeEnabled;
              setChimeEnabled(next);
              if (next) playNewOrderChime();
            }}
            className={cn(
              'min-h-[42px] px-3 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1.5',
              chimeEnabled
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-slate-50 text-slate-700 border-slate-200',
            )}
          >
            {chimeEnabled ? (
              <Bell className="h-4 w-4 text-[#C9A227]" />
            ) : (
              <BellOff className="h-4 w-4" />
            )}
            <span>Chuông báo đơn mới</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setView('orders')}
              className={cn(
                'flex-1 min-h-[42px] rounded-xl text-xs font-extrabold border',
                view === 'orders'
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              Đơn hàng ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setView('stock')}
              className={cn(
                'flex-1 min-h-[42px] rounded-xl text-xs font-extrabold border',
                view === 'stock'
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              Tình trạng món
            </button>
          </div>
          {(canServeOrders || canCollectPayments) && (
            <button
              type="button"
              data-testid="create-walkin-order-btn"
              onClick={() => setWalkinOpen(true)}
              className="min-h-[42px] px-3.5 rounded-xl bg-[#C9A227] text-[#0F3D2E] text-xs font-extrabold inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              <span>Tạo đơn hộ khách</span>
            </button>
          )}
        </div>
      </div>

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

      {view === 'stock' ? (
        <div className="space-y-2" data-testid="server-stock-toggle-list">
          {canteenItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Chưa có món nào trong menu quầy nước.
            </div>
          ) : (
            canteenItems.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-[#0F172A] truncate">{item.name}</p>
                  <p className="text-xs font-bold text-slate-500 tabular-nums">
                    {formatVnd(item.price_vnd)} / {item.unit_label}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canServeOrders || busyItemId === item.id}
                  onClick={() => void handleToggleItemStock(item)}
                  className={cn(
                    'min-h-[46px] px-4 rounded-xl text-xs font-extrabold border shrink-0 transition',
                    item.is_available
                      ? 'bg-[#ECFDF5] text-[#0F3D2E] border-emerald-300'
                      : 'bg-rose-50 text-[#C81E3A] border-rose-300',
                  )}
                >
                  {busyItemId === item.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : item.is_available ? (
                    '🟢 Còn hàng'
                  ) : (
                    '🔴 Tạm hết'
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-1.5">
          <ShoppingBag className="h-7 w-7 mx-auto text-slate-300" />
          <p className="text-sm font-extrabold text-[#0F172A]">Chưa có đơn gọi nước nào hôm nay</p>
          <p className="text-xs text-slate-500">
            Khi khách đặt nước từ sân hoặc Kèo Nước, đơn sẽ nổ lên ngay tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const sourceBadge = getOrderSourceBadge(order.order_source);
            const isActivePending = order.status === 'pending';
            const isInTransit = order.status === 'preparing' || order.status === 'delivering';
            const isBusy = busyOrderId === order.id;

            return (
              <article
                key={order.id}
                data-testid={`server-order-card-${order.id}`}
                className={cn(
                  'rounded-2xl bg-white border-2 p-4 space-y-3 shadow-xs',
                  isActivePending
                    ? 'border-[#C81E3A]'
                    : isInTransit
                      ? 'border-[#C9A227]'
                      : 'border-slate-200 opacity-90',
                )}
              >
                {/* Header: Large 20px Court Location + Source Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="text-[20px] leading-tight font-black tracking-tight text-[#C81E3A]">
                      📍 {order.delivery_location_label.toUpperCase()}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-extrabold',
                          sourceBadge.className,
                        )}
                      >
                        {sourceBadge.label}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {formatAgoVi(order.created_at, nowMs)}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold text-[#0F172A] truncate">
                      {order.customer_name}
                    </p>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-base font-black text-[#0F3D2E] tabular-nums">
                      {formatVnd(order.total_amount_vnd)}
                    </div>
                    {order.payment_status === 'paid' ? (
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold',
                          PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].badgeClass,
                        )}
                      >
                        ✓ {PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].shortLabel}
                      </span>
                    ) : order.status === 'cancelled' ? (
                      <span className="inline-flex items-center rounded-full bg-slate-100 border border-slate-300 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                        Đã hủy
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-300 px-2 py-0.5 text-[10.5px] font-bold text-amber-950">
                        {order.payment_mode === 'add_to_tab' ? 'Ghi sổ cuối ca' : 'Thu ngân thu'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Items List */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5">
                  {(order.items ?? []).map((it, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 text-sm font-extrabold text-slate-900"
                    >
                      <span>
                        {it.quantity}× {it.item_name_snapshot}
                      </span>
                      <span className="text-xs font-bold text-slate-500 tabular-nums shrink-0">
                        {formatVnd(it.line_total_vnd)}
                      </span>
                    </div>
                  ))}
                  {order.note && (
                    <p className="mt-1 rounded-lg bg-[#FFFBEB] border border-[#C9A227]/40 px-2.5 py-1.5 text-xs font-bold text-amber-950">
                      📝 {order.note}
                    </p>
                  )}
                  {canCollectPayments && order.payment_status === 'paid' && order.payment_note && (
                    <p className="text-[11px] font-semibold text-[#0F3D2E] pt-1 border-t border-slate-200/70">
                      💵 Thu ngân: {order.payment_note}
                    </p>
                  )}
                </div>

                {/* One-Handed 52px Action Buttons */}
                {order.status !== 'cancelled' && (
                  <div className="space-y-2">
                    {canServeOrders && isActivePending && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTransitionStatus(order, 'delivering')}
                        className="w-full min-h-[52px] rounded-2xl bg-[#C9A227] hover:brightness-105 text-[#0F3D2E] text-sm font-black inline-flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
                      >
                        {isBusy ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <span>🏃 Nhận &amp; Mang ra {order.delivery_location_label}</span>
                        )}
                      </button>
                    )}

                    {canServeOrders && isInTransit && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTransitionStatus(order, 'delivered')}
                        className="w-full min-h-[52px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
                      >
                        {isBusy ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <>
                            <CheckCircle2 className="h-5 w-5 text-[#C9A227]" />
                            <span>✓ Đã giao tận sân</span>
                          </>
                        )}
                      </button>
                    )}

                    {order.status === 'delivered' && (
                      <div className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 border border-emerald-200 py-2 text-xs font-extrabold text-[#0F3D2E]">
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Đã giao xong</span>
                      </div>
                    )}

                    {/* Payment Button ONLY shown if caller has collect_payments permission */}
                    {canCollectPayments && onCollectOrder && (
                      order.payment_status === 'paid' ? (
                        <button
                          type="button"
                          onClick={() => onCollectOrder(order, 'edit')}
                          className="w-full min-h-[44px] rounded-xl border border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-extrabold"
                        >
                          ✏️ Sửa phương thức / Ghi chú thu tiền
                        </button>
                      ) : order.payment_status === 'unpaid' ? (
                        <button
                          type="button"
                          data-testid={`server-collect-order-${order.id}`}
                          onClick={() => onCollectOrder(order, 'collect')}
                          className="w-full min-h-[48px] rounded-xl border-2 border-[#C9A227] bg-amber-50 text-amber-950 text-xs font-black"
                        >
                          💰 Thu tiền ({formatVnd(order.total_amount_vnd)})
                        </button>
                      ) : null
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Walk-in Order Bottom Sheet */}
      {walkinOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">+ Tạo đơn nước hộ khách</h3>
              <button
                type="button"
                onClick={() => setWalkinOpen(false)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Tên khách</span>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
                />
              </label>
              <label className="space-y-1 text-xs font-bold text-slate-700">
                <span>Giao tại sân</span>
                <select
                  value={selectedCourtId}
                  onChange={(e) => setSelectedCourtId(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
                >
                  <option value="">Quầy lễ tân / Khác</option>
                  {courts
                    .filter((c) => c.is_active)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            {!selectedCourtId && (
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                <span>Vị trí giao (tùy chọn)</span>
                <input
                  type="text"
                  value={locationLabel}
                  onChange={(e) => setLocationLabel(e.target.value)}
                  placeholder="VD: Bàn chờ số 2, Cổng sân..."
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
                />
              </label>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-700">Chọn món</p>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {canteenItems
                  .filter((i) => i.is_available)
                  .map((item) => {
                    const qty = cart[item.id] ?? 0;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{item.name}</p>
                          <p className="text-xs font-bold text-[#0F3D2E] tabular-nums">
                            {formatVnd(item.price_vnd)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => ({
                                ...prev,
                                [item.id]: Math.max(0, (prev[item.id] ?? 0) - 1),
                              }))
                            }
                            className="h-10 w-10 rounded-xl border border-slate-300 flex items-center justify-center"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <span className="w-6 text-center text-sm font-black tabular-nums">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => ({
                                ...prev,
                                [item.id]: Math.min(20, (prev[item.id] ?? 0) + 1),
                              }))
                            }
                            className="h-10 w-10 rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Ghi chú món</span>
              <input
                type="text"
                value={orderNote}
                onChange={(e) => setOrderNote(e.target.value)}
                placeholder="VD: Ít đá, giao ngay..."
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            <button
              type="button"
              disabled={cartItems.length === 0 || submittingWalkin}
              onClick={() => void handleSubmitWalkin()}
              className="w-full min-h-[52px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submittingWalkin && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Tạo đơn ({formatVnd(cartTotal)})</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
