'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Calendar,
  Coffee,
  Crown,
  CupSoda,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Newspaper,
  Plus,
  Settings,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  buildGoogleMapsDirectionsUrl,
  formatCourtTierRangeVi,
  type CanteenItemLite,
  type RatingPresetBand,
  type SocialDivisionMode,
  type SocialRatingSystem,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { useClubEntitlements } from '@/hooks/use-club-entitlements';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import {
  formatClubExpiryDateVN,
  type ClubEffectiveEntitlements,
} from '@/lib/clubs/club-entitlements';
import {
  canShowWebProUpgradeCta,
  formatClubCourtCountLabel,
} from '@/lib/clubs/club-type';
import {
  getDefaultVenueTab,
  hasAccessPermission,
  isAnyVenueOperator,
  normalizeVenueAccess,
  resolveVenueWorkspaceTabs,
  VENUE_STAFF_ROLE_META,
  type VenueAccessContext,
  type VenueActiveShiftLite,
  type VenueWorkspaceTabKey,
} from '@/lib/venue/venue-staff';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  COURT_STATUS_META,
  formatVnd,
  SURFACE_LABELS,
  type ClubCourtRow,
  type ClubMemberOption,
  type PaymentChannelInfo,
  type SocialCourtMatchRow,
  type SocialSessionEntryRow,
  type SocialSessionRow,
} from './venue-types';
import type { SocialDrinkOrderFull } from './SocialCourtBoardClient';
import type { ClubMemberRow, ClubTournamentItem } from '@/components/clubs/club-detail-client';
import { cn, ROLE_LABELS, STATUS_LABELS } from '@/lib/utils';

const SocialCourtBoardClient = dynamic(
  () => import('./SocialCourtBoardClient').then((m) => m.SocialCourtBoardClient),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải bảng điều hành Xé vé...
      </div>
    ),
  },
);

const ClubCourtsManager = dynamic(
  () => import('./ClubCourtsManager').then((m) => m.ClubCourtsManager),
  { ssr: false },
);

const VenueAssetRentalsTab = dynamic(
  () => import('./VenueAssetRentalsTab').then((m) => m.VenueAssetRentalsTab),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải quản lý cho thuê vợt &amp; thiết bị...
      </div>
    ),
  },
);

const ClubCanteenMenuManager = dynamic(
  () => import('./ClubCanteenMenuManager').then((m) => m.ClubCanteenMenuManager),
  { ssr: false },
);

const VenueCanteenInventoryTab = dynamic(
  () => import('./VenueCanteenInventoryTab').then((m) => m.VenueCanteenInventoryTab),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải tồn kho quầy nước...
      </div>
    ),
  },
);

const VenueRevenueReportTab = dynamic(
  () => import('./VenueRevenueReportTab').then((m) => m.VenueRevenueReportTab),
  { ssr: false },
);

const SocialSessionComposerModal = dynamic(
  () => import('./SocialSessionComposerModal').then((m) => m.SocialSessionComposerModal),
  { ssr: false },
);

const VenuePaymentCollectSheet = dynamic(
  () => import('./VenuePaymentCollectSheet').then((m) => m.VenuePaymentCollectSheet),
  { ssr: false },
);

const ClubUpgradeModal = dynamic(
  () => import('@/components/clubs/ClubUpgradeModal').then((m) => m.ClubUpgradeModal),
  { ssr: false },
);

const ZaloFeedPanel = dynamic(
  () => import('@/components/social/zalo-feed-panel').then((m) => m.ZaloFeedPanel),
  { ssr: false },
);

const ClubMemoriesTab = dynamic(
  () => import('@/components/clubs/club-memories-tab').then((m) => m.ClubMemoriesTab),
  { ssr: false },
);

const ClubFundPanel = dynamic(
  () => import('@/components/clubs/club-fund-panel').then((m) => m.ClubFundPanel),
  { ssr: false },
);

const VenueStaffManager = dynamic(
  () => import('./VenueStaffManager').then((m) => m.VenueStaffManager),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải quản lý nhân sự...
      </div>
    ),
  },
);

const ServerOrderBoard = dynamic(
  () => import('./ServerOrderBoard').then((m) => m.ServerOrderBoard),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải bảng đơn nước...
      </div>
    ),
  },
);

const StaffShiftPanel = dynamic(
  () => import('./StaffShiftPanel').then((m) => m.StaffShiftPanel),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải ca trực &amp; kiểm két...
      </div>
    ),
  },
);

export interface VenueHostClubInfo {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  venue_address: string | null;
  location_label: string | null;
  region_city: string | null;
  region_district: string | null;
  home_venue_name: string | null;
  home_maps_url: string | null;
  lat: number | null;
  lng: number | null;
  planned_court_count: number | null;
  venue_operating_hours: { open?: string; close?: string } | null;
  default_social_fee: number;
  default_court_division_mode: SocialDivisionMode;
  default_rating_system: SocialRatingSystem;
  custom_rating_presets: RatingPresetBand[];
}

export interface VenueHostClubWorkspaceProps {
  club: VenueHostClubInfo;
  myUserId: string;
  myRole: 'owner' | 'admin' | 'member';
  isPlatformAdmin: boolean;
  isHost: boolean;
  initialVenueAccess?: VenueAccessContext | null;
  initialEntitlements: ClubEffectiveEntitlements | null;
  initialCourts: ClubCourtRow[];
  initialSessions: SocialSessionRow[];
  initialEntries: SocialSessionEntryRow[];
  initialMatches: SocialCourtMatchRow[];
  initialCanteenItems: CanteenItemLite[];
  initialDrinkOrders: SocialDrinkOrderFull[];
  clubMembers: ClubMemberOption[];
  paymentChannel: PaymentChannelInfo | null;
  sessionEntryCounts: Record<string, number>;
  tournaments: ClubTournamentItem[];
  memberRows: ClubMemberRow[];
}

export function VenueHostClubWorkspace({
  club,
  myUserId,
  myRole,
  isPlatformAdmin,
  isHost,
  initialVenueAccess,
  initialEntitlements,
  initialCourts,
  initialSessions,
  initialEntries,
  initialMatches,
  initialCanteenItems,
  initialDrinkOrders,
  clubMembers,
  paymentChannel,
  sessionEntryCounts,
  tournaments,
  memberRows,
}: VenueHostClubWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const isAndroidApp = useIsAndroidPlayApp();
  const showWebUpgradeCta = canShowWebProUpgradeCta(isAndroidApp);

  const venueAccess = useMemo<VenueAccessContext>(() => {
    if (initialVenueAccess) return initialVenueAccess;
    const isTop = myRole === 'owner' || myRole === 'admin' || isPlatformAdmin;
    return normalizeVenueAccess({
      is_venue_host_club: true,
      is_venue_staff: false,
      is_owner_or_admin: isTop,
      permissions: isTop
        ? [
            'manage_courts',
            'manage_social_sessions',
            'manage_checkin',
            'collect_payments',
            'serve_orders',
            'manage_canteen_menu',
            'manage_bookings',
            'view_revenue_reports',
            'manage_staff',
          ]
        : [],
    });
  }, [initialVenueAccess, isPlatformAdmin, myRole]);

  const isTopAdmin =
    venueAccess.is_owner_or_admin || myRole === 'owner' || myRole === 'admin' || isPlatformAdmin;
  const isStaff = isHost || isAnyVenueOperator(venueAccess) || isTopAdmin;
  const { entitlements, hasFeature } = useClubEntitlements(club.id, initialEntitlements);
  const hasVenueFeature = hasFeature('venue_court_management');
  const effectiveIsHost = isStaff && hasVenueFeature;

  const canManageCourts = isTopAdmin || hasAccessPermission(venueAccess, 'manage_courts');
  const canManageSocial = isTopAdmin || hasAccessPermission(venueAccess, 'manage_social_sessions');
  const canCheckin = isTopAdmin || hasAccessPermission(venueAccess, 'manage_checkin');
  const canCollectPayments = isTopAdmin || hasAccessPermission(venueAccess, 'collect_payments');
  const canServeOrders = isTopAdmin || hasAccessPermission(venueAccess, 'serve_orders');
  const canManageMenu = isTopAdmin || hasAccessPermission(venueAccess, 'manage_canteen_menu');
  const canViewRevenue = isTopAdmin || hasAccessPermission(venueAccess, 'view_revenue_reports');
  const canManageStaff = isTopAdmin || hasAccessPermission(venueAccess, 'manage_staff');

  const primaryTabs = useMemo(() => resolveVenueWorkspaceTabs(venueAccess), [venueAccess]);
  const [activeTab, setActiveTab] = useState<VenueWorkspaceTabKey>(() =>
    getDefaultVenueTab(venueAccess),
  );
  const [activeShift, setActiveShift] = useState<VenueActiveShiftLite | null>(
    venueAccess.active_shift,
  );
  const [pendingVerifyShiftsCount, setPendingVerifyShiftsCount] = useState(0);
  const [communitySubTab, setCommunitySubTab] = useState<
    'feed' | 'memories' | 'tournaments' | 'fund' | 'members'
  >('feed');
  const [canteenSubTab, setCanteenSubTab] = useState<'orders' | 'menu' | 'inventory'>('orders');
  const [courtsSubTab, setCourtsSubTab] = useState<'courts' | 'rentals'>('courts');

  const [courts, setCourts] = useState<ClubCourtRow[]>(initialCourts);
  const [sessions, setSessions] = useState<SocialSessionRow[]>(initialSessions);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessions.find((s) => s.status === 'in_progress' || s.status === 'open')?.id ??
      initialSessions[0]?.id ??
      null,
  );
  const [divisionMode, setDivisionMode] = useState<SocialDivisionMode>(
    club.default_court_division_mode,
  );
  const [ratingSystem, setRatingSystem] = useState<SocialRatingSystem>(club.default_rating_system);
  const [canteenItems, setCanteenItems] = useState<CanteenItemLite[]>(initialCanteenItems);
  const [clubOrders, setClubOrders] = useState<SocialDrinkOrderFull[]>(initialDrinkOrders);

  const [composerOpen, setComposerOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [quickSeeding, setQuickSeeding] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [hubPayTarget, setHubPayTarget] = useState<{
    mode: 'collect' | 'edit';
    order: SocialDrinkOrderFull;
  } | null>(null);
  const [hubPayBusy, setHubPayBusy] = useState(false);

  const hasHistoricalData = courts.length > 0 || sessions.length > 0;
  const selectedSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  const openSessionsForPlayers = useMemo(
    () => sessions.filter((s) => s.status === 'open' || s.status === 'in_progress'),
    [sessions],
  );

  const pendingOrdersCount = useMemo(
    () =>
      clubOrders.filter(
        (o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'delivering',
      ).length,
    [clubOrders],
  );

  const canSubscribeOrders =
    hasVenueFeature && (canServeOrders || canCollectPayments || canViewRevenue);

  const reloadClubOrders = useCallback(async () => {
    if (!canSubscribeOrders) return;
    const { data } = await db.rpc('list_club_live_canteen_orders', {
      p_club_id: club.id,
      p_session_id: selectedSessionId,
    });
    if (Array.isArray(data?.orders)) {
      setClubOrders(data.orders as SocialDrinkOrderFull[]);
    }
  }, [canSubscribeOrders, club.id, db, selectedSessionId]);

  useRealtimeResync(
    `venue-workspace-orders-${club.id}`,
    reloadClubOrders,
    canSubscribeOrders
      ? [
          { event: '*', table: 'social_drink_orders', filter: `club_id=eq.${club.id}` },
          { event: '*', table: 'social_drink_order_items' },
        ]
      : [],
  );

  const handleQuickSeedPlannedCourts = async () => {
    const count = Math.min(Math.max(Number(club.planned_court_count ?? 4), 1), 30);
    if (!effectiveIsHost || quickSeeding) return;
    setQuickSeeding(true);
    setNotice(null);
    try {
      const half = Math.ceil(count / 2);
      for (let i = 1; i <= count; i++) {
        const isLow = i <= half && count >= 2;
        const { error } = await db.rpc('upsert_club_court', {
          p_club_id: club.id,
          p_court_number: i,
          p_name: `Sân ${i}`,
          p_surface_type: 'outdoor_covered',
          p_min_skill_tier: isLow ? 1 : count >= 2 ? 3 : 1,
          p_max_skill_tier: isLow ? 2 : 4,
          p_hourly_rate: 120000,
          p_is_active: true,
          p_sort_order: i,
        });
        if (error) {
          setNotice({ type: 'err', text: error.message });
          return;
        }
      }
      const { data: freshCourts } = await db
        .from('club_courts')
        .select('*')
        .eq('club_id', club.id)
        .order('sort_order', { ascending: true })
        .order('court_number', { ascending: true });
      if (Array.isArray(freshCourts)) {
        setCourts(freshCourts as ClubCourtRow[]);
      }
      setNotice({ type: 'ok', text: `⚡ Đã khởi tạo nhanh ${count} sân sẵn sàng vận hành!` });
      router.refresh();
    } finally {
      setQuickSeeding(false);
    }
  };

  const directionsUrl =
    club.home_maps_url ||
    (club.lat != null && club.lng != null
      ? buildGoogleMapsDirectionsUrl(
          club.lat,
          club.lng,
          club.venue_address || club.home_venue_name || club.name,
        )
      : null);

  const addressDisplay =
    club.venue_address ||
    club.home_venue_name ||
    [club.region_district, club.region_city].filter(Boolean).join(', ') ||
    club.location_label ||
    'Chưa cập nhật địa chỉ';

  const operatingHoursLabel = `${club.venue_operating_hours?.open ?? '05:00'} – ${club.venue_operating_hours?.close ?? '22:30'}`;
  const courtCountLabel = formatClubCourtCountLabel(
    courts.filter((c) => c.is_active).length,
    club.planned_court_count,
  );
  const activeMembers = memberRows.filter((m) => m.status === 'active');

  const renderProActivationCard = (contextText: string) => (
    <div
      data-testid="venue-host-pro-activation-card"
      className="rounded-3xl border border-[#C9A227]/60 bg-gradient-to-br from-[#FFFBEB] to-white p-5 space-y-3 shadow-xs"
    >
      <div className="flex items-start gap-3">
        <div className="h-11 w-11 shrink-0 rounded-2xl bg-[#0F3D2E] text-[#FDE68A] flex items-center justify-center">
          <Crown className="h-5 w-5" />
        </div>
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-extrabold text-[#0F3D2E]">
            🚀 Kích hoạt Hệ Điều Hành Cụm Sân (CLB Pro)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">{contextText}</p>
        </div>
      </div>

      {showWebUpgradeCta ? (
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            data-testid="open-venue-pro-upgrade-btn"
            onClick={() => setUpgradeOpen(true)}
            className="min-h-[46px] px-5 rounded-2xl bg-[#C9A227] hover:brightness-105 text-[#0F3D2E] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Crown className="h-4 w-4" />
            <span>💎 Kích hoạt gói CLB Pro (VietQR)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('community')}
            className="min-h-[46px] px-4 rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            Dùng tab Cộng đồng trước
          </button>
        </div>
      ) : (
        <div
          data-testid="twa-venue-plan-status-notice"
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700"
        >
          Trạng thái gói: <strong>Chưa kích hoạt CLB Pro</strong>. Bạn có thể quản lý và nâng cấp gói
          CLB trên trình duyệt web <strong>pickgo.live</strong>. Tab Cộng đồng vẫn hoạt động bình
          thường.
        </div>
      )}
    </div>
  );

  return (
    <div
      data-testid="venue-host-club-workspace"
      className="min-h-screen bg-[#F8FAFC] pb-24 space-y-3"
    >
      {/* Hero Header */}
      <section className="mx-3 mt-3 md:mx-0 md:mt-0 rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-4 sm:p-5 shadow-md space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/clubs"
            className="min-h-[38px] px-3 rounded-full bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>CLB</span>
          </Link>

          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/25 border border-[#C9A227]/50 px-2.5 py-1 text-[10.5px] font-extrabold text-[#FDE68A]">
              <Sparkles className="w-3 h-3" />
              🏟️ CỤM SÂN CHÍNH THỨC
            </span>
            {isTopAdmin && (
              <Link
                href={`/clubs/${club.id}/settings`}
                aria-label="Cài đặt Cụm Sân"
                data-testid="venue-host-settings-gear-btn"
                className="min-h-[44px] min-w-[44px] -my-1 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white"
              >
                <Settings className="w-4 h-4" />
              </Link>
            )}
          </div>
        </div>

        <div className="flex items-start gap-3.5">
          <div className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 rounded-2xl border-2 border-[#C9A227] bg-white/10 overflow-hidden flex items-center justify-center font-extrabold text-lg text-[#FDE68A]">
            {club.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolveMediaUrl(club.logo_url) ?? club.logo_url}
                alt={club.name}
                className="h-full w-full object-cover"
              />
            ) : (
              club.name.slice(0, 2).toUpperCase()
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight leading-snug">
                {club.name}
              </h1>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold border',
                  entitlements?.is_trial &&
                    (entitlements.trial_days_remaining ?? 0) > 0 &&
                    !entitlements.is_expired
                    ? 'bg-[#C9A227]/30 text-[#FEF3C7] border-[#C9A227]/60'
                    : hasVenueFeature
                      ? 'bg-[#ECFDF5]/20 text-[#A7F3D0] border-emerald-300/40'
                      : entitlements?.trial_expired
                        ? 'bg-rose-500/20 text-rose-100 border-rose-300/40'
                        : entitlements?.is_expired
                          ? 'bg-rose-500/20 text-rose-100 border-rose-300/40'
                          : 'bg-amber-400/20 text-[#FDE68A] border-[#C9A227]/50',
                )}
              >
                {entitlements?.is_trial &&
                (entitlements.trial_days_remaining ?? 0) > 0 &&
                !entitlements.is_expired
                  ? `🎁 Dùng thử • Còn ${entitlements.trial_days_remaining} ngày`
                  : hasVenueFeature
                    ? '✓ Đang vận hành • CLB Pro'
                    : entitlements?.trial_expired
                      ? '🔒 Hết dùng thử'
                      : entitlements?.is_expired
                        ? '⏳ Hết hạn Pro'
                        : '⏳ Chưa kích hoạt vận hành'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-100/95">
              <span className="inline-flex items-center gap-1 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[#C9A227] shrink-0" />
                <span className="truncate max-w-[220px] sm:max-w-sm">{addressDisplay}</span>
              </span>
              <span className="tabular-nums">🕒 {operatingHoursLabel}</span>
              {courtCountLabel && <span className="font-bold text-[#FDE68A]">🏟️ {courtCountLabel}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {directionsUrl && (
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/15 hover:bg-white/25 px-3 text-[11.5px] font-bold text-white"
                >
                  <span>🗺️ Chỉ đường</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {effectiveIsHost && canManageSocial && (
                <button
                  type="button"
                  data-testid="venue-workspace-create-session-btn"
                  onClick={() => setComposerOpen(true)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#C9A227] hover:brightness-105 px-3 text-[11.5px] font-extrabold text-[#0F3D2E]"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Mở ca Xé vé mới</span>
                </button>
              )}
              {venueAccess.is_venue_staff && !isTopAdmin && venueAccess.staff_role && (
                <span
                  data-testid="venue-staff-role-badge"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-full bg-white/15 border border-white/25 px-3 text-[11px] font-extrabold text-[#FDE68A]"
                >
                  {VENUE_STAFF_ROLE_META[venueAccess.staff_role].emoji}{' '}
                  {venueAccess.display_title || VENUE_STAFF_ROLE_META[venueAccess.staff_role].label}
                  {activeShift ? ' • 🟢 Đang trực' : ''}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Smart 7-Day Trial Countdown Banner (Top Admin Only) */}
      {isTopAdmin &&
        entitlements?.is_trial &&
        (entitlements.trial_days_remaining ?? 0) > 0 &&
        !entitlements.is_expired && (
          <div
            data-testid="venue-trial-countdown-banner"
            className={cn(
              'mx-3 md:mx-0 rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs',
              (entitlements.trial_days_remaining ?? 0) <= 2
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]',
            )}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-extrabold leading-snug">
                {(entitlements.trial_days_remaining ?? 0) <= 2
                  ? `⏳ Sắp hết hạn dùng thử • Còn ${entitlements.trial_days_remaining} ngày`
                  : `🎁 Đang dùng thử CLB Pro • Còn ${entitlements.trial_days_remaining} ngày (đến ${formatClubExpiryDateVN(entitlements.expires_at).slice(0, 5)})`}
              </p>
              {showWebUpgradeCta ? (
                <p className="text-[10.5px] opacity-80">
                  Cộng dồn số ngày dùng thử còn lại khi nâng cấp gói Pro.
                </p>
              ) : (
                <p className="text-[10.5px] opacity-80">Quản lý gói trên web pickgo.live</p>
              )}
            </div>
            {showWebUpgradeCta && (
              <button
                type="button"
                data-testid="trial-banner-upgrade-btn"
                onClick={() => setUpgradeOpen(true)}
                className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3.5 text-xs font-extrabold text-white shrink-0"
              >
                Nâng cấp Pro
              </button>
            )}
          </div>
        )}

      {/* Expired Trial / Expired Pro / Free Historical Read-Only Banner */}
      {isStaff &&
        !hasVenueFeature &&
        (hasHistoricalData || Boolean(entitlements?.trial_expired) || Boolean(entitlements?.is_expired)) && (
          <div
            data-testid="venue-expired-readonly-banner"
            className="mx-3 md:mx-0 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <Lock className="h-4 w-4 shrink-0 text-[#D97706] mt-0.5" />
              <span>
                {entitlements?.trial_expired
                  ? '🔒 Gói dùng thử 7 ngày đã kết thúc — Dữ liệu sân, ca xé vé và đối soát doanh thu vẫn được lưu an toàn ở chế độ Chỉ xem.'
                  : entitlements?.is_expired
                    ? 'Gói CLB Pro đã hết hạn — Dữ liệu Cụm Sân, ca Xé vé & đối soát Doanh thu đang ở chế độ Chỉ xem.'
                    : 'CLB đang dùng gói Free — Dữ liệu Cụm Sân lịch sử đang ở chế độ Chỉ xem.'}
              </span>
            </div>
            {isTopAdmin && showWebUpgradeCta ? (
              <button
                type="button"
                onClick={() => setUpgradeOpen(true)}
                className="min-h-[40px] rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43] shrink-0"
              >
                {entitlements?.is_expired && !entitlements?.trial_expired ? 'Gia hạn ngay' : 'Nâng cấp Pro'}
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-amber-900">Quản lý gói trên web</span>
            )}
          </div>
        )}

      {/* Primary Tabs Bar */}
      <nav
        data-testid="venue-host-primary-tabs"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 md:px-0 py-0.5"
      >
        {primaryTabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              data-testid={`venue-primary-tab-${t.key}`}
              onClick={() => setActiveTab(t.key)}
              className={cn(
                'min-h-[44px] px-3.5 rounded-full text-xs font-extrabold border transition whitespace-nowrap shrink-0 inline-flex items-center gap-1.5',
                active
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
              )}
            >
              <span>{t.label}</span>
              {t.key === 'canteen' && isStaff && pendingOrdersCount > 0 && (
                <span className="rounded-full bg-[#C81E3A] text-white px-1.5 py-0.5 text-[10px] leading-none font-extrabold tabular-nums">
                  {pendingOrdersCount}
                </span>
              )}
              {t.key === 'staff' && canManageStaff && pendingVerifyShiftsCount > 0 && (
                <span className="rounded-full bg-[#C81E3A] text-white px-1.5 py-0.5 text-[10px] leading-none font-extrabold tabular-nums">
                  {pendingVerifyShiftsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Notice toast */}
      {notice && (
        <div
          className={cn(
            'mx-3 md:mx-0 rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Content Area */}
      <div className="px-3 md:px-0 space-y-3">
        {/* New Free venue_host activation banner on operational tabs (top admin only) */}
        {isTopAdmin && !hasVenueFeature && !hasHistoricalData && activeTab !== 'community' && (
          renderProActivationCard(
            'Hồ sơ Cụm Sân đã sẵn sàng! Kích hoạt gói CLB Pro để tạo sân vật lý, mở ca Xé vé Social, xếp sân tự động, vận hành Quầy nước & đối soát Doanh thu Tiền mặt / Chuyển khoản.',
          )
        )}

        {/* TAB 1: SOCIAL / CHECKIN (CASHIER) */}
        {(activeTab === 'social' || activeTab === 'checkin') && (
          isStaff ? (
            !hasVenueFeature && !hasHistoricalData ? null : sessions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
                <p className="text-sm font-bold text-[#0F172A]">Chưa có ca Xé vé nào</p>
                <p className="text-xs text-slate-500">
                  Mở ca đầu tiên để check-in, xếp sân tự động theo 4 Bậc Vợt / PVNA và thu tiền Mặt
                  hoặc Chuyển khoản.
                </p>
                {effectiveIsHost && canManageSocial && (
                  <button
                    type="button"
                    onClick={() => setComposerOpen(true)}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F3D2E] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4 text-[#C9A227]" />
                    <span>Mở ca Xé vé đầu tiên</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {sessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSessionId(s.id)}
                      className={cn(
                        'min-h-[44px] px-3.5 rounded-2xl border text-left shrink-0 transition',
                        s.id === selectedSessionId
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-800 border-slate-200',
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
                    key={`${selectedSession.id}-${activeTab}`}
                    clubId={club.id}
                    clubSlug={club.slug}
                    clubName={club.name}
                    session={selectedSession}
                    courts={courts}
                    initialEntries={initialEntries.filter(
                      (e) => e.session_id === selectedSession.id,
                    )}
                    initialMatches={initialMatches.filter(
                      (m) => m.session_id === selectedSession.id,
                    )}
                    initialCanteenItems={canteenItems}
                    initialDrinkOrders={clubOrders.filter(
                      (o) => o.session_id === selectedSession.id,
                    )}
                    clubMembers={clubMembers}
                    paymentChannel={paymentChannel}
                    isHost={effectiveIsHost && (canManageSocial || canCheckin || canCollectPayments)}
                    initialSubTab={activeTab === 'checkin' ? 'checkin' : 'board'}
                    onCourtsChanged={() => router.refresh()}
                  />
                )}
              </div>
            )
          ) : (
            /* Regular member / player view: 🔥 Xé vé hôm nay */
            <div className="space-y-3" data-testid="venue-member-open-sessions">
              {openSessionsForPlayers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-2">
                  <p className="text-sm font-bold text-[#0F172A]">
                    Hiện chưa có ca Xé vé nào đang mở
                  </p>
                  <p className="text-xs text-slate-500">
                    Theo dõi Bảng tin hoặc quay lại sau khi Chủ Sân mở ca mới nhé!
                  </p>
                </div>
              ) : (
                openSessionsForPlayers.map((s) => {
                  const used = sessionEntryCounts[s.id] ?? 0;
                  const remaining = Math.max(0, Number(s.max_players ?? 0) - used);
                  return (
                    <article
                      key={s.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="inline-flex items-center rounded-full bg-[#ECFDF5] border border-emerald-200 px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E]">
                            {s.status === 'in_progress' ? '🔴 Đang diễn ra' : '🟢 Đang nhận khách'}
                          </span>
                          <h3 className="text-base font-extrabold text-[#0F172A] mt-1">
                            {s.title}
                          </h3>
                          <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                            {s.session_date} · {s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                            {formatVnd(s.member_fee)}
                          </p>
                          <p className="text-[11px] font-bold text-amber-800 tabular-nums">
                            Còn {remaining}/{s.max_players} suất
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Link
                          href={`/social/${s.public_slug}`}
                          className="min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                        >
                          <span>🏓 Đăng ký 1 chạm</span>
                        </Link>
                        <Link
                          href={`/social/${s.public_slug}#canteen`}
                          className="min-h-[46px] rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] text-[#8A6D0B] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                        >
                          <Coffee className="w-4 h-4" />
                          <span>🥤 Gọi nước ra sân</span>
                        </Link>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )
        )}

        {/* TAB 2: COURTS */}
        {activeTab === 'courts' && (
          isStaff && canManageCourts ? (
            !hasVenueFeature && !hasHistoricalData ? null : (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setCourtsSubTab('courts')}
                    className={cn(
                      'min-h-[38px] px-4 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                      courtsSubTab === 'courts'
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200',
                    )}
                  >
                    🏟️ Danh sách sân ({courts.length})
                  </button>
                  <button
                    type="button"
                    data-testid="courts-rentals-subtab-btn"
                    onClick={() => setCourtsSubTab('rentals')}
                    className={cn(
                      'min-h-[38px] px-4 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                      courtsSubTab === 'rentals'
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200',
                    )}
                  >
                    🎾 Cho thuê đồ
                  </button>
                </div>

                {courtsSubTab === 'rentals' ? (
                  <VenueAssetRentalsTab
                    clubId={club.id}
                    courts={courts}
                    sessionEntries={
                      selectedSession
                        ? initialEntries.filter((e) => e.session_id === selectedSession.id)
                        : []
                    }
                    activeSessionId={selectedSessionId}
                    canManageAssets={isTopAdmin || canManageCourts}
                    canCollectPayments={isTopAdmin || canCollectPayments}
                    hasVenueFeature={hasVenueFeature}
                    onRentalsChanged={() => router.refresh()}
                  />
                ) : (
                  <>
                    {effectiveIsHost &&
                      courts.length === 0 &&
                      (club.planned_court_count ?? 0) > 0 && (
                        <div className="rounded-2xl border border-[#C9A227]/50 bg-[#FFFBEB] p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs font-semibold text-amber-950">
                            Hồ sơ đã khai báo dự kiến{' '}
                            <strong className="tabular-nums">{club.planned_court_count} sân</strong>.
                            Tạo ngay toàn bộ sân Sân 1 → Sân {club.planned_court_count} chỉ với 1 chạm!
                          </div>
                          <button
                            type="button"
                            disabled={quickSeeding}
                            data-testid="quick-seed-planned-courts-btn"
                            onClick={() => void handleQuickSeedPlannedCourts()}
                            className="min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                          >
                            {quickSeeding ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Zap className="w-4 h-4 text-[#C9A227]" />
                            )}
                            <span>⚡ Tạo nhanh {club.planned_court_count} sân</span>
                          </button>
                        </div>
                      )}

                    <ClubCourtsManager
                      clubId={club.id}
                      courts={courts}
                      isHost={effectiveIsHost}
                      activeSessionSlug={selectedSession?.public_slug ?? null}
                      divisionMode={divisionMode}
                      ratingSystem={ratingSystem}
                      customRatingPresets={club.custom_rating_presets}
                      onDivisionSettingsChange={(mode, sys) => {
                        setDivisionMode(mode);
                        setRatingSystem(sys);
                      }}
                      onChanged={() => {
                        void db
                          .from('club_courts')
                          .select('*')
                          .eq('club_id', club.id)
                          .order('sort_order', { ascending: true })
                          .order('court_number', { ascending: true })
                          .then((res: { data: ClubCourtRow[] | null }) => {
                            if (Array.isArray(res.data)) setCourts(res.data);
                          });
                        router.refresh();
                      }}
                    />
                  </>
                )}
              </div>
            )
          ) : (
            /* Regular member view: Read-only Courts & Pricing */
            <div className="space-y-3" data-testid="venue-member-courts-list">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-[#0F3D2E]">
                  🏟️ Thông tin cụm sân &amp; Giờ mở cửa
                </h3>
                <p className="text-xs text-slate-600">
                  📍 {addressDisplay} · 🕒 {operatingHoursLabel}
                </p>
                {directionsUrl && (
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#ECFDF5] border border-emerald-200 px-3.5 text-xs font-bold text-[#0F3D2E]"
                  >
                    <span>🗺️ Chỉ đường Google Maps</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {courts.filter((c) => c.is_active).length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                  {club.planned_court_count
                    ? `Cụm sân dự kiến gồm ${club.planned_court_count} sân — Chủ Sân đang hoàn tất danh sách sân chi tiết.`
                    : 'Chưa có danh sách sân chi tiết.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {courts
                    .filter((c) => c.is_active)
                    .map((court) => {
                      const statusMeta = COURT_STATUS_META[court.status] ?? COURT_STATUS_META.available;
                      return (
                        <div
                          key={court.id}
                          className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-extrabold text-[#0F172A]">
                              {court.name}
                            </span>
                            <span
                              className={cn(
                                'rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                                statusMeta.badgeClass,
                              )}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {SURFACE_LABELS[court.surface_type]} ·{' '}
                            {formatCourtTierRangeVi(court.min_skill_tier, court.max_skill_tier)}
                          </p>
                          <p className="text-xs font-extrabold text-[#0F3D2E] tabular-nums">
                            {court.hourly_rate > 0
                              ? `${formatVnd(court.hourly_rate)}/giờ`
                              : 'Liên hệ lễ tân'}
                          </p>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )
        )}

        {/* TAB: BOOKINGS (CASHIER) */}
        {activeTab === 'bookings' && isStaff && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-2">
            <Calendar className="h-7 w-7 mx-auto text-slate-300" />
            <p className="text-sm font-extrabold text-[#0F172A]">Lịch đặt sân theo giờ</p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Phân hệ đặt sân theo giờ đang sẵn sàng kết nối. Hiện tại bạn có thể thu vé Xé vé &amp;
              xử lý đơn nước tại tab <strong>Thu vé</strong> và <strong>Đơn nước</strong>.
            </p>
          </div>
        )}

        {/* TAB 3: CANTEEN (STAFF WITH serve_orders / collect_payments) */}
        {activeTab === 'canteen' && isStaff && (canServeOrders || canCollectPayments || canManageMenu) && (
          !hasVenueFeature && !hasHistoricalData ? null : (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => setCanteenSubTab('orders')}
                  className={cn(
                    'min-h-[38px] px-4 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                    canteenSubTab === 'orders'
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-700 border-slate-200',
                  )}
                >
                  Đơn trực tiếp ({pendingOrdersCount})
                </button>
                {canManageMenu && (
                  <button
                    type="button"
                    onClick={() => setCanteenSubTab('menu')}
                    className={cn(
                      'min-h-[38px] px-4 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                      canteenSubTab === 'menu'
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200',
                    )}
                  >
                    Menu quầy ({canteenItems.length})
                  </button>
                )}
                <button
                  type="button"
                  data-testid="canteen-inventory-subtab-btn"
                  onClick={() => setCanteenSubTab('inventory')}
                  className={cn(
                    'min-h-[38px] px-4 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                    canteenSubTab === 'inventory'
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-700 border-slate-200',
                  )}
                >
                  📦 Tồn kho
                </button>
              </div>

              {canManageMenu && canteenSubTab === 'menu' ? (
                <ClubCanteenMenuManager
                  clubId={club.id}
                  initialItems={canteenItems}
                  isHost={effectiveIsHost && canManageMenu}
                  canSeeCost={isTopAdmin || canViewRevenue}
                  onChanged={() => router.refresh()}
                />
              ) : canteenSubTab === 'inventory' ? (
                <VenueCanteenInventoryTab
                  clubId={club.id}
                  canRestock={isTopAdmin || canManageMenu}
                  hasVenueFeature={hasVenueFeature}
                  onInventoryChanged={() => router.refresh()}
                />
              ) : (
                <ServerOrderBoard
                  clubId={club.id}
                  sessionId={selectedSessionId}
                  orders={clubOrders}
                  courts={courts}
                  canteenItems={canteenItems}
                  canServeOrders={effectiveIsHost && canServeOrders}
                  canCollectPayments={effectiveIsHost && canCollectPayments}
                  canManageMenu={effectiveIsHost && canManageMenu}
                  onOrdersChanged={reloadClubOrders}
                  onItemsChanged={(next) => setCanteenItems(next)}
                  onCollectOrder={(order, mode) => setHubPayTarget({ mode, order })}
                />
              )}
            </div>
          )
        )}

        {/* TAB 4: REVENUE (OWNER / ADMIN / VENUE_MANAGER ONLY) */}
        {activeTab === 'revenue' && isStaff && canViewRevenue && (
          !hasVenueFeature && !hasHistoricalData ? null : (
            <VenueRevenueReportTab
              clubId={club.id}
              clubName={club.name}
              canSyncLedger={effectiveIsHost && canCollectPayments}
            />
          )
        )}

        {/* TAB: STAFF MANAGEMENT (OWNER / ADMIN / VENUE_MANAGER ONLY) */}
        {activeTab === 'staff' && isStaff && canManageStaff && (
          <VenueStaffManager
            clubId={club.id}
            clubSlug={club.slug}
            clubName={club.name}
            clubMembers={clubMembers}
            isTopAdmin={isTopAdmin}
            hasVenueFeature={hasVenueFeature}
            onPendingVerifyCountChange={setPendingVerifyShiftsCount}
          />
        )}

        {/* TAB: PERSONAL SHIFT & CASH-DRAWER HANDOVER */}
        {activeTab === 'shifts' && isStaff && (
          <StaffShiftPanel
            clubId={club.id}
            initialActiveShift={activeShift}
            hasVenueFeature={hasVenueFeature}
            onShiftChanged={setActiveShift}
          />
        )}

        {/* TAB 5: COMMUNITY (ALWAYS AVAILABLE, EVEN ON FREE PLAN) */}
        {activeTab === 'community' && (
          <div className="space-y-3" data-testid="venue-community-tab">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {(
                [
                  { key: 'feed', label: '📰 Bảng tin' },
                  { key: 'memories', label: '📸 Bảo tàng ảnh' },
                  { key: 'tournaments', label: `🏆 Giải đấu (${tournaments.length})` },
                  ...(isTopAdmin
                    ? ([
                        { key: 'fund', label: '💰 Quỹ CLB' },
                        { key: 'members', label: `👥 Thành viên (${activeMembers.length})` },
                      ] as const)
                    : ([] as const)),
                ] as const
              ).map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => setCommunitySubTab(sub.key)}
                  className={cn(
                    'min-h-[38px] px-3.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
                    communitySubTab === sub.key
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-700 border-slate-200',
                  )}
                >
                  {sub.label}
                </button>
              ))}
            </div>

            {communitySubTab === 'feed' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <Link
                    href={`/clubs/${club.id}/chat`}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Chat nhóm</span>
                  </Link>
                  <Link
                    href={`/clubs/${club.id}/activities`}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Lịch sinh hoạt</span>
                  </Link>
                  <Link
                    href={`/clubs/${club.id}/water-matches`}
                    className="min-h-[44px] rounded-xl border border-[#C9A227]/50 bg-[#FFFBEB] px-2 text-xs font-bold text-[#8A6D0B] flex items-center justify-center gap-1"
                  >
                    <CupSoda className="w-3.5 h-3.5" />
                    <span>Kèo nước</span>
                  </Link>
                </div>
                <ZaloFeedPanel clubId={club.id} isStaff={isStaff} />
              </div>
            )}

            {communitySubTab === 'memories' && (
              <ClubMemoriesTab
                clubId={club.id}
                clubName={club.name}
                isStaff={isStaff}
                currentUserId={myUserId}
              />
            )}

            {communitySubTab === 'tournaments' && (
              <div className="space-y-2.5">
                {isStaff && (
                  <Link
                    href={`/clubs/${club.id}/tournaments/new`}
                    className="w-full min-h-[46px] rounded-2xl bg-[#0F3D2E] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-4 h-4 text-[#C9A227]" />
                    <span>Tạo giải đấu tổ chức tại sân</span>
                  </Link>
                )}
                {tournaments.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                    Chưa có giải đấu nào được tổ chức tại cụm sân.
                  </div>
                ) : (
                  tournaments.map((t) => (
                    <Link
                      key={t.id}
                      href={`/tournaments/${t.id}`}
                      className="block rounded-2xl border border-slate-200 bg-white p-3.5 space-y-1 hover:border-[#0F3D2E]/40 transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-[#0F172A] truncate">
                          <Trophy className="inline w-4 h-4 text-[#C9A227] mr-1" />
                          {t.name}
                        </span>
                        <span className="text-[10.5px] font-bold text-slate-500 shrink-0">
                          {STATUS_LABELS[t.status] ?? t.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {t.start_date} · {t.location} · {t.court_count} sân
                      </p>
                    </Link>
                  ))
                )}
              </div>
            )}

            {communitySubTab === 'fund' && isTopAdmin && (
              <ClubFundPanel clubId={club.id} isAdmin={isTopAdmin} />
            )}

            {communitySubTab === 'members' && isTopAdmin && (
              <div className="space-y-2.5">
                <Link
                  href={`/clubs/${club.id}/members`}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white text-xs font-extrabold text-[#0F3D2E] inline-flex items-center justify-center gap-1.5"
                >
                  <Users className="w-4 h-4" />
                  <span>Mở quản lý đầy đủ ({activeMembers.length} thành viên)</span>
                </Link>
                <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {activeMembers.slice(0, 12).map((m) => (
                    <div key={m.membershipId} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">{m.name}</span>
                      <span className="text-[10.5px] font-semibold text-slate-500 shrink-0">
                        {ROLE_LABELS[m.role] ?? m.role}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lazy Modals */}
      {showWebUpgradeCta && upgradeOpen && (
        <ClubUpgradeModal
          open={upgradeOpen}
          onClose={() => setUpgradeOpen(false)}
          clubId={club.id}
          clubName={club.name}
        />
      )}

      {effectiveIsHost && canManageSocial && composerOpen && (
        <SocialSessionComposerModal
          clubId={club.id}
          courts={courts}
          clubMembers={clubMembers}
          defaultFee={club.default_social_fee}
          defaultDivisionMode={divisionMode}
          defaultRatingSystem={ratingSystem}
          customRatingPresets={club.custom_rating_presets}
          onClose={() => setComposerOpen(false)}
          onCreated={(created) => {
            setSessions((prev) => [created, ...prev]);
            setSelectedSessionId(created.id);
            setActiveTab('social');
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
                  p_club_id: club.id,
                  p_source_type: 'canteen_order',
                  p_record_id: hubPayTarget.order.id,
                  p_payment_method: paymentMethod,
                  p_payment_note: paymentNote || null,
                });
          setHubPayBusy(false);
          if (error) {
            setNotice({ type: 'err', text: error.message });
            return;
          }
          setHubPayTarget(null);
          await reloadClubOrders();
        }}
      />
    </div>
  );
}
