'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  MapPin,
  Plus,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { formatDistanceVi, normalizeVnRegionName } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, ROLE_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  HUB_AVATAR_CLASS,
  HUB_CARD_CLASS,
  HUB_STATUS_PILL_BASE,
  HUB_STATUS_PILL_TONES,
  HubHeroCard,
  HubPageFrame,
  HubSearchAndFilterBar,
} from '@/components/layout/hub-template';
import { ClubActionCenter, type PendingJoinRequestItem } from './club-action-center';
import { SuperAdminClubBypassToggle } from '@/components/clubs/super-admin-club-bypass-toggle';
import { LocationGateCard } from '@/components/clubs/location-gate-card';
import {
  LocationFilterSheet,
  type GeoFilterValue,
  type LocationMode,
} from '@/components/clubs/location-filter-sheet';
import type { ArchiveClubTarget } from '@/components/clubs/admin-archive-club-sheet';

const AdminArchiveClubSheet = dynamic(
  () =>
    import('@/components/clubs/admin-archive-club-sheet').then((m) => m.AdminArchiveClubSheet),
  { ssr: false },
);

export interface MyClubItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  role: string;
  club_type?: 'community' | 'venue_host';
  planned_court_count?: number | null;
  active_courts_count?: number;
  open_social_sessions_count?: number;
  planBadge?: 'free' | 'pro' | 'enterprise' | 'expired' | null;
}

export interface RecruitingClubItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  description: string | null;
  club_type?: 'community' | 'venue_host';
  planned_court_count?: number | null;
  venue_address?: string | null;
  active_courts_count?: number;
  open_social_sessions_count?: number;
  location_label: string | null;
  region_city?: string | null;
  region_district?: string | null;
  home_venue_name?: string | null;
  home_maps_url?: string | null;
  recruiting_note: string | null;
  require_member_approval: boolean;
  member_count: number;
  my_status: string | null;
  my_role: string | null;
  distance_km?: number | null;
  has_geo_pin?: boolean;
  planBadge?: 'free' | 'pro' | 'enterprise' | 'expired' | null;
}

export interface InitialGeoState {
  isNewUser: boolean;
  locationRequired: boolean;
  effectiveMode: LocationMode;
  effectiveScope: 'nearby' | 'all';
  effectiveRadiusKm: number;
  effectiveCity: string | null;
  effectiveDistrict: string | null;
}

interface DashboardClientProps {
  currentUserId: string;
  userName: string;
  isPlatformAdmin?: boolean;
  superAdminClubBypassEnabled?: boolean;
  myClubs: MyClubItem[];
  recruitingClubs: RecruitingClubItem[];
  pendingJoinRequests: PendingJoinRequestItem[];
  initialGeo?: InitialGeoState;
}

type ClubFilterKey = 'all' | 'mine' | 'open' | 'approval';
type ClubTypeFilterKey = 'all' | 'venue_host' | 'community';

const CLUB_FILTER_PILLS: Array<{ key: ClubFilterKey; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'mine', label: 'Của tôi' },
  { key: 'open', label: 'Vào tự do' },
  { key: 'approval', label: 'Cần duyệt' },
];

const CLUB_TYPE_FILTER_PILLS: Array<{ key: ClubTypeFilterKey; label: string }> = [
  { key: 'all', label: 'Tất cả loại hình' },
  { key: 'venue_host', label: '🏟️ Cụm Sân' },
  { key: 'community', label: '🏓 CLB Cộng đồng' },
];

type UnifiedClubCard = RecruitingClubItem & {
  isPrivateOnly?: boolean;
};

export function DashboardClient({
  currentUserId,
  userName: _userName,
  isPlatformAdmin = false,
  superAdminClubBypassEnabled = true,
  myClubs: initialMyClubs,
  recruitingClubs: initialRecruiting,
  pendingJoinRequests,
  initialGeo,
}: DashboardClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [clubBypassEnabled, setClubBypassEnabled] = useState<boolean>(
    superAdminClubBypassEnabled,
  );
  const [myClubs, setMyClubs] = useState<MyClubItem[]>(initialMyClubs);
  const [hasMoreClubs, setHasMoreClubs] = useState(initialMyClubs.length >= 20);
  const [loadingMoreClubs, setLoadingMoreClubs] = useState(false);
  const [recruitingClubs, setRecruitingClubs] = useState<RecruitingClubItem[]>(initialRecruiting);

  const defaultGeo: GeoFilterValue = useMemo(
    () => ({
      mode: initialGeo?.effectiveMode ?? 'all',
      scope: initialGeo?.effectiveScope ?? 'nearby',
      radiusKm: initialGeo?.effectiveRadiusKm ?? 20,
      city: initialGeo?.effectiveCity ?? null,
      district: initialGeo?.effectiveDistrict ?? null,
      lat: null,
      lng: null,
    }),
    [initialGeo],
  );
  const [geoIsNewUser, setGeoIsNewUser] = useState<boolean>(initialGeo?.isNewUser ?? false);
  const [geoLocationRequired, setGeoLocationRequired] = useState<boolean>(
    initialGeo?.locationRequired ?? false,
  );
  const [geoValue, setGeoValue] = useState<GeoFilterValue>(defaultGeo);
  const [geoSheetOpen, setGeoSheetOpen] = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [gateGpsBusy, setGateGpsBusy] = useState(false);
  const [gateGpsError, setGateGpsError] = useState<string | null>(null);
  const [showInviteBar, setShowInviteBar] = useState(false);
  const [inviteCodeInput, setInviteCodeInput] = useState('');

  useEffect(() => {
    setClubBypassEnabled(superAdminClubBypassEnabled);
  }, [superAdminClubBypassEnabled]);

  useEffect(() => {
    setRecruitingClubs(initialRecruiting);
  }, [initialRecruiting]);

  useEffect(() => {
    if (!initialGeo) return;
    setGeoIsNewUser(initialGeo.isNewUser);
    setGeoLocationRequired(initialGeo.locationRequired);
    setGeoValue((prev) => ({
      ...prev,
      mode: initialGeo.effectiveMode,
      scope: initialGeo.effectiveScope,
      radiusKm: initialGeo.effectiveRadiusKm,
      city: initialGeo.effectiveCity,
      district: initialGeo.effectiveDistrict,
    }));
  }, [initialGeo]);

  const callNearbyRpc = async (next: GeoFilterValue, persistPref = true) => {
    setGeoLoading(true);
    try {
      const rpcClient = supabase as unknown as {
        rpc: (
          fn: string,
          args?: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      };

      if (persistPref && (next.mode === 'gps' || next.mode === 'region')) {
        await rpcClient.rpc('upsert_my_location_preference', {
          p_mode: next.mode,
          p_city: next.city,
          p_district: next.district,
          p_lat: next.mode === 'gps' ? next.lat : null,
          p_lng: next.mode === 'gps' ? next.lng : null,
          p_radius_km: next.radiusKm,
        });
      }

      const { data, error } = await rpcClient.rpc('list_nearby_recruiting_clubs', {
        p_search: null,
        p_lat: next.mode === 'gps' ? next.lat : null,
        p_lng: next.mode === 'gps' ? next.lng : null,
        p_city: next.mode === 'region' ? next.city : null,
        p_district: next.mode === 'region' ? next.district : null,
        p_radius_km: next.radiusKm,
        p_scope: next.scope,
      });

      if (error) {
        showToast(`Không tải được danh sách CLB theo vùng: ${error.message}`, 'err');
        return;
      }

      const payload = data as {
        is_new_user?: boolean;
        location_required?: boolean;
        effective_mode?: LocationMode;
        effective_scope?: 'nearby' | 'all';
        effective_radius_km?: number;
        effective_city?: string | null;
        effective_district?: string | null;
        clubs?: RecruitingClubItem[];
      } | null;

      if (payload) {
        setGeoIsNewUser(Boolean(payload.is_new_user));
        setGeoLocationRequired(Boolean(payload.location_required));
        setGeoValue({
          mode: payload.effective_mode ?? next.mode,
          scope: payload.effective_scope === 'all' ? 'all' : 'nearby',
          radiusKm: Number(payload.effective_radius_km ?? next.radiusKm),
          city: payload.effective_city ?? next.city,
          district: payload.effective_district ?? next.district,
          lat: next.mode === 'gps' ? next.lat : null,
          lng: next.mode === 'gps' ? next.lng : null,
        });
        const list = Array.isArray(payload.clubs) ? payload.clubs : [];
        setRecruitingClubs(
          list.filter((c) => Number(c.member_count ?? 0) > 0 || c.my_status === 'active'),
        );
      }
    } finally {
      setGeoLoading(false);
    }
  };

  const handleGateRequestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGateGpsError(
        'Trình duyệt không hỗ trợ định vị GPS. Hãy bấm "Chọn khu vực thủ công" bên dưới.',
      );
      return;
    }
    setGateGpsBusy(true);
    setGateGpsError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await callNearbyRpc({
            mode: 'gps',
            scope: 'nearby',
            radiusKm: Math.min(geoValue.radiusKm || 20, 30),
            city: null,
            district: null,
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
          });
        } finally {
          setGateGpsBusy(false);
        }
      },
      (err) => {
        setGateGpsBusy(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGateGpsError(
            'Bạn đã từ chối quyền vị trí. Vui lòng bật quyền vị trí trong cài đặt trình duyệt hoặc bấm "Chọn khu vực thủ công".',
          );
        } else {
          setGateGpsError(
            'Không lấy được tọa độ GPS lúc này. Vui lòng chọn khu vực thủ công bên dưới.',
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inviteCodeInput.trim();
    if (!raw) return;
    const match = raw.match(/\/join\/([^/?#\s]+)/i);
    const code = match ? match[1] : raw;
    router.push(`/join/${encodeURIComponent(code)}`);
  };

  const handleExpandRadius = () => {
    const nextRadius = geoIsNewUser ? 30 : 50;
    void callNearbyRpc({
      ...geoValue,
      radiusKm: nextRadius,
    });
  };

  const createClubHref = useMemo(() => {
    const params = new URLSearchParams();
    if (geoValue.city) params.set('city', normalizeVnRegionName(geoValue.city) ?? geoValue.city);
    if (geoValue.district) params.set('district', geoValue.district);
    const qs = params.toString();
    return qs ? `/clubs/new?${qs}` : '/clubs/new';
  }, [geoValue.city, geoValue.district]);

  const locationSummaryLabel = useMemo(() => {
    if (geoValue.mode === 'gps') {
      return `Quanh bạn • Trong ${geoValue.radiusKm} km`;
    }
    if (geoValue.mode === 'region' && geoValue.city) {
      return `Khu vực: ${[geoValue.district, geoValue.city].filter(Boolean).join(', ')}`;
    }
    if (geoValue.mode === 'all') {
      return 'Tất cả khu vực';
    }
    return 'Chưa chọn khu vực';
  }, [geoValue]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ClubFilterKey>('all');
  const [clubTypeFilter, setClubTypeFilter] = useState<ClubTypeFilterKey>('all');
  const [busyClubId, setBusyClubId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveClubTarget | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadMoreMyClubs = async () => {
    setLoadingMoreClubs(true);
    try {
      const res = await fetch(`/api/clubs/mine?limit=20&offset=${myClubs.length}`);
      if (res.ok) {
        const json = (await res.json()) as {
          items?: Array<{
            club_id: string;
            role: string;
            club: { id: string; name: string; slug: string; logo_url: string | null } | null;
          }>;
          nextOffset?: number | null;
        };
        const appended: MyClubItem[] = (json.items ?? [])
          .filter((r) => r.club !== null)
          .map((r) => ({
            id: r.club!.id,
            name: r.club!.name,
            slug: r.club!.slug,
            logo_url: r.club!.logo_url ?? null,
            role: r.role,
          }));
        setMyClubs((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...appended.filter((c) => !seen.has(c.id))];
        });
        setHasMoreClubs(json.nextOffset !== null && json.nextOffset !== undefined);
      }
    } finally {
      setLoadingMoreClubs(false);
    }
  };

  const showToast = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  };

  const myClubMap = useMemo(() => new Map(myClubs.map((c) => [c.id, c])), [myClubs]);

  const mergedClubs = useMemo<UnifiedClubCard[]>(() => {
    const map = new Map<string, UnifiedClubCard>();
    for (const r of recruitingClubs) {
      const mine = myClubMap.get(r.id);
      map.set(r.id, {
        ...r,
        my_status: mine ? 'active' : r.my_status,
        my_role: mine?.role ?? r.my_role,
        isPrivateOnly: false,
      });
    }
    for (const c of myClubs) {
      if (!map.has(c.id)) {
        map.set(c.id, {
          id: c.id,
          name: c.name,
          slug: c.slug,
          logo_url: c.logo_url,
          description: null,
          location_label: null,
          recruiting_note: null,
          require_member_approval: false,
          member_count: 0,
          my_status: 'active',
          my_role: c.role,
          club_type: c.club_type ?? 'community',
          planned_court_count: c.planned_court_count ?? null,
          active_courts_count: c.active_courts_count ?? 0,
          open_social_sessions_count: c.open_social_sessions_count ?? 0,
          planBadge: c.planBadge ?? null,
          isPrivateOnly: true,
        });
      }
    }
    return Array.from(map.values());
  }, [recruitingClubs, myClubs, myClubMap]);

  const filteredClubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedClubs.filter((c) => {
      const cType = c.club_type === 'venue_host' ? 'venue_host' : 'community';
      if (clubTypeFilter !== 'all' && cType !== clubTypeFilter) return false;
      if (filter === 'mine' && c.my_status !== 'active') return false;
      if (filter === 'open' && (c.isPrivateOnly || c.require_member_approval)) return false;
      if (filter === 'approval' && (c.isPrivateOnly || !c.require_member_approval)) return false;

      if (q) {
        const hay = [
          c.name,
          c.slug,
          c.location_label ?? '',
          c.venue_address ?? '',
          c.recruiting_note ?? '',
          c.description ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mergedClubs, filter, clubTypeFilter, search]);

  const handleJoinClub = async (club: RecruitingClubItem) => {
    setBusyClubId(club.id);
    const { data, error } = await supabase.rpc('request_join_club', {
      p_club_id: club.id,
      p_note: null,
    });
    setBusyClubId(null);

    if (error) {
      const msg =
        error.message.includes('CLUB_MEMBER_BLOCKED') ||
        error.message.includes('USER_BLOCKED_FROM_CLUB')
          ? 'Bạn đã bị chặn và không thể gia nhập CLB này.'
          : error.message.includes('CLUB_NOT_RECRUITING')
            ? 'CLB này hiện đã tạm đóng tuyển thành viên.'
            : `Không thể gửi yêu cầu: ${error.message}`;
      showToast(msg, 'err');
      return;
    }

    const res = data as { status?: string; already_member?: boolean } | null;
    const nextStatus = res?.status ?? (club.require_member_approval ? 'pending' : 'active');

    setRecruitingClubs((prev) =>
      prev.map((item) =>
        item.id === club.id
          ? {
              ...item,
              my_status: nextStatus,
              my_role: item.my_role ?? 'member',
              member_count:
                nextStatus === 'active' && item.my_status !== 'active'
                  ? item.member_count + 1
                  : item.member_count,
            }
          : item,
      ),
    );

    if (nextStatus === 'active') {
      showToast(`Chào mừng bạn đã gia nhập ${club.name}!`);
      router.push(`/clubs/${club.id}`);
      router.refresh();
    } else {
      showToast(`Đã gửi đơn xin gia nhập ${club.name}. Chờ Ban Quản trị duyệt!`);
    }
  };

  const handleCancelRequest = async (club: RecruitingClubItem) => {
    setBusyClubId(club.id);
    const { error } = await supabase.rpc('cancel_join_club_request', {
      p_club_id: club.id,
    });
    setBusyClubId(null);

    if (error) {
      showToast(`Không thể hủy đơn: ${error.message}`, 'err');
      return;
    }

    setRecruitingClubs((prev) =>
      prev.map((item) => (item.id === club.id ? { ...item, my_status: 'left' } : item)),
    );
    showToast(`Đã hủy đơn gia nhập ${club.name}.`);
  };

  return (
    <HubPageFrame>
      {/* Unified Hub Hero Card */}
      <HubHeroCard
        badge="PICKGO • CLUB HUB"
        title="Trung tâm Câu lạc bộ"
        description="Khám phá CLB đang tuyển thành viên, quản lý lịch sân và cộng đồng của bạn."
        actions={
          myClubs.length > 0 ? (
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:mt-0 sm:flex sm:items-center">
              <Link
                href={`/clubs/${myClubs[0].id}/activities`}
                className="inline-flex h-[46px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-2xl border border-white/20 bg-white/15 px-3.5 text-[13.5px] font-bold text-white whitespace-nowrap transition-colors hover:bg-white/25"
              >
                <CalendarDays className="h-4 w-4 shrink-0" />
                <span>Lịch sân CLB</span>
              </Link>
              <Link
                href="/clubs/new"
                className="inline-flex h-[46px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-2xl bg-[#C9A227] px-4 text-[13.5px] font-bold text-[#0F172A] whitespace-nowrap shadow-xs transition-colors hover:bg-[#D4AF37]"
              >
                <Plus className="h-4 w-4 shrink-0 stroke-[2.5]" />
                <span>Tạo CLB mới</span>
              </Link>
            </div>
          ) : (
            <div className="mt-4 sm:mt-0">
              <Link
                href="/clubs/new"
                className="inline-flex h-[46px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-2xl bg-[#C9A227] px-5 text-[13.5px] font-bold text-[#0F172A] whitespace-nowrap shadow-xs transition-colors hover:bg-[#D4AF37]"
              >
                <Plus className="h-4 w-4 shrink-0 stroke-[2.5]" />
                <span>Tạo CLB mới</span>
              </Link>
            </div>
          )
        }
      />

      {/* Explore Open Social Sessions Shortcut */}
      <Link
        href="/explore"
        data-testid="clubs-explore-shortcut"
        className="mt-3 mx-3 md:mx-0 flex items-center justify-between gap-3 rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3 text-white shadow-xs hover:brightness-105 transition"
      >
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
            🔥 Hôm nay đánh ở đâu?
          </p>
          <p className="text-sm font-extrabold truncate">
            Xem ca Xé vé Social đang mở gần bạn
          </p>
        </div>
        <span className="inline-flex min-h-[38px] shrink-0 items-center rounded-xl bg-[#C9A227] px-3 text-xs font-extrabold text-[#0F3D2E]">
          Mở ngay →
        </span>
      </Link>

      {/* Regional Location Bar */}
      <div
        data-testid="regional-location-bar"
        className="w-full border-b border-slate-200/80 bg-[#ECFDF5]/60 px-3 py-2.5 md:mt-3 md:rounded-2xl md:border md:border-[#0F3D2E]/15"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold text-[#0F3D2E]">
            {geoLoading ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C9A227]" />
            )}
            <span className="truncate">{locationSummaryLabel}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowInviteBar((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[11.5px] font-bold text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>Mã mời</span>
            </button>
            <button
              type="button"
              data-testid="open-location-filter-btn"
              onClick={() => setGeoSheetOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#0F3D2E]/25 bg-white px-2.5 text-[11.5px] font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Đổi vùng / Bán kính</span>
            </button>
          </div>
        </div>

        {showInviteBar && (
          <form onSubmit={handleInviteSubmit} className="mt-2 flex items-center gap-2">
            <Input
              value={inviteCodeInput}
              onChange={(e) => setInviteCodeInput(e.target.value)}
              placeholder="Nhập mã mời hoặc dán link /join/..."
              className="h-[40px] flex-1 rounded-xl border-slate-200 bg-white text-sm"
            />
            <Button
              type="submit"
              disabled={!inviteCodeInput.trim()}
              className="h-[40px] shrink-0 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43]"
            >
              Vào CLB
            </Button>
          </form>
        )}
      </div>

      {/* Unified Search + Horizontal Filter Pills */}
      {!(geoLocationRequired && geoIsNewUser && filter !== 'mine') && (
        <div className="space-y-1.5">
          <HubSearchAndFilterBar<ClubFilterKey>
            search={search}
            onSearchChange={setSearch}
            placeholder="Tìm tên CLB, khu vực..."
            pills={CLUB_FILTER_PILLS}
            activeFilter={filter}
            onFilterChange={setFilter}
          />
          <div
            data-testid="clubs-type-filter-pills"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 md:px-0 pb-1"
          >
            {CLUB_TYPE_FILTER_PILLS.map((pill) => (
              <button
                key={pill.key}
                type="button"
                data-testid={`clubs-type-filter-${pill.key}`}
                onClick={() => setClubTypeFilter(pill.key)}
                className={cn(
                  'min-h-[36px] shrink-0 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition',
                  clubTypeFilter === pill.key
                    ? pill.key === 'venue_host'
                      ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                      : 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Club Cards List (+ Toast & Pending Action Center when present) */}
      <div className="mt-0 md:mt-3.5 px-0 space-y-0 md:space-y-3.5">
        {toast && (
          <div
            className={cn(
              'flex items-center gap-2 border-b p-3.5 text-sm font-semibold md:rounded-2xl md:border md:shadow-xs',
              toast.type === 'ok'
                ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                : 'border-red-200 bg-red-50 text-[#C81E3A]',
            )}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        )}

        {isPlatformAdmin && (
          <div
            data-testid="clubs-hub-super-admin-banner"
            className="w-full rounded-none border-b border-[#C9A227]/40 bg-[#FFFBEB] px-3.5 py-2.5 space-y-1.5 md:rounded-2xl md:border md:shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-[#0F3D2E]">
              <span>🛡️ Chế độ Super Admin</span>
            </div>
            <SuperAdminClubBypassToggle
              variant="inline"
              initialEnabled={clubBypassEnabled}
              onToggled={setClubBypassEnabled}
              onToast={(kind, msg) =>
                showToast(msg, kind === 'error' ? 'err' : 'ok')
              }
            />
          </div>
        )}

        <div className="px-3 py-2 md:p-0 empty:hidden">
          <ClubActionCenter
            currentUserId={currentUserId}
            initialPendingRequests={pendingJoinRequests}
            onToast={showToast}
          />
        </div>

        {geoLocationRequired && geoIsNewUser && filter !== 'mine' ? (
          <div className="px-0 pt-2 md:pt-0">
            <LocationGateCard
              onRequestGps={handleGateRequestGps}
              onOpenManualSelect={() => setGeoSheetOpen(true)}
              gpsBusy={gateGpsBusy || geoLoading}
              gpsError={gateGpsError}
            />
          </div>
        ) : filteredClubs.length === 0 ? (
          <div className="w-full rounded-none border-x-0 border-y border-slate-200/80 bg-white px-4 py-8 text-center md:rounded-2xl md:border md:p-8 md:shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F3D2E]">
              <Users className="h-6 w-6" />
            </div>
            <p className="text-base font-bold text-[#0F172A]">
              {search
                ? 'Không tìm thấy CLB nào khớp với từ khóa của bạn'
                : filter === 'mine'
                  ? '🎄 Mùa Giáng sinh này bạn chưa tham gia câu lạc bộ nào'
                  : geoValue.mode === 'gps'
                    ? `Chưa có CLB nào đang mở trong bán kính ${geoValue.radiusKm} km quanh bạn`
                    : geoValue.mode === 'region' && geoValue.city
                      ? `Chưa có CLB nào đang mở tại ${geoValue.city}`
                      : '🎄 Chưa có câu lạc bộ nào phù hợp bộ lọc này'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {geoValue.mode === 'gps' && geoValue.radiusKm < (geoIsNewUser ? 30 : 50)
                ? 'Bạn có thể mở rộng bán kính tìm kiếm hoặc lập ngay CLB mới tại khu vực của mình!'
                : 'Hãy đổi khu vực hoặc lập ngay CLB mới để rủ bạn bè lên sân đón mùa lễ hội sôi động!'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              {geoValue.mode === 'gps' && geoValue.radiusKm < (geoIsNewUser ? 30 : 50) && (
                <button
                  type="button"
                  onClick={handleExpandRadius}
                  className="inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E] bg-white px-4 text-[13.5px] font-bold text-[#0F3D2E] transition-colors hover:bg-[#ECFDF5]"
                >
                  <MapPin className="h-4 w-4" />
                  <span>Mở rộng lên {geoIsNewUser ? 30 : 50} km</span>
                </button>
              )}
              {geoValue.mode !== 'gps' && filter !== 'mine' && (
                <button
                  type="button"
                  onClick={() => setGeoSheetOpen(true)}
                  className="inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E] bg-white px-4 text-[13.5px] font-bold text-[#0F3D2E] transition-colors hover:bg-[#ECFDF5]"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>Đổi khu vực</span>
                </button>
              )}
              <Link
                href={createClubHref}
                className="inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#165B43]"
              >
                <Plus className="h-4 w-4" />
                <span>Tạo CLB mới tại khu vực này</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-0 divide-y-[8px] divide-slate-100 md:divide-y-0 md:gap-3.5 md:grid-cols-2 lg:grid-cols-3">
            {filteredClubs.map((club) => {
              const isBusy = busyClubId === club.id;
              const isActive = club.my_status === 'active';
              const isPending = club.my_status === 'pending';

              const statusLabel = club.isPrivateOnly
                ? (ROLE_LABELS[club.my_role ?? 'member'] ?? 'Thành viên')
                : club.require_member_approval
                  ? '⏳ Cần duyệt'
                  : '🟢 Vào tự do';

              const statusTone = club.isPrivateOnly
                ? club.my_role === 'owner'
                  ? HUB_STATUS_PILL_TONES.amber
                  : HUB_STATUS_PILL_TONES.emerald
                : club.require_member_approval
                  ? HUB_STATUS_PILL_TONES.amber
                  : HUB_STATUS_PILL_TONES.emerald;

              return (
                <div key={club.id} className={HUB_CARD_CLASS}>
                  <div className="flex items-start gap-3.5">
                    {/* Left: Uniform 56x56 (w-14 h-14 rounded-2xl) Club Logo */}
                    <div className={HUB_AVATAR_CLASS}>
                      {club.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolveMediaUrl(club.logo_url) ?? club.logo_url}
                          alt={club.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-base font-extrabold text-[#0F3D2E]">
                          {club.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>

                    {/* Right: Name, Status Pill, Member Count & Location/Note */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="line-clamp-2 text-[17px] font-bold leading-snug text-[#0F172A]">
                          {club.name}
                        </h3>
                        <div className="flex items-center gap-1 shrink-0">
                          {isPlatformAdmin && clubBypassEnabled && club.planBadge && (
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[10px] font-extrabold border whitespace-nowrap',
                                club.planBadge === 'pro' || club.planBadge === 'enterprise'
                                  ? 'bg-[#C9A227]/15 text-[#8A6D0B] border-[#C9A227]/40'
                                  : club.planBadge === 'expired'
                                    ? 'bg-rose-50 text-[#C81E3A] border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200',
                              )}
                            >
                              {club.planBadge === 'pro' || club.planBadge === 'enterprise'
                                ? '💎 PRO'
                                : club.planBadge === 'expired'
                                  ? 'HẾT HẠN'
                                  : 'FREE'}
                            </span>
                          )}
                          <span className={cn(HUB_STATUS_PILL_BASE, statusTone)}>
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-600">
                        {club.club_type === 'venue_host' && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/60 bg-[#FEF3C7] px-2 py-0.5 text-[10.5px] font-extrabold text-[#8A6D0B]">
                            🏟️ Cụm Sân
                            {(club.active_courts_count ?? 0) > 0
                              ? ` · ${club.active_courts_count} sân`
                              : (club.planned_court_count ?? 0) > 0
                                ? ` · ${club.planned_court_count} sân`
                                : ''}
                          </span>
                        )}
                        {club.club_type === 'venue_host' &&
                          (club.open_social_sessions_count ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-[#ECFDF5] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E]">
                              🔥 Đang mở {club.open_social_sessions_count} ca xé vé
                            </span>
                          )}
                        {!club.isPrivateOnly ? (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Users className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                            <span>{club.member_count} thành viên</span>
                          </span>
                        ) : (
                          <span className="truncate text-slate-500">/{club.slug}</span>
                        )}
                        {typeof club.distance_km === 'number' && Number.isFinite(club.distance_km) ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E] tabular-nums">
                            <MapPin className="h-3 w-3 shrink-0" />
                            <span>Cách {formatDistanceVi(club.distance_km)}</span>
                          </span>
                        ) : club.home_venue_name || club.region_city || club.location_label ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5]/80 px-2 py-0.5 text-[11px] font-semibold text-[#0F3D2E] min-w-0">
                            <MapPin className="h-3 w-3 shrink-0 text-[#C9A227]" />
                            <span className="truncate max-w-[165px] sm:max-w-none">
                              {club.home_venue_name ||
                                [club.region_district, club.region_city].filter(Boolean).join(', ') ||
                                club.location_label}
                            </span>
                          </span>
                        ) : null}
                        {club.home_maps_url && (
                          <a
                            href={club.home_maps_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 rounded-full border border-[#0F3D2E]/20 bg-white px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
                          >
                            <span>🗺️ Chỉ đường</span>
                          </a>
                        )}
                      </div>

                      {(club.recruiting_note || club.description) && (
                        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-slate-500">
                          {club.recruiting_note || club.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Unified Bottom Action Row (44px rounded-xl) */}
                  <div className="mt-3.5 pt-3 border-t border-slate-100">
                    {isPlatformAdmin && clubBypassEnabled ? (
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/clubs/${club.id}`}
                          data-testid={
                            isActive
                              ? `enter-club-${club.id}`
                              : `super-admin-enter-club-${club.id}`
                          }
                          className="inline-flex h-[44px] flex-1 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
                        >
                          {!isActive && (
                            <Shield className="h-4 w-4 shrink-0 text-[#C9A227]" />
                          )}
                          <span className="truncate">
                            {isActive ? 'Vào CLB' : 'Vào CLB (Super Admin)'}
                          </span>
                          <ArrowRight className="h-4 w-4 shrink-0" />
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            setArchiveTarget({
                              id: club.id,
                              name: club.name,
                              slug: club.slug,
                            })
                          }
                          aria-label="Xóa hoặc lưu trữ CLB"
                          title="Xóa / Lưu trữ nhanh CLB"
                          data-testid={`super-admin-archive-club-${club.id}`}
                          className="inline-flex min-w-[44px] min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[#C81E3A]/30 bg-red-50/70 px-3 text-[#C81E3A] transition-colors hover:bg-red-100"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ) : isActive ? (
                      <Link
                        href={`/clubs/${club.id}`}
                        className="inline-flex h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
                      >
                        <span>Vào CLB</span>
                        <ArrowRight className="h-4 w-4 shrink-0" />
                      </Link>
                    ) : isPending ? (
                      <div className="grid grid-cols-[1.6fr_1fr] gap-2.5">
                        <div className="flex h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-[14px] font-semibold text-amber-800 whitespace-nowrap">
                          <Clock className="h-4 w-4 shrink-0" />
                          <span>Đã gửi đơn</span>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCancelRequest(club)}
                          className="flex h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-[14px] font-semibold text-slate-600 transition-colors hover:border-red-300 hover:text-[#C81E3A] disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Hủy đơn'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleJoinClub(club)}
                        className="inline-flex h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-[14px] font-semibold text-[#0F172A] transition-colors hover:bg-[#D4AF37] disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <UserPlus className="h-4 w-4 shrink-0" />
                        )}
                        <span>
                          {club.require_member_approval ? 'Nộp đơn gia nhập' : 'Tham gia ngay'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasMoreClubs && (filter === 'all' || filter === 'mine') && (
          <div className="flex justify-center pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={loadingMoreClubs}
              onClick={loadMoreMyClubs}
              className="h-[44px] rounded-xl border-slate-200 bg-white px-5 text-[14px] font-semibold text-[#0F3D2E]"
            >
              {loadingMoreClubs && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Tải thêm CLB
            </Button>
          </div>
        )}
      </div>

      <LocationFilterSheet
        open={geoSheetOpen}
        isNewUser={geoIsNewUser}
        current={geoValue}
        onClose={() => setGeoSheetOpen(false)}
        onApply={async (next) => {
          await callNearbyRpc(next, true);
        }}
      />

      {archiveTarget && (
        <AdminArchiveClubSheet
          open={Boolean(archiveTarget)}
          club={archiveTarget}
          onClose={() => setArchiveTarget(null)}
          onArchived={(res) => {
            setArchiveTarget(null);
            setMyClubs((prev) => prev.filter((c) => c.id !== res.club_id));
            setRecruitingClubs((prev) => prev.filter((c) => c.id !== res.club_id));
            try {
              const rawPins = localStorage.getItem('pickgo_pinned_club_ids');
              if (rawPins) {
                const parsed = JSON.parse(rawPins);
                if (Array.isArray(parsed)) {
                  localStorage.setItem(
                    'pickgo_pinned_club_ids',
                    JSON.stringify(parsed.filter((id) => id !== res.club_id)),
                  );
                }
              }
              if (localStorage.getItem('pickgo_last_chat_club_id') === res.club_id) {
                localStorage.removeItem('pickgo_last_chat_club_id');
              }
              if (localStorage.getItem('pickgo_last_posted_club_id') === res.club_id) {
                localStorage.removeItem('pickgo_last_posted_club_id');
              }
            } catch {
              // ignore localStorage errors
            }
            showToast(
              `Đã lưu trữ CLB ${res.club_name} — có thể khôi phục trong /admin`,
              'ok',
            );
            router.refresh();
          }}
        />
      )}
    </HubPageFrame>
  );
}
