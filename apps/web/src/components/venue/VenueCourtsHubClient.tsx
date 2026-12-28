'use client';

import { useCallback, useMemo, useState } from 'react';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Lock, MapPin, Plus, Sparkles, X } from 'lucide-react';
import type { CanteenItemLite, RatingPresetBand, SocialDivisionMode, SocialRatingSystem } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { useClubEntitlements } from '@/hooks/use-club-entitlements';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';
import { ClubCourtsManager } from './ClubCourtsManager';

const ClubUpgradeModal = dynamic(
  () => import('@/components/clubs/ClubUpgradeModal').then((m) => m.ClubUpgradeModal),
  { ssr: false },
);
const VenueRevenueReportTab = dynamic(
  () => import('./VenueRevenueReportTab').then((m) => m.VenueRevenueReportTab),
  { ssr: false },
);
const VenuePaymentCollectSheet = dynamic(
  () => import('./VenuePaymentCollectSheet').then((m) => m.VenuePaymentCollectSheet),
  { ssr: false },
);
import { PAYMENT_METHOD_META } from '@/lib/venue/revenue-reconciliation';
import { ClubCanteenMenuManager } from './ClubCanteenMenuManager';
import { SocialSessionComposerModal } from './SocialSessionComposerModal';
import { SocialCourtBoardClient, type SocialDrinkOrderFull } from './SocialCourtBoardClient';
import {
  formatVnd,
  type ClubCourtRow,
  type ClubMemberOption,
  type PaymentChannelInfo,
  type SocialCourtMatchRow,
  type SocialSessionEntryRow,
  type SocialSessionRow,
} from './venue-types';
import { cn } from '@/lib/utils';

interface VenueCourtsHubClientProps {
  clubId: string;
  clubSlug: string;
  clubName: string;
  defaultSocialFee: number;
  defaultDivisionMode?: SocialDivisionMode;
  defaultRatingSystem?: SocialRatingSystem;
  customRatingPresets?: RatingPresetBand[];
  isHost: boolean;
  initialEntitlements?: ClubEffectiveEntitlements | null;
  initialCourts: ClubCourtRow[];
  initialSessions: SocialSessionRow[];
  initialEntries: SocialSessionEntryRow[];
  initialMatches: SocialCourtMatchRow[];
  initialCanteenItems?: CanteenItemLite[];
  initialDrinkOrders?: SocialDrinkOrderFull[];
  clubMembers: ClubMemberOption[];
  paymentChannel: PaymentChannelInfo | null;
}

export function VenueCourtsHubClient({
  clubId,
  clubSlug,
  clubName,
  defaultSocialFee,
  defaultDivisionMode = 'paddle_tier',
  defaultRatingSystem = 'pvna',
  customRatingPresets = [],
  isHost,
  initialEntitlements = null,
  initialCourts,
  initialSessions,
  initialEntries,
  initialMatches,
  initialCanteenItems = [],
  initialDrinkOrders = [],
  clubMembers,
  paymentChannel,
}: VenueCourtsHubClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const { entitlements, hasFeature } = useClubEntitlements(clubId, initialEntitlements);
  const hasVenueFeature = hasFeature('venue_court_management');
  const effectiveIsHost = isHost && hasVenueFeature;

  const [venueSubTab, setVenueSubTab] = useState<'courts' | 'menu' | 'orders' | 'revenue'>('courts');
  const [divisionMode, setDivisionMode] = useState<SocialDivisionMode>(defaultDivisionMode);
  const [ratingSystem, setRatingSystem] = useState<SocialRatingSystem>(defaultRatingSystem);
  const [canteenItems] = useState<CanteenItemLite[]>(initialCanteenItems);
  const [clubOrders, setClubOrders] = useState<SocialDrinkOrderFull[]>(initialDrinkOrders);
  const [orderNotice, setOrderNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [sessions, setSessions] = useState<SocialSessionRow[]>(initialSessions);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessions.find((s) => s.status === 'in_progress' || s.status === 'open')?.id ??
      initialSessions[0]?.id ??
      null,
  );
  const isAndroidApp = useIsAndroidPlayApp();
  const [composerOpen, setComposerOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [hubPayTarget, setHubPayTarget] = useState<{
    mode: 'collect' | 'edit';
    order: SocialDrinkOrderFull;
  } | null>(null);
  const [hubPayBusy, setHubPayBusy] = useState(false);

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  const reloadClubOrders = useCallback(async () => {
    if (!effectiveIsHost) return;
    const { data } = await db.rpc('list_club_live_canteen_orders', {
      p_club_id: clubId,
      p_session_id: selectedSessionId,
    });
    if (Array.isArray(data?.orders)) {
      setClubOrders(data.orders as SocialDrinkOrderFull[]);
    }
  }, [clubId, db, effectiveIsHost, selectedSessionId]);

  useRealtimeResync(`club-live-canteen-${clubId}`, reloadClubOrders, [
    { event: '*', table: 'social_drink_orders', filter: `club_id=eq.${clubId}` },
    { event: '*', table: 'social_drink_order_items' },
  ]);

  const pendingClubOrdersCount = useMemo(
    () => clubOrders.filter((o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'delivering').length,
    [clubOrders],
  );

  const hasHistoricalData = initialCourts.length > 0 || sessions.length > 0;

  if (!hasVenueFeature && !hasHistoricalData) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pb-24">
        <div className="max-w-4xl mx-auto px-4 pt-3 space-y-4">
          <Link
            href={`/clubs/${clubSlug}`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Quay lại {clubName}</span>
          </Link>
          <ClubFeatureGate
            clubId={clubId}
            feature="venue_court_management"
            initialEntitlements={entitlements ?? initialEntitlements}
          >
            <div />
          </ClubFeatureGate>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      <div className="max-w-4xl mx-auto px-4 pt-3 space-y-4">
        {!hasVenueFeature && hasHistoricalData && (
          <div
            data-testid="venue-expired-readonly-banner"
            className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <Lock className="h-4 w-4 shrink-0 text-[#D97706] mt-0.5" />
              <span>
                🔒 Gói CLB Pro đã hết hạn — Dữ liệu Cụm Sân &amp; Xé Vé đang ở chế độ Chỉ xem.
              </span>
            </div>
            {isHost && !isAndroidApp && (
              <button
                type="button"
                onClick={() => setUpgradeOpen(true)}
                className="min-h-[40px] rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43] shrink-0"
              >
                Gia hạn ngay
              </button>
            )}
          </div>
        )}
        {!isAndroidApp && upgradeOpen && (
          <ClubUpgradeModal
            open={upgradeOpen}
            onClose={() => setUpgradeOpen(false)}
            clubId={clubId}
            clubName={clubName}
          />
        )}
        {/* Hero Header */}
        <section className="rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-4 sm:p-5 shadow-md space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={`/clubs/${clubSlug}`}
              className="min-h-[36px] px-3 rounded-full bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{clubName}</span>
            </Link>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-bold text-[#FDE68A]">
              <Sparkles className="w-3 h-3" /> CHỦ SÂN &amp; XÉ VÉ
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
                🏟️ Cụm Sân &amp; Điều Hành Xé Vé
              </h1>
              <p className="text-xs text-emerald-100/90">
                Quản lý sân vật lý, check-in, thu vé &amp; xếp sân tự động theo 4 bậc vợt kim loại.
              </p>
            </div>
            {effectiveIsHost && (
              <button
                type="button"
                data-testid="open-create-social-session-btn"
                onClick={() => setComposerOpen(true)}
                className="min-h-[44px] px-4 rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Mở ca Xé vé mới</span>
              </button>
            )}
          </div>
        </section>

        {/* Sub-tab toggle: Courts vs Canteen Menu vs Club-wide Live Orders */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setVenueSubTab('courts')}
            className={cn(
              'min-h-[38px] px-4 rounded-full text-xs font-bold border transition whitespace-nowrap shrink-0',
              venueSubTab === 'courts'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            🏟️ Cụm Sân ({initialCourts.length})
          </button>
          <button
            type="button"
            data-testid="venue-subtab-canteen-menu"
            onClick={() => setVenueSubTab('menu')}
            className={cn(
              'min-h-[38px] px-4 rounded-full text-xs font-bold border transition whitespace-nowrap shrink-0',
              venueSubTab === 'menu'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            🥤 Menu Quầy Nước ({canteenItems.length})
          </button>
          {effectiveIsHost && (
            <button
              type="button"
              data-testid="venue-subtab-live-orders"
              onClick={() => setVenueSubTab('orders')}
              className={cn(
                'min-h-[38px] px-4 rounded-full text-xs font-bold border transition whitespace-nowrap shrink-0 inline-flex items-center gap-1.5',
                venueSubTab === 'orders'
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              <span>🥤 Quầy Đơn Nước</span>
              {pendingClubOrdersCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#C81E3A] text-white text-[10px] font-extrabold tabular-nums leading-none">
                  {pendingClubOrdersCount}
                </span>
              )}
            </button>
          )}
          {isHost && (
            <button
              type="button"
              data-testid="venue-subtab-revenue"
              onClick={() => setVenueSubTab('revenue')}
              className={cn(
                'min-h-[38px] px-4 rounded-full text-xs font-bold border transition whitespace-nowrap shrink-0',
                venueSubTab === 'revenue'
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              📊 Doanh thu
            </button>
          )}
        </div>

        {/* Physical Courts Grid OR Canteen Menu Manager OR Club Live Orders */}
        {venueSubTab === 'courts' ? (
          <ClubCourtsManager
            clubId={clubId}
            courts={initialCourts}
            isHost={effectiveIsHost}
            activeSessionSlug={selectedSession?.public_slug ?? null}
            divisionMode={divisionMode}
            ratingSystem={ratingSystem}
            customRatingPresets={customRatingPresets}
            onDivisionSettingsChange={(mode, sys) => {
              setDivisionMode(mode);
              setRatingSystem(sys);
            }}
            onChanged={() => router.refresh()}
          />
        ) : venueSubTab === 'menu' ? (
          <ClubCanteenMenuManager
            clubId={clubId}
            initialItems={canteenItems}
            isHost={effectiveIsHost}
            onChanged={() => router.refresh()}
          />
        ) : venueSubTab === 'revenue' ? (
          <VenueRevenueReportTab
            clubId={clubId}
            clubName={clubName}
            canSyncLedger={effectiveIsHost}
          />
        ) : (
          <div className="space-y-3" data-testid="club-live-canteen-orders-panel">
            {orderNotice && (
              <div
                className={cn(
                  'rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center justify-between gap-2',
                  orderNotice.type === 'ok'
                    ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
                )}
              >
                <span>{orderNotice.text}</span>
                <button type="button" onClick={() => setOrderNotice(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {clubOrders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                Chưa có đơn nước nào hôm nay (gồm cả ca Xé vé và Kèo Nước).
              </div>
            ) : (
              <div className="space-y-2.5">
                {clubOrders.map((order) => {
                  const statusLabel =
                    order.status === 'pending'
                      ? '⏳ Mới gọi'
                      : order.status === 'delivering'
                        ? '🏃 Đang mang ra'
                        : order.status === 'delivered'
                          ? '✓ Đã giao'
                          : order.status === 'cancelled'
                            ? '✕ Đã hủy'
                            : 'Đang pha';
                  return (
                    <article
                      key={order.id}
                      className={cn(
                        'rounded-2xl bg-white border-2 p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
                        order.status === 'pending'
                          ? 'border-[#C81E3A]/60'
                          : order.status === 'delivering'
                            ? 'border-[#C9A227]'
                            : 'border-slate-200',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <div className="text-sm font-extrabold text-[#C81E3A] flex items-center gap-1">
                              <MapPin className="w-4 h-4 shrink-0" />
                              <span>{order.delivery_location_label.toUpperCase()}</span>
                            </div>
                            {order.order_source === 'water_match' && (
                              <span className="inline-flex items-center rounded-full border border-[#C9A227]/60 bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#854D0E]">
                                🥤 Kèo Nước
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-bold text-slate-900 mt-0.5">
                            {order.customer_name}
                          </div>
                        </div>
                        <div className="text-right space-y-0.5">
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-bold text-slate-700">
                            {statusLabel}
                          </span>
                          <div className="text-sm font-extrabold tabular-nums text-[#0F3D2E]">
                            {formatVnd(order.total_amount_vnd)}
                          </div>
                          {order.payment_status === 'paid' && (
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold',
                                PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].badgeClass,
                              )}
                            >
                              {PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].emoji}{' '}
                              {PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].shortLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl bg-slate-50 p-2.5 space-y-1">
                        {(order.items ?? []).map((it, idx) => (
                          <div key={idx} className="text-xs font-bold text-slate-900 flex justify-between">
                            <span>
                              {it.quantity}× {it.item_name_snapshot}
                            </span>
                            <span className="tabular-nums text-slate-600">
                              {formatVnd(it.line_total_vnd)}
                            </span>
                          </div>
                        ))}
                        {order.note && (
                          <p className="text-[11px] font-semibold text-amber-900 pt-1 border-t border-slate-200/70">
                            Ghi chú: {order.note}
                          </p>
                        )}
                        {order.payment_status === 'paid' && order.payment_note && (
                          <p className="text-[11px] font-semibold text-[#0F3D2E] pt-1 border-t border-slate-200/70">
                            📝 Thu ngân: {order.payment_note}
                          </p>
                        )}
                      </div>

                      {order.status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center gap-2">
                          {order.status !== 'delivered' && order.status === 'pending' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const { error } = await db.rpc('update_social_drink_order_status', {
                                  p_order_id: order.id,
                                  p_status: 'delivering',
                                });
                                if (error) {
                                  setOrderNotice({ type: 'err', text: error.message });
                                  return;
                                }
                                await reloadClubOrders();
                              }}
                              className="flex-1 min-h-[42px] rounded-xl bg-[#C9A227] text-[#0F172A] text-xs font-extrabold"
                            >
                              🏃 Đang mang ra
                            </button>
                          )}
                          {order.status !== 'delivered' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const { data, error } = await db.rpc('update_social_drink_order_status', {
                                  p_order_id: order.id,
                                  p_status: 'delivered',
                                });
                                if (error) {
                                  setOrderNotice({ type: 'err', text: error.message });
                                  return;
                                }
                                if (data?.water_match_auto_settled) {
                                  setOrderNotice({
                                    type: 'ok',
                                    text: '✓ Đã giao nước & tự động chốt sổ Kèo Nước!',
                                  });
                                  void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      orderId: order.id,
                                      mode: 'water_match_delivered',
                                    }),
                                  }).catch(() => {});
                                } else {
                                  setOrderNotice({ type: 'ok', text: '✓ Đã cập nhật Đã giao nước!' });
                                }
                                await reloadClubOrders();
                              }}
                              className="flex-1 min-h-[42px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
                            >
                              ✓ Đã giao
                            </button>
                          )}
                          {order.payment_status === 'paid' ? (
                            <button
                              type="button"
                              onClick={() => setHubPayTarget({ mode: 'edit', order })}
                              className="min-h-[42px] px-3 rounded-xl border border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold"
                            >
                              ✏️ Sửa PT
                            </button>
                          ) : order.payment_status === 'unpaid' ? (
                            <button
                              type="button"
                              onClick={() => setHubPayTarget({ mode: 'collect', order })}
                              className="min-h-[42px] px-3 rounded-xl border border-[#C9A227]/70 bg-amber-50 text-amber-950 text-xs font-extrabold"
                            >
                              💰 Thu tiền
                            </button>
                          ) : null}
                          {order.status !== 'delivered' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const { error } = await db.rpc('update_social_drink_order_status', {
                                  p_order_id: order.id,
                                  p_status: 'cancelled',
                                  p_cancel_reason: 'Hết món tại quầy',
                                });
                                if (error) {
                                  setOrderNotice({ type: 'err', text: error.message });
                                  return;
                                }
                                await reloadClubOrders();
                              }}
                              className="min-h-[42px] px-3 rounded-xl border border-rose-200 bg-rose-50 text-[#C81E3A] text-xs font-bold"
                            >
                              Hủy
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Social Sessions Selector */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#0F3D2E]">
              Ca Xé Vé Social ({sessions.length})
            </h3>
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">Chưa có ca Xé vé nào</p>
              <p className="text-xs text-slate-500">
                Bấm <strong>Mở ca Xé vé mới</strong> để bắt đầu check-in và xếp sân theo bậc vợt.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className={cn(
                      'min-h-[44px] px-3.5 rounded-2xl border text-left shrink-0 transition',
                      s.id === selectedSessionId
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    <div className="text-xs font-extrabold whitespace-nowrap">{s.title}</div>
                    <div
                      className={cn(
                        'text-[10.5px] tabular-nums',
                        s.id === selectedSessionId ? 'text-emerald-100' : 'text-slate-500',
                      )}
                    >
                      {s.session_date} · {s.start_time.slice(0, 5)} · {formatVnd(s.member_fee)}
                    </div>
                  </button>
                ))}
              </div>

              {selectedSession && (
                <SocialCourtBoardClient
                  clubId={clubId}
                  clubSlug={clubSlug}
                  clubName={clubName}
                  session={selectedSession}
                  courts={initialCourts}
                  initialEntries={initialEntries.filter((e) => e.session_id === selectedSession.id)}
                  initialMatches={initialMatches.filter((m) => m.session_id === selectedSession.id)}
                  initialCanteenItems={canteenItems}
                  initialDrinkOrders={clubOrders.filter(
                    (o) => o.session_id === selectedSession.id,
                  )}
                  clubMembers={clubMembers}
                  paymentChannel={paymentChannel}
                  isHost={effectiveIsHost}
                  onCourtsChanged={() => router.refresh()}
                />
              )}
            </>
          )}
        </div>
      </div>

      {effectiveIsHost && composerOpen && (
        <SocialSessionComposerModal
          clubId={clubId}
          courts={initialCourts}
          clubMembers={clubMembers}
          defaultFee={defaultSocialFee}
          defaultDivisionMode={divisionMode}
          defaultRatingSystem={ratingSystem}
          customRatingPresets={customRatingPresets}
          onClose={() => setComposerOpen(false)}
          onCreated={(created) => {
            setSessions((prev) => [created, ...prev]);
            setSelectedSessionId(created.id);
            setComposerOpen(false);
            router.refresh();
          }}
        />
      )}

      <VenuePaymentCollectSheet
        open={Boolean(hubPayTarget)}
        onClose={() => {
          if (!hubPayBusy) setHubPayTarget(null);
        }}
        title={
          hubPayTarget?.mode === 'edit'
            ? `Sửa PT đơn nước — ${hubPayTarget.order.customer_name}`
            : hubPayTarget
              ? `Thu đơn nước — ${hubPayTarget.order.customer_name}`
              : ''
        }
        subtitle={
          hubPayTarget
            ? `${hubPayTarget.order.delivery_location_label} • ${(hubPayTarget.order.items ?? []).map((i) => `${i.quantity}× ${i.item_name_snapshot}`).join(', ')}`
            : undefined
        }
        amountVnd={hubPayTarget?.order.total_amount_vnd ?? 0}
        initialMethod={
          hubPayTarget?.mode === 'edit'
            ? (hubPayTarget.order.payment_method ?? 'bank_transfer')
            : hubPayTarget?.order.payment_mode === 'cash_on_delivery'
              ? 'cash'
              : 'bank_transfer'
        }
        initialNote={hubPayTarget?.mode === 'edit' ? (hubPayTarget.order.payment_note ?? '') : ''}
        mode={hubPayTarget?.mode ?? 'collect'}
        busy={hubPayBusy}
        onUndoUnpaid={
          hubPayTarget?.mode === 'edit'
            ? async () => {
                setHubPayBusy(true);
                const { error } = await db.rpc('update_social_drink_order_status', {
                  p_order_id: hubPayTarget.order.id,
                  p_status: hubPayTarget.order.status,
                  p_payment_status: 'unpaid',
                });
                setHubPayBusy(false);
                if (error) {
                  setOrderNotice({ type: 'err', text: error.message });
                  return;
                }
                setHubPayTarget(null);
                setOrderNotice({
                  type: 'ok',
                  text: `Đã đặt lại Chưa thu đơn của ${hubPayTarget.order.customer_name}.`,
                });
                await reloadClubOrders();
              }
            : null
        }
        onConfirm={async ({ paymentMethod, paymentNote }) => {
          if (!hubPayTarget) return;
          setHubPayBusy(true);
          const { error } =
            hubPayTarget.mode === 'collect'
              ? await db.rpc('update_social_drink_order_status', {
                  p_order_id: hubPayTarget.order.id,
                  p_status: hubPayTarget.order.status,
                  p_payment_status: 'paid',
                  p_payment_method: paymentMethod,
                  p_payment_note: paymentNote || null,
                })
              : await db.rpc('update_venue_transaction_payment', {
                  p_club_id: clubId,
                  p_source_type: 'canteen_order',
                  p_record_id: hubPayTarget.order.id,
                  p_payment_method: paymentMethod,
                  p_payment_note: paymentNote || null,
                });
          setHubPayBusy(false);
          if (error) {
            setOrderNotice({ type: 'err', text: error.message });
            return;
          }
          setOrderNotice({
            type: 'ok',
            text:
              hubPayTarget.mode === 'collect'
                ? `Đã thu ${formatVnd(hubPayTarget.order.total_amount_vnd)} (${PAYMENT_METHOD_META[paymentMethod].label}) đơn của ${hubPayTarget.order.customer_name}!`
                : `Đã cập nhật đơn ${hubPayTarget.order.customer_name} → ${PAYMENT_METHOD_META[paymentMethod].label}!`,
          });
          setHubPayTarget(null);
          await reloadClubOrders();
        }}
      />
    </div>
  );
}
