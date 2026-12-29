'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  ArrowLeftRight,
  Ban,
  Bug,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  ExternalLink,
  Eye,
  Ghost,
  GitMerge,
  History,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Unlock,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { VIETNAM_REGIONS } from '@tournament-os/engine';
import { cn, STATUS_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { formatAuditActionVN, formatEntityTypeVN } from '@/lib/audit-log-labels';
import { SuperAdminClubBypassToggle } from '@/components/clubs/super-admin-club-bypass-toggle';
import type { DuplicatePhoneGroupsPayload } from '@/components/admin/duplicate-phone-merge-panel';
import type { DeleteGuestTarget } from '@/components/clubs/delete-guest-player-modal';
import type { LinkGhostTarget } from '@/components/admin/link-ghost-account-modal';
import type { RenameGhostPlayerTarget } from '@/components/players/rename-ghost-player-modal';
import type { ArchiveClubTarget } from '@/components/clubs/admin-archive-club-sheet';
import type {
  ClubGoogleMapsLocationSource,
  ClubGoogleMapsLocationValue,
} from '@/components/clubs/club-google-maps-location-picker';
import type {
  TransferTournamentResult,
  TransferTournamentTarget,
} from '@/components/admin/transfer-tournament-to-club-modal';
import type { TournamentCleanupTarget } from '@/components/admin/super-admin-delete-tournament-modal';
import {
  computeAutoPurgeRemainingDays,
  translateTournamentDeleteRpcError,
  type ExpiredCleanupPreviewResult,
} from '@/lib/tournaments/admin-tournament-cleanup';

const DuplicatePhoneMergePanel = dynamic(
  () =>
    import('@/components/admin/duplicate-phone-merge-panel').then(
      (m) => m.DuplicatePhoneMergePanel,
    ),
  { ssr: false },
);
const AdminNewsBotPanel = dynamic(
  () => import('@/components/admin/admin-news-bot-panel').then((m) => m.AdminNewsBotPanel),
  { ssr: false },
);
const AdminExternalRankingsPanel = dynamic(
  () =>
    import('@/components/admin/admin-external-rankings-panel').then(
      (m) => m.AdminExternalRankingsPanel,
    ),
  { ssr: false },
);
const AdminClubEntitlementsPanel = dynamic(
  () =>
    import('@/components/admin/admin-club-entitlements-panel').then(
      (m) => m.AdminClubEntitlementsPanel,
    ),
  { ssr: false },
);
const AdminFeedbackPanel = dynamic(
  () => import('@/components/admin/admin-feedback-panel').then((m) => m.AdminFeedbackPanel),
  { ssr: false },
);
const DeleteGuestPlayerModal = dynamic(
  () =>
    import('@/components/clubs/delete-guest-player-modal').then(
      (m) => m.DeleteGuestPlayerModal,
    ),
  { ssr: false },
);
const LinkGhostAccountModal = dynamic(
  () =>
    import('@/components/admin/link-ghost-account-modal').then(
      (m) => m.LinkGhostAccountModal,
    ),
  { ssr: false },
);
const RenameGhostPlayerModal = dynamic(
  () =>
    import('@/components/players/rename-ghost-player-modal').then(
      (m) => m.RenameGhostPlayerModal,
    ),
  { ssr: false },
);
const AdminArchiveClubSheet = dynamic(
  () =>
    import('@/components/clubs/admin-archive-club-sheet').then(
      (m) => m.AdminArchiveClubSheet,
    ),
  { ssr: false },
);
const ClubGoogleMapsLocationPicker = dynamic(
  () =>
    import('@/components/clubs/club-google-maps-location-picker').then(
      (m) => m.ClubGoogleMapsLocationPicker,
    ),
  { ssr: false },
);
const TransferTournamentToClubModal = dynamic(
  () =>
    import('@/components/admin/transfer-tournament-to-club-modal').then(
      (m) => m.TransferTournamentToClubModal,
    ),
  { ssr: false },
);
const SuperAdminPresetDrawModal = dynamic(
  () =>
    import('@/components/draw/super-admin-preset-draw-modal').then(
      (m) => m.SuperAdminPresetDrawModal,
    ),
  { ssr: false },
);
const SuperAdminDrawHistoryModal = dynamic(
  () =>
    import('@/components/draw/super-admin-draw-history-modal').then(
      (m) => m.SuperAdminDrawHistoryModal,
    ),
  { ssr: false },
);
const SuperAdminDeleteTournamentModal = dynamic(
  () =>
    import('@/components/admin/super-admin-delete-tournament-modal').then(
      (m) => m.SuperAdminDeleteTournamentModal,
    ),
  { ssr: false },
);

export interface PlatformOverviewTotals {
  total_users: number;
  new_users_7d: number;
  active_users_7d: number;
  suspended_users: number;
  platform_admins: number;
  total_clubs: number;
  archived_clubs?: number;
  pro_clubs: number;
  total_tournaments: number;
  active_tournaments: number;
  completed_tournaments: number;
  total_matches: number;
  completed_matches: number;
  total_players: number;
  ghost_players: number;
  total_posts: number;
  total_messages: number;
}

export interface PlatformGrowthPoint {
  date: string;
  label: string;
  new_users: number;
  new_tournaments: number;
  completed_matches: number;
}

export interface PlatformAuditLogItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  club_id: string | null;
  actor_id: string | null;
  actor_name: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface PlatformOverviewData {
  totals: PlatformOverviewTotals;
  growth_7d: PlatformGrowthPoint[];
  recent_audit_logs: PlatformAuditLogItem[];
}

export interface AdminMemberItem {
  id: string;
  display_name: string;
  full_name: string | null;
  avatar_url: string | null;
  gender: string | null;
  email: string | null;
  phone_number: string | null;
  is_platform_admin: boolean;
  is_suspended: boolean;
  suspended_reason: string | null;
  suspended_at: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  club_count: number;
  linked_player_count: number;
  matches_played: number;
  tournaments_played: number;
}

export interface AdminMembersPage {
  items: AdminMemberItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminClubItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  created_at: string;
  created_by: string | null;
  deleted_at?: string | null;
  archived_at?: string | null;
  club_status?: string | null;
  club_type?: 'community' | 'venue_host';
  is_venue_owner?: boolean;
  planned_court_count?: number | null;
  venue_address?: string | null;
  active_courts_count?: number;
  open_social_sessions_count?: number;
  location_label?: string | null;
  region_city?: string | null;
  region_district?: string | null;
  home_venue_id?: string | null;
  home_venue_name?: string | null;
  home_maps_url?: string | null;
  lat?: number | null;
  lng?: number | null;
  location_source?: string | null;
  has_geo_pin?: boolean;
  owner_name: string;
  owner_email: string | null;
  plan: 'free' | 'club_pro';
  plan_code?: string;
  effective_plan?: string;
  is_expired?: boolean;
  is_trial?: boolean;
  trial_days_remaining?: number;
  trial_expired?: boolean;
  subscription_status: string;
  expires_at: string | null;
  member_count: number;
  pending_member_count: number;
  tournament_count: number;
  active_tournament_count: number;
  ghost_player_count: number;
}

export interface AdminClubsPage {
  items: AdminClubItem[];
  total: number;
  limit: number;
  offset: number;
  archived_count?: number;
}

export interface ArchivedClubDetail {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  created_at: string;
  deleted_at: string | null;
  archived_at: string | null;
  club_status: string;
  owner_name: string;
  owner_email: string | null;
  active_members_count: number;
  tournaments_count: number;
  last_archive_action: string | null;
  last_archive_reason: string | null;
  archived_by_name: string | null;
}

export interface AdminGhostItem {
  player_id: string;
  display_name?: string;
  name: string;
  club_id: string | null;
  club_name: string | null;
  club_names?: string[];
  tournament_names?: string[];
  source_scope?: 'club' | 'standalone_tournament' | 'orphan' | string;
  gender: string | null;
  skill_tier_code?: string | null;
  phone: string | null;
  contact_phone?: string | null;
  dupr_rating: number | null;
  created_at: string;
  tournaments_count?: number;
  tournaments_played: number;
  matches_count?: number;
  matches_played: number;
  matches_won: number;
  win_rate: number | string;
  trophy_count: number;
  team_roster_count: number;
}

export interface AdminGhostsPage {
  items: AdminGhostItem[];
  total: number;
  limit: number;
  offset: number;
  counts?: {
    all: number;
    standalone: number;
    club: number;
  };
}

export interface AdminTournamentItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  start_time: string | null;
  location: string | null;
  venue_name: string | null;
  court_count: number;
  club_id: string | null;
  club_name: string | null;
  club_slug: string | null;
  club_logo_url: string | null;
  organizer_type: string | null;
  organizer_name: string | null;
  logo_url: string | null;
  created_at: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
  creator_name?: string | null;
  categories_count: number;
  teams_count?: number;
  registrations_count?: number;
  total_matches_count?: number;
  matches_count: number;
  confirmed_matches_count?: number;
  financial_entries_count?: number;
  awards_count?: number;
  can_hard_delete?: boolean;
  is_likely_junk?: boolean;
}

export interface AdminTournamentsPage {
  items: AdminTournamentItem[];
  total: number;
  limit: number;
  offset: number;
  counts?: {
    all: number;
    junk?: number;
    archived?: number;
    independent: number;
    club: number;
  };
}

interface PlatformAdminConsoleProps {
  initialOverview: PlatformOverviewData;
  initialMembers: AdminMembersPage;
  initialClubs: AdminClubsPage;
  initialGhosts: AdminGhostsPage;
  initialTournaments?: AdminTournamentsPage;
  initialDuplicatePhones?: DuplicatePhoneGroupsPayload;
  initialTab?: AdminTab;
  initialNewFeedbackCount?: number;
  initialFeedbackId?: string | null;
  currentUserId: string;
  initialClubBypassEnabled?: boolean;
}

type AdminTab =
  | 'overview'
  | 'members'
  | 'clubs'
  | 'tournaments'
  | 'plans'
  | 'ghosts'
  | 'news'
  | 'rankings'
  | 'feedback';
type MemberStatusFilter = 'all' | 'active' | 'suspended' | 'admin' | 'duplicates' | 'guests';
type ClubPlanFilter = 'all' | 'club_pro' | 'free' | 'archived';
type GrowthMetric = 'new_users' | 'completed_matches' | 'new_tournaments';

const PAGE_SIZE = 25;

function formatDateVN(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function PlatformAdminConsole({
  initialOverview,
  initialMembers,
  initialClubs,
  initialGhosts,
  initialTournaments = {
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
    counts: { all: 0, independent: 0, club: 0 },
  },
  initialDuplicatePhones = { groups: [], total_groups: 0 },
  initialTab = 'overview',
  initialNewFeedbackCount = 0,
  initialFeedbackId = null,
  currentUserId,
  initialClubBypassEnabled = true,
}: PlatformAdminConsoleProps) {
  const supabase = useMemo(() => createClient(), []);
  const callRpc = useCallback(
    (fn: string, args?: Record<string, unknown>) =>
      (
        supabase as unknown as {
          rpc: (
            name: string,
            params?: Record<string, unknown>,
          ) => Promise<{ data: unknown; error: { message: string } | null }>;
        }
      ).rpc(fn, args),
    [supabase],
  );

  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [newFeedbackCount, setNewFeedbackCount] = useState<number>(initialNewFeedbackCount);
  const [overview, setOverview] = useState<PlatformOverviewData>(initialOverview);
  const [membersPage, setMembersPage] = useState<AdminMembersPage>(initialMembers);
  const [duplicatePhones, setDuplicatePhones] =
    useState<DuplicatePhoneGroupsPayload>(initialDuplicatePhones);
  const [duplicatesLoading, setDuplicatesLoading] = useState(false);
  const [clubsPage, setClubsPage] = useState<AdminClubsPage>(initialClubs);
  const [ghostsPage, setGhostsPage] = useState<AdminGhostsPage>(initialGhosts);
  const [deleteGuestTarget, setDeleteGuestTarget] = useState<DeleteGuestTarget | null>(null);

  // Overview state
  const [growthMetric, setGrowthMetric] = useState<GrowthMetric>('completed_matches');
  const [refreshing, setRefreshing] = useState(false);

  // Members filters
  const [memberSearch, setMemberSearch] = useState('');
  const [memberStatus, setMemberStatus] = useState<MemberStatusFilter>('all');
  const [memberOffset, setMemberOffset] = useState(0);
  const [membersLoading, setMembersLoading] = useState(false);

  // Clubs filters
  const [clubSearch, setClubSearch] = useState('');
  const [clubPlan, setClubPlan] = useState<ClubPlanFilter>('all');
  const [clubTypeFilter, setClubTypeFilter] = useState<'all' | 'venue_host' | 'community'>('all');
  const [clubRegionCity, setClubRegionCity] = useState<string>('all');
  const [convertingClubId, setConvertingClubId] = useState<string | null>(null);
  const [clubOffset, setClubOffset] = useState(0);
  const [clubsLoading, setClubsLoading] = useState(false);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [archivedClubs, setArchivedClubs] = useState<ArchivedClubDetail[]>([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archiveClubTarget, setArchiveClubTarget] = useState<ArchiveClubTarget | null>(null);
  const [mapsClubTarget, setMapsClubTarget] = useState<AdminClubItem | null>(null);
  const [mapsDraft, setMapsDraft] = useState<ClubGoogleMapsLocationValue>({
    regionCity: '',
    regionDistrict: '',
    locationLabel: '',
    homeVenueId: null,
    homeVenueName: '',
    homeMapsUrl: '',
    lat: null,
    lng: null,
    locationSource: 'google_maps',
  });
  const [restoreConfirmClub, setRestoreConfirmClub] = useState<ArchivedClubDetail | null>(null);
  const [restoringClubId, setRestoringClubId] = useState<string | null>(null);

  // Ghosts filters & link modal
  const [ghostSearch, setGhostSearch] = useState('');
  const [ghostScope, setGhostScope] = useState<'all' | 'standalone' | 'club'>('all');
  const [ghostClubId, setGhostClubId] = useState<string>('all');
  const [ghostOffset, setGhostOffset] = useState(0);
  const [ghostsLoading, setGhostsLoading] = useState(false);

  const [linkGhostTarget, setLinkGhostTarget] = useState<LinkGhostTarget | null>(null);
  const [renameGhostTarget, setRenameGhostTarget] = useState<RenameGhostPlayerTarget | null>(null);

  // Tournaments tab, transfer, archive/delete & bulk junk cleanup
  const [tournamentsPage, setTournamentsPage] =
    useState<AdminTournamentsPage>(initialTournaments);
  const [tourScope, setTourScope] = useState<'all' | 'junk' | 'archived' | 'independent' | 'club'>('all');
  const [tourSearch, setTourSearch] = useState('');
  const [tourOffset, setTourOffset] = useState(0);
  const [toursLoading, setToursLoading] = useState(false);
  const [transferTarget, setTransferTarget] = useState<TransferTournamentTarget | null>(null);
  const [transferInitialResult, setTransferInitialResult] =
    useState<TransferTournamentResult | null>(null);
  const [resyncingTourId, setResyncingTourId] = useState<string | null>(null);
  const [openTourMenuId, setOpenTourMenuId] = useState<string | null>(null);
  const [presetDrawTarget, setPresetDrawTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [drawHistoryTarget, setDrawHistoryTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deleteTourTarget, setDeleteTourTarget] = useState<TournamentCleanupTarget | null>(null);
  const [restoringTourId, setRestoringTourId] = useState<string | null>(null);
  const [selectedJunkIds, setSelectedJunkIds] = useState<string[]>([]);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [expiredPreview, setExpiredPreview] = useState<ExpiredCleanupPreviewResult | null>(null);
  const [expiredPreviewLoading, setExpiredPreviewLoading] = useState(false);
  const [expiredRunConfirmOpen, setExpiredRunConfirmOpen] = useState(false);
  const [expiredRunning, setExpiredRunning] = useState(false);

  // Feedback toast
  const [toast, setToast] = useState<{
    kind: 'success' | 'error';
    message: string;
    actionHref?: string;
    actionLabel?: string;
  } | null>(null);
  const showToast = useCallback(
    (
      kind: 'success' | 'error',
      message: string,
      action?: { href: string; label: string },
    ) => {
      setToast({
        kind,
        message,
        actionHref: action?.href,
        actionLabel: action?.label,
      });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(t);
  }, [toast]);

  // Suspension modal state
  const [suspendTarget, setSuspendTarget] = useState<AdminMemberItem | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    const { data, error } = await callRpc('admin_get_platform_overview');
    if (error) {
      showToast('error', `Không tải được tổng quan: ${error.message}`);
      return;
    }
    if (data) setOverview(data as PlatformOverviewData);
  }, [callRpc, showToast]);

  const fetchDuplicatePhones = useCallback(async () => {
    setDuplicatesLoading(true);
    const { data, error } = await callRpc('admin_list_duplicate_phone_profiles');
    setDuplicatesLoading(false);
    if (error) {
      showToast('error', `Không tải được danh sách trùng SĐT: ${error.message}`);
      return;
    }
    if (data) setDuplicatePhones(data as DuplicatePhoneGroupsPayload);
  }, [callRpc, showToast]);

  const fetchGhosts = useCallback(
    async (
      search: string,
      scope: 'all' | 'standalone' | 'club',
      clubId: string,
      offset: number,
    ) => {
      setGhostsLoading(true);
      const { data, error } = await callRpc('admin_list_all_ghost_players', {
        p_scope: scope,
        p_search: search.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: offset,
        p_club_id: scope === 'club' && clubId !== 'all' ? clubId : null,
      });
      setGhostsLoading(false);
      if (error) {
        showToast('error', `Không tải được danh sách Ghost: ${error.message}`);
        return;
      }
      if (data) setGhostsPage(data as AdminGhostsPage);
    },
    [callRpc, showToast],
  );

  const fetchMembers = useCallback(
    async (search: string, status: MemberStatusFilter, offset: number) => {
      if (status === 'duplicates') {
        await fetchDuplicatePhones();
        return;
      }
      if (status === 'guests') {
        await fetchGhosts(search, 'all', 'all', offset);
        return;
      }
      setMembersLoading(true);
      const { data, error } = await callRpc('admin_list_members', {
        p_search: search.trim() || null,
        p_status: status,
        p_limit: PAGE_SIZE,
        p_offset: offset,
      });
      setMembersLoading(false);
      if (error) {
        showToast('error', `Không tải được danh sách thành viên: ${error.message}`);
        return;
      }
      if (data) setMembersPage(data as AdminMembersPage);
    },
    [callRpc, fetchDuplicatePhones, fetchGhosts, showToast],
  );

  const fetchArchivedClubs = useCallback(async () => {
    setArchivedLoading(true);
    const { data, error } = await callRpc('admin_list_archived_clubs', { p_limit: 50 });
    setArchivedLoading(false);
    if (error) {
      showToast('error', `Không tải được CLB đã lưu trữ: ${error.message}`);
      return;
    }
    const payload = data as { items?: ArchivedClubDetail[] } | null;
    setArchivedClubs(Array.isArray(payload?.items) ? payload.items : []);
  }, [callRpc, showToast]);

  const fetchClubs = useCallback(
    async (
      search: string,
      plan: ClubPlanFilter,
      offset: number,
      regionCity = 'all',
      clubType: 'all' | 'venue_host' | 'community' = 'all',
    ) => {
      if (plan === 'archived') {
        await fetchArchivedClubs();
        return;
      }
      setClubsLoading(true);
      const { data, error } = await callRpc('admin_list_clubs', {
        p_search: search.trim() || null,
        p_plan: plan,
        p_limit: PAGE_SIZE,
        p_offset: offset,
        p_region_city: regionCity === 'all' ? null : regionCity,
        p_club_type: clubType,
      });
      setClubsLoading(false);
      if (error) {
        showToast('error', `Không tải được danh sách CLB: ${error.message}`);
        return;
      }
      if (data) setClubsPage(data as AdminClubsPage);
    },
    [callRpc, fetchArchivedClubs, showToast],
  );

  const handleToggleClubType = useCallback(
    async (c: AdminClubItem) => {
      const current = c.club_type === 'venue_host' ? 'venue_host' : 'community';
      const next = current === 'venue_host' ? 'community' : 'venue_host';
      setConvertingClubId(c.id);
      const { error } = await callRpc('convert_club_type', {
        p_club_id: c.id,
        p_target_type: next,
        p_reason: 'Chuyển đổi từ Super Admin Console',
      });
      setConvertingClubId(null);
      if (error) {
        showToast(
          'error',
          error.message.includes('ACTIVE_SOCIAL_SESSION_EXISTS')
            ? `Không thể chuyển "${c.name}" về CLB Thường khi còn ca Xé vé đang mở.`
            : `Không đổi được loại hình CLB: ${error.message}`,
        );
        return;
      }
      showToast(
        'success',
        `Đã chuyển "${c.name}" sang ${next === 'venue_host' ? '🏟️ CLB Chủ Sân' : '🏓 CLB Thường'}.`,
      );
      await fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity, clubTypeFilter);
    },
    [callRpc, clubOffset, clubPlan, clubRegionCity, clubSearch, clubTypeFilter, fetchClubs, showToast],
  );

  const handleConfirmRestoreClub = useCallback(async () => {
    if (!restoreConfirmClub) return;
    const target = restoreConfirmClub;
    setRestoringClubId(target.id);
    const { error } = await callRpc('admin_restore_club', {
      p_club_id: target.id,
      p_reason: 'Khôi phục từ bảng quản trị Super Admin',
    });
    setRestoringClubId(null);
    if (error) {
      showToast('error', `Không khôi phục được CLB: ${error.message}`);
      return;
    }
    setRestoreConfirmClub(null);
    setArchivedClubs((prev) => prev.filter((item) => item.id !== target.id));
    showToast('success', `Đã khôi phục CLB ${target.name} về trạng thái hoạt động.`);
    await Promise.all([
      fetchArchivedClubs(),
      callRpc('admin_list_clubs', {
        p_search: clubSearch.trim() || null,
        p_plan: 'all',
        p_limit: PAGE_SIZE,
        p_offset: 0,
      }).then((res) => {
        if (res.data) setClubsPage(res.data as AdminClubsPage);
      }),
      fetchOverview(),
    ]);
  }, [callRpc, clubSearch, fetchArchivedClubs, fetchOverview, restoreConfirmClub, showToast]);

  const filteredArchivedClubs = useMemo(() => {
    const q = clubSearch.trim().toLowerCase();
    if (!q) return archivedClubs;
    return archivedClubs.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.owner_name.toLowerCase().includes(q) ||
        (c.last_archive_reason ?? '').toLowerCase().includes(q),
    );
  }, [archivedClubs, clubSearch]);

  const handleCleanupEmptyClubs = useCallback(async () => {
    setCleanupLoading(true);
    const { data, error } = await callRpc('cleanup_empty_clubs', { p_dry_run: false });
    setCleanupLoading(false);
    if (error) {
      showToast('error', `Không quét được CLB 0 thành viên: ${error.message}`);
      return;
    }
    const res = data as { archived_count?: number } | null;
    const archivedCount = Number(res?.archived_count ?? 0);
    showToast(
      'success',
      archivedCount > 0
        ? `Đã tự động lưu trữ ${archivedCount} CLB có 0 thành viên hoạt động.`
        : 'Không có CLB nào bị bỏ trống quá 10 phút cần lưu trữ thêm.',
    );
    await Promise.all([
      fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
      fetchOverview(),
    ]);
  }, [callRpc, clubOffset, clubPlan, clubRegionCity, clubSearch, fetchClubs, fetchOverview, showToast]);

  // Debounced member search
  const memberMountRef = useRef(true);
  useEffect(() => {
    if (memberMountRef.current) {
      memberMountRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchMembers(memberSearch, memberStatus, memberOffset);
    }, 250);
    return () => clearTimeout(timer);
  }, [memberSearch, memberStatus, memberOffset, fetchMembers]);

  // Debounced club search
  const clubMountRef = useRef(true);
  useEffect(() => {
    if (clubMountRef.current) {
      clubMountRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity, clubTypeFilter);
    }, 250);
    return () => clearTimeout(timer);
  }, [clubSearch, clubPlan, clubRegionCity, clubTypeFilter, clubOffset, fetchClubs]);

  // Debounced ghost search
  const ghostMountRef = useRef(true);
  useEffect(() => {
    if (ghostMountRef.current) {
      ghostMountRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchGhosts(ghostSearch, ghostScope, ghostClubId, ghostOffset);
    }, 250);
    return () => clearTimeout(timer);
  }, [ghostSearch, ghostScope, ghostClubId, ghostOffset, fetchGhosts]);

  const fetchTournaments = useCallback(
    async (
      scope: 'all' | 'junk' | 'archived' | 'independent' | 'club',
      search: string,
      offset: number,
    ) => {
      setToursLoading(true);
      const { data, error } = await callRpc('admin_list_tournaments_for_cleanup', {
        p_filter: scope,
        p_search: search.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: offset,
      });
      setToursLoading(false);
      if (error) {
        showToast('error', `Không tải được danh sách giải: ${error.message}`);
        return;
      }
      if (data) setTournamentsPage(data as AdminTournamentsPage);
    },
    [callRpc, showToast],
  );

  const handleRestoreTournament = useCallback(
    async (t: AdminTournamentItem) => {
      if (restoringTourId) return;
      setRestoringTourId(t.id);
      const { data, error } = await callRpc('admin_restore_tournament', {
        p_tournament_id: t.id,
        p_reason: 'Super Admin khôi phục từ /admin',
      });
      setRestoringTourId(null);
      if (error) {
        showToast('error', translateTournamentDeleteRpcError(error.message));
        return;
      }
      const res = (data ?? {}) as { was_auto_expired?: boolean };
      showToast(
        'success',
        res.was_auto_expired
          ? `Đã khôi phục "${t.name}" & miễn tự động ẩn — nhớ cập nhật lại ngày thi đấu mới nếu giải còn diễn ra.`
          : `Đã khôi phục giải "${t.name}" về danh sách hoạt động.`,
      );
      void Promise.all([
        fetchTournaments(tourScope, tourSearch, tourOffset),
        fetchOverview(),
      ]);
    },
    [callRpc, fetchOverview, fetchTournaments, restoringTourId, showToast, tourOffset, tourScope, tourSearch],
  );

  const handlePreviewExpiredCleanup = useCallback(async () => {
    if (expiredPreviewLoading) return;
    setExpiredPreviewLoading(true);
    const { data, error } = await callRpc('admin_run_expired_tournament_cleanup', {
      p_archive_grace_days: 3,
      p_purge_after_days: 7,
      p_dry_run: true,
    });
    setExpiredPreviewLoading(false);
    if (error) {
      showToast('error', translateTournamentDeleteRpcError(error.message));
      return;
    }
    setExpiredPreview(data as ExpiredCleanupPreviewResult);
  }, [callRpc, expiredPreviewLoading, showToast]);

  const handleExecuteExpiredCleanup = useCallback(async () => {
    if (expiredRunning) return;
    setExpiredRunning(true);
    const { data, error } = await callRpc('admin_run_expired_tournament_cleanup', {
      p_archive_grace_days: 3,
      p_purge_after_days: 7,
      p_dry_run: false,
    });
    setExpiredRunning(false);
    setExpiredRunConfirmOpen(false);
    if (error) {
      showToast('error', translateTournamentDeleteRpcError(error.message));
      return;
    }
    const res = data as ExpiredCleanupPreviewResult;
    setExpiredPreview(res);
    showToast(
      'success',
      `Đã tự lưu trữ ${res.archived_count} giải quá hạn và xóa vĩnh viễn ${res.purged_count} giải hết hạn lưu trữ.`,
    );
    void Promise.all([
      fetchTournaments(tourScope, tourSearch, tourOffset),
      fetchOverview(),
    ]);
  }, [callRpc, expiredRunning, fetchOverview, fetchTournaments, showToast, tourOffset, tourScope, tourSearch]);

  const handleBulkDeleteSelectedJunk = useCallback(async () => {
    if (selectedJunkIds.length === 0 || bulkDeleteProgress) return;
    const ids = [...selectedJunkIds];
    setBulkDeleteProgress({ done: 0, total: ids.length });
    let deletedCount = 0;
    const failedNames: string[] = [];

    for (let idx = 0; idx < ids.length; idx++) {
      const id = ids[idx]!;
      const item = tournamentsPage.items.find((t) => t.id === id);
      const { error } = await callRpc('admin_hard_delete_junk_tournament', {
        p_tournament_id: id,
        p_reason: 'Super Admin xóa hàng loạt giải rác',
        p_cleanup_orphan_ghosts: true,
      });
      if (error) {
        failedNames.push(item?.name || id);
      } else {
        deletedCount += 1;
      }
      setBulkDeleteProgress({ done: idx + 1, total: ids.length });
    }

    setBulkDeleteProgress(null);
    setBulkDeleteConfirmOpen(false);
    setSelectedJunkIds([]);
    if (failedNames.length === 0) {
      showToast('success', `Đã xóa vĩnh viễn ${deletedCount} giải đấu rác.`);
    } else {
      showToast(
        'error',
        `Đã xóa ${deletedCount}/${ids.length} giải. Bỏ qua ${failedNames.length} giải có ràng buộc dữ liệu.`,
      );
    }
    void Promise.all([
      fetchTournaments(tourScope, tourSearch, tourOffset),
      fetchOverview(),
    ]);
  }, [bulkDeleteProgress, callRpc, fetchOverview, fetchTournaments, selectedJunkIds, showToast, tourOffset, tourScope, tourSearch, tournamentsPage.items]);

  const handleResyncTournamentStats = useCallback(
    async (t: AdminTournamentItem) => {
      setResyncingTourId(t.id);
      setOpenTourMenuId(null);
      const { data, error } = await callRpc('admin_resync_tournament_member_stats', {
        p_tournament_id: t.id,
      });
      setResyncingTourId(null);
      if (error) {
        showToast('error', `Không đồng bộ được thành tích: ${error.message}`);
        return;
      }
      const res = (data ?? {}) as {
        tournament_id?: string;
        tournament_name?: string;
        club_id?: string | null;
        club_name?: string | null;
        club_slug?: string | null;
        auto_merged_count?: number;
        titles_granted_count?: number;
        attribution_synced_count?: number;
        ghost_merge_suggestions?: TransferTournamentResult['ghost_merge_suggestions'];
      };
      showToast(
        'success',
        `Đã đồng bộ thành tích giải "${t.name}" (+${res.titles_granted_count ?? 0} danh hiệu, ${res.auto_merged_count ?? 0} tự nối SĐT).`,
      );
      void Promise.all([
        fetchTournaments(tourScope, tourSearch, tourOffset),
        fetchGhosts(ghostSearch, ghostScope, ghostClubId, ghostOffset),
        fetchOverview(),
      ]);

      const suggestions = Array.isArray(res.ghost_merge_suggestions)
        ? res.ghost_merge_suggestions
        : [];
      if (suggestions.length > 0 && t.club_id) {
        setTransferInitialResult({
          tournament_id: t.id,
          tournament_name: t.name,
          old_club_id: t.club_id,
          new_club_id: t.club_id,
          new_club_name: t.club_name || 'CLB',
          new_club_slug: t.club_slug ?? null,
          synced_players_count: res.attribution_synced_count ?? 0,
          synced_child_tables: [],
          auto_merged_count: res.auto_merged_count ?? 0,
          titles_granted_count: res.titles_granted_count ?? 0,
          attribution_synced_count: res.attribution_synced_count ?? 0,
          ghost_merge_suggestions: suggestions,
        });
        setTransferTarget({
          id: t.id,
          name: t.name,
          slug: t.slug,
          status: t.status,
          club_id: t.club_id,
          club_name: t.club_name,
        });
      }
    },
    [callRpc, fetchGhosts, fetchOverview, fetchTournaments, ghostClubId, ghostOffset, ghostScope, ghostSearch, showToast, tourOffset, tourScope, tourSearch],
  );

  // Debounced tournament search & filter
  const tourMountRef = useRef(true);
  useEffect(() => {
    if (tourMountRef.current) {
      tourMountRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchTournaments(tourScope, tourSearch, tourOffset);
    }, 250);
    return () => clearTimeout(timer);
  }, [tourScope, tourSearch, tourOffset, fetchTournaments]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.all([
      fetchOverview(),
      fetchMembers(memberSearch, memberStatus, memberOffset),
      fetchDuplicatePhones(),
      fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
      fetchGhosts(ghostSearch, ghostScope, ghostClubId, ghostOffset),
      fetchTournaments(tourScope, tourSearch, tourOffset),
    ]);
    setRefreshing(false);
    showToast('success', 'Đã đồng bộ số liệu toàn hệ thống');
  };

  const handleMergeDuplicatePhone = async ({
    primaryUserId,
    secondaryUserId,
    reason,
  }: {
    primaryUserId: string;
    secondaryUserId: string;
    reason: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const { data, error } = await callRpc('admin_merge_duplicate_phone_profiles', {
      p_primary_user_id: primaryUserId,
      p_secondary_user_id: secondaryUserId,
      p_reason: reason,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    const res = data as { merged_matches_count?: number; merged_clubs_count?: number } | null;
    showToast(
      'success',
      `Đã gộp hồ sơ trùng SĐT thành công (+${res?.merged_matches_count ?? 0} trận, +${res?.merged_clubs_count ?? 0} CLB).`,
    );
    await Promise.all([
      fetchDuplicatePhones(),
      fetchMembers(memberSearch, 'all', 0),
      fetchOverview(),
    ]);
    return { ok: true };
  };

  const handleOpenLinkModal = (ghost: AdminGhostItem) => {
    setLinkGhostTarget({
      player_id: ghost.player_id,
      display_name: ghost.display_name || ghost.name,
      gender: ghost.gender,
      source_scope: ghost.source_scope,
      club_name: ghost.club_name,
      tournament_names: ghost.tournament_names ?? [],
      tournaments_count: ghost.tournaments_count ?? ghost.tournaments_played ?? 0,
      matches_count: ghost.matches_count ?? ghost.matches_played ?? 0,
      trophy_count: ghost.trophy_count ?? 0,
      contact_phone: ghost.contact_phone ?? ghost.phone,
    });
  };

  const handleConfirmSuspend = async () => {
    if (!suspendTarget) return;
    setActionBusyId(suspendTarget.id);
    const nextSuspend = !suspendTarget.is_suspended;
    const { error } = await callRpc('admin_toggle_user_suspension', {
      p_target_user_id: suspendTarget.id,
      p_suspend: nextSuspend,
      p_reason: nextSuspend ? suspendReason.trim() || null : null,
    });
    setActionBusyId(null);
    if (error) {
      showToast('error', error.message);
      return;
    }
    setSuspendTarget(null);
    setSuspendReason('');
    showToast(
      'success',
      nextSuspend
        ? `Đã khóa tài khoản ${suspendTarget.display_name}`
        : `Đã mở khóa tài khoản ${suspendTarget.display_name}`,
    );
    await Promise.all([
      fetchOverview(),
      fetchMembers(memberSearch, memberStatus, memberOffset),
    ]);
  };

  const handleToggleAdmin = async (member: AdminMemberItem) => {
    const nextAdmin = !member.is_platform_admin;
    const confirmed = window.confirm(
      nextAdmin
        ? `Cấp quyền Super Admin toàn hệ thống cho "${member.display_name}"?`
        : `Thu hồi quyền Super Admin của "${member.display_name}"?`,
    );
    if (!confirmed) return;

    setActionBusyId(member.id);
    const { error } = await callRpc('admin_set_platform_admin', {
      p_target_user_id: member.id,
      p_is_admin: nextAdmin,
    });
    setActionBusyId(null);
    if (error) {
      showToast('error', error.message);
      return;
    }
    showToast(
      'success',
      nextAdmin
        ? `Đã cấp quyền Super Admin cho ${member.display_name}`
        : `Đã thu hồi quyền Super Admin của ${member.display_name}`,
    );
    await Promise.all([
      fetchOverview(),
      fetchMembers(memberSearch, memberStatus, memberOffset),
    ]);
  };

  const totals = overview.totals;
  const maxGrowthValue = Math.max(
    1,
    ...overview.growth_7d.map((p) => Number(p[growthMetric] ?? 0)),
  );

  const memberTotalPages = Math.max(1, Math.ceil(membersPage.total / PAGE_SIZE));
  const memberCurrentPage = Math.floor(memberOffset / PAGE_SIZE) + 1;
  const clubTotalPages = Math.max(1, Math.ceil(clubsPage.total / PAGE_SIZE));
  const clubCurrentPage = Math.floor(clubOffset / PAGE_SIZE) + 1;
  const ghostTotalPages = Math.max(1, Math.ceil(ghostsPage.total / PAGE_SIZE));
  const ghostCurrentPage = Math.floor(ghostOffset / PAGE_SIZE) + 1;

  return (
    <div className="space-y-4 pb-8">
      {/* Toast Banner */}
      {toast && (
        <div
          className={cn(
            'fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-6 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold shadow-xl border backdrop-blur-md max-w-[92vw]',
            toast.kind === 'success'
              ? 'bg-[#0F3D2E] text-white border-[#C9A227]/40'
              : 'bg-[#C81E3A] text-white border-[#C81E3A]/40',
          )}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#C9A227] shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-white shrink-0" />
          )}
          <span className="truncate">{toast.message}</span>
          {toast.actionHref && (
            <Link
              href={toast.actionHref}
              className="shrink-0 rounded-lg bg-[#C9A227] px-2.5 py-1 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D9B53E]"
            >
              {toast.actionLabel || 'Mở CLB →'}
            </Link>
          )}
        </div>
      )}

      {/* Hero Header — Nordic Sporty Christmas */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43] p-5 sm:p-6 text-white shadow-lg border border-[#C9A227]/25">
        <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#C9A227]/15 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-emerald-300/10 blur-2xl" />

        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#F4D77B] border border-[#C9A227]/30">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>Super Admin Console • PickGo</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              Trung tâm Quản trị Toàn Hệ Thống
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/85 max-w-2xl">
              Theo dõi sức khỏe nền tảng, điều phối thành viên, kiểm soát tài khoản và quản trị câu lạc bộ trên toàn bộ hệ thống PickGo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-xs font-bold text-white border border-white/20 hover:bg-white/20 active:scale-[0.98] transition disabled:opacity-60"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} />
              <span>Làm mới</span>
            </button>
            <Link
              href="/admin/saas"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D9B53E] active:scale-[0.98] transition shadow-sm"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>Gói SaaS</span>
            </Link>
            <Link
              href="/admin/celebrations"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/12 px-3.5 text-xs font-bold text-white border border-white/15 hover:bg-white/20 active:scale-[0.98] transition"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#F4D77B]" />
              <span>Celebrations</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Tab Switcher — scrollable pills on 390px, 7-col grid on sm+ */}
      <div className="sticky top-[calc(3.25rem+env(safe-area-inset-top))] z-20 -mx-1 px-1 py-1 bg-[#F4F6F9]/90 backdrop-blur-md">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar sm:grid sm:grid-cols-8 rounded-2xl bg-white p-1.5 border border-slate-200/80 shadow-xs">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'overview'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Activity className="hidden sm:block w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Tổng quan</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'members'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Users className="hidden sm:block w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Thành viên</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                activeTab === 'members'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600',
              )}
            >
              {totals.total_users}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('clubs')}
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'clubs'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Building2 className="hidden sm:block w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">CLB</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                activeTab === 'clubs'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600',
              )}
            >
              {totals.total_clubs}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tournaments')}
            data-testid="admin-tab-tournaments"
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'tournaments'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Trophy className="hidden sm:block w-4 h-4 text-[#C9A227] shrink-0" />
            <span className="whitespace-nowrap">🏆 Giải &amp; Nhật ký</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                activeTab === 'tournaments'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 text-slate-600',
              )}
            >
              {totals.total_tournaments}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('plans')}
            data-testid="admin-tab-plans"
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'plans'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Crown className="hidden sm:block w-4 h-4 text-[#C9A227] shrink-0" />
            <span className="whitespace-nowrap">💎 Gói &amp; Quyền</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ghosts')}
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'ghosts'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <GitMerge className="hidden sm:block w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Ghost</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                activeTab === 'ghosts'
                  ? 'bg-[#C9A227] text-[#0F3D2E]'
                  : totals.ghost_players > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-600',
              )}
            >
              {totals.ghost_players}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('news')}
            data-testid="admin-tab-news"
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'news'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Zap className="hidden sm:block w-4 h-4 text-[#C9A227] shrink-0" />
            <span className="whitespace-nowrap">⚡ Bản tin Bot</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rankings')}
            data-testid="admin-tab-rankings"
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'rankings'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Trophy className="hidden sm:block w-4 h-4 text-[#C9A227] shrink-0" />
            <span className="whitespace-nowrap">🏆 BXH VN &amp; TG</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('feedback')}
            data-testid="admin-tab-feedback"
            className={cn(
              'min-h-[44px] shrink-0 rounded-xl px-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition',
              activeTab === 'feedback'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50',
            )}
          >
            <Bug className="hidden sm:block w-4 h-4 text-[#C81E3A] shrink-0" />
            <span className="whitespace-nowrap">🐛 Báo lỗi &amp; Góp ý</span>
            {newFeedbackCount > 0 && (
              <span
                data-testid="admin-tab-feedback-badge"
                className="ml-0.5 px-1.5 py-0.5 rounded-full bg-[#C81E3A] text-white text-[10px] font-extrabold tabular-nums leading-none"
              >
                {newFeedbackCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: OVERVIEW                                                       */}
      {/* ===================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              icon={<Users className="w-4 h-4 text-[#0F3D2E]" />}
              label="Tổng thành viên"
              value={totals.total_users}
              sub={`+${totals.new_users_7d} mới (7 ngày) • ${totals.active_users_7d} hoạt động`}
              accent="emerald"
            />
            <KpiCard
              icon={<Building2 className="w-4 h-4 text-[#C9A227]" />}
              label="Câu lạc bộ"
              value={totals.total_clubs}
              sub={`${totals.pro_clubs} CLB đang dùng gói Pro`}
              accent="gold"
            />
            <KpiCard
              icon={<Trophy className="w-4 h-4 text-[#165B43]" />}
              label="Giải đấu"
              value={totals.total_tournaments}
              sub={`${totals.active_tournaments} đang mở • ${totals.completed_tournaments} hoàn tất`}
              accent="emerald"
            />
            <KpiCard
              icon={<Swords className="w-4 h-4 text-[#0F3D2E]" />}
              label="Trận đấu"
              value={totals.total_matches}
              sub={`${totals.completed_matches} trận đã có tỷ số`}
              accent="emerald"
            />
            <KpiCard
              icon={<UserCheck className="w-4 h-4 text-[#0F3D2E]" />}
              label="Hồ sơ VĐV"
              value={totals.total_players}
              sub={`${totals.ghost_players} Ghost chưa liên kết`}
              accent="slate"
            />
            <KpiCard
              icon={<MessageSquare className="w-4 h-4 text-[#C9A227]" />}
              label="Bài viết & Chat"
              value={totals.total_posts + totals.total_messages}
              sub={`${totals.total_posts} bài viết • ${totals.total_messages} tin nhắn`}
              accent="slate"
            />
            <KpiCard
              icon={<Shield className="w-4 h-4 text-[#C9A227]" />}
              label="Super Admin"
              value={totals.platform_admins}
              sub="Quản trị viên cấp hệ thống"
              accent="gold"
            />
            <KpiCard
              icon={<Ban className="w-4 h-4 text-rose-600" />}
              label="Tài khoản bị khóa"
              value={totals.suspended_users}
              sub={totals.suspended_users > 0 ? 'Đang bị đình chỉ truy cập' : 'Hệ thống sạch, không có khóa'}
              accent={totals.suspended_users > 0 ? 'danger' : 'slate'}
            />
          </div>

          {/* 7-Day Activity Chart + Recent Audit Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            {/* Growth Chart */}
            <div className="lg:col-span-3 rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                    Hoạt động 7 ngày gần nhất
                  </h2>
                  <p className="text-xs text-slate-500">
                    Theo dõi nhịp tăng trưởng thực tế theo múi giờ Việt Nam
                  </p>
                </div>
                <div className="inline-flex rounded-xl bg-slate-100 p-1 self-start">
                  {(
                    [
                      { key: 'completed_matches', label: 'Trận đấu' },
                      { key: 'new_users', label: 'Thành viên' },
                      { key: 'new_tournaments', label: 'Giải đấu' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setGrowthMetric(item.key)}
                      className={cn(
                        'px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition',
                        growthMetric === item.key
                          ? 'bg-[#0F3D2E] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-7 gap-2 pt-3 items-end h-44">
                {overview.growth_7d.map((pt) => {
                  const val = Number(pt[growthMetric] ?? 0);
                  const pct = Math.max(8, Math.round((val / maxGrowthValue) * 100));
                  return (
                    <div key={pt.date} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <span className="text-[11px] font-extrabold text-[#0F3D2E] tabular-nums">
                        {val}
                      </span>
                      <div className="w-full max-w-[36px] flex-1 flex items-end">
                        <div
                          className={cn(
                            'w-full rounded-t-xl transition-all duration-300',
                            val > 0
                              ? 'bg-gradient-to-t from-[#0F3D2E] to-[#165B43]'
                              : 'bg-slate-100',
                          )}
                          style={{ height: `${val > 0 ? pct : 10}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                        {pt.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recent Audit Logs */}
            <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#0F3D2E]" />
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                    Nhật ký hệ thống
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  {overview.recent_audit_logs.length} mục mới nhất
                </span>
              </div>

              {overview.recent_audit_logs.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Chưa có bản ghi nhật ký hệ thống nào.
                </p>
              ) : (
                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                  {overview.recent_audit_logs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl bg-[#F8FAFC] border border-slate-100 px-3 py-2.5 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-[#0F3D2E] leading-snug break-words">
                          {formatAuditActionVN(log.action)}
                        </span>
                        <span className="text-[10px] font-medium text-slate-400 tabular-nums shrink-0 mt-0.5">
                          {formatDateTimeVN(log.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="truncate">Bởi: {log.actor_name}</span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 border border-slate-200/70 shrink-0">
                          {formatEntityTypeVN(log.entity_type)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MEMBERS MANAGEMENT                                             */}
      {/* ===================================================================== */}
      {activeTab === 'members' && (
        <div className="space-y-3">
          {/* Search & Status Filter */}
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => {
                  setMemberSearch(e.target.value);
                  setMemberOffset(0);
                }}
                placeholder="Tìm theo tên, email hoặc SĐT..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-11 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
              />
              {memberSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setMemberSearch('');
                    setMemberOffset(0);
                  }}
                  aria-label="Xóa tìm kiếm thành viên"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'active', label: 'Hoạt động' },
                  { id: 'admin', label: 'Super Admin' },
                  { id: 'suspended', label: 'Đang khóa' },
                  {
                    id: 'duplicates',
                    label:
                      duplicatePhones.total_groups > 0
                        ? `⚠️ Trùng SĐT (${duplicatePhones.total_groups})`
                        : '⚠️ Trùng SĐT',
                  },
                  {
                    id: 'guests',
                    label:
                      ghostsPage.total > 0
                        ? `Chỉ hiện Guest / Ghost (${ghostsPage.total})`
                        : 'Chỉ hiện Guest / Ghost',
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setMemberStatus(f.id);
                    setMemberOffset(0);
                  }}
                  className={cn(
                    'min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                    memberStatus === f.id
                      ? f.id === 'duplicates'
                        ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                        : 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : f.id === 'duplicates' && duplicatePhones.total_groups > 0
                        ? 'bg-amber-50 text-[#B45309] border-amber-300 hover:bg-amber-100'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                  )}
                >
                  {f.label}
                </button>
              ))}
              <span className="ml-auto text-xs font-semibold text-slate-400 whitespace-nowrap tabular-nums">
                {memberStatus === 'duplicates'
                  ? `${duplicatePhones.total_groups} nhóm trùng`
                  : memberStatus === 'guests'
                    ? `${ghostsPage.total} kết quả`
                    : `${membersPage.total} kết quả`}
              </span>
            </div>
          </div>

          {/* Duplicate Phone Profiles Panel OR Guest Profiles OR Member Cards List */}
          {memberStatus === 'duplicates' ? (
            <DuplicatePhoneMergePanel
              groups={duplicatePhones.groups}
              loading={duplicatesLoading}
              onRefresh={fetchDuplicatePhones}
              onMergeConfirm={handleMergeDuplicatePhone}
            />
          ) : memberStatus === 'guests' ? (
            ghostsLoading ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
                Đang tải danh sách hồ sơ Guest / Ghost...
              </div>
            ) : ghostsPage.items.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
                Không có hồ sơ Guest / Ghost phù hợp.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {ghostsPage.items.map((g) => (
                    <div
                      key={g.player_id}
                      className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-800 border border-amber-200/80 flex items-center justify-center font-extrabold text-sm shrink-0">
                          <Ghost className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                              {g.name}
                            </h3>
                            <span className="rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                              Khách • Ghost
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-[#0F3D2E] truncate">
                            {g.source_scope === 'club'
                              ? g.club_name || 'Thuộc CLB'
                              : g.tournament_names && g.tournament_names.length > 0
                                ? `🏆 Giải độc lập • ${g.tournament_names.join(', ')}`
                                : 'Giải độc lập / Chưa gắn CLB'}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 tabular-nums pt-0.5">
                            <span className="rounded-lg bg-[#F8FAFC] border border-slate-200/70 px-2 py-0.5 font-semibold">
                              {g.tournaments_count ?? g.tournaments_played} giải
                            </span>
                            <span className="rounded-lg bg-[#F8FAFC] border border-slate-200/70 px-2 py-0.5 font-semibold">
                              {g.matches_count ?? g.matches_played} trận
                            </span>
                            {g.trophy_count > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-[#C9A227]/15 border border-[#C9A227]/40 px-2 py-0.5 font-extrabold text-[#8A6D0B]">
                                <Trophy className="w-3 h-3" />
                                {g.trophy_count} Cúp
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-[10px] font-mono text-slate-400 truncate">
                          ID: {g.player_id.slice(0, 8)}...
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenLinkModal(g)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43] active:scale-[0.98] transition"
                          >
                            <Link2 className="w-3.5 h-3.5 text-[#F4D77B]" />
                            <span>Liên kết</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteGuestTarget({
                                id: g.player_id,
                                name: g.name,
                                clubId: g.club_id ?? null,
                              })
                            }
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-[#C81E3A] hover:bg-rose-100 active:scale-[0.98] transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {ghostsPage.total > PAGE_SIZE && (
                  <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200/80 px-4 py-2.5 text-xs font-bold text-slate-600">
                    <button
                      type="button"
                      disabled={memberOffset === 0 || ghostsLoading}
                      onClick={() => {
                        const nextOffset = Math.max(0, memberOffset - PAGE_SIZE);
                        setMemberOffset(nextOffset);
                        void fetchGhosts(memberSearch, 'all', 'all', nextOffset);
                      }}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 disabled:opacity-40"
                    >
                      Trước
                    </button>
                    <span className="tabular-nums">
                      Trang {Math.floor(memberOffset / PAGE_SIZE) + 1} / {ghostTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={memberOffset + PAGE_SIZE >= ghostsPage.total || ghostsLoading}
                      onClick={() => {
                        const nextOffset = memberOffset + PAGE_SIZE;
                        setMemberOffset(nextOffset);
                        void fetchGhosts(memberSearch, 'all', 'all', nextOffset);
                      }}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 disabled:opacity-40"
                    >
                      Sau
                    </button>
                  </div>
                )}
              </div>
            )
          ) : membersLoading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Đang tải danh sách thành viên...
            </div>
          ) : membersPage.items.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Không tìm thấy thành viên phù hợp.
            </div>
          ) : (
            <div className="space-y-2.5">
              {membersPage.items.map((m) => {
                const isSelf = m.id === currentUserId;
                const busy = actionBusyId === m.id;
                return (
                  <div
                    key={m.id}
                    className={cn(
                      'rounded-2xl bg-white border p-3.5 sm:p-4 shadow-xs transition',
                      m.is_suspended
                        ? 'border-rose-200 bg-rose-50/30'
                        : 'border-slate-200/80',
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center font-extrabold text-sm overflow-hidden shrink-0 border border-slate-200/70">
                        {m.avatar_url ? (
                          <img
                            src={resolveMediaUrl(m.avatar_url) ?? undefined}
                            alt={m.display_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          m.display_name.charAt(0).toUpperCase()
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/members/${m.id}`}
                            className="text-sm sm:text-base font-extrabold text-slate-900 hover:text-[#0F3D2E] truncate"
                          >
                            {m.display_name}
                          </Link>
                          {isSelf && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              Bạn
                            </span>
                          )}
                          {m.is_platform_admin && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/15 border border-[#C9A227]/40 px-2 py-0.5 text-[10px] font-extrabold text-[#8A6D0B]">
                              <Crown className="w-3 h-3" />
                              Super Admin
                            </span>
                          )}
                          {m.is_suspended && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 border border-rose-200 px-2 py-0.5 text-[10px] font-extrabold text-rose-700">
                              <Lock className="w-3 h-3" />
                              Đã khóa
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          {m.email && (
                            <span className="inline-flex items-center gap-1 truncate max-w-full">
                              <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="truncate">{m.email}</span>
                            </span>
                          )}
                          {m.phone_number && (
                            <span className="inline-flex items-center gap-1 tabular-nums font-medium text-slate-700">
                              <Phone className="w-3.5 h-3.5 text-[#165B43] shrink-0" />
                              <span>{m.phone_number}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                          <span className="rounded-lg bg-[#F8FAFC] border border-slate-200/70 px-2 py-0.5 font-semibold text-slate-700">
                            {m.club_count} CLB
                          </span>
                          <span className="rounded-lg bg-[#F8FAFC] border border-slate-200/70 px-2 py-0.5 font-semibold text-slate-700">
                            {m.tournaments_played} giải • {m.matches_played} trận
                          </span>
                          <span>Tham gia: {formatDateVN(m.created_at)}</span>
                          {m.last_sign_in_at && (
                            <span>Đăng nhập: {formatDateTimeVN(m.last_sign_in_at)}</span>
                          )}
                        </div>

                        {m.is_suspended && m.suspended_reason && (
                          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200/70 rounded-xl px-2.5 py-1.5">
                            Lý do khóa: <span className="font-semibold">{m.suspended_reason}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Action Bar */}
                    <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      <Link
                        href={`/members/${m.id}`}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#F8FAFC] border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Hồ sơ</span>
                      </Link>

                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            disabled={busy || m.is_suspended}
                            onClick={() => void handleToggleAdmin(m)}
                            className={cn(
                              'inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold border transition disabled:opacity-40',
                              m.is_platform_admin
                                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50',
                            )}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{m.is_platform_admin ? 'Gỡ Admin' : 'Cấp Admin'}</span>
                          </button>

                          {!m.is_platform_admin && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setSuspendTarget(m);
                                setSuspendReason(m.suspended_reason ?? '');
                              }}
                              className={cn(
                                'inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold border transition ml-auto disabled:opacity-40',
                                m.is_suspended
                                  ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E] hover:bg-emerald-100'
                                  : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100',
                              )}
                            >
                              {m.is_suspended ? (
                                <>
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>Mở khóa</span>
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3.5 h-3.5" />
                                  <span>Khóa TK</span>
                                </>
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {memberStatus !== 'duplicates' && memberStatus !== 'guests' && membersPage.total > PAGE_SIZE && (
            <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200/80 px-4 py-2.5 text-xs font-bold text-slate-600">
              <button
                type="button"
                disabled={memberOffset === 0 || membersLoading}
                onClick={() => setMemberOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Trang trước</span>
              </button>
              <span className="tabular-nums">
                Trang {memberCurrentPage} / {memberTotalPages}
              </span>
              <button
                type="button"
                disabled={memberOffset + PAGE_SIZE >= membersPage.total || membersLoading}
                onClick={() => setMemberOffset((o) => o + PAGE_SIZE)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <span>Trang sau</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: CLUBS MANAGEMENT                                               */}
      {/* ===================================================================== */}
      {activeTab === 'clubs' && (
        <div className="space-y-3">
          {/* Super Admin Club Bypass Switch */}
          <SuperAdminClubBypassToggle
            variant="card"
            initialEnabled={initialClubBypassEnabled}
            onToast={showToast}
          />

          {/* Search & Plan Filter */}
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clubSearch}
                onChange={(e) => {
                  setClubSearch(e.target.value);
                  setClubOffset(0);
                }}
                placeholder="Tìm tên CLB, slug hoặc chủ nhiệm..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-11 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
              />
              {clubSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setClubSearch('');
                    setClubOffset(0);
                  }}
                  aria-label="Xóa tìm kiếm CLB"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Tất cả CLB' },
                  { id: 'club_pro', label: 'Club Pro' },
                  { id: 'free', label: 'Miễn phí' },
                  {
                    id: 'archived',
                    label: `Đã lưu trữ (${clubsPage.archived_count ?? overview.totals.archived_clubs ?? 0})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setClubPlan(f.id);
                    setClubOffset(0);
                  }}
                  className={cn(
                    'min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                    clubPlan === f.id
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                  )}
                >
                  {f.label}
                </button>
              ))}
              <span className="ml-auto text-xs font-semibold text-slate-400 whitespace-nowrap tabular-nums">
                {clubPlan === 'archived' ? filteredArchivedClubs.length : clubsPage.total} CLB
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0" />
                <select
                  value={clubRegionCity}
                  onChange={(e) => {
                    setClubRegionCity(e.target.value);
                    setClubOffset(0);
                  }}
                  aria-label="Lọc CLB theo Tỉnh/Thành phố"
                  data-testid="admin-clubs-region-filter"
                  className="min-h-[36px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-2.5 text-xs font-bold text-slate-700 focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
                >
                  <option value="all">Tất cả khu vực</option>
                  <option value="__unlocated__">⚠️ Chưa định vị</option>
                  {VIETNAM_REGIONS.map((r) => (
                    <option key={r.code} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: 'Mọi loại hình' },
                      { id: 'venue_host', label: '🏟️ Chủ Sân' },
                      { id: 'community', label: '🏓 CLB Thường' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setClubTypeFilter(t.id);
                        setClubOffset(0);
                      }}
                      className={cn(
                        'min-h-[34px] px-2.5 rounded-full text-[11px] font-bold whitespace-nowrap transition border',
                        clubTypeFilter === t.id
                          ? t.id === 'venue_host'
                            ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                            : 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                disabled={cleanupLoading}
                onClick={() => void handleCleanupEmptyClubs()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3 text-xs font-bold text-amber-900 disabled:opacity-60 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{cleanupLoading ? 'Đang quét...' : '🧹 Quét CLB 0 thành viên'}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              CLB 0 thành viên (&gt;10 phút hoặc thành viên cuối rời CLB) sẽ tự động lưu trữ an toàn.
            </p>
          </div>

          {/* Clubs List */}
          {clubPlan === 'archived' ? (
            archivedLoading ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
                Đang tải danh sách CLB đã lưu trữ...
              </div>
            ) : filteredArchivedClubs.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
                Không có câu lạc bộ nào đang lưu trữ.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredArchivedClubs.map((c) => (
                  <div
                    key={c.id}
                    data-testid={`archived-club-card-${c.id}`}
                    className="rounded-2xl bg-white border border-rose-200/80 p-4 shadow-xs flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center font-extrabold text-base overflow-hidden shrink-0 border border-slate-200/80">
                        {c.logo_url ? (
                          <img
                            src={resolveMediaUrl(c.logo_url) ?? undefined}
                            alt={c.name}
                            className="w-full h-full object-cover grayscale"
                          />
                        ) : (
                          c.name.charAt(0).toUpperCase()
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                            {c.name}
                          </h3>
                          <span className="rounded-full px-2 py-0.5 text-[10px] font-bold bg-rose-50 text-[#C81E3A] border border-rose-200 shrink-0">
                            Đã lưu trữ ({c.active_members_count} TV)
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 truncate">
                          Chủ CLB: <span className="font-semibold text-slate-700">{c.owner_name}</span>
                          {' • '}
                          <span className="tabular-nums">{c.tournaments_count} giải đấu</span>
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          Lưu trữ lúc {formatDateTimeVN(c.deleted_at || c.archived_at)}
                          {c.archived_by_name ? ` bởi ${c.archived_by_name}` : ''}
                        </p>
                        {c.last_archive_reason && (
                          <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200/70 rounded-lg px-2 py-1">
                            Lý do: {c.last_archive_reason}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={restoringClubId === c.id}
                        onClick={() => setRestoreConfirmClub(c)}
                        data-testid={`restore-club-btn-${c.id}`}
                        className="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-white text-xs sm:text-sm font-bold hover:bg-[#165B43] disabled:opacity-50 transition"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>↩ Khôi phục CLB</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : clubsLoading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Đang tải danh sách câu lạc bộ...
            </div>
          ) : clubsPage.items.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Không tìm thấy câu lạc bộ phù hợp.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {clubsPage.items.map((c) => (
                <div
                  key={c.id}
                  className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center font-extrabold text-base overflow-hidden shrink-0 border border-slate-200/80">
                      {c.logo_url ? (
                        <img
                          src={resolveMediaUrl(c.logo_url) ?? undefined}
                          alt={c.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        c.name.charAt(0).toUpperCase()
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                          {c.name}
                        </h3>
                        <div className="flex items-center gap-1 shrink-0">
                          {(c.deleted_at || c.club_status === 'archived') && (
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              Đã lưu trữ (0 TV)
                            </span>
                          )}
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-extrabold border whitespace-nowrap',
                              c.club_type === 'venue_host'
                                ? 'bg-[#FEF3C7] text-[#8A6D0B] border-[#C9A227]/60'
                                : 'bg-emerald-50 text-[#0F3D2E] border-emerald-200',
                            )}
                          >
                            {c.club_type === 'venue_host' ? '🏟️ Chủ Sân' : '🏓 CLB Thường'}
                          </span>
                          <span
                            className={cn(
                              'rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border whitespace-nowrap',
                              c.is_trial && !c.is_expired
                                ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
                                : c.plan === 'club_pro'
                                  ? 'bg-[#C9A227]/15 text-[#8A6D0B] border-[#C9A227]/40'
                                  : c.is_expired || c.trial_expired
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200',
                            )}
                          >
                            {c.is_trial && !c.is_expired
                              ? 'DÙNG THỬ'
                              : c.plan === 'club_pro'
                                ? 'CLUB PRO'
                                : c.is_expired || c.trial_expired
                                  ? 'PRO • HẾT HẠN'
                                  : 'FREE'}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-slate-500 truncate">
                        Chủ CLB: <span className="font-semibold text-slate-700">{c.owner_name}</span>
                        {c.owner_email ? ` (${c.owner_email})` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        /{c.slug} • Tạo ngày {formatDateVN(c.created_at)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {c.has_geo_pin ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E] border border-emerald-200/80">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>
                              Đã định vị •{' '}
                              {[c.region_district, c.region_city].filter(Boolean).join(', ') ||
                                c.home_venue_name ||
                                c.location_label ||
                                'GPS'}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>⚠️ Chưa định vị</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Club Metrics */}
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F8FAFC] border border-slate-100 p-2.5 text-center">
                    <div>
                      <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                        {c.member_count}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-500">
                        Thành viên{c.pending_member_count > 0 ? ` (+${c.pending_member_count})` : ''}
                      </p>
                    </div>
                    <div className="border-x border-slate-200/70">
                      <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                        {c.tournament_count}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-500">
                        Giải đấu{c.active_tournament_count > 0 ? ` (${c.active_tournament_count} mở)` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm font-extrabold text-amber-700 tabular-nums">
                        {c.ghost_player_count}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-500">Ghost VĐV</p>
                    </div>
                  </div>

                  {/* Club Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/clubs/${c.id}`}
                      className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold hover:bg-[#165B43] transition px-3"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Vào CLB</span>
                    </Link>
                    <button
                      type="button"
                      data-testid={`admin-pin-maps-${c.id}`}
                      onClick={() => {
                        setMapsDraft({
                          regionCity: c.region_city ?? '',
                          regionDistrict: c.region_district ?? '',
                          locationLabel: c.location_label ?? '',
                          homeVenueId: c.home_venue_id ?? null,
                          homeVenueName: c.home_venue_name ?? '',
                          homeMapsUrl: c.home_maps_url ?? '',
                          lat: typeof c.lat === 'number' ? c.lat : null,
                          lng: typeof c.lng === 'number' ? c.lng : null,
                          locationSource:
                            c.location_source === 'gps' ||
                            c.location_source === 'google_maps' ||
                            c.location_source === 'venue' ||
                            c.location_source === 'region_centroid'
                              ? (c.location_source as ClubGoogleMapsLocationSource)
                              : 'google_maps',
                        });
                        setMapsClubTarget(c);
                      }}
                      className={cn(
                        'inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-bold transition whitespace-nowrap',
                        c.has_geo_pin
                          ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E] hover:bg-emerald-100'
                          : 'border-[#C9A227] bg-[#FFFBEB] text-[#78350F] hover:bg-[#FEF3C7]',
                      )}
                    >
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>{c.has_geo_pin ? 'Sửa Maps' : '📍 Gắn Maps'}</span>
                    </button>
                    <Link
                      href="/admin/saas"
                      className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[#F8FAFC] border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                    >
                      <Crown className="w-3.5 h-3.5 text-[#C9A227]" />
                      <span>Gói Pro</span>
                    </Link>
                    <button
                      type="button"
                      disabled={convertingClubId === c.id}
                      onClick={() => void handleToggleClubType(c)}
                      title={
                        c.club_type === 'venue_host'
                          ? 'Chuyển về CLB Thường'
                          : 'Chuyển sang CLB Chủ Sân'
                      }
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition whitespace-nowrap"
                    >
                      <span>{convertingClubId === c.id ? '...' : 'Đổi loại hình'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setArchiveClubTarget({
                          id: c.id,
                          name: c.name,
                          slug: c.slug,
                        })
                      }
                      aria-label="Xóa hoặc lưu trữ CLB"
                      title="Xóa / Lưu trữ nhanh CLB"
                      className="inline-flex min-w-[38px] min-h-[38px] items-center justify-center rounded-xl border border-[#C81E3A]/30 bg-red-50/70 px-2.5 text-[#C81E3A] hover:bg-red-100 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination */}
          {clubPlan !== 'archived' && clubsPage.total > PAGE_SIZE && (
            <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200/80 px-4 py-2.5 text-xs font-bold text-slate-600">
              <button
                type="button"
                disabled={clubOffset === 0 || clubsLoading}
                onClick={() => setClubOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Trang trước</span>
              </button>
              <span className="tabular-nums">
                Trang {clubCurrentPage} / {clubTotalPages}
              </span>
              <button
                type="button"
                disabled={clubOffset + PAGE_SIZE >= clubsPage.total || clubsLoading}
                onClick={() => setClubOffset((o) => o + PAGE_SIZE)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <span>Trang sau</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: GHOST PLAYER MERGE                                             */}
      {/* ===================================================================== */}
      {activeTab === 'ghosts' && (
        <div className="space-y-3">
          {/* Info Banner */}
          <div className="rounded-2xl bg-gradient-to-r from-[#0F3D2E]/5 via-amber-50/70 to-white border border-[#C9A227]/30 p-3.5 sm:p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#C9A227]/20 text-[#8A6D0B] flex items-center justify-center shrink-0">
              <GitMerge className="w-4 h-4" />
            </div>
            <div className="space-y-0.5 text-xs text-slate-700">
              <p className="font-extrabold text-[#0F3D2E]">
                Gộp hồ sơ Ghost VĐV → Tài khoản thật (Giữ nguyên player_id lịch sử)
              </p>
              <p className="text-slate-600 leading-relaxed">
                Tự động liên kết toàn bộ trận đấu, giải đấu, Cúp, danh hiệu cột mốc, khung Avatar, blacklist cặp đấu và dựng lại BXH CLB mà không xóa lịch sử thi đấu.
              </p>
            </div>
          </div>

          {/* Search & Club Filter */}
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ghostSearch}
                onChange={(e) => {
                  setGhostSearch(e.target.value);
                  setGhostOffset(0);
                }}
                placeholder="Tìm tên Ghost VĐV, tên giải đấu, CLB hoặc SĐT..."
                data-testid="ghost-search-input"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-11 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
              />
              {ghostSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setGhostSearch('');
                    setGhostOffset(0);
                  }}
                  aria-label="Xóa tìm kiếm Ghost"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Scope Filter Pills: All / Standalone / Club */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                data-testid="ghost-scope-all"
                onClick={() => {
                  setGhostScope('all');
                  setGhostClubId('all');
                  setGhostOffset(0);
                }}
                className={cn(
                  'min-h-[38px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                  ghostScope === 'all'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                )}
              >
                Tất cả Ghost ({ghostsPage.counts?.all ?? ghostsPage.total})
              </button>
              <button
                type="button"
                data-testid="ghost-scope-standalone"
                onClick={() => {
                  setGhostScope('standalone');
                  setGhostClubId('all');
                  setGhostOffset(0);
                }}
                className={cn(
                  'min-h-[38px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                  ghostScope === 'standalone'
                    ? 'bg-[#0F3D2E] text-[#FDE68A] border-[#0F3D2E]'
                    : 'bg-amber-50/70 text-amber-900 border-[#C9A227]/40 hover:bg-amber-100/70',
                )}
              >
                🏆 Giải độc lập ({ghostsPage.counts?.standalone ?? 0})
              </button>
              <button
                type="button"
                data-testid="ghost-scope-club"
                onClick={() => {
                  setGhostScope('club');
                  setGhostOffset(0);
                }}
                className={cn(
                  'min-h-[38px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                  ghostScope === 'club'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                )}
              >
                👥 Thuộc CLB ({ghostsPage.counts?.club ?? 0})
              </button>
            </div>

            {ghostScope === 'club' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setGhostClubId('all');
                    setGhostOffset(0);
                  }}
                  className={cn(
                    'min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                    ghostClubId === 'all'
                      ? 'bg-[#165B43] text-white border-[#165B43]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                  )}
                >
                  Tất cả CLB
                </button>
                {clubsPage.items
                  .filter((c) => c.ghost_player_count > 0)
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setGhostClubId(c.id);
                        setGhostOffset(0);
                      }}
                      className={cn(
                        'min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap transition border',
                        ghostClubId === c.id
                          ? 'bg-[#165B43] text-white border-[#165B43]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                      )}
                    >
                      {c.name} ({c.ghost_player_count})
                    </button>
                  ))}
              </div>
            )}
          </div>

          {/* Ghost Player Cards */}
          {ghostsLoading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              Đang tải danh sách hồ sơ Ghost...
            </div>
          ) : ghostsPage.items.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[#165B43] mx-auto" />
              <p className="text-sm font-bold text-slate-800">Không còn hồ sơ Ghost nào khớp bộ lọc</p>
              <p className="text-xs text-slate-500">Tất cả hồ sơ VĐV đã được liên kết sạch sẽ.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="admin-ghosts-grid">
              {ghostsPage.items.map((g) => {
                const displayName = g.display_name || g.name;
                const isStandalone = g.source_scope !== 'club';
                const tourCount = g.tournaments_count ?? g.tournaments_played ?? 0;
                const matchCount = g.matches_count ?? g.matches_played ?? 0;
                const phone = g.contact_phone ?? g.phone;
                const tournamentLabel =
                  g.tournament_names && g.tournament_names.length > 0
                    ? g.tournament_names.join(', ')
                    : null;

                return (
                  <div
                    key={g.player_id}
                    data-testid={`admin-ghost-card-${g.player_id}`}
                    className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-800 border border-amber-200/80 flex items-center justify-center font-extrabold text-sm shrink-0">
                        <Ghost className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                            {displayName}
                          </h3>
                          {g.gender && (
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[10px] font-bold',
                                g.gender === 'male'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : g.gender === 'female'
                                    ? 'bg-pink-50 text-pink-700 border border-pink-200'
                                    : 'bg-slate-100 text-slate-600',
                              )}
                            >
                              {g.gender === 'male' ? 'Nam' : g.gender === 'female' ? 'Nữ' : 'Khác'}
                            </span>
                          )}
                        </div>

                        {isStandalone ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-[#C9A227]/45 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900 max-w-full">
                            <Trophy className="w-3 h-3 text-[#C9A227] shrink-0" />
                            <span className="truncate">
                              {tournamentLabel
                                ? `Giải độc lập • ${tournamentLabel}`
                                : 'Chưa gắn CLB / Giải'}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-emerald-200 px-2.5 py-0.5 text-[11px] font-extrabold text-[#0F3D2E] max-w-full">
                            <Building2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{g.club_name || 'Thuộc CLB'}</span>
                          </span>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 tabular-nums pt-0.5">
                          <span className="rounded-lg bg-[#F8FAFC] border border-slate-200/70 px-2 py-0.5 font-semibold">
                            {tourCount} giải • {matchCount} trận
                          </span>
                          {phone && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 font-bold text-[#0F3D2E]">
                              <Phone className="w-3 h-3" />
                              {phone}
                            </span>
                          )}
                          {g.trophy_count > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-[#C9A227]/15 border border-[#C9A227]/40 px-2 py-0.5 font-extrabold text-[#8A6D0B]">
                              <Trophy className="w-3 h-3" />
                              {g.trophy_count} Cúp
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-[10px] font-mono text-slate-400 truncate">
                        ID: {g.player_id.slice(0, 8)}...
                      </span>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid={`ghost-rename-btn-${g.player_id}`}
                          onClick={() =>
                            setRenameGhostTarget({
                              playerId: g.player_id,
                              currentName: displayName,
                              clubId: g.club_id ?? null,
                            })
                          }
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50 active:scale-[0.98] transition shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Sửa tên</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`ghost-link-btn-${g.player_id}`}
                          onClick={() => handleOpenLinkModal(g)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43] active:scale-[0.98] transition shrink-0"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[#F4D77B]" />
                          <span>Liên kết tài khoản</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteGuestTarget({
                              id: g.player_id,
                              name: displayName,
                              clubId: g.club_id ?? null,
                            })
                          }
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-bold text-[#C81E3A] hover:bg-rose-100 active:scale-[0.98] transition shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {ghostsPage.total > PAGE_SIZE && (
            <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200/80 px-4 py-2.5 text-xs font-bold text-slate-600">
              <button
                type="button"
                disabled={ghostOffset === 0 || ghostsLoading}
                onClick={() => setGhostOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Trang trước</span>
              </button>
              <span className="tabular-nums">
                Trang {ghostCurrentPage} / {ghostTotalPages}
              </span>
              <button
                type="button"
                disabled={ghostOffset + PAGE_SIZE >= ghostsPage.total || ghostsLoading}
                onClick={() => setGhostOffset((o) => o + PAGE_SIZE)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <span>Trang sau</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: GIẢI ĐẤU & NHẬT KÝ CHUYỂN GIẢI VÀO CLB                           */}
      {/* ===================================================================== */}
      {activeTab === 'tournaments' && (
        <div className="space-y-4">
          {/* Expired Auto-Cleanup Control Card (2-Stage: 3d archive -> 7d purge) */}
          <div
            data-testid="admin-expired-cleanup-card"
            className="rounded-2xl bg-gradient-to-br from-white to-amber-50/40 border border-[#C9A227]/35 p-3.5 sm:p-4 shadow-xs space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="space-y-0.5 min-w-0">
                <h3 className="text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#C9A227] shrink-0" />
                  <span>⏰ Tự động dọn giải quá hạn (3 ngày ẩn • 7 ngày xóa hẳn)</span>
                </h3>
                <p className="text-xs text-slate-600">
                  Chạy tự động 03:00 sáng mỗi ngày (UTC+7). Bảo vệ tuyệt đối giải đang đấu, hoàn thành lịch sử, có sổ quỹ/cúp và giải sắp tới.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="admin-preview-expired-cleanup-btn"
                  disabled={expiredPreviewLoading}
                  onClick={() => void handlePreviewExpiredCleanup()}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E]/30 bg-white px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] transition disabled:opacity-50"
                >
                  {expiredPreviewLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>👁 Xem trước giải quá hạn</span>
                </button>
                <button
                  type="button"
                  data-testid="admin-run-expired-cleanup-btn"
                  disabled={expiredRunning}
                  onClick={() => {
                    if (!expiredPreview) {
                      void handlePreviewExpiredCleanup();
                    }
                    setExpiredRunConfirmOpen(true);
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43] transition disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#C9A227]" />
                  <span>🧹 Quét &amp; lưu trữ ngay</span>
                </button>
              </div>
            </div>

            {expiredPreview && (
              <div
                data-testid="admin-expired-cleanup-preview-panel"
                className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-800">
                    {expiredPreview.dry_run ? 'Kết quả xem trước (Dry-run)' : 'Kết quả vừa thực thi'} • Mốc quá hạn &lt;{' '}
                    <span className="tabular-nums">{expiredPreview.cutoff_date}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setExpiredPreview(null)}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
                  >
                    Đóng ✕
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2">
                    <p className="text-[11px] font-bold text-amber-900">Nấc 1 • Tự lưu trữ (3 ngày)</p>
                    <p className="text-base font-extrabold text-amber-950 tabular-nums">
                      {expiredPreview.dry_run
                        ? `${expiredPreview.to_archive_count} giải`
                        : `${expiredPreview.archived_count}/${expiredPreview.to_archive_count} giải`}
                    </p>
                  </div>
                  <div className="rounded-xl bg-rose-50 border border-rose-200/80 px-3 py-2">
                    <p className="text-[11px] font-bold text-[#C81E3A]">Nấc 2 • Xóa vĩnh viễn (7 ngày)</p>
                    <p className="text-base font-extrabold text-[#C81E3A] tabular-nums">
                      {expiredPreview.dry_run
                        ? `${expiredPreview.to_purge_count} giải`
                        : `${expiredPreview.purged_count}/${expiredPreview.to_purge_count} giải`}
                    </p>
                  </div>
                </div>

                {(expiredPreview.archived_tournaments?.length ?? 0) > 0 && (
                  <div className="space-y-1">
                    <p className="font-bold text-slate-700">Danh sách Nấc 1 (tự ẩn khỏi /tournaments):</p>
                    <ul className="space-y-1 max-h-40 overflow-y-auto">
                      {expiredPreview.archived_tournaments.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5"
                        >
                          <span className="font-semibold text-slate-800 truncate">{item.name}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                            {formatDateVN(item.start_date)} • {item.teams_count ?? 0} đội
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(expiredPreview.purged_tournaments?.length ?? 0) > 0 && (
                  <div className="space-y-1">
                    <p className="font-bold text-[#C81E3A]">Danh sách Nấc 2 (xóa vĩnh viễn):</p>
                    <ul className="space-y-1 max-h-32 overflow-y-auto">
                      {expiredPreview.purged_tournaments.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-rose-50/70 px-2.5 py-1.5"
                        >
                          <span className="font-semibold text-rose-950 truncate">{item.name}</span>
                          <span className="text-[11px] text-[#C81E3A] tabular-nums shrink-0">
                            Ẩn từ {formatDateVN(item.deleted_at)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {expiredPreview.to_archive_count === 0 && expiredPreview.to_purge_count === 0 && (
                  <p className="text-emerald-800 font-semibold">
                    ✓ Không có giải quá hạn nào cần dọn dẹp ở thời điểm hiện tại.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Search & Scope Filter Chips */}
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-xs space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tourSearch}
                onChange={(e) => {
                  setTourSearch(e.target.value);
                  setTourOffset(0);
                }}
                data-testid="admin-tournament-search"
                placeholder="Tìm tên giải đấu, CLB, địa điểm..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-11 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
              />
              {tourSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setTourSearch('');
                    setTourOffset(0);
                  }}
                  aria-label="Xóa tìm kiếm giải"
                  className="w-10 h-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 absolute right-1 top-1/2 -translate-y-1/2"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {
                    key: 'all' as const,
                    label: 'Tất cả',
                    testId: 'admin-filter-all-tournaments',
                    count: tournamentsPage.counts?.all ?? totals.total_tournaments,
                  },
                  {
                    key: 'junk' as const,
                    label: '🧹 Giải rác / Test',
                    testId: 'admin-filter-junk-tournaments',
                    count: tournamentsPage.counts?.junk ?? 0,
                  },
                  {
                    key: 'archived' as const,
                    label: '📦 Đã lưu trữ',
                    testId: 'admin-filter-archived-tournaments',
                    count: tournamentsPage.counts?.archived ?? 0,
                  },
                  {
                    key: 'independent' as const,
                    label: '🏷️ Giải độc lập',
                    testId: 'admin-filter-independent-tournaments',
                    count: tournamentsPage.counts?.independent ?? 0,
                  },
                  {
                    key: 'club' as const,
                    label: '🏟️ Thuộc CLB',
                    testId: 'admin-filter-club-tournaments',
                    count: tournamentsPage.counts?.club ?? 0,
                  },
                ]
              ).map((pill) => {
                const active = tourScope === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    data-testid={pill.testId}
                    onClick={() => {
                      setTourScope(pill.key);
                      setTourOffset(0);
                      setSelectedJunkIds([]);
                    }}
                    className={cn(
                      'min-h-[38px] rounded-full px-3 text-xs font-extrabold border inline-flex items-center gap-1.5 transition',
                      active
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
                        active
                          ? 'bg-white/20 text-white'
                          : pill.key === 'junk' && pill.count > 0
                            ? 'bg-rose-100 text-[#C81E3A]'
                            : pill.key === 'independent' && pill.count > 0
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bulk Action Bar on Junk Tab */}
          {tourScope === 'junk' && tournamentsPage.items.length > 0 && (() => {
            const eligibleJunkIds = tournamentsPage.items
              .filter((item) => Boolean(item.can_hard_delete) && (item.teams_count ?? 0) <= 2)
              .map((item) => item.id);
            const allEligibleSelected =
              eligibleJunkIds.length > 0 &&
              eligibleJunkIds.every((id) => selectedJunkIds.includes(id));

            return (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5">
                <label className="inline-flex items-center gap-2 text-xs font-extrabold text-amber-950 cursor-pointer min-h-[38px]">
                  <input
                    type="checkbox"
                    checked={allEligibleSelected}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedJunkIds(eligibleJunkIds);
                      } else {
                        setSelectedJunkIds([]);
                      }
                    }}
                    data-testid="admin-select-all-junk-checkbox"
                    className="h-4 w-4 rounded border-amber-400 text-[#0F3D2E] focus:ring-[#0F3D2E]"
                  />
                  <span>
                    Chọn giải rác an toàn (0–2 đội, 0 trận chốt: {eligibleJunkIds.length})
                  </span>
                </label>

                {selectedJunkIds.length > 0 && (
                  <button
                    type="button"
                    data-testid="admin-bulk-delete-junk-btn"
                    disabled={Boolean(bulkDeleteProgress)}
                    onClick={() => setBulkDeleteConfirmOpen(true)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C81E3A] px-3.5 text-xs font-extrabold text-white hover:bg-[#A8162E] transition disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>🗑️ Xóa nhanh {selectedJunkIds.length} giải rác đã chọn</span>
                  </button>
                )}
              </div>
            );
          })()}

          {/* Tournament Cards */}
          {toursLoading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-xs text-slate-500">
              Đang tải danh sách giải đấu...
            </div>
          ) : tournamentsPage.items.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-xs text-slate-500">
              Không có giải đấu nào phù hợp bộ lọc.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {tournamentsPage.items.map((t) => {
                const isIndependent = !t.club_id;
                const isArchived = Boolean(t.deleted_at);
                const isBulkEligible =
                  tourScope === 'junk' && Boolean(t.can_hard_delete) && (t.teams_count ?? 0) <= 2;
                const isJunkSelected = selectedJunkIds.includes(t.id);
                const logo = resolveMediaUrl(t.logo_url || t.club_logo_url);
                const menuOpen = openTourMenuId === t.id;

                return (
                  <div
                    key={t.id}
                    data-testid={`admin-tournament-card-${t.id}`}
                    className={cn(
                      'rounded-2xl bg-white border p-4 shadow-xs space-y-3',
                      isJunkSelected
                        ? 'border-[#C81E3A] ring-2 ring-[#C81E3A]/15'
                        : isArchived
                          ? 'border-slate-300 bg-slate-50/70'
                          : 'border-slate-200/80',
                    )}
                  >
                    <div className="flex items-start gap-3">
                      {isBulkEligible && (
                        <input
                          type="checkbox"
                          checked={isJunkSelected}
                          aria-label={`Chọn xóa giải ${t.name}`}
                          data-testid={`admin-junk-checkbox-${t.id}`}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedJunkIds((prev) =>
                                prev.includes(t.id) ? prev : [...prev, t.id],
                              );
                            } else {
                              setSelectedJunkIds((prev) => prev.filter((id) => id !== t.id));
                            }
                          }}
                          className="mt-1.5 h-5 w-5 rounded border-slate-300 text-[#C81E3A] focus:ring-[#C81E3A] shrink-0"
                        />
                      )}
                      <div className="w-12 h-12 rounded-2xl border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                        {logo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={logo}
                            alt={t.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Trophy className="w-5 h-5 text-[#C9A227]" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-extrabold',
                              isIndependent
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-emerald-50 text-[#0F3D2E] border border-emerald-200/80',
                            )}
                          >
                            {isIndependent
                              ? `🏷️ Độc lập${t.organizer_name ? ` (${t.organizer_name})` : ''}`
                              : `🏟️ ${t.club_name || 'CLB'}`}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                            {STATUS_LABELS[t.status] ?? t.status}
                          </span>
                          {t.is_likely_junk && !isArchived && (
                            <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                              🧹 Giải rác / Test
                            </span>
                          )}
                          {isArchived && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-extrabold text-slate-800">
                              📦 Đã lưu trữ
                            </span>
                          )}
                          {isArchived && (() => {
                            const purgeDaysLeft = computeAutoPurgeRemainingDays(
                              t.deleted_at,
                              t.delete_reason,
                            );
                            if (purgeDaysLeft === null) return null;
                            return (
                              <span
                                data-testid={`admin-auto-purge-badge-${t.id}`}
                                className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-extrabold text-amber-900 tabular-nums"
                              >
                                {purgeDaysLeft === 0
                                  ? '⏰ Quá hạn tự động • Sắp xóa hẳn'
                                  : `⏰ Quá hạn tự động • Xóa hẳn sau ${purgeDaysLeft} ngày`}
                              </span>
                            );
                          })()}
                        </div>

                        <h3 className="text-sm font-extrabold text-slate-900 line-clamp-2">
                          {t.name}
                        </h3>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-[#0F3D2E]" />
                            {formatDateVN(t.start_date)}
                          </span>
                          {(t.venue_name || t.location) && (
                            <span className="inline-flex items-center gap-1 truncate max-w-[160px]">
                              <MapPin className="w-3 h-3 text-[#C9A227] shrink-0" />
                              <span className="truncate">{t.venue_name || t.location}</span>
                            </span>
                          )}
                          <span>
                            {t.teams_count ?? 0} đội • {t.categories_count} ND •{' '}
                            {t.total_matches_count ?? t.matches_count} trận
                            {(t.confirmed_matches_count ?? 0) > 0
                              ? ` (${t.confirmed_matches_count} chốt)`
                              : ''}
                          </span>
                        </div>
                        {isArchived && t.delete_reason && (
                          <p className="text-[11px] text-slate-500 italic">
                            Lý do: {t.delete_reason} ({formatDateTimeVN(t.deleted_at)})
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions Row */}
                    <div className="relative flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      {isArchived ? (
                        <>
                          <button
                            type="button"
                            data-testid={`admin-restore-tournament-btn-${t.id}`}
                            disabled={restoringTourId === t.id}
                            onClick={() => void handleRestoreTournament(t)}
                            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] transition disabled:opacity-50"
                          >
                            {restoringTourId === t.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>↩ Khôi phục</span>
                          </button>
                          {t.can_hard_delete && (
                            <button
                              type="button"
                              data-testid={`admin-delete-tournament-btn-${t.id}`}
                              onClick={() =>
                                setDeleteTourTarget({
                                  id: t.id,
                                  name: t.name,
                                  slug: t.slug,
                                  clubName: t.club_name,
                                })
                              }
                              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-extrabold text-[#C81E3A] hover:bg-rose-100 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Xóa vĩnh viễn</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <Link
                            href={`/tournaments/${t.id}`}
                            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Mở giải đấu</span>
                          </Link>

                          {isIndependent ? (
                            <>
                              <button
                                type="button"
                                data-testid={`admin-transfer-btn-${t.id}`}
                                onClick={() =>
                                  setTransferTarget({
                                    id: t.id,
                                    name: t.name,
                                    slug: t.slug,
                                    status: t.status,
                                    club_id: null,
                                    club_name: null,
                                  })
                                }
                                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D1FAE5] transition whitespace-nowrap"
                              >
                                <span>🏟️ Chuyển vào CLB</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`admin-preset-draw-btn-${t.id}`}
                                aria-label="Kịch bản chia bảng (Super Admin)"
                                title="🛡️ Kịch bản chia bảng (Super Admin)"
                                onClick={() => setPresetDrawTarget({ id: t.id, name: t.name })}
                                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#C9A227] bg-[#FFFDF5] px-2.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#FEF3C7] transition"
                              >
                                <Shield className="w-4 h-4 text-[#0F3D2E]" />
                              </button>
                              <button
                                type="button"
                                data-testid={`admin-draw-history-btn-${t.id}`}
                                aria-label="Quản lý / Xóa lịch sử bốc thăm"
                                title="Lịch sử bốc thăm"
                                onClick={() => setDrawHistoryTarget({ id: t.id, name: t.name })}
                                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-50 transition"
                              >
                                <History className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <>
                              <Link
                                href={`/clubs/${t.club_slug || t.club_id}`}
                                className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43] transition whitespace-nowrap"
                              >
                                <Building2 className="w-3.5 h-3.5" />
                                <span>Vào CLB</span>
                              </Link>
                              <button
                                type="button"
                                data-testid={`admin-tournament-menu-${t.id}`}
                                aria-label="Tùy chọn giải đấu"
                                onClick={() =>
                                  setOpenTourMenuId((prev) => (prev === t.id ? null : t.id))
                                }
                                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>

                              {menuOpen && (
                                <div className="absolute right-0 bottom-12 z-20 w-64 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl space-y-1">
                                  <button
                                    type="button"
                                    data-testid={`admin-preset-draw-btn-${t.id}`}
                                    onClick={() => {
                                      setOpenTourMenuId(null);
                                      setPresetDrawTarget({ id: t.id, name: t.name });
                                    }}
                                    className="w-full min-h-[40px] rounded-xl px-3 flex items-center gap-2 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#FFFDF5] text-left"
                                  >
                                    <Shield className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                                    <span>🛡️ Kịch bản chia bảng</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`admin-draw-history-btn-${t.id}`}
                                    onClick={() => {
                                      setOpenTourMenuId(null);
                                      setDrawHistoryTarget({ id: t.id, name: t.name });
                                    }}
                                    className="w-full min-h-[40px] rounded-xl px-3 flex items-center gap-2 text-xs font-extrabold text-slate-700 hover:bg-slate-50 text-left"
                                  >
                                    <History className="w-3.5 h-3.5 shrink-0" />
                                    <span>Lịch sử bốc thăm</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`admin-resync-stats-btn-${t.id}`}
                                    disabled={resyncingTourId === t.id}
                                    onClick={() => void handleResyncTournamentStats(t)}
                                    className="w-full min-h-[40px] rounded-xl px-3 flex items-center gap-2 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] text-left disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={cn(
                                        'w-3.5 h-3.5 shrink-0',
                                        resyncingTourId === t.id && 'animate-spin',
                                      )}
                                    />
                                    <span>🔄 Đồng bộ lại thành tích VĐV</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`admin-change-club-btn-${t.id}`}
                                    onClick={() => {
                                      setOpenTourMenuId(null);
                                      setTransferInitialResult(null);
                                      setTransferTarget({
                                        id: t.id,
                                        name: t.name,
                                        slug: t.slug,
                                        status: t.status,
                                        club_id: t.club_id,
                                        club_name: t.club_name,
                                      });
                                    }}
                                    className="w-full min-h-[40px] rounded-xl px-3 flex items-center gap-2 text-xs font-extrabold text-slate-700 hover:bg-slate-50 text-left"
                                  >
                                    <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                                    <span>⇄ Đổi CLB chủ quản</span>
                                  </button>
                                </div>
                              )}
                            </>
                          )}

                          <button
                            type="button"
                            data-testid={`admin-delete-tournament-btn-${t.id}`}
                            aria-label={`Xóa hoặc lưu trữ giải ${t.name}`}
                            title="🗑️ Xóa giải rác / Lưu trữ"
                            onClick={() => {
                              setOpenTourMenuId(null);
                              setDeleteTourTarget({
                                id: t.id,
                                name: t.name,
                                slug: t.slug,
                                clubName: t.club_name,
                              });
                            }}
                            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-xs font-extrabold text-[#C81E3A] hover:bg-rose-100 transition shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {tournamentsPage.total > PAGE_SIZE && (
            <div className="flex items-center justify-between rounded-2xl bg-white border border-slate-200/80 px-4 py-2.5 text-xs font-bold text-slate-600">
              <button
                type="button"
                disabled={tourOffset === 0 || toursLoading}
                onClick={() => setTourOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Trang trước</span>
              </button>
              <span className="tabular-nums">
                Trang {Math.floor(tourOffset / PAGE_SIZE) + 1} /{' '}
                {Math.max(1, Math.ceil(tournamentsPage.total / PAGE_SIZE))}
              </span>
              <button
                type="button"
                disabled={tourOffset + PAGE_SIZE >= tournamentsPage.total || toursLoading}
                onClick={() => setTourOffset((o) => o + PAGE_SIZE)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 hover:bg-slate-100 disabled:opacity-40"
              >
                <span>Trang sau</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Recent Tournament & System Audit Logs */}
          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#0F3D2E]" />
              <h3 className="text-sm font-extrabold text-slate-900">
                Nhật ký điều phối giải đấu &amp; hệ thống gần đây
              </h3>
            </div>
            {(overview.recent_audit_logs ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có nhật ký nào.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {(overview.recent_audit_logs ?? []).slice(0, 10).map((log) => (
                  <div
                    key={log.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 truncate">
                        {formatAuditActionVN(log.action)}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {log.actor_name || 'Super Admin'} • {formatEntityTypeVN(log.entity_type)}
                        {typeof (log.details?.new_value as { club_name?: unknown } | undefined)
                          ?.club_name === 'string'
                          ? ` • ${String((log.details?.new_value as { club_name: string }).club_name)}`
                          : ''}
                      </p>
                    </div>
                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                      {formatDateTimeVN(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: GÓI & PHÂN QUYỀN TÍNH NĂNG CLB                                   */}
      {/* ===================================================================== */}
      {activeTab === 'plans' && (
        <AdminClubEntitlementsPanel
          onToast={showToast}
          onChanged={async () => {
            await Promise.all([
              fetchOverview(),
              fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
            ]);
          }}
        />
      )}

      {/* ===================================================================== */}
      {/* TAB 5: PICKGO NEWS BOT (3 VÙNG: ĐÀ NẴNG • VIỆT NAM • QUỐC TẾ)         */}
      {/* ===================================================================== */}
      {activeTab === 'news' && <AdminNewsBotPanel />}

      {/* ===================================================================== */}
      {/* TAB 6: BẢNG XẾP HẠNG PICKLEBALL VIỆT NAM & THẾ GIỚI                  */}
      {/* ===================================================================== */}
      {activeTab === 'rankings' && <AdminExternalRankingsPanel />}

      {activeTab === 'feedback' && (
        <AdminFeedbackPanel
          onNewCountChange={setNewFeedbackCount}
          highlightFeedbackId={initialFeedbackId}
        />
      )}

      <LinkGhostAccountModal
        open={Boolean(linkGhostTarget)}
        ghost={linkGhostTarget}
        onClose={() => setLinkGhostTarget(null)}
        onLinked={(res) => {
          showToast(
            'success',
            res.mode === 'merge_into_existing'
              ? `Đã gộp "${res.ghost_name}" vào hồ sơ chính của "${res.target_display_name}".`
              : `Đã liên kết "${res.ghost_name}" → tài khoản "${res.target_display_name}".`,
          );
          void Promise.all([
            fetchOverview(),
            fetchGhosts(
              memberStatus === 'guests' ? memberSearch : ghostSearch,
              memberStatus === 'guests' ? 'all' : ghostScope,
              memberStatus === 'guests' ? 'all' : ghostClubId,
              memberStatus === 'guests' ? memberOffset : ghostOffset,
            ),
            fetchMembers(memberSearch, memberStatus, memberOffset),
            fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
          ]);
        }}
      />

      <RenameGhostPlayerModal
        open={Boolean(renameGhostTarget)}
        target={renameGhostTarget}
        onClose={() => setRenameGhostTarget(null)}
        onRenamed={(res) => {
          showToast('success', `Đã đổi tên "${res.old_name}" → "${res.new_name}"`);
          void Promise.all([
            fetchGhosts(
              memberStatus === 'guests' ? memberSearch : ghostSearch,
              memberStatus === 'guests' ? 'all' : ghostScope,
              memberStatus === 'guests' ? 'all' : ghostClubId,
              memberStatus === 'guests' ? memberOffset : ghostOffset,
            ),
            fetchMembers(memberSearch, memberStatus, memberOffset),
          ]);
        }}
      />

      <TransferTournamentToClubModal
        open={Boolean(transferTarget)}
        target={transferTarget}
        initialResult={transferInitialResult}
        onClose={() => {
          setTransferTarget(null);
          setTransferInitialResult(null);
        }}
        onSuggestionsMerged={() => {
          void Promise.all([
            fetchTournaments(tourScope, tourSearch, tourOffset),
            fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
            fetchGhosts(ghostSearch, ghostScope, ghostClubId, ghostOffset),
            fetchOverview(),
          ]);
        }}
        onTransferred={(res) => {
          setTransferTarget(null);
          setTransferInitialResult(null);
          showToast(
            'success',
            `Đã chuyển giải "${res.tournament_name}" vào CLB "${res.new_club_name}" (đồng bộ ${res.synced_players_count} VĐV)`,
            {
              href: `/clubs/${res.new_club_slug || res.new_club_id}`,
              label: 'Mở CLB →',
            },
          );
          void Promise.all([
            fetchTournaments(tourScope, tourSearch, tourOffset),
            fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
            fetchGhosts(ghostSearch, ghostScope, ghostClubId, ghostOffset),
            fetchOverview(),
          ]);
        }}
      />

      {/* Suspend / Unsuspend Confirmation Sheet */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
          onClick={() => setSuspendTarget(null)}
        >
          <div
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">
                {suspendTarget.is_suspended ? 'Mở khóa tài khoản' : 'Khóa tài khoản thành viên'}
              </h3>
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                aria-label="Đóng"
                className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-600">
              {suspendTarget.is_suspended
                ? `Bạn muốn mở khóa cho tài khoản "${suspendTarget.display_name}" để tiếp tục sử dụng PickGo?`
                : `Khóa tài khoản "${suspendTarget.display_name}" sẽ ghi nhận vào nhật ký kiểm toán hệ thống.`}
            </p>

            {!suspendTarget.is_suspended && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">Lý do khóa (tùy chọn)</label>
                <textarea
                  rows={3}
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="Ví dụ: Vi phạm quy định cộng đồng, spam giải đấu..."
                  className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] p-3 text-base focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
                />
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200 transition"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={actionBusyId === suspendTarget.id}
                onClick={() => void handleConfirmSuspend()}
                className={cn(
                  'flex-1 min-h-[44px] rounded-xl text-white text-sm font-bold transition disabled:opacity-50',
                  suspendTarget.is_suspended
                    ? 'bg-[#0F3D2E] hover:bg-[#165B43]'
                    : 'bg-[#C81E3A] hover:bg-[#9F1239]',
                )}
              >
                {actionBusyId === suspendTarget.id
                  ? 'Đang xử lý...'
                  : suspendTarget.is_suspended
                    ? 'Xác nhận mở khóa'
                    : 'Xác nhận khóa'}
              </button>
            </div>
          </div>
        </div>
      )}

      <DeleteGuestPlayerModal
        open={Boolean(deleteGuestTarget)}
        player={deleteGuestTarget}
        onClose={() => setDeleteGuestTarget(null)}
        onCompleted={({ playerId, playerName, mode }) => {
          setGhostsPage((prev) => ({
            ...prev,
            items: prev.items.filter((item) => item.player_id !== playerId),
            total: Math.max(0, prev.total - 1),
          }));
          void fetchOverview();
          void fetchGhosts(
            memberStatus === 'guests' ? memberSearch : ghostSearch,
            memberStatus === 'guests' ? 'all' : ghostScope,
            memberStatus === 'guests' ? 'all' : ghostClubId,
            memberStatus === 'guests' ? memberOffset : ghostOffset,
          );
          showToast(
            'success',
            mode === 'hard_delete'
              ? `Đã xóa vĩnh viễn hồ sơ khách "${playerName}".`
              : `Đã lưu trữ "${playerName}" khỏi danh bạ và bảo toàn lịch sử thi đấu.`,
          );
        }}
        onOpenMerge={() => {
          const targetId = deleteGuestTarget?.id;
          const ghostItem = ghostsPage.items.find((item) => item.player_id === targetId);
          setDeleteGuestTarget(null);
          if (ghostItem) {
            handleOpenLinkModal(ghostItem);
          }
        }}
      />

      <SuperAdminPresetDrawModal
        open={Boolean(presetDrawTarget)}
        onClose={() => setPresetDrawTarget(null)}
        tournamentId={presetDrawTarget?.id ?? null}
        tournamentName={presetDrawTarget?.name ?? null}
        onSaved={() => {
          showToast('success', 'Đã lưu & kích hoạt kịch bản chia bảng cho giải đấu.');
        }}
      />

      <SuperAdminDrawHistoryModal
        open={Boolean(drawHistoryTarget)}
        onClose={() => setDrawHistoryTarget(null)}
        tournamentId={drawHistoryTarget?.id ?? null}
        tournamentName={drawHistoryTarget?.name ?? null}
        onDeleted={(res) => {
          showToast(
            'success',
            res.remaining_draws_count === 0
              ? `Đã xóa ${res.deleted_count} lượt bốc thăm — Nội dung sẵn sàng cho Lần quay #1`
              : `Đã xóa ${res.deleted_count} lượt bốc thăm (còn ${res.remaining_draws_count} lượt).`,
          );
          void fetchTournaments(tourScope, tourSearch, tourOffset);
        }}
      />

      <SuperAdminDeleteTournamentModal
        open={Boolean(deleteTourTarget)}
        target={deleteTourTarget}
        onClose={() => setDeleteTourTarget(null)}
        onCompleted={(res) => {
          setDeleteTourTarget(null);
          showToast(
            'success',
            res.mode === 'hard_delete'
              ? `Đã xóa vĩnh viễn giải rác "${res.tournament_name}"${res.cleaned_ghosts_count ? ` (+ dọn ${res.cleaned_ghosts_count} Ghost rác)` : ''}.`
              : `Đã lưu trữ & ẩn giải "${res.tournament_name}". Có thể khôi phục tại tab Đã lưu trữ.`,
          );
          void Promise.all([
            fetchTournaments(tourScope, tourSearch, tourOffset),
            fetchOverview(),
          ]);
        }}
      />

      {bulkDeleteConfirmOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => {
            if (!bulkDeleteProgress) setBulkDeleteConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="bulk-delete-junk-confirm-dialog"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#C81E3A]">
                Xác nhận dọn rác hàng loạt
              </p>
              <h3 className="text-base font-extrabold text-slate-900">
                Xóa vĩnh viễn {selectedJunkIds.length} giải đấu rác đã chọn?
              </h3>
              <p className="text-xs text-slate-600">
                Chỉ xóa các giải 0–2 đội và 0 trận chốt kết quả. Nhật ký hệ thống vẫn được giữ nguyên.
              </p>
            </div>

            {bulkDeleteProgress && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-[#0F3D2E] tabular-nums">
                  <span>Đang xóa giải rác...</span>
                  <span>
                    {bulkDeleteProgress.done}/{bulkDeleteProgress.total}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[#C81E3A] transition-all"
                    style={{
                      width: `${Math.round((bulkDeleteProgress.done / Math.max(1, bulkDeleteProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={Boolean(bulkDeleteProgress)}
                onClick={() => setBulkDeleteConfirmOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="confirm-bulk-delete-junk-btn"
                disabled={Boolean(bulkDeleteProgress)}
                onClick={() => void handleBulkDeleteSelectedJunk()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#C81E3A] text-white text-sm font-extrabold hover:bg-[#A8162E] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                {bulkDeleteProgress ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>Xóa {selectedJunkIds.length} giải</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {expiredRunConfirmOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => {
            if (!expiredRunning) setExpiredRunConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            data-testid="expired-cleanup-confirm-dialog"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                Chạy quét dọn giải quá hạn ngay
              </p>
              <h3 className="text-base font-extrabold text-slate-900">
                Xác nhận lưu trữ giải quá hạn 3 ngày &amp; xóa giải đã ẩn đủ 7 ngày?
              </h3>
              <p className="text-xs text-slate-600">
                {expiredPreview
                  ? `Dự kiến: ${expiredPreview.to_archive_count} giải vào lưu trữ, ${expiredPreview.to_purge_count} giải xóa vĩnh viễn. Các giải đang đấu, hoàn thành hoặc có quỹ/cúp được bảo vệ tuyệt đối.`
                  : 'Hệ thống sẽ chỉ ẩn các giải quá hạn trên 3 ngày chưa thi đấu, chưa phát sinh quỹ/cúp và bảo vệ tuyệt đối giải lịch sử.'}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={expiredRunning}
                onClick={() => setExpiredRunConfirmOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="confirm-run-expired-cleanup-btn"
                disabled={expiredRunning}
                onClick={() => void handleExecuteExpiredCleanup()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-sm font-extrabold hover:bg-[#165B43] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                {expiredRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4 text-[#C9A227]" />
                )}
                <span>Xác nhận chạy ngay</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {mapsClubTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
          onClick={() => setMapsClubTarget(null)}
        >
          <div
            data-testid="admin-club-maps-sheet"
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-base font-extrabold text-[#0F172A]">
                  Gắn Google Maps • {mapsClubTarget.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Dán link Google Maps để cập nhật định vị sân sinh hoạt ngay
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMapsClubTarget(null)}
                aria-label="Đóng"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ClubGoogleMapsLocationPicker
              clubId={mapsClubTarget.id}
              showSaveButton
              value={mapsDraft}
              onChange={setMapsDraft}
              onSaved={(res) => {
                setClubsPage((prev) => ({
                  ...prev,
                  items: prev.items.map((item) =>
                    item.id === res.club_id
                      ? {
                          ...item,
                          region_city: res.region_city,
                          region_district: res.region_district,
                          location_label: res.location_label,
                          home_venue_id: res.home_venue_id,
                          home_venue_name: res.home_venue_name,
                          home_maps_url: res.home_maps_url,
                          lat: res.lat,
                          lng: res.lng,
                          location_source: res.location_source,
                          has_geo_pin: res.has_geo_pin,
                        }
                      : item,
                  ),
                }));
                setMapsClubTarget(null);
                showToast('success', `Đã gắn định vị Google Maps cho CLB ${mapsClubTarget.name}!`);
              }}
              onError={(msg) => showToast('error', msg)}
            />
          </div>
        </div>
      )}

      <AdminArchiveClubSheet
        open={Boolean(archiveClubTarget)}
        club={archiveClubTarget}
        onClose={() => setArchiveClubTarget(null)}
        onArchived={(res) => {
          setArchiveClubTarget(null);
          showToast('success', `Đã lưu trữ CLB ${res.club_name}.`);
          void Promise.all([
            fetchClubs(clubSearch, clubPlan, clubOffset, clubRegionCity),
            fetchArchivedClubs(),
            fetchOverview(),
          ]);
        }}
      />

      {restoreConfirmClub && (
        <div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => {
            if (!restoringClubId) setRestoreConfirmClub(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                  Khôi phục câu lạc bộ
                </p>
                <h3 className="text-base font-extrabold text-slate-900 mt-0.5">
                  {restoreConfirmClub.name}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Đưa CLB quay lại trạng thái hoạt động, bật lại link mời và hiển thị trên danh bạ `/clubs`.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(restoringClubId)}
                onClick={() => setRestoreConfirmClub(null)}
                className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(restoringClubId)}
                onClick={() => setRestoreConfirmClub(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={Boolean(restoringClubId)}
                onClick={() => void handleConfirmRestoreClub()}
                data-testid="confirm-restore-club-btn"
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-sm font-bold hover:bg-[#165B43] disabled:opacity-50"
              >
                {restoringClubId ? 'Đang khôi phục...' : '✓ Xác nhận khôi phục'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  sub,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  sub: string;
  accent: 'emerald' | 'gold' | 'slate' | 'danger';
}) {
  return (
    <div
      className={cn(
        'rounded-2xl bg-white border p-3.5 sm:p-4 shadow-xs space-y-2',
        accent === 'gold' && 'border-[#C9A227]/35 bg-gradient-to-br from-white to-amber-50/30',
        accent === 'emerald' && 'border-emerald-900/10',
        accent === 'slate' && 'border-slate-200/80',
        accent === 'danger' && 'border-rose-200 bg-rose-50/30',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] sm:text-xs font-bold text-slate-500 truncate">{label}</span>
        <span
          className={cn(
            'w-8 h-8 rounded-xl flex items-center justify-center shrink-0',
            accent === 'gold' && 'bg-[#C9A227]/15',
            accent === 'emerald' && 'bg-[#0F3D2E]/8',
            accent === 'slate' && 'bg-slate-100',
            accent === 'danger' && 'bg-rose-100',
          )}
        >
          {icon}
        </span>
      </div>
      <p className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-slate-900 tabular-nums leading-none">
        {value.toLocaleString('vi-VN')}
      </p>
      <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">{sub}</p>
    </div>
  );
}
