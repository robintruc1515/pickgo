'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Plus,
  Users,
  Grid3X3,
  Loader2,
  ExternalLink,
  Shuffle,
  CalendarClock,
  ClipboardCheck,
  KeyRound,
  Printer,
  RotateCcw,
  Search,
  Trophy,
  Zap,
  Wallet,
  Award,
  Trash2,
  MoreHorizontal,
  Copy,
  Check,
  X,
  ClipboardList,
  Link2,
  Pencil,
  Tv,
  Camera,
  Settings,
  Shield,
  Swords,
  Lock,
  Unlock,
} from 'lucide-react';
import type { TransferTournamentTarget } from '@/components/admin/transfer-tournament-to-club-modal';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { formatZaloRegistrationPost, looksLikeZaloTeamSquadLine } from '@tournament-os/engine';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { resolveEntitlements, type EntitlementStatus } from '@/lib/saas/entitlements';
import {
  hasTeamBattleFormat,
  isClubVsClubBattleCategory,
  isRandomPartner8Format,
  isTeamBattle4Category,
  isTeamSquadEvent,
} from '@/lib/utils';
import type { TeamBattleSubMatchRow } from './team-battle-standings-grid';

const TransferTournamentToClubModal = dynamic(
  () =>
    import('@/components/admin/transfer-tournament-to-club-modal').then(
      (m) => m.TransferTournamentToClubModal,
    ),
  { ssr: false },
);
const QuickOperatorPanel = dynamic(
  () => import('./hot-swap-and-override').then((m) => m.QuickOperatorPanel),
  { ssr: false },
);
const ChangeVenueSheet = dynamic(
  () => import('./change-venue-sheet').then((m) => m.ChangeVenueSheet),
  { ssr: false },
);
const TeamBattleMatchCenter = dynamic(
  () => import('./team-battle-match-center').then((m) => m.TeamBattleMatchCenter),
  { ssr: false },
);
const ClubBattleMatchCenter = dynamic(
  () => import('./club-battle-match-center').then((m) => m.ClubBattleMatchCenter),
  { ssr: false },
);
const RandomPartner8Center = dynamic(
  () => import('./random-partner-8-center').then((m) => m.RandomPartner8Center),
  { ssr: false },
);
const TournamentPhotoAlbumManager = dynamic(
  () =>
    import('./tournament-photo-album-manager').then((m) => m.TournamentPhotoAlbumManager),
  { ssr: false },
);
const TournamentExportPrintMenu = dynamic(
  () =>
    import('./TournamentExportPrintMenu').then((m) => m.TournamentExportPrintMenu),
  { ssr: false },
);
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import {
  CATEGORY_TYPE_LABELS,
  FORMAT_LABELS,
  cn,
  formatDateVN,
} from '@/lib/utils';
import { splitDoublesTeamName } from '@/components/tournaments/team-players-stack';
import { SectionListErrorBoundary } from '@/components/ui/section-list-error-boundary';
import {
  filterTournamentTeams,
  isTeamFeeSettled,
  normalizeTeamFeeStatus,
  type TeamFeeFilter,
  type TeamGenderFilter,
  type TeamLinkFilter,
} from '@/lib/tournaments/tournament-filter';
import {
  TeamFeeNoteModal,
  translateFeeRpcError,
  type TeamFeeModalTarget,
  type TeamFeeUpdatedPayload,
} from './team-fee-note-modal';
import type {
  PlayerMatchSummary,
  TappedPlayerTarget,
} from '@/components/tournaments/tournament-player-profile-sheet';
import {
  DrawAndStandingsPanel,
  SchedulerPanel,
  RegistrationsPanel,
  RefereeTokensPanel,
  type OpCategory,
  type OpCourt,
  type OpTeam,
  type OpGroup,
  type OpMatch,
  type OpRegistration,
  type OpRefereeToken,
  type OpStandingsSnapshot,
} from './tournament-operations';

const ZaloPastePanel = dynamic(
  () => import('./zalo-paste-panel').then((m) => m.ZaloPastePanel),
  { ssr: false },
);
const QuickAddGhostPlayerSheet = dynamic(
  () =>
    import('@/components/clubs/quick-add-ghost-player-sheet').then(
      (m) => m.QuickAddGhostPlayerSheet,
    ),
  { ssr: false },
);
const FinanceGalaPanel = dynamic(
  () => import('./finance-gala-panel').then((m) => m.FinanceGalaPanel),
  { ssr: false },
);
const SponsorsAndSharePanel = dynamic(
  () => import('./sponsors-and-share-panel').then((m) => m.SponsorsAndSharePanel),
  { ssr: false },
);
const ClubMemberEventPickerSheet = dynamic(
  () =>
    import('./club-member-event-picker-sheet').then(
      (m) => m.ClubMemberEventPickerSheet,
    ),
  { ssr: false },
);
const TournamentBtcSettingsSheet = dynamic(
  () =>
    import('./tournament-btc-settings-sheet').then(
      (m) => m.TournamentBtcSettingsSheet,
    ),
  { ssr: false },
);
const TournamentBtcInlineSettings = dynamic(
  () =>
    import('./tournament-btc-inline-settings').then(
      (m) => m.TournamentBtcInlineSettings,
    ),
  { ssr: false },
);
const EditTournamentNameModal = dynamic(
  () =>
    import('./edit-tournament-name-modal').then(
      (m) => m.EditTournamentNameModal,
    ),
  { ssr: false },
);
const TournamentPlayerClaimsPanel = dynamic(
  () =>
    import('./tournament-player-claims-panel').then(
      (m) => m.TournamentPlayerClaimsPanel,
    ),
  { ssr: false },
);
const TournamentPlayerClaimLinksSheet = dynamic(
  () =>
    import('./tournament-player-claim-links-sheet').then(
      (m) => m.TournamentPlayerClaimLinksSheet,
    ),
  { ssr: false },
);
const TournamentPlayerProfileSheet = dynamic(
  () =>
    import('./tournament-player-profile-sheet').then(
      (m) => m.TournamentPlayerProfileSheet,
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
import type { LinkGhostTarget } from '@/components/admin/link-ghost-account-modal';

interface TournamentData {
  id: string;
  clubId: string | null;
  clubName: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  endDate: string | null;
  startTime?: string | null;
  location: string;
  venueName?: string | null;
  venueAddress?: string | null;
  venueId?: string | null;
  venueMapsUrl?: string | null;
  venueChangedAt?: string | null;
  previousLocation?: string | null;
  venueChangeNote?: string | null;
  courtCount: number;
  logoUrl: string | null;
  clubLogoUrl: string | null;
  playerScoreMode: 'director_only' | 'player_submit_confirm';
  charterText?: string | null;
  charterUpdatedAt?: string | null;
  paymentConfig?: import('@/lib/tournaments/payment-qr').TournamentPaymentConfig;
}

type DashboardTab =
  | 'overview'
  | 'registrations'
  | 'draw'
  | 'team_battle'
  | 'random_partner_8'
  | 'schedule'
  | 'operator'
  | 'standings'
  | 'finance'
  | 'sponsors'
  | 'referee';

const STATUS_SELECT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'draft', label: '🟡 Bản nháp' },
  { value: 'registration', label: '🟢 Mở đăng ký' },
  { value: 'registration_closed', label: '🔒 Khóa đăng ký' },
  { value: 'in_progress', label: '🔵 Đang đấu' },
  { value: 'completed', label: '✓ Hoàn thành' },
  { value: 'cancelled', label: '⛔ Đã hủy' },
];

export function TournamentOverviewClient({
  tournament,
  isAdmin,
  canManageTeamFees = false,
  canEditTournamentSettings = false,
  isPlatformAdmin = false,
  currentUserId = null,
  entitlement,
  categories,
  courts,
  teams,
  groups,
  matches,
  teamSubMatches = [],
  registrations,
  refereeTokens,
  refereeAssignments = [],
  standingsSnapshots = [],
}: {
  tournament: TournamentData;
  isAdmin: boolean;
  canManageTeamFees?: boolean;
  canEditTournamentSettings?: boolean;
  isPlatformAdmin?: boolean;
  currentUserId?: string | null;
  entitlement?: EntitlementStatus;
  categories: OpCategory[];
  courts: OpCourt[];
  teams: OpTeam[];
  groups: OpGroup[];
  matches: OpMatch[];
  teamSubMatches?: TeamBattleSubMatchRow[];
  registrations: OpRegistration[];
  refereeTokens: OpRefereeToken[];
  refereeAssignments?: Array<{
    id: string;
    referee_session_id: string;
    court_id: string;
    assigned_at?: string | null;
  }>;
  standingsSnapshots?: OpStandingsSnapshot[];
}) {
  const effectiveEntitlement = entitlement ?? resolveEntitlements({});
  const [aiImportSignal, setAiImportSignal] = useState(0);
  const [transferTarget, setTransferTarget] = useState<TransferTournamentTarget | null>(null);
  const [transferClubNotice, setTransferClubNotice] = useState<{
    message: string;
    clubHref: string;
  } | null>(null);
  const [teamLimitError, setTeamLimitError] = useState('');
  const router = useRouter();
  const supabase = createClient();

  const [tab, setTab] = useState<DashboardTab>(() =>
    categories.some((c) => isRandomPartner8Format(c)) ? 'random_partner_8' : 'overview',
  );
  useRealtimeResync(
    `tournament-ops-${tournament.id}`,
    () => router.refresh(),
    [
      { event: 'UPDATE', table: 'tournaments', filter: `id=eq.${tournament.id}` },
      { event: '*', table: 'courts', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'team_sub_matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'game_scores' },
      { event: '*', table: 'standings_snapshots', filter: `tournament_id=eq.${tournament.id}` },
    ],
  );

  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id ?? '');
  const [categoriesState, setCategoriesState] = useState<OpCategory[]>(categories);
  useEffect(() => {
    setCategoriesState(categories);
  }, [categories]);
  const handleCategoryRulesUpdated = (catId: string, nextRules: Record<string, unknown>) => {
    setCategoriesState((prev) =>
      prev.map((c) => (c.id === catId ? { ...c, scoring_rules: nextRules } : c)),
    );
  };
  const [teamName, setTeamName] = useState('');
  const [teamSeed, setTeamSeed] = useState('');
  const [addingTeam, setAddingTeam] = useState(false);
  const [redirectedSquadText, setRedirectedSquadText] = useState<string | null>(null);
  const [redirectedSquadSeq, setRedirectedSquadSeq] = useState(0);
  const [tournamentStatus, setTournamentStatus] = useState(tournament.status);
  useEffect(() => {
    setTournamentStatus(tournament.status);
  }, [tournament.status]);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const pendingRegCount = registrations.filter((r) => r.status === 'pending').length;
  const pendingDraftCount = matches.filter((m) => m.status === 'submitted').length;

  const [honorNotice, setHonorNotice] = useState('');
  const [ghostSheetOpen, setGhostSheetOpen] = useState(false);
  const [renameGhostTarget, setRenameGhostTarget] = useState<{
    playerId: string;
    currentName: string;
    tournamentId?: string | null;
    clubId?: string | null;
  } | null>(null);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [pasteDrawerOpen, setPasteDrawerOpen] = useState(false);
  const [claimLinksSheetOpen, setClaimLinksSheetOpen] = useState(false);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [linkGhostTarget, setLinkGhostTarget] = useState<LinkGhostTarget | null>(null);
  const [utilitiesOpen, setUtilitiesOpen] = useState(false);
  const [btcSettingsOpen, setBtcSettingsOpen] = useState(false);
  const [changeVenueOpen, setChangeVenueOpen] = useState(false);
  const [btcSettingsSection, setBtcSettingsSection] = useState<
    'all' | 'logo' | 'rules' | 'payment'
  >('all');

  useEffect(() => {
    if (!isAdmin || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('openPayment') === '1') {
      setBtcSettingsSection('payment');
      setBtcSettingsOpen(true);
    }
  }, [isAdmin]);
  const [paymentConfigState, setPaymentConfigState] = useState<
    import('@/lib/tournaments/payment-qr').TournamentPaymentConfig
  >(
    tournament.paymentConfig ?? {
      paymentEnabled: false,
      paymentBankName: null,
      paymentBankBin: null,
      paymentAccountNumber: null,
      paymentAccountHolder: null,
      paymentFeeAmount: null,
      paymentMemoTemplate: 'DK {ten_vdv}',
      paymentQrUrl: null,
      paymentNote: null,
    },
  );
  const [logoUrl, setLogoUrl] = useState<string | null>(tournament.logoUrl);
  const [tournamentNameState, setTournamentNameState] = useState(tournament.name);
  const [editNameOpen, setEditNameOpen] = useState(false);
  const [renameToast, setRenameToast] = useState<string | null>(null);

  useEffect(() => {
    setTournamentNameState(tournament.name);
  }, [tournament.name]);

  const handleTournamentRenamed = (nextName: string) => {
    setTournamentNameState(nextName);
    setRenameToast(`Đã đổi tên giải → "${nextName}"`);
    window.setTimeout(() => {
      setRenameToast((prev) => (prev === `Đã đổi tên giải → "${nextName}"` ? null : prev));
    }, 3500);
    router.refresh();
  };
  const [playerScoreMode, setPlayerScoreMode] = useState<'director_only' | 'player_submit_confirm'>(
    tournament.playerScoreMode,
  );
  const [startDateState, setStartDateState] = useState(tournament.startDate);
  const [startTimeState, setStartTimeState] = useState<string | null>(tournament.startTime ?? null);
  const [venueNameState, setVenueNameState] = useState<string | null>(
    tournament.venueName ?? (tournament.location?.trim() || null),
  );
  const [venueAddressState, setVenueAddressState] = useState<string | null>(
    tournament.venueAddress ?? null,
  );
  const [venueMapsUrlState, setVenueMapsUrlState] = useState<string | null>(
    tournament.venueMapsUrl ??
      (tournament.venueAddress && /^https?:\/\//i.test(tournament.venueAddress)
        ? tournament.venueAddress
        : null),
  );
  const [venueChangeNoteState, setVenueChangeNoteState] = useState<string | null>(
    tournament.venueChangeNote ?? null,
  );
  const [charterTextState, setCharterTextState] = useState<string | null>(
    tournament.charterText ?? null,
  );
  const [charterUpdatedAtState, setCharterUpdatedAtState] = useState<string | null>(
    tournament.charterUpdatedAt ?? null,
  );
  const [copiedLink, setCopiedLink] = useState(false);

  const [confirmRemoveTeamId, setConfirmRemoveTeamId] = useState<string | null>(null);
  const [removingTeamId, setRemovingTeamId] = useState<string | null>(null);
  const [removedTeamIds, setRemovedTeamIds] = useState<Set<string>>(() => new Set());
  const [teamActionError, setTeamActionError] = useState('');
  const [teamSearch, setTeamSearch] = useState('');
  const [teamLinkFilter, setTeamLinkFilter] = useState<TeamLinkFilter>('all');
  const [teamGenderFilter, setTeamGenderFilter] = useState<TeamGenderFilter>('all');
  const [teamFeeFilter, setTeamFeeFilter] = useState<TeamFeeFilter>('all');
  const [feeOverrides, setFeeOverrides] = useState<Record<string, Partial<OpTeam>>>({});
  const [togglingFeeTeamIds, setTogglingFeeTeamIds] = useState<Set<string>>(() => new Set());
  const [feeNoteTarget, setFeeNoteTarget] = useState<TeamFeeModalTarget | null>(null);

  useEffect(() => {
    setFeeOverrides({});
  }, [teams]);

  const selectedCat = categoriesState.find((c) => c.id === selectedCatId) ?? null;
  const visibleCategoryTeams = useMemo(
    () =>
      teams
        .filter((t) => t.category_id === selectedCatId && !removedTeamIds.has(t.id))
        .map((t) => {
          const override = feeOverrides[t.id];
          return override ? { ...t, ...override } : t;
        }),
    [teams, selectedCatId, removedTeamIds, feeOverrides],
  );

  const feeSummary = useMemo(() => {
    if (!canManageTeamFees) {
      return { total: 0, settled: 0, unpaid: 0, totalCollected: 0 };
    }
    let settled = 0;
    let totalCollected = 0;
    for (const t of visibleCategoryTeams) {
      if (isTeamFeeSettled(t.fee_status)) settled += 1;
      if (typeof t.fee_paid_amount === 'number' && t.fee_paid_amount > 0) {
        totalCollected += t.fee_paid_amount;
      }
    }
    return {
      total: visibleCategoryTeams.length,
      settled,
      unpaid: visibleCategoryTeams.length - settled,
      totalCollected,
    };
  }, [canManageTeamFees, visibleCategoryTeams]);

  const filteredCategoryTeams = useMemo(
    () =>
      filterTournamentTeams(visibleCategoryTeams, {
        search: teamSearch,
        linkFilter: teamLinkFilter,
        genderFilter: teamGenderFilter,
        feeFilter: canManageTeamFees ? teamFeeFilter : 'all',
      }),
    [visibleCategoryTeams, teamSearch, teamLinkFilter, teamGenderFilter, canManageTeamFees, teamFeeFilter],
  );

  const hasTeamFilterActive =
    Boolean(teamSearch.trim()) ||
    teamLinkFilter !== 'all' ||
    teamGenderFilter !== 'all' ||
    (canManageTeamFees && teamFeeFilter !== 'all');

  const clearTeamFilters = () => {
    setTeamSearch('');
    setTeamLinkFilter('all');
    setTeamGenderFilter('all');
    setTeamFeeFilter('all');
  };

  const handleQuickToggleTeamFee = async (team: OpTeam) => {
    if (!canManageTeamFees || togglingFeeTeamIds.has(team.id)) return;
    const prevStatus = normalizeTeamFeeStatus(team.fee_status);
    const nextStatus: 'unpaid' | 'paid' = prevStatus === 'paid' ? 'unpaid' : 'paid';
    const prevOverride = feeOverrides[team.id];

    setTeamActionError('');
    setTogglingFeeTeamIds((prev) => {
      const next = new Set(prev);
      next.add(team.id);
      return next;
    });
    setFeeOverrides((prev) => ({
      ...prev,
      [team.id]: {
        ...(prev[team.id] ?? {}),
        fee_status: nextStatus,
      },
    }));

    try {
      const supabase = createClient();
      const { data, error } = await (supabase as unknown as {
        rpc: (
          fn: string,
          args: {
            p_team_id: string;
            p_fee_status: 'unpaid' | 'partial' | 'paid' | 'waived';
            p_fee_paid_amount: number | null;
            p_fee_note: string | null;
          },
        ) => Promise<{
          data: TeamFeeUpdatedPayload | null;
          error: { message: string } | null;
        }>;
      }).rpc('update_team_fee_status', {
        p_team_id: team.id,
        p_fee_status: nextStatus,
        p_fee_paid_amount: team.fee_paid_amount ?? null,
        p_fee_note: team.fee_note ?? null,
      });

      if (error || !data) {
        setFeeOverrides((prev) => {
          const next = { ...prev };
          if (prevOverride) next[team.id] = prevOverride;
          else delete next[team.id];
          return next;
        });
        setTeamActionError(translateFeeRpcError(error?.message ?? ''));
        return;
      }

      setFeeOverrides((prev) => ({
        ...prev,
        [team.id]: {
          fee_status: data.fee_status,
          fee_paid_amount: data.fee_paid_amount,
          fee_note: data.fee_note,
          fee_marked_by: data.fee_marked_by,
          fee_marked_by_name: data.fee_marked_by_name,
          fee_marked_at: data.fee_marked_at,
        },
      }));
      router.refresh();
    } catch (err) {
      setFeeOverrides((prev) => {
        const next = { ...prev };
        if (prevOverride) next[team.id] = prevOverride;
        else delete next[team.id];
        return next;
      });
      setTeamActionError(
        translateFeeRpcError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.'),
      );
    } finally {
      setTogglingFeeTeamIds((prev) => {
        const next = new Set(prev);
        next.delete(team.id);
        return next;
      });
    }
  };

  const genderCounts = (() => {
    let male = 0;
    let female = 0;
    for (const t of visibleCategoryTeams) {
      if (t.members && t.members.length > 0) {
        for (const m of t.members) {
          if (m.gender === 'male') male += 1;
          else if (m.gender === 'female') female += 1;
        }
      } else if (t.gender === 'male') {
        male += 1;
      } else if (t.gender === 'female') {
        female += 1;
      }
    }
    return { male, female };
  })();

  const handleCopyRegisterLink = async () => {
    const url = buildPublicAppUrl(`/register/${tournament.slug}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRemoveTeam = async (teamId: string) => {
    if (!selectedCatId || removingTeamId) return;
    setTeamActionError('');
    setRemovingTeamId(teamId);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('remove_event_team', {
        p_event_id: selectedCatId,
        p_team_id: teamId,
      });
      if (error) {
        const msg = error.message || '';
        setTeamActionError(
          msg.includes('TEAM_HAS_PLAYED_MATCHES')
            ? 'Không thể gỡ đội đã có trận đấu đang diễn ra hoặc đã hoàn thành.'
            : `Không thể gỡ đội: ${msg}`,
        );
        return;
      }
      setRemovedTeamIds((prev) => new Set(prev).add(teamId));
      setConfirmRemoveTeamId(null);
      router.refresh();
    } finally {
      setRemovingTeamId(null);
    }
  };

  const handleStatusChange = async (newStatus: string) => {
    setUpdatingStatus(true);
    setHonorNotice('');
    if (newStatus === 'completed') {
      const { data, error } = await supabase.rpc('finalize_tournament_honors', {
        p_tournament_id: tournament.id,
      });
      if (error) {
        setHonorNotice(`Lỗi chốt giải: ${error.message}`);
      } else {
        setTournamentStatus('completed');
        const res = data as { trophies_count?: number } | null;
        setHonorNotice(
          `Đã chốt giải & đồng bộ ${res?.trophies_count ?? 0} cúp/huy chương vào Tủ Cúp CLB.`,
        );
      }
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('set_tournament_status', {
        p_tournament_id: tournament.id,
        p_status: newStatus,
      });
      if (error) {
        setHonorNotice(`Không cập nhật được trạng thái: ${error.message}`);
      } else {
        setTournamentStatus(newStatus);
        if (newStatus === 'registration_closed') {
          setHonorNotice('🔒 Đã khóa đăng ký thi đấu — VĐV mới sẽ không thể gửi đơn qua link đăng ký.');
        } else if (newStatus === 'registration') {
          setHonorNotice('🟢 Đã mở lại cổng đăng ký thi đấu.');
        }
      }
    }
    setUpdatingStatus(false);
    router.refresh();
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCatId || !teamName.trim()) return;
    setTeamLimitError('');

    const trimmedInput = teamName.trim();
    if (isTeamSquadEvent(selectedCat) && looksLikeZaloTeamSquadLine(trimmedInput)) {
      setRedirectedSquadText(trimmedInput);
      setRedirectedSquadSeq((n) => n + 1);
      setTeamName('');
      return;
    }

    if (teams.length >= effectiveEntitlement.maxTeamsPerTournament) {
      setTeamLimitError(
        `Gói Free giới hạn tối đa ${effectiveEntitlement.maxTeamsPerTournament} đội/giải. Vui lòng kích hoạt Club Pro hoặc Tournament Pass tại /admin/saas để mở khóa không giới hạn.`,
      );
      return;
    }

    setAddingTeam(true);

    await supabase.from('teams').insert({
      tournament_id: tournament.id,
      category_id: selectedCatId,
      name: teamName.trim(),
      seed: teamSeed ? Number(teamSeed) : null,
    });

    setTeamName('');
    setTeamSeed('');
    setAddingTeam(false);
    router.refresh();
  };

  const teamQuotaText =
    effectiveEntitlement.plan === 'free'
      ? `${teams.length}/${effectiveEntitlement.maxTeamsPerTournament}`
      : `${teams.length}`;

  const isTeamBattleTournament = useMemo(
    () => hasTeamBattleFormat(null, categoriesState),
    [categoriesState],
  );
  const teamBattleCategories = useMemo(
    () =>
      categoriesState.filter(
        (c) => isTeamBattle4Category(c) || isClubVsClubBattleCategory(c),
      ),
    [categoriesState],
  );
  const activeTeamBattleCat = useMemo(
    () =>
      teamBattleCategories.find((c) => c.id === selectedCatId) ??
      teamBattleCategories[0] ??
      null,
    [teamBattleCategories, selectedCatId],
  );

  const randomPartner8Categories = useMemo(
    () => categoriesState.filter((c) => isRandomPartner8Format(c)),
    [categoriesState],
  );
  const isRandomPartner8Tournament = randomPartner8Categories.length > 0;
  const activeRandomPartner8Cat = useMemo(
    () =>
      randomPartner8Categories.find((c) => c.id === selectedCatId) ??
      randomPartner8Categories[0] ??
      null,
    [randomPartner8Categories, selectedCatId],
  );

  const commandGridTabs: Array<{
    id: DashboardTab;
    label: string;
    icon: typeof Users;
    badgeAlert?: string;
  }> = [
    ...(isRandomPartner8Tournament
      ? [{ id: 'random_partner_8' as const, label: 'Xoay vòng 8 VĐV', icon: Shuffle }]
      : []),
    {
      id: 'overview',
      label: `Đội (${teamQuotaText})`,
      icon: Users,
    },
    {
      id: 'registrations',
      label: 'Duyệt ĐK',
      icon: ClipboardCheck,
      badgeAlert: pendingRegCount > 0 ? String(pendingRegCount) : undefined,
    },
    { id: 'draw', label: 'Bốc thăm', icon: Shuffle },
    ...(isTeamBattleTournament
      ? [{ id: 'team_battle' as const, label: '⚔️ Team Battle', icon: Swords }]
      : []),
    { id: 'schedule', label: 'Lịch & Sân', icon: CalendarClock },
    {
      id: 'operator',
      label: matches.length > 0 ? `Tỷ số (${matches.length})` : 'Tỷ số',
      icon: Zap,
      badgeAlert: isAdmin && pendingDraftCount > 0 ? String(pendingDraftCount) : undefined,
    },
    {
      id: 'standings',
      label: 'Xếp hạng',
      icon: Trophy,
    },
    ...(isAdmin ? [{ id: 'finance' as const, label: 'Tài chính', icon: Wallet }] : []),
    { id: 'sponsors', label: 'Tài trợ', icon: Award },
    ...(isAdmin ? [{ id: 'referee' as const, label: 'BTC & TT', icon: KeyRound }] : []),
  ];

  return (
    <div className="space-y-0 md:space-y-3">
      {/* 1. Compact 1-Row Top Bar (48px mobile full-bleed) */}
      <div className="w-full bg-white border-b border-slate-100 px-3 h-[48px] flex items-center justify-between gap-2 md:bg-transparent md:border-0 md:px-0 md:h-[44px]">
        <Link
          href={tournament.clubId ? `/clubs/${tournament.clubId}` : '/tournaments'}
          className="inline-flex items-center gap-1 text-sm font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Giải đấu</span>
        </Link>

        <div className="flex items-center gap-1.5 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setBtcSettingsSection('all');
                setBtcSettingsOpen(true);
              }}
              data-testid="btc-settings-btn"
              className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0" />
              <span>BTC</span>
            </button>
          )}
          <Link
            href={`/live/${tournament.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F3D2E] whitespace-nowrap transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>Live</span>
          </Link>
          <button
            type="button"
            onClick={() => setUtilitiesOpen(true)}
            aria-label="Tiện ích giải đấu"
            data-testid="tournament-utilities-btn"
            className="w-11 h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {renameToast && (
        <div
          role="status"
          data-testid="tournament-renamed-toast"
          className="mx-3 mt-2 flex items-center gap-2 rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-bold text-[#0F3D2E] shadow-xs md:mx-0"
        >
          <Check className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
          <span className="truncate">{renameToast}</span>
        </div>
      )}

      {/* 2. Unified Tournament Header Card */}
      <div className="w-full rounded-none border-x-0 border-b border-slate-200/80 bg-white px-3.5 py-3.5 md:rounded-2xl md:border md:shadow-xs">
        <div className="flex items-start gap-3">
          <div className="relative shrink-0">
            <div className="w-14 h-14 rounded-2xl border border-slate-200/80 bg-white overflow-hidden flex items-center justify-center shadow-xs">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveMediaUrl(logoUrl ?? tournament.clubLogoUrl) ?? ''}
                  alt={tournamentNameState}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-7 h-7 text-[#C9A227]" />
              )}
            </div>
            {isAdmin && (
              <button
                type="button"
                aria-label="Đổi logo giải đấu"
                data-testid="tournament-logo-camera-btn"
                onClick={() => {
                  setBtcSettingsSection('logo');
                  setBtcSettingsOpen(true);
                }}
                className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#C9A227] hover:bg-[#b58f1f] text-white flex items-center justify-center shadow-sm border-2 border-white"
              >
                <Camera className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1.5">
              <h1 className="text-[18px] font-bold text-slate-900 leading-tight line-clamp-2 min-w-0">
                {tournamentNameState}
              </h1>
              {canEditTournamentSettings && (
                <button
                  type="button"
                  onClick={() => setEditNameOpen(true)}
                  aria-label="Sửa tên giải đấu"
                  title="Sửa tên giải đấu"
                  data-testid="edit-tournament-name-btn"
                  className="inline-flex h-9 w-9 min-w-[36px] min-h-[36px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#0F3D2E] hover:bg-[#ECFDF5] transition-colors"
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="text-[12.5px] text-slate-600 tabular-nums mt-1 truncate">
              📅 {formatDateVN(startDateState)}
              {tournament.endDate && tournament.endDate !== startDateState
                ? ` – ${formatDateVN(tournament.endDate)}`
                : ''}
              {startTimeState ? ` • ⏰ ${startTimeState}` : ''}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-[12.5px] text-slate-600 truncate tabular-nums">
                📍{' '}
                {venueNameState ? (
                  venueMapsUrlState || (venueAddressState && /^https?:\/\//i.test(venueAddressState)) ? (
                    <a
                      href={venueMapsUrlState || venueAddressState || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-dotted hover:text-[#0F3D2E]"
                    >
                      {venueNameState}
                    </a>
                  ) : (
                    venueNameState
                  )
                ) : (
                  'Chưa cập nhật sân'
                )}
                {` • ${courts.length} sân`}
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setChangeVenueOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#0F3D2E]/25 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E] hover:bg-emerald-100 min-h-[28px]"
                >
                  📍 Đổi địa điểm cụm sân
                </button>
              )}
              {isPlatformAdmin && !tournament.clubId && (
                <button
                  type="button"
                  data-testid="overview-transfer-tournament-btn"
                  onClick={() =>
                    setTransferTarget({
                      id: tournament.id,
                      name: tournamentNameState,
                      slug: tournament.slug,
                      status: tournamentStatus,
                      club_id: null,
                      club_name: null,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/60 bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-[#8A6D0B] hover:bg-amber-100 min-h-[28px]"
                >
                  <Shield className="w-3 h-3 shrink-0" />
                  <span>Chuyển vào CLB</span>
                </button>
              )}
            </div>
            {transferClubNotice && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E]">
                <span>{transferClubNotice.message}</span>
                <Link
                  href={transferClubNotice.clubHref}
                  className="underline font-extrabold text-[#0F3D2E]"
                >
                  Mở trang CLB →
                </Link>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-3">
          {isAdmin ? (
            <select
              value={tournamentStatus}
              onChange={(e) => void handleStatusChange(e.target.value)}
              disabled={updatingStatus}
              aria-label="Trạng thái giải đấu"
              data-testid="tournament-status-select"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-base font-semibold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
            >
              {STATUS_SELECT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <div className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 flex items-center text-[13px] font-semibold text-slate-700 truncate">
              {STATUS_SELECT_OPTIONS.find((o) => o.value === tournamentStatus)?.label ??
                tournamentStatus}
            </div>
          )}

          <button
            type="button"
            onClick={() => setInviteSheetOpen(true)}
            data-testid="open-invite-links-sheet-btn"
            className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-[13px] flex items-center justify-center gap-1.5 px-2.5 transition-colors"
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Mời &amp; Link ĐK</span>
          </button>
        </div>

        {honorNotice && (
          <div className="mt-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {honorNotice}
          </div>
        )}

        {isAdmin && (
          <div className="mt-2.5 empty:hidden">
            <TournamentPlayerClaimsPanel tournamentId={tournament.id} />
          </div>
        )}
      </div>

      {/* 3. Uniform 3x3 Navigation Grid (9 fixed-height h-[58px] tiles) */}
      <div
        data-testid="tournament-command-grid"
        className="w-full bg-white border-b-[6px] border-slate-100 px-3 py-3 grid grid-cols-3 gap-2 md:bg-transparent md:border-0 md:p-0"
      >
        {commandGridTabs.map((item) => {
          const isActive = tab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              data-testid={`tournament-tab-${item.id}`}
              className={cn(
                'relative h-[58px] rounded-xl px-1.5 flex flex-col items-center justify-center gap-1 border transition-all',
                isActive
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                  : 'bg-white text-[#0F172A] border-slate-200/90 hover:bg-slate-50',
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-[12px] font-medium whitespace-nowrap leading-none tabular-nums">
                {item.label}
              </span>
              {item.badgeAlert && (
                <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C81E3A] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {item.badgeAlert}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 4. Tab 1: Overview & Teams */}
      {tab === 'overview' && (
        <div className="space-y-0 md:space-y-3">
          {teamLimitError && (
            <p className="mx-3 mt-2.5 md:mx-0 md:mt-0 text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {teamLimitError}
            </p>
          )}

          {/* Category Pill Switcher ONLY when >= 2 categories */}
          {categories.length >= 2 && (
            <div className="bg-white border-b border-slate-100 px-3 py-2.5 md:bg-transparent md:border-0 md:p-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {categories.map((cat) => {
                const catTeamCount = teams.filter((t) => t.category_id === cat.id).length;
                const active = selectedCatId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCatId(cat.id)}
                    className={cn(
                      'min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors shrink-0',
                      active
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    {cat.name} ({catTeamCount})
                  </button>
                );
              })}
            </div>
          )}

          {/* Đội / VĐV tham gia Card */}
          <Card className="w-full rounded-none border-x-0 border-t-0 border-b border-slate-200/80 shadow-none md:rounded-2xl md:border md:shadow-xs">
            <CardHeader className="p-3.5 pb-2.5 flex flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle className="text-[15px] font-bold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap">
                <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                <span className="tabular-nums">
                  Đội / VĐV ({visibleCategoryTeams.length}
                  {effectiveEntitlement.plan === 'free'
                    ? `/${effectiveEntitlement.maxTeamsPerTournament}`
                    : ''}
                  )
                </span>
              </CardTitle>
              {selectedCat && (
                <span className="text-[12px] text-slate-500 font-medium truncate">
                  {CATEGORY_TYPE_LABELS[selectedCat.type] ?? selectedCat.type} •{' '}
                  {FORMAT_LABELS[selectedCat.format] ?? selectedCat.format}
                </span>
              )}
            </CardHeader>

            <CardContent className="px-3.5 pb-3.5 pt-0 space-y-3">
              {/* Single-Row Action Bar (+ Thêm đội | 📋 Dán Zalo | 🔗 Link VĐV) */}
              {isAdmin && selectedCatId && (
                <div className="flex items-center gap-2 mt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      tournament.clubId
                        ? setMemberPickerOpen(true)
                        : setPasteDrawerOpen((v) => !v)
                    }
                    data-testid={
                      tournament.clubId
                        ? 'open-club-member-picker-btn'
                        : 'open-add-team-btn'
                    }
                    className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-[13px] flex items-center justify-center gap-1 px-2 whitespace-nowrap transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm đội</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPasteDrawerOpen((v) => !v)}
                    data-testid="toggle-paste-manual-btn"
                    className="flex-1 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[#0F172A] font-semibold text-[13px] flex items-center justify-center gap-1 px-2 whitespace-nowrap transition-colors"
                  >
                    <ClipboardList className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Dán Zalo</span>
                  </button>

                  {visibleCategoryTeams.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setClaimLinksSheetOpen(true)}
                      data-testid="open-claim-links-sheet-btn"
                      className="min-h-[44px] px-3 rounded-xl border border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-amber-900 font-semibold text-[13px] flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Link VĐV</span>
                    </button>
                  )}
                </div>
              )}

              {/* Collapsible Zalo Paste + Ghost + Manual Entry Drawer */}
              {isAdmin && selectedCatId && pasteDrawerOpen && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      Nhập tay / Thêm nhanh ngoài CLB
                    </span>
                    {tournament.clubId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setGhostSheetOpen(true)}
                        className="min-h-[44px] text-xs border-emerald-300 text-[#0F3D2E] bg-white hover:bg-emerald-50"
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" />
                        Tạo Ghost Player
                      </Button>
                    )}
                  </div>

                  <form onSubmit={handleAddTeam} className="flex flex-col sm:flex-row gap-2">
                    <div className="flex-1">
                      <Label htmlFor="team-name" className="sr-only">
                        Tên đội / VĐV
                      </Label>
                      <Input
                        id="team-name"
                        value={teamName}
                        onChange={(e) => setTeamName(e.target.value)}
                        placeholder="Tên đội hoặc cặp VĐV (VD: An - Bình)"
                        disabled={addingTeam}
                      />
                    </div>
                    <Input
                      type="number"
                      min={1}
                      value={teamSeed}
                      onChange={(e) => setTeamSeed(e.target.value)}
                      placeholder="Hạt giống"
                      className="w-full sm:w-28"
                      disabled={addingTeam}
                    />
                    <Button type="submit" disabled={addingTeam || !teamName.trim()}>
                      {addingTeam ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      Thêm đội
                    </Button>
                  </form>

                  <ZaloPastePanel
                    tournamentId={tournament.id}
                    clubId={tournament.clubId}
                    categoryId={selectedCatId}
                    category={selectedCat}
                    existingPlayers={[]}
                    existingEventMemberNames={visibleCategoryTeams.flatMap((t) =>
                      (t.members ?? []).map((m) => m.name).filter(Boolean),
                    )}
                    externalSquadText={redirectedSquadText}
                    externalSquadSeq={redirectedSquadSeq}
                  />
                </div>
              )}

              {teamActionError && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {teamActionError}
                </div>
              )}

              {/* Search & Filter Bar for Teams / Players */}
              {visibleCategoryTeams.length > 0 && (
                <div className="space-y-2 pt-0.5">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      inputMode="search"
                      enterKeyHint="search"
                      autoComplete="off"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Tìm theo tên VĐV, cặp đấu hoặc số đội..."
                      data-testid="team-search-input"
                      className="w-full min-h-[44px] pl-9 pr-11 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                    />
                    {teamSearch.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTeamSearch('')}
                        aria-label="Xóa từ khóa tìm kiếm đội"
                        data-testid="clear-team-search-btn"
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1 pb-0.5">
                    {(
                      [
                        { key: 'all', label: 'Tất cả' },
                        { key: 'linked', label: 'Đã liên kết TK' },
                        { key: 'unlinked', label: 'Chưa liên kết' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setTeamLinkFilter(opt.key)}
                        data-testid={`team-link-filter-${opt.key}`}
                        className={cn(
                          'min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0',
                          teamLinkFilter === opt.key
                            ? 'bg-[#0F3D2E] text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                    {(genderCounts.male > 0 || genderCounts.female > 0) && (
                      <>
                        {genderCounts.male > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setTeamGenderFilter((prev) =>
                                prev === 'male' ? 'all' : 'male',
                              )
                            }
                            data-testid="team-gender-filter-male"
                            className={cn(
                              'min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0 border',
                              teamGenderFilter === 'male'
                                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                            )}
                          >
                            ♂ Nam
                          </button>
                        )}
                        {genderCounts.female > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setTeamGenderFilter((prev) =>
                                prev === 'female' ? 'all' : 'female',
                              )
                            }
                            data-testid="team-gender-filter-female"
                            className={cn(
                              'min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0 border',
                              teamGenderFilter === 'female'
                                ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                            )}
                          >
                            ♀ Nữ
                          </button>
                        )}
                      </>
                    )}
                    {canManageTeamFees && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setTeamFeeFilter((prev) => (prev === 'paid' ? 'all' : 'paid'))
                          }
                          data-testid="team-fee-filter-paid"
                          className={cn(
                            'min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0 border tabular-nums',
                            teamFeeFilter === 'paid'
                              ? 'bg-[#16A34A] text-white border-[#16A34A]'
                              : 'bg-white text-slate-700 border-emerald-200 hover:bg-emerald-50',
                          )}
                        >
                          ✓ Đã đóng phí
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setTeamFeeFilter((prev) => (prev === 'unpaid' ? 'all' : 'unpaid'))
                          }
                          data-testid="team-fee-filter-unpaid"
                          className={cn(
                            'min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors shrink-0 border tabular-nums',
                            teamFeeFilter === 'unpaid'
                              ? 'bg-[#C9A227] text-white border-[#C9A227]'
                              : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-50',
                          )}
                        >
                          ⏳ Chưa đóng phí
                        </button>
                      </>
                    )}
                  </div>

                  {canManageTeamFees && (
                    <div
                      data-testid="team-fee-summary-bar"
                      className="rounded-xl bg-emerald-50/75 border border-emerald-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-[#0F3D2E] tabular-nums">
                        💰 Lệ phí: Đã đóng{' '}
                        <span className="text-[#16A34A]">
                          {feeSummary.settled}/{feeSummary.total}
                        </span>{' '}
                        đội
                      </span>
                      <span className="font-semibold text-slate-600 tabular-nums">
                        {feeSummary.unpaid > 0 ? (
                          <>Còn {feeSummary.unpaid} đội chưa đóng</>
                        ) : (
                          <span className="text-[#16A34A]">✓ Đã thu đủ 100%</span>
                        )}
                        {feeSummary.totalCollected > 0 ? (
                          <>
                            {' '}
                            • Tổng thu:{' '}
                            <strong className="text-[#0F3D2E]">
                              {new Intl.NumberFormat('vi-VN').format(feeSummary.totalCollected)}đ
                            </strong>
                          </>
                        ) : null}
                      </span>
                    </div>
                  )}

                  {hasTeamFilterActive && filteredCategoryTeams.length > 0 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="tabular-nums">
                        Hiển thị{' '}
                        <strong className="text-[#0F3D2E]">
                          {filteredCategoryTeams.length}
                        </strong>{' '}
                        / {visibleCategoryTeams.length} đội
                      </span>
                      <button
                        type="button"
                        onClick={clearTeamFilters}
                        data-testid="clear-team-filters-inline-btn"
                        className="inline-flex items-center gap-1 font-semibold text-[#0F3D2E] hover:underline"
                      >
                        <X className="w-3 h-3" />
                        Xóa bộ lọc
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 2-Line Team/Pair Cards */}
              <SectionListErrorBoundary
                resetKey={`${selectedCatId}|${teamSearch}|${teamLinkFilter}|${teamGenderFilter}|${teamFeeFilter}`}
                message="Không thể hiển thị danh sách đội với bộ lọc hiện tại."
                onResetFilters={clearTeamFilters}
              >
              {filteredCategoryTeams.length === 0 ? (
                <div
                  data-testid="team-filter-empty-state"
                  className="py-8 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50"
                >
                  <p className="text-sm font-medium text-slate-600">
                    {visibleCategoryTeams.length === 0
                      ? 'Chưa có đội nào trong nội dung này.'
                      : 'Không tìm thấy đội / VĐV nào khớp bộ lọc'}
                  </p>
                  {visibleCategoryTeams.length > 0 && hasTeamFilterActive && (
                    <button
                      type="button"
                      onClick={clearTeamFilters}
                      data-testid="clear-team-filters-btn"
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] shadow-2xs transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Xóa bộ lọc</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredCategoryTeams.map(({ team: t, originalIndex }) => {
                    const members = Array.isArray(t.members) ? t.members : [];
                    const safeTeamName = (t.name ?? '').trim() || 'Đội chưa đặt tên';
                    const isConfirming = confirmRemoveTeamId === t.id;
                    const isRemoving = removingTeamId === t.id;

                    const displayPlayers =
                      members.length > 0
                        ? members.map((mb, mIdx) => ({
                            ...mb,
                            name: (mb?.name ?? '').trim() || `VĐV ${mIdx + 1}`,
                          }))
                        : splitDoublesTeamName(safeTeamName).map((nm, sIdx) => ({
                            id: `${t.id}-split-${sIdx}`,
                            name: nm,
                            avatar_url: null,
                            gender: null,
                            roster_id: null,
                            player_id: null,
                            profile_id: null,
                          }));
                    const linkedCount = displayPlayers.filter((mb) => Boolean(mb.profile_id)).length;
                    const totalPlayers = displayPlayers.length;

                    return (
                      <div key={t.id} className="space-y-2">
                        <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl px-3 py-2.5 flex items-center gap-2.5">
                          {/* Left: Index + Overlapping 2-Avatar Stack */}
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold text-slate-400 w-5 tabular-nums">
                              #{originalIndex}
                            </span>

                            {members.length >= 2 ? (
                              <div className="flex items-center -space-x-2">
                                {displayPlayers.slice(0, 2).map((mb, mIdx) => (
                                  <div
                                    key={`${t.id}-av-${mIdx}`}
                                    className="rounded-full ring-2 ring-white"
                                  >
                                    <AvatarWithFrame
                                      src={mb.avatar_url}
                                      name={mb.name}
                                      size="sm"
                                      className="!w-[28px] !h-[28px]"
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <AvatarWithFrame
                                src={displayPlayers[0]?.avatar_url ?? null}
                                name={displayPlayers[0]?.name ?? safeTeamName}
                                size="sm"
                                className="!w-[34px] !h-[34px]"
                              />
                            )}
                          </div>

                          {/* Middle: Individual Tappable Player Names (Line 1) + Single Compact Status (Line 2) */}
                          <div className="flex-1 min-w-0 space-y-0.5">
                            {(displayPlayers.length > 2 || t.dress_code_note) && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-extrabold text-[#0F3D2E] truncate">
                                  ⚔️ {safeTeamName}
                                </span>
                                {t.dress_code_note && (
                                  <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 border border-[#C9A227]/50 text-amber-900 truncate max-w-[180px]">
                                    🎄 {t.dress_code_note}
                                  </span>
                                )}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[14.5px] font-bold text-[#0F172A] leading-snug">
                              {displayPlayers.map((mb, pIdx) => (
                                <span key={`${t.id}-p-${pIdx}`} className="inline-flex items-center">
                                  {pIdx > 0 && <span className="text-slate-400 mx-1">•</span>}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setTappedPlayer({
                                          tournamentId: tournament.id,
                                          teamId: t.id,
                                          teamName: safeTeamName,
                                          name: mb.name,
                                          avatarUrl: mb.avatar_url,
                                          gender: mb.gender,
                                          rosterId: mb.roster_id ?? null,
                                          playerId: mb.player_id ?? null,
                                          profileId: mb.profile_id ?? null,
                                        });
                                      }}
                                      data-testid={`player-profile-btn-${t.id}-${pIdx}`}
                                      className="inline-flex items-center gap-1 py-0.5 px-1 -mx-1 rounded-md active:bg-emerald-50 hover:text-[#0F3D2E] hover:bg-emerald-50/70 underline decoration-dotted decoration-slate-300 underline-offset-2 text-left transition-colors"
                                    >
                                      {displayPlayers.length > 2 &&
                                        'role' in mb &&
                                        mb.role === 'captain' && (
                                          <span
                                            title="Đội trưởng"
                                            className="text-[12px] leading-none"
                                          >
                                            👑
                                          </span>
                                        )}
                                      <span>{mb.name}</span>
                                    </button>
                                    {isAdmin && !mb.profile_id && Boolean(mb.player_id) && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setRenameGhostTarget({
                                            playerId: mb.player_id!,
                                            currentName: mb.name,
                                            tournamentId: tournament.id,
                                            clubId: tournament.clubId,
                                          });
                                        }}
                                        aria-label="Sửa tên VĐV Ghost"
                                        title={`Sửa tên Ghost ${mb.name}`}
                                        data-testid={`rename-ghost-btn-${mb.player_id}`}
                                        className="inline-flex min-w-[36px] min-h-[36px] items-center justify-center rounded-lg text-slate-400 hover:text-[#0F3D2E] hover:bg-emerald-50 transition-colors"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                </span>
                              ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {linkedCount === 0 ? (
                                <span className="text-[11px] text-slate-400 font-medium">
                                  Chưa liên kết TK
                                </span>
                              ) : linkedCount < totalPlayers ? (
                                <span className="text-[11px] text-amber-700 font-semibold tabular-nums">
                                  {linkedCount}/{totalPlayers} đã xác nhận
                                </span>
                              ) : (
                                <span className="text-[11px] text-emerald-700 font-semibold">
                                  ✓ Đã xác nhận
                                </span>
                              )}

                              {isPlatformAdmin &&
                                displayPlayers
                                  .filter((mb) => !mb.profile_id && Boolean(mb.player_id))
                                  .map((mb, uIdx) => (
                                    <button
                                      key={`${t.id}-link-ghost-${uIdx}`}
                                      type="button"
                                      data-testid={`team-link-ghost-${t.id}-${uIdx}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setLinkGhostTarget({
                                          player_id: mb.player_id!,
                                          display_name: mb.name,
                                          gender: mb.gender ?? null,
                                          source_scope: tournament.clubId
                                            ? 'club'
                                            : 'standalone_tournament',
                                          club_name: tournament.clubName || null,
                                          tournament_names: [tournamentNameState],
                                          tournaments_count: 1,
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 min-h-[28px] rounded-full bg-emerald-50 hover:bg-emerald-100 border border-[#0F3D2E]/25 text-[#0F3D2E] text-[11px] font-bold transition-colors"
                                    >
                                      <Link2 className="w-3 h-3 shrink-0" />
                                      <span className="truncate max-w-[120px]">
                                        Liên kết {mb.name}
                                      </span>
                                    </button>
                                  ))}

                              {t.is_fixed_pair && (
                                <span className="font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-[#0F3D2E]">
                                  🔒 Cố định
                                </span>
                              )}
                              {t.seed && (
                                <span className="font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                  ⭐ #{t.seed}
                                </span>
                              )}
                              {t.withdrawn && <Badge variant="danger">Bỏ cuộc</Badge>}
                            </div>

                            {canManageTeamFees && (() => {
                              const currentFeeStatus = normalizeTeamFeeStatus(t.fee_status);
                              const isTogglingFee = togglingFeeTeamIds.has(t.id);
                              const formattedAmount =
                                typeof t.fee_paid_amount === 'number' && t.fee_paid_amount > 0
                                  ? `${new Intl.NumberFormat('vi-VN').format(t.fee_paid_amount)}đ`
                                  : null;
                              const feeChipLabel =
                                currentFeeStatus === 'paid'
                                  ? '✓ Đã đóng phí'
                                  : currentFeeStatus === 'partial'
                                    ? '◐ Đóng 1 phần'
                                    : currentFeeStatus === 'waived'
                                      ? '🎁 Miễn phí'
                                      : '☐ Chưa đóng phí';
                              const feeChipClass =
                                currentFeeStatus === 'paid'
                                  ? 'bg-[#16A34A]/12 text-[#15803D] border-[#16A34A]/45 hover:bg-[#16A34A]/20'
                                  : currentFeeStatus === 'partial'
                                    ? 'bg-amber-50 text-amber-900 border-[#C9A227]/60 hover:bg-amber-100'
                                    : currentFeeStatus === 'waived'
                                      ? 'bg-emerald-50 text-[#0F3D2E] border-[#0F3D2E]/30 hover:bg-emerald-100'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100';

                              return (
                                <div className="pt-1.5 mt-1.5 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isTogglingFee}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleQuickToggleTeamFee(t);
                                    }}
                                    data-testid={`team-fee-tick-btn-${t.id}`}
                                    aria-label={`Đánh dấu lệ phí cho ${safeTeamName}`}
                                    className={cn(
                                      'min-h-[40px] px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors tabular-nums disabled:opacity-60',
                                      feeChipClass,
                                    )}
                                  >
                                    {isTogglingFee ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                    ) : null}
                                    <span>{feeChipLabel}</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setFeeNoteTarget({
                                        id: t.id,
                                        name: safeTeamName,
                                        fee_status: currentFeeStatus,
                                        fee_paid_amount: t.fee_paid_amount ?? null,
                                        fee_note: t.fee_note ?? null,
                                        fee_marked_by: t.fee_marked_by ?? null,
                                        fee_marked_by_name: t.fee_marked_by_name ?? null,
                                        fee_marked_at: t.fee_marked_at ?? null,
                                      });
                                    }}
                                    data-testid={`team-fee-note-btn-${t.id}`}
                                    aria-label={`Ghi chú lệ phí cho ${safeTeamName}`}
                                    className={cn(
                                      'min-h-[40px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors max-w-full',
                                      t.fee_note || formattedAmount
                                        ? 'bg-amber-50/80 border-[#C9A227]/45 text-amber-950 hover:bg-amber-100'
                                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100',
                                    )}
                                  >
                                    <span>📝</span>
                                    <span className="truncate max-w-[175px] tabular-nums">
                                      {t.fee_note && formattedAmount
                                        ? `${formattedAmount} • ${t.fee_note}`
                                        : t.fee_note
                                          ? t.fee_note
                                          : formattedAmount
                                            ? formattedAmount
                                            : 'Ghi chú phí'}
                                    </span>
                                  </button>
                                </div>
                              );
                            })()}
                          </div>

                          {/* Right: Remove button */}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmRemoveTeamId(isConfirming ? null : t.id)
                              }
                              disabled={isRemoving}
                              aria-label={`Gỡ ${safeTeamName}`}
                              data-testid={`remove-team-${t.id}`}
                              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-[#C81E3A] hover:bg-red-50 transition-colors shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {isConfirming && (
                          <div className="ml-6 px-3 py-2 rounded-xl bg-[#C81E3A]/[0.06] border border-[#C81E3A]/20 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 truncate">
                              Gỡ <strong>{safeTeamName}</strong> khỏi giải đấu này?
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveTeamId(null)}
                                disabled={isRemoving}
                                className="min-h-[32px] px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-white"
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveTeam(t.id)}
                                disabled={isRemoving}
                                data-testid={`confirm-remove-team-${t.id}`}
                                className="min-h-[32px] px-3 rounded-lg bg-[#C81E3A] text-white text-xs font-semibold hover:bg-[#a91830] inline-flex items-center gap-1"
                              >
                                {isRemoving && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>Gỡ</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              </SectionListErrorBoundary>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tabs 2–9 Wrapper: padded cleanly on mobile */}
      {tab !== 'overview' && (
        <div className="px-3 pt-3 md:p-0">
          {/* Tab 2: Registrations */}
          {tab === 'registrations' && (
            <div className="space-y-3">
              {isAdmin && (
                <div
                  data-testid="registrations-payment-config-banner"
                  className="rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#FFFDF7] to-white p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs sm:text-sm font-bold text-[#0F3D2E] flex items-center gap-1.5">
                      <span>💳</span>
                      <span>
                        {paymentConfigState.paymentEnabled &&
                        (paymentConfigState.paymentAccountNumber ||
                          paymentConfigState.paymentQrUrl)
                          ? `Đang bật đóng phí: ${paymentConfigState.paymentBankName || 'QR'} • ${paymentConfigState.paymentAccountNumber || 'Mã QR'}`
                          : 'Chưa bật STK / Mã QR đóng lệ phí trên link đăng ký'}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Cấu hình số tài khoản, mức lệ phí &amp; mã QR để VĐV quét chuyển khoản khi đăng ký.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    data-testid="open-btc-payment-settings-btn"
                    onClick={() => {
                      setBtcSettingsSection('payment');
                      setBtcSettingsOpen(true);
                    }}
                    className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold shrink-0"
                  >
                    Cài đặt STK &amp; QR đóng phí
                  </Button>
                </div>
              )}
              <RegistrationsPanel
                tournamentId={tournament.id}
                isAdmin={isAdmin}
                categories={categories}
                registrations={registrations}
              />
            </div>
          )}

          {/* Tab 3: Draw */}
          {tab === 'draw' && (
            <DrawAndStandingsPanel
              tournamentId={tournament.id}
              tournamentName={tournamentNameState}
              tournamentSlug={tournament.slug}
              tournamentClubId={tournament.clubId}
              tournamentStatus={tournamentStatus}
              isAdmin={isAdmin}
              isPlatformAdmin={isPlatformAdmin}
              categories={categoriesState}
              courts={courts}
              teams={teams}
              groups={groups}
              matches={matches}
              teamSubMatches={teamSubMatches}
              registrations={registrations}
              standingsSnapshots={standingsSnapshots}
              viewMode="draw"
              onCategoryRulesUpdated={handleCategoryRulesUpdated}
            />
          )}

          {/* Tab 3b: Team Battle Match Center (only present when hasTeamBattleFormat is true) */}
          {tab === 'random_partner_8' && activeRandomPartner8Cat && (
            <div className="space-y-3" data-testid="tournament-rp8-panel">
              {randomPartner8Categories.length >= 2 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {randomPartner8Categories.map((cat) => {
                    const active = cat.id === activeRandomPartner8Cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCatId(cat.id)}
                        className={cn(
                          'min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors shrink-0',
                          active
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        🔄 {cat.name}
                      </button>
                    );
                  })}
                </div>
              )}

              <RandomPartner8Center
                tournamentId={tournament.id}
                tournamentName={tournamentNameState}
                clubId={tournament.clubId}
                eventId={activeRandomPartner8Cat.id}
                eventName={activeRandomPartner8Cat.name}
                isAdmin={isAdmin}
                initialRotationConfig={activeRandomPartner8Cat.rotation_config ?? null}
                initialRankingRules={activeRandomPartner8Cat.ranking_rules ?? null}
                scoringRules={activeRandomPartner8Cat.scoring_rules ?? null}
                courts={courts}
                initialRegistrations={registrations.filter(
                  (r) => r.category_id === activeRandomPartner8Cat.id,
                )}
                initialMatches={matches.filter((m) => m.category_id === activeRandomPartner8Cat.id)}
                onRefreshParent={() => router.refresh()}
              />
            </div>
          )}

          {tab === 'team_battle' && activeTeamBattleCat && (
            <div className="space-y-3" data-testid="tournament-team-battle-panel">
              {teamBattleCategories.length >= 2 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {teamBattleCategories.map((cat) => {
                    const active = cat.id === activeTeamBattleCat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCatId(cat.id)}
                        className={cn(
                          'min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors shrink-0',
                          active
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        ⚔️ {cat.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {isClubVsClubBattleCategory(activeTeamBattleCat) ? (
                <ClubBattleMatchCenter
                  tournamentId={tournament.id}
                  tournamentName={tournamentNameState}
                  tournamentStartDate={tournament.startDate}
                  eventId={activeTeamBattleCat.id}
                  isAdmin={isAdmin}
                  clubBattleConfig={
                    activeTeamBattleCat.club_battle_config ??
                    activeTeamBattleCat.team_battle_config ??
                    null
                  }
                  courts={courts}
                  teams={teams
                    .filter((t) => t.category_id === activeTeamBattleCat.id && !t.withdrawn)
                    .map((t) => ({
                      id: t.id,
                      name: t.name,
                      members: (t.members ?? []).map((mb) => ({
                        player_id: mb.player_id ?? null,
                        profile_id: mb.profile_id ?? null,
                        name: mb.name,
                        gender: mb.gender,
                        role: mb.role ?? null,
                        avatar_url: mb.avatar_url,
                      })),
                    }))}
                  parentMatch={
                    matches
                      .filter((m) => m.category_id === activeTeamBattleCat.id)
                      .map((m) => ({
                        id: m.id,
                        category_id: m.category_id,
                        group_id: m.group_id,
                        round: m.round,
                        match_index: m.match_index,
                        team1_id: m.team1_id,
                        team2_id: m.team2_id,
                        winner_id: m.winner_id,
                        status: m.status,
                        lineup_state: m.lineup_state ?? null,
                        standings_points_a: m.standings_points_a ?? null,
                        standings_points_b: m.standings_points_b ?? null,
                        resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                        resolution_note: m.resolution_note ?? null,
                        bracket_meta: m.bracket_meta ?? null,
                        scores: m.scores,
                      }))[0] ?? null
                  }
                  initialSubMatches={teamSubMatches.filter(
                    (sm) => sm.event_id === activeTeamBattleCat.id,
                  )}
                  autoOpenImportSignal={aiImportSignal}
                  onRefreshParent={() => router.refresh()}
                  onOpenScheduleTab={() => setTab('schedule')}
                />
              ) : (
                <TeamBattleMatchCenter
                  tournamentId={tournament.id}
                  tournamentSlug={tournament.slug}
                  eventId={activeTeamBattleCat.id}
                  isAdmin={isAdmin}
                  currentUserId={currentUserId}
                  teamBattleConfig={activeTeamBattleCat.team_battle_config ?? null}
                  scoringRules={
                    activeTeamBattleCat.scoring_rules &&
                    typeof activeTeamBattleCat.scoring_rules === 'object'
                      ? (activeTeamBattleCat.scoring_rules as Record<string, unknown>)
                      : null
                  }
                  lateForfeitMinutes={
                    activeTeamBattleCat.team_battle_config &&
                    typeof activeTeamBattleCat.team_battle_config === 'object' &&
                    typeof (activeTeamBattleCat.team_battle_config as Record<string, unknown>)
                      .late_forfeit_minutes === 'number'
                      ? ((activeTeamBattleCat.team_battle_config as Record<string, unknown>)
                          .late_forfeit_minutes as number)
                      : 5
                  }
                  courts={courts}
                  groups={groups
                    .filter((g) => g.category_id === activeTeamBattleCat.id)
                    .map((g) => ({ id: g.id, name: g.name }))}
                  teams={teams
                    .filter((t) => t.category_id === activeTeamBattleCat.id && !t.withdrawn)
                    .map((t) => ({
                      id: t.id,
                      name: t.name,
                      dress_code_note: t.dress_code_note ?? null,
                      members: (t.members ?? []).map((mb) => ({
                        player_id: mb.player_id ?? null,
                        profile_id: mb.profile_id ?? null,
                        name: mb.name,
                        gender: mb.gender,
                        role: mb.role ?? null,
                        avatar_url: mb.avatar_url,
                      })),
                    }))}
                  parentMatches={matches
                    .filter((m) => m.category_id === activeTeamBattleCat.id)
                    .map((m) => ({
                      id: m.id,
                      category_id: m.category_id,
                      group_id: m.group_id,
                      round: m.round,
                      match_index: m.match_index,
                      team1_id: m.team1_id,
                      team2_id: m.team2_id,
                      winner_id: m.winner_id,
                      status: m.status,
                      lineup_state: m.lineup_state ?? null,
                      standings_points_a: m.standings_points_a ?? null,
                      standings_points_b: m.standings_points_b ?? null,
                      resolved_by_dreambreaker: Boolean(m.resolved_by_dreambreaker),
                      resolution_note: m.resolution_note ?? null,
                      bracket_meta: m.bracket_meta ?? null,
                      scores: m.scores,
                    }))}
                  initialSubMatches={teamSubMatches.filter(
                    (sm) => sm.event_id === activeTeamBattleCat.id,
                  )}
                  onRefreshParent={() => router.refresh()}
                />
              )}
            </div>
          )}

          {/* Tab 4: Schedule */}
          {tab === 'schedule' && (
            <div className="space-y-3">
              {isTeamBattleTournament && activeTeamBattleCat && (
                <div className="rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-3.5 py-3 text-white flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-[#FDE68A]">
                      {isClubVsClubBattleCategory(activeTeamBattleCat)
                        ? '⚔️ Giao lưu 2 CLB • Nhập nhanh lịch từ Ảnh / Excel'
                        : '⚔️ Điều hành trận con Đồng đội 4 VĐV (Sân 1–6 & Gọi sân 05:00)'}
                    </p>
                    <p className="text-[11px] text-emerald-100/90">
                      {isClubVsClubBattleCategory(activeTeamBattleCat)
                        ? 'Tải ảnh bảng lịch ma trận hoặc Excel để AI bóc tách, chuẩn hóa 2 CLB và phân sân tự động.'
                        : 'Gán sân từng nội dung (Đôi nam, Đôi nữ, Đôi nam nữ), gọi sân đếm ngược 5 phút và mở Bàn Trọng tài Sân Ngang.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isAdmin && isClubVsClubBattleCategory(activeTeamBattleCat) && (
                      <button
                        type="button"
                        data-testid="schedule-tab-ai-import-btn"
                        onClick={() => {
                          setTab('team_battle');
                          setAiImportSignal((n) => n + 1);
                        }}
                        className="min-h-[42px] px-3.5 rounded-xl bg-white text-[#0F3D2E] text-xs font-extrabold shrink-0"
                      >
                        ✨ Nhập lịch từ Ảnh / Excel
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTab('team_battle')}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#C9A227] text-[#071D15] text-xs font-extrabold shrink-0"
                    >
                      Mở ⚔️ Team Battle
                    </button>
                  </div>
                </div>
              )}
              <SchedulerPanel
                tournamentId={tournament.id}
                tournamentName={tournamentNameState}
                tournamentSlug={tournament.slug}
                tournamentClubId={tournament.clubId}
                startDate={tournament.startDate}
                isAdmin={isAdmin}
                categories={categoriesState}
                courts={courts}
                matches={matches}
                teamSubMatches={teamSubMatches}
                teams={teams}
                onGoToDraw={() => setTab('draw')}
                onCategoryRulesUpdated={handleCategoryRulesUpdated}
              />
            </div>
          )}

          {/* Tab 5: Quick Score Operator */}
          {tab === 'operator' && (
            <div className="space-y-3">
              {isTeamBattleTournament && activeTeamBattleCat && (
                <TeamBattleMatchCenter
                  tournamentId={tournament.id}
                  tournamentSlug={tournament.slug}
                  eventId={activeTeamBattleCat.id}
                  isAdmin={isAdmin}
                  currentUserId={currentUserId}
                  teamBattleConfig={activeTeamBattleCat.team_battle_config ?? null}
                  scoringRules={
                    activeTeamBattleCat.scoring_rules &&
                    typeof activeTeamBattleCat.scoring_rules === 'object'
                      ? (activeTeamBattleCat.scoring_rules as Record<string, unknown>)
                      : null
                  }
                  lateForfeitMinutes={5}
                  courts={courts}
                  groups={groups
                    .filter((g) => g.category_id === activeTeamBattleCat.id)
                    .map((g) => ({ id: g.id, name: g.name }))}
                  teams={teams
                    .filter((t) => t.category_id === activeTeamBattleCat.id && !t.withdrawn)
                    .map((t) => ({
                      id: t.id,
                      name: t.name,
                      dress_code_note: t.dress_code_note ?? null,
                      members: (t.members ?? []).map((mb) => ({
                        player_id: mb.player_id ?? null,
                        profile_id: mb.profile_id ?? null,
                        name: mb.name,
                        gender: mb.gender,
                        role: mb.role ?? null,
                        avatar_url: mb.avatar_url,
                      })),
                    }))}
                  parentMatches={matches
                    .filter((m) => m.category_id === activeTeamBattleCat.id)
                    .map((m) => ({
                      id: m.id,
                      category_id: m.category_id,
                      group_id: m.group_id,
                      round: m.round,
                      match_index: m.match_index,
                      team1_id: m.team1_id,
                      team2_id: m.team2_id,
                      winner_id: m.winner_id,
                      status: m.status,
                      resolution_note: m.resolution_note ?? null,
                      bracket_meta: m.bracket_meta ?? null,
                      scores: m.scores,
                    }))}
                  initialSubMatches={teamSubMatches.filter(
                    (sm) => sm.event_id === activeTeamBattleCat.id,
                  )}
                  onRefreshParent={() => router.refresh()}
                />
              )}
              <QuickOperatorPanel
                tournamentId={tournament.id}
                isAdmin={isAdmin}
                matches={matches}
                teams={teams}
                categories={categoriesState}
                hasTeamBattle={hasTeamBattleFormat(null, categoriesState)}
                onOpenRulesSettings={() => {
                  setBtcSettingsSection('rules');
                  setBtcSettingsOpen(true);
                }}
              />
            </div>
          )}

          {/* Tab 6: Standings */}
          {tab === 'standings' && (
            <DrawAndStandingsPanel
              tournamentId={tournament.id}
              tournamentName={tournamentNameState}
              tournamentSlug={tournament.slug}
              tournamentClubId={tournament.clubId}
              tournamentLogoUrl={logoUrl}
              clubLogoUrl={tournament.clubLogoUrl}
              tournamentStatus={tournamentStatus}
              isAdmin={isAdmin}
              isPlatformAdmin={isPlatformAdmin}
              categories={categoriesState}
              courts={courts}
              teams={teams}
              groups={groups}
              matches={matches}
              teamSubMatches={teamSubMatches}
              registrations={registrations}
              standingsSnapshots={standingsSnapshots}
              viewMode="standings"
              onCategoryRulesUpdated={handleCategoryRulesUpdated}
              onGoToOperator={() => setTab(isTeamBattleTournament ? 'team_battle' : 'operator')}
              onTournamentStatusChanged={(nextStatus) => {
                setTournamentStatus(nextStatus);
                if (nextStatus === 'completed') {
                  setHonorNotice('🏆 Đã chốt tổng kết BXH — Giải đấu đã tự động chuyển sang trạng thái Hoàn thành.');
                }
              }}
            />
          )}

          {/* Tab 7: Finance & Gala */}
          {tab === 'finance' && isAdmin && (
            <FinanceGalaPanel
              tournamentId={tournament.id}
              clubId={tournament.clubId}
              isAdmin={isAdmin}
            />
          )}

          {/* Tab 8: Sponsors & 9:16 PNG */}
          {tab === 'sponsors' && (
            <SponsorsAndSharePanel
              tournamentId={tournament.id}
              tournamentName={tournamentNameState}
              tournamentSlug={tournament.slug}
              clubName={tournament.clubName}
              isAdmin={isAdmin}
              topTeams={teams.map((t) => t.name)}
            />
          )}

          {/* Tab 9: BTC & Trọng tài + Cài đặt & Thể lệ giải đấu */}
          {tab === 'referee' && isAdmin && (
            <div className="space-y-6">
              <RefereeTokensPanel
                tournamentId={tournament.id}
                tokens={refereeTokens}
                courts={courts}
                assignments={refereeAssignments}
              />
              <TournamentBtcInlineSettings
                tournamentId={tournament.id}
                tournamentName={tournamentNameState}
                tournamentSlug={tournament.slug}
                currentLogoUrl={logoUrl}
                clubLogoUrl={tournament.clubLogoUrl}
                currentScoreMode={playerScoreMode}
                currentStartDate={startDateState}
                currentStartTime={startTimeState}
                currentVenueName={venueNameState}
                currentVenueAddress={venueAddressState}
                currentCharterText={charterTextState}
                currentCharterUpdatedAt={charterUpdatedAtState}
                hasClub={Boolean(tournament.clubId)}
                paymentConfig={paymentConfigState}
                categories={categoriesState}
                selectedCategoryId={selectedCatId}
                onLogoUpdated={(nextUrl) => setLogoUrl(nextUrl)}
                onScoreModeUpdated={(nextMode) => setPlayerScoreMode(nextMode)}
                onCategoryRulesUpdated={handleCategoryRulesUpdated}
                onVenueScheduleUpdated={(next) => {
                  setStartDateState(next.startDate);
                  setStartTimeState(next.startTime);
                  setVenueNameState(next.venueName);
                  setVenueAddressState(next.venueAddress);
                }}
                onCharterUpdated={(nextText, updatedAt) => {
                  setCharterTextState(nextText);
                  setCharterUpdatedAtState(updatedAt);
                }}
                onPaymentUpdated={(next) => setPaymentConfigState(next)}
                onNameUpdated={handleTournamentRenamed}
              />
              <TournamentPhotoAlbumManager
                tournamentId={tournament.id}
                tournamentSlug={tournament.slug}
              />
            </div>
          )}
        </div>
      )}

      {/* Bottom Sheet Tiện ích giải (⋯) */}
      {utilitiesOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px]"
          onClick={() => setUtilitiesOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Tiện ích giải đấu"
            data-testid="tournament-utilities-sheet"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[88dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100">
              <h3 className="text-base font-bold text-[#0F172A]">Tiện ích giải đấu</h3>
              <button
                type="button"
                onClick={() => setUtilitiesOpen(false)}
                aria-label="Đóng"
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              {isAdmin && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C9A227]/40 bg-[#FFFDF7] px-3 py-2">
                  <span className="text-xs font-extrabold text-[#0F3D2E]">
                    📊 Xuất Excel (.csv) &amp; In A4
                  </span>
                  <TournamentExportPrintMenu
                    tournamentId={tournament.id}
                    tournamentSlug={tournament.slug}
                    registrations={registrations.map((r) => ({
                      playerName: r.player_name,
                      gender:
                        r.gender === 'male'
                          ? 'Nam'
                          : r.gender === 'female'
                            ? 'Nữ'
                            : '',
                      categoryName:
                        categories.find((c) => c.id === r.category_id)?.name ?? '',
                      partnerOrTeamName:
                        r.partner_name || r.preferred_partner_name || '',
                      pvnaRating: r.pvna_player_rating ?? null,
                      pvnaStatus: r.pvna_tier_flag ?? r.pvna_check_status ?? '',
                      paymentStatus: r.status,
                    }))}
                    matches={matches.map((m, idx) => ({
                      matchCode: `M${idx + 1}`,
                      roundOrGroup:
                        groups.find((g) => g.id === m.group_id)?.name ??
                        `Vòng ${m.round}`,
                      courtName:
                        courts.find((c) => c.id === m.court_id)?.name ??
                        m.court_label ??
                        '',
                      scheduledTime: m.scheduled_time
                        ? new Date(m.scheduled_time).toLocaleString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            day: '2-digit',
                            month: '2-digit',
                          })
                        : '',
                      teamA:
                        teams.find((t) => t.id === m.team1_id)?.name ?? '',
                      teamB:
                        teams.find((t) => t.id === m.team2_id)?.name ?? '',
                      setScores: (m.scores ?? [])
                        .map((s) => `${s.team1_score}-${s.team2_score}`)
                        .join(', '),
                      winner:
                        teams.find((t) => t.id === m.winner_id)?.name ?? '',
                      status: m.status,
                    }))}
                  />
                </div>
              )}

              <Link
                href={`/tournaments/${tournament.id}/print`}
                onClick={() => setUtilitiesOpen(false)}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center gap-3 text-sm font-semibold text-slate-800"
              >
                <Printer className="w-4 h-4 text-slate-600" />
                <span>In phiếu điểm A4</span>
              </Link>

              <Link
                href={`/live/${tournament.slug}`}
                target="_blank"
                onClick={() => setUtilitiesOpen(false)}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center gap-3 text-sm font-semibold text-slate-800"
              >
                <ExternalLink className="w-4 h-4 text-[#0F3D2E]" />
                <span>Mở Live Portal công khai</span>
              </Link>

              <button
                type="button"
                onClick={() => {
                  void handleCopyRegisterLink();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center gap-3 text-sm font-semibold text-slate-800"
              >
                <Copy className="w-4 h-4 text-[#0F3D2E]" />
                <span>{copiedLink ? '✓ Đã chép link đăng ký' : 'Copy link đăng ký'}</span>
              </button>

              <div className="pt-1">
                <CopyZaloPostButton
                  label="Copy tin Mời ĐK chuẩn Zalo"
                  generateText={() =>
                    formatZaloRegistrationPost({
                      eventName: tournamentNameState,
                      clubName: tournament.clubName,
                      dateText: tournament.startDate,
                      location: tournament.location,
                      registeredCount: teams.length,
                      maxSlots: effectiveEntitlement.maxTeamsPerTournament,
                      registerUrl: buildPublicAppUrl(`/register/${tournament.slug}`),
                    })
                  }
                />
              </div>

              {isAdmin && tournamentStatus === 'completed' && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={updatingStatus}
                  onClick={() => {
                    setUtilitiesOpen(false);
                    void handleStatusChange('completed');
                  }}
                  className="w-full min-h-[46px] rounded-xl justify-start gap-3"
                >
                  <Trophy className="w-4 h-4 text-amber-500" />
                  <span>Đồng bộ Tủ Cúp CLB</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {isAdmin && tournament.clubId && (
        <QuickAddGhostPlayerSheet
          clubId={tournament.clubId}
          open={ghostSheetOpen}
          onClose={() => setGhostSheetOpen(false)}
          onCreated={() => router.refresh()}
        />
      )}

      {isAdmin && tournament.clubId && selectedCat && (
        <ClubMemberEventPickerSheet
          open={memberPickerOpen}
          onClose={() => setMemberPickerOpen(false)}
          eventId={selectedCat.id}
          eventName={selectedCat.name}
          categoryType={selectedCat.type}
          categoryFormat={selectedCat.format}
          drawRules={selectedCat.draw_rules}
          onAdded={() => router.refresh()}
        />
      )}

      {isAdmin && (
        <TournamentBtcSettingsSheet
          open={btcSettingsOpen}
          initialSection={btcSettingsSection}
          tournamentId={tournament.id}
          tournamentName={tournamentNameState}
          tournamentSlug={tournament.slug}
          hasClub={Boolean(tournament.clubId)}
          clubName={tournament.clubName}
          currentLogoUrl={logoUrl}
          clubLogoUrl={tournament.clubLogoUrl}
          currentScoreMode={playerScoreMode}
          currentStartDate={startDateState}
          currentStartTime={startTimeState}
          currentVenueName={venueNameState}
          currentVenueAddress={venueAddressState}
          paymentConfig={paymentConfigState}
          categories={categoriesState}
          selectedCategoryId={selectedCatId}
          courts={courts}
          matches={matches}
          teamSubMatches={teamSubMatches}
          teams={teams}
          onClose={() => setBtcSettingsOpen(false)}
          onLogoUpdated={(nextUrl) => setLogoUrl(nextUrl)}
          onScoreModeUpdated={(nextMode) => setPlayerScoreMode(nextMode)}
          onCategoryRulesUpdated={handleCategoryRulesUpdated}
          onVenueScheduleUpdated={(next) => {
            setStartDateState(next.startDate);
            setStartTimeState(next.startTime);
            setVenueNameState(next.venueName);
            setVenueAddressState(next.venueAddress);
          }}
          onPaymentUpdated={(next) => setPaymentConfigState(next)}
          onNameUpdated={handleTournamentRenamed}
        />
      )}
      {canEditTournamentSettings && (
        <EditTournamentNameModal
          open={editNameOpen}
          tournamentId={tournament.id}
          currentName={tournamentNameState}
          tournamentSlug={tournament.slug}
          tournamentStatus={tournamentStatus}
          onClose={() => setEditNameOpen(false)}
          onRenamed={handleTournamentRenamed}
        />
      )}
      {isAdmin && (
        <ChangeVenueSheet
          open={changeVenueOpen}
          onClose={() => setChangeVenueOpen(false)}
          tournamentId={tournament.id}
          tournamentName={tournamentNameState}
          tournamentSlug={tournament.slug}
          currentVenueName={venueNameState ?? tournament.location ?? ''}
          currentMapsUrl={venueMapsUrlState}
          currentNote={venueChangeNoteState}
          onUpdated={(next) => {
            setVenueNameState(next.venueName);
            setVenueMapsUrlState(next.venueMapsUrl);
            if (next.venueMapsUrl) setVenueAddressState(next.venueMapsUrl);
            setVenueChangeNoteState(next.venueChangeNote);
            router.refresh();
          }}
        />
      )}
      {isAdmin && (
        <TournamentPlayerClaimLinksSheet
          open={claimLinksSheetOpen}
          tournamentId={tournament.id}
          tournamentName={tournamentNameState}
          onClose={() => setClaimLinksSheetOpen(false)}
        />
      )}

      <TournamentPlayerProfileSheet
        target={tappedPlayer}
        isAdmin={isAdmin}
        isPlatformAdmin={isPlatformAdmin}
        onRequestLinkGhost={(tp) => {
          if (!tp.playerId) return;
          setLinkGhostTarget({
            player_id: tp.playerId,
            display_name: tp.name,
            gender: tp.gender ?? null,
            source_scope: tournament.clubId ? 'club' : 'standalone_tournament',
            club_name: tournament.clubName || null,
            tournament_names: [tournamentNameState],
            tournaments_count: 1,
          });
        }}
        matches={
          tappedPlayer
            ? matches
                .filter(
                  (m) =>
                    m.team1_id === tappedPlayer.teamId || m.team2_id === tappedPlayer.teamId,
                )
                .map((m): PlayerMatchSummary => {
                  const isTeam1 = m.team1_id === tappedPlayer.teamId;
                  const oppId = isTeam1 ? m.team2_id : m.team1_id;
                  const oppName = oppId
                    ? (teams.find((tm) => tm.id === oppId)?.name ?? 'TBD')
                    : 'Chờ KQ';
                  const scoreText =
                    m.scores.length > 0
                      ? m.scores
                          .map((s) =>
                            isTeam1
                              ? `${s.team1_score}-${s.team2_score}`
                              : `${s.team2_score}-${s.team1_score}`,
                          )
                          .join(', ')
                      : m.status === 'in_progress'
                        ? 'Đang đấu'
                        : 'Chờ đấu';
                  return {
                    id: m.id,
                    round: m.round,
                    status: m.status,
                    opponentName: oppName,
                    isWinner: m.winner_id === tappedPlayer.teamId,
                    scoreText,
                  };
                })
            : []
        }
        onClose={() => setTappedPlayer(null)}
      />

      <LinkGhostAccountModal
        open={Boolean(linkGhostTarget)}
        ghost={linkGhostTarget}
        onClose={() => setLinkGhostTarget(null)}
        onLinked={(res) => {
          setLinkGhostTarget(null);
          setHonorNotice(
            `Đã liên kết ${res.ghost_name} → ${res.target_display_name} (${res.mode === 'merge_into_existing' ? 'gộp hồ sơ' : 'gắn tài khoản mới'}).`,
          );
          router.refresh();
        }}
      />

      <RenameGhostPlayerModal
        open={Boolean(renameGhostTarget)}
        target={renameGhostTarget}
        onClose={() => setRenameGhostTarget(null)}
        onRenamed={(res) => {
          setRenameGhostTarget(null);
          setHonorNotice(`Đã đổi tên "${res.old_name}" → "${res.new_name}"`);
          router.refresh();
        }}
      />

      {canManageTeamFees && (
        <TeamFeeNoteModal
          open={Boolean(feeNoteTarget)}
          team={feeNoteTarget}
          defaultFeeAmount={tournament.paymentConfig?.paymentFeeAmount ?? null}
          onClose={() => setFeeNoteTarget(null)}
          onSaved={(updated) => {
            setFeeOverrides((prev) => ({
              ...prev,
              [updated.team_id]: {
                fee_status: updated.fee_status,
                fee_paid_amount: updated.fee_paid_amount,
                fee_note: updated.fee_note,
                fee_marked_by: updated.fee_marked_by,
                fee_marked_by_name: updated.fee_marked_by_name,
                fee_marked_at: updated.fee_marked_at,
              },
            }));
            setFeeNoteTarget(null);
            setHonorNotice('Đã lưu trạng thái & ghi chú lệ phí đội.');
            router.refresh();
          }}
        />
      )}

      {isPlatformAdmin && (
        <TransferTournamentToClubModal
          open={Boolean(transferTarget)}
          target={transferTarget}
          onClose={() => setTransferTarget(null)}
          onTransferred={(res) => {
            setTransferTarget(null);
            setTransferClubNotice({
              message: `Đã chuyển giải "${res.tournament_name}" vào CLB "${res.new_club_name}" (đồng bộ ${res.synced_players_count} VĐV).`,
              clubHref: `/clubs/${res.new_club_slug || res.new_club_id}`,
            });
            router.refresh();
          }}
        />
      )}

      {/* Invite & Registration Links Sheet (Link ĐK tổng + Link nhận tên VĐV) */}
      {inviteSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
          onClick={() => setInviteSheetOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">
                Mời &amp; Link đăng ký giải đấu
              </h3>
              <button
                type="button"
                onClick={() => setInviteSheetOpen(false)}
                className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void handleCopyRegisterLink()}
                data-testid="copy-register-link-btn"
                className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100 p-3.5 text-left transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center shrink-0">
                    {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">
                      {copiedLink ? 'Đã sao chép Link đăng ký!' : 'Sao chép Link ĐK tổng'}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      Gửi nhóm Zalo để VĐV tự đăng ký tham gia giải
                    </p>
                  </div>
                </div>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setInviteSheetOpen(false);
                    setClaimLinksSheetOpen(true);
                  }}
                  className="w-full flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 hover:bg-amber-100/70 p-3.5 text-left transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-[#C9A227]/20 text-[#92400E] flex items-center justify-center shrink-0">
                      <Link2 className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-amber-950">
                        Link nhận tên riêng cho từng VĐV
                      </p>
                      <p className="text-xs text-amber-800/80 truncate">
                        Tạo link cho VĐV Ghost liên kết tài khoản &amp; xem lịch
                      </p>
                    </div>
                  </div>
                </button>
              )}

              {isAdmin && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => {
                    const next =
                      tournamentStatus === 'registration_closed'
                        ? 'registration'
                        : 'registration_closed';
                    setInviteSheetOpen(false);
                    void handleStatusChange(next);
                  }}
                  data-testid="toggle-lock-registration-btn"
                  className={cn(
                    'w-full flex items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition disabled:opacity-50',
                    tournamentStatus === 'registration_closed'
                      ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/70'
                      : 'border-rose-200 bg-rose-50/70 hover:bg-rose-100/70',
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={cn(
                        'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                        tournamentStatus === 'registration_closed'
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-[#C81E3A] text-white',
                      )}
                    >
                      {tournamentStatus === 'registration_closed' ? (
                        <Unlock className="w-4 h-4" />
                      ) : (
                        <Lock className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={cn(
                          'text-sm font-bold',
                          tournamentStatus === 'registration_closed'
                            ? 'text-[#0F3D2E]'
                            : 'text-rose-900',
                        )}
                      >
                        {tournamentStatus === 'registration_closed'
                          ? 'Mở lại cổng đăng ký thi đấu'
                          : 'Khóa đăng ký thi đấu'}
                      </p>
                      <p className="text-xs text-slate-600 truncate">
                        {tournamentStatus === 'registration_closed'
                          ? 'Cho phép VĐV tiếp tục gửi đơn qua link đăng ký'
                          : 'Đóng link ĐK công khai để BTC chốt danh sách & bốc thăm'}
                      </p>
                    </div>
                  </div>
                </button>
              )}

              <Link
                href={`/live/${tournament.slug}`}
                target="_blank"
                onClick={() => setInviteSheetOpen(false)}
                className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 p-3.5 text-left transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-emerald-50 text-[#0F3D2E] flex items-center justify-center shrink-0">
                    <ExternalLink className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">Mở trang Live công khai</p>
                    <p className="text-xs text-slate-500 truncate">
                      Xem lịch đấu, tỷ số &amp; BXH trực tiếp
                    </p>
                  </div>
                </div>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
