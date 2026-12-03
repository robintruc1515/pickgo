'use client';

import { useState } from 'react';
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
  Tv,
  Camera,
  Settings,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatZaloRegistrationPost } from '@tournament-os/engine';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { resolveEntitlements, type EntitlementStatus } from '@/lib/saas/entitlements';
import { QuickOperatorPanel } from './hot-swap-and-override';
import { hasTeamBattleFormat } from '@/lib/utils';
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
  courtCount: number;
  logoUrl: string | null;
  clubLogoUrl: string | null;
  playerScoreMode: 'director_only' | 'player_submit_confirm';
}

type DashboardTab =
  | 'overview'
  | 'registrations'
  | 'draw'
  | 'schedule'
  | 'operator'
  | 'standings'
  | 'finance'
  | 'sponsors'
  | 'referee';

const STATUS_SELECT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'draft', label: '🟡 Bản nháp' },
  { value: 'registration', label: '🟢 Mở đăng ký' },
  { value: 'in_progress', label: '🔵 Đang đấu' },
  { value: 'completed', label: '✓ Hoàn thành' },
  { value: 'cancelled', label: '⛔ Đã hủy' },
];

export function TournamentOverviewClient({
  tournament,
  isAdmin,
  entitlement,
  categories,
  courts,
  teams,
  groups,
  matches,
  registrations,
  refereeTokens,
}: {
  tournament: TournamentData;
  isAdmin: boolean;
  entitlement?: EntitlementStatus;
  categories: OpCategory[];
  courts: OpCourt[];
  teams: OpTeam[];
  groups: OpGroup[];
  matches: OpMatch[];
  registrations: OpRegistration[];
  refereeTokens: OpRefereeToken[];
}) {
  const effectiveEntitlement = entitlement ?? resolveEntitlements({});
  const [teamLimitError, setTeamLimitError] = useState('');
  const router = useRouter();
  const supabase = createClient();

  const [tab, setTab] = useState<DashboardTab>('overview');
  useRealtimeResync(
    `tournament-ops-${tournament.id}`,
    () => router.refresh(),
    [
      { event: '*', table: 'matches', filter: `tournament_id=eq.${tournament.id}` },
      { event: '*', table: 'game_scores' },
    ],
  );

  const [selectedCatId, setSelectedCatId] = useState(categories[0]?.id ?? '');
  const [teamName, setTeamName] = useState('');
  const [teamSeed, setTeamSeed] = useState('');
  const [addingTeam, setAddingTeam] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const pendingRegCount = registrations.filter((r) => r.status === 'pending').length;

  const [honorNotice, setHonorNotice] = useState('');
  const [ghostSheetOpen, setGhostSheetOpen] = useState(false);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [pasteDrawerOpen, setPasteDrawerOpen] = useState(false);
  const [claimLinksSheetOpen, setClaimLinksSheetOpen] = useState(false);
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [utilitiesOpen, setUtilitiesOpen] = useState(false);
  const [btcSettingsOpen, setBtcSettingsOpen] = useState(false);
  const [btcSettingsSection, setBtcSettingsSection] = useState<'all' | 'logo'>('all');
  const [logoUrl, setLogoUrl] = useState<string | null>(tournament.logoUrl);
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
  const [copiedLink, setCopiedLink] = useState(false);

  const [confirmRemoveTeamId, setConfirmRemoveTeamId] = useState<string | null>(null);
  const [removingTeamId, setRemovingTeamId] = useState<string | null>(null);
  const [removedTeamIds, setRemovedTeamIds] = useState<Set<string>>(() => new Set());
  const [teamActionError, setTeamActionError] = useState('');

  const selectedCat = categories.find((c) => c.id === selectedCatId) ?? null;
  const visibleCategoryTeams = teams.filter(
    (t) => t.category_id === selectedCatId && !removedTeamIds.has(t.id),
  );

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
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}/register/${tournament.slug}`
        : `/register/${tournament.slug}`;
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
        const res = data as { trophies_count?: number } | null;
        setHonorNotice(
          `Đã chốt giải & đồng bộ ${res?.trophies_count ?? 0} cúp/huy chương vào Tủ Cúp CLB.`,
        );
      }
    } else {
      await supabase
        .from('tournaments')
        .update({
          status: newStatus as 'draft' | 'registration' | 'in_progress' | 'completed' | 'cancelled',
        })
        .eq('id', tournament.id);
    }
    setUpdatingStatus(false);
    router.refresh();
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCatId || !teamName.trim()) return;
    setTeamLimitError('');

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

  const primaryCtaConfig =
    tournament.status === 'in_progress'
      ? {
          label: 'Bảng Sân Live',
          icon: Tv,
          onClick: () => setTab('operator'),
        }
      : tournament.status === 'registration' || tournament.status === 'draft'
        ? {
            label: copiedLink ? 'Đã chép Link ĐK' : 'Mời & Link ĐK',
            icon: Link2,
            onClick: () => void handleCopyRegisterLink(),
          }
        : {
            label: 'Vào Bốc thăm',
            icon: Shuffle,
            onClick: () => setTab('draw'),
          };
  const PrimaryCtaIcon = primaryCtaConfig.icon;

  const commandGridTabs: Array<{
    id: DashboardTab;
    label: string;
    icon: typeof Users;
    badge?: string;
    badgeAlert?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Đội & ND',
      icon: Users,
      badge:
        effectiveEntitlement.plan === 'free'
          ? `${teams.length}/${effectiveEntitlement.maxTeamsPerTournament}`
          : `${teams.length}`,
    },
    {
      id: 'registrations',
      label: 'Duyệt ĐK',
      icon: ClipboardCheck,
      badge: pendingRegCount > 0 ? String(pendingRegCount) : undefined,
      badgeAlert: pendingRegCount > 0,
    },
    { id: 'draw', label: 'Bốc thăm', icon: Shuffle },
    { id: 'schedule', label: 'Lịch & Sân', icon: CalendarClock },
    {
      id: 'operator',
      label: 'Tỷ số',
      icon: Zap,
      badge: matches.length > 0 ? String(matches.length) : undefined,
    },
    { id: 'standings', label: 'Xếp hạng', icon: Trophy },
  ];

  const secondaryTabs: Array<{
    id: DashboardTab;
    label: string;
    icon: typeof Wallet;
  }> = [
    ...(isAdmin ? [{ id: 'finance' as const, label: 'Tài chính & Gala', icon: Wallet }] : []),
    { id: 'sponsors' as const, label: 'Tài trợ & PNG', icon: Award },
    ...(isAdmin ? [{ id: 'referee' as const, label: 'Trọng tài', icon: KeyRound }] : []),
  ];

  return (
    <div className="space-y-4">
      {/* 1. Compact 1-Row Top Header */}
      <div className="flex items-center justify-between gap-2">
        <Link
          href={tournament.clubId ? `/clubs/${tournament.clubId}` : '/tournaments'}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 min-w-0"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {tournament.clubId ? `Quay lại ${tournament.clubName}` : 'Quay lại Giải đấu'}
          </span>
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
              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-[#0F3D2E]" />
              <span>Thiết lập BTC</span>
            </button>
          )}
          <Link
            href={`/live/${tournament.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F3D2E] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Live</span>
          </Link>
          <button
            type="button"
            onClick={() => setUtilitiesOpen(true)}
            aria-label="Tiện ích giải đấu"
            data-testid="tournament-utilities-btn"
            className="min-w-[38px] min-h-[38px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 2. Tournament Title + Logo + Meta + 1 Row of 2 Primary Controls */}
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="relative shrink-0">
            <div className="w-12 h-12 rounded-2xl border border-slate-200 bg-white overflow-hidden flex items-center justify-center shadow-xs">
              {(logoUrl ?? tournament.clubLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoUrl ?? tournament.clubLogoUrl ?? ''}
                  alt={tournament.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Trophy className="w-6 h-6 text-[#C9A227]" />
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

          <div className="space-y-1 min-w-0 flex-1">
            <h1 className="text-[20px] font-extrabold text-[#0F172A] leading-tight">
              {tournament.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {formatDateVN(startDateState)}
                {tournament.endDate && tournament.endDate !== startDateState
                  ? ` → ${formatDateVN(tournament.endDate)}`
                  : ''}
                {startTimeState ? ` • ⏰ ${startTimeState}` : ''}
              </span>
              {venueNameState ? (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#C9A227]" />
                  {venueAddressState && /^https?:\/\//i.test(venueAddressState) ? (
                    <a
                      href={venueAddressState}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-dotted hover:text-[#0F3D2E]"
                    >
                      {venueNameState}
                    </a>
                  ) : (
                    <span>{venueNameState}</span>
                  )}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Grid3X3 className="w-3.5 h-3.5 text-slate-400" />
                {courts.length} sân
              </span>
              {isAdmin && (!startTimeState || !venueNameState) && (
                <button
                  type="button"
                  onClick={() => {
                    setBtcSettingsSection('all');
                    setBtcSettingsOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E] hover:bg-amber-200/70 transition-colors"
                >
                  + Thêm giờ &amp; sân thi đấu
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {isAdmin ? (
            <select
              value={tournament.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              disabled={updatingStatus}
              aria-label="Trạng thái giải đấu"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
            >
              {STATUS_SELECT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <div className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 flex items-center text-sm font-semibold text-slate-700">
              {STATUS_SELECT_OPTIONS.find((o) => o.value === tournament.status)?.label ??
                tournament.status}
            </div>
          )}

          <Button
            type="button"
            onClick={primaryCtaConfig.onClick}
            className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm flex items-center justify-center gap-1.5"
          >
            <PrimaryCtaIcon className="w-4 h-4 shrink-0" />
            <span className="truncate">{primaryCtaConfig.label}</span>
          </Button>
        </div>

        {honorNotice && (
          <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {honorNotice}
          </div>
        )}

        {isAdmin && <TournamentPlayerClaimsPanel tournamentId={tournament.id} />}
      </div>

      {/* 3. 2x3 Command Grid (100% tabs visible on 390x844) + Secondary Tabs */}
      <div className="space-y-2">
        <div
          data-testid="tournament-command-grid"
          className="grid grid-cols-3 gap-2"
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
                  'relative min-h-[52px] rounded-xl px-2 py-1.5 flex flex-col items-center justify-center gap-1 border text-xs font-semibold transition-all',
                  isActive
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                    : 'bg-white text-[#0F172A] border-slate-200/90 hover:bg-slate-50',
                )}
              >
                <div className="flex items-center gap-1">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.badge && (
                    <span
                      className={cn(
                        'text-[10px] font-bold px-1.5 py-0.2 rounded-full tabular-nums',
                        item.badgeAlert
                          ? 'bg-[#C81E3A] text-white'
                          : isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="leading-none truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </div>

        {secondaryTabs.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {secondaryTabs.map((item) => {
              const isActive = tab === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors shrink-0',
                    isActive
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                  )}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Tab 1: Overview & Teams */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {/* 1-Line Compact Summary Bar */}
          <div
            data-testid="tournament-summary-bar"
            className="bg-white border border-slate-200/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-[13px]"
          >
            <span className="tabular-nums font-medium text-slate-700 truncate">
              {categories.length} nội dung • {teams.length}
              {effectiveEntitlement.plan === 'free'
                ? `/${effectiveEntitlement.maxTeamsPerTournament}`
                : ''}{' '}
              đội • {matches.length} trận
            </span>
            <button
              type="button"
              onClick={() => void handleCopyRegisterLink()}
              data-testid="copy-register-link-btn"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D2E] hover:underline shrink-0"
            >
              {copiedLink ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedLink ? 'Đã chép' : 'Copy link ĐK'}</span>
            </button>
          </div>

          {teamLimitError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {teamLimitError}
            </p>
          )}

          {/* Category Pill Switcher ONLY when >= 2 categories */}
          {categories.length >= 2 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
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
          <Card className="border-slate-200/90 shadow-xs">
            <CardHeader className="pb-3 flex flex-row items-start justify-between gap-2">
              <div className="min-w-0">
                <CardTitle className="text-base font-bold text-[#0F172A] flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                  <span>Đội / VĐV tham gia ({visibleCategoryTeams.length})</span>
                </CardTitle>
                {selectedCat && (
                  <CardDescription className="mt-0.5 text-xs text-slate-500">
                    {selectedCat.name} • {CATEGORY_TYPE_LABELS[selectedCat.type] ?? selectedCat.type} •{' '}
                    {FORMAT_LABELS[selectedCat.format] ?? selectedCat.format}
                  </CardDescription>
                )}
              </div>
              {(genderCounts.male > 0 || genderCounts.female > 0) && (
                <span
                  data-testid="category-gender-balance"
                  className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 shrink-0 tabular-nums"
                >
                  {genderCounts.male} Nam • {genderCounts.female} Nữ
                </span>
              )}
            </CardHeader>

            <CardContent className="space-y-3">
              {/* 1-Row Dual Add Actions */}
              {isAdmin && selectedCatId && (
                <div className="grid grid-cols-2 gap-2">
                  {tournament.clubId ? (
                    <Button
                      type="button"
                      onClick={() => setMemberPickerOpen(true)}
                      data-testid="open-club-member-picker-btn"
                      className="min-h-[46px] w-full rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm flex items-center justify-center gap-1.5"
                    >
                      <Users className="w-4 h-4 shrink-0" />
                      <span>Chọn từ CLB</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => setPasteDrawerOpen((v) => !v)}
                      className="min-h-[46px] w-full rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm"
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      Thêm đội
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPasteDrawerOpen((v) => !v)}
                    data-testid="toggle-paste-manual-btn"
                    className="min-h-[46px] w-full rounded-xl bg-slate-100 hover:bg-slate-200 border-slate-200 text-[#0F172A] font-semibold text-sm flex items-center justify-center gap-1.5"
                  >
                    <ClipboardList className="w-4 h-4 shrink-0" />
                    <span>Dán Zalo / Nhập</span>
                  </Button>
                </div>
              )}

              {isAdmin && selectedCatId && visibleCategoryTeams.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setClaimLinksSheetOpen(true)}
                  data-testid="open-claim-links-sheet-btn"
                  className="min-h-[42px] w-full rounded-xl border-[#C9A227]/60 bg-amber-50/70 hover:bg-amber-100/70 text-[#92400E] font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Gửi link nhận tên riêng cho từng VĐV (Zalo)</span>
                </Button>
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
                        className="h-8 text-xs border-emerald-300 text-[#0F3D2E] bg-white hover:bg-emerald-50"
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
                    existingPlayers={[]}
                  />
                </div>
              )}

              {teamActionError && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {teamActionError}
                </div>
              )}

              {/* 2-Line Team/Pair Cards */}
              {visibleCategoryTeams.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Chưa có đội nào trong nội dung này.
                </p>
              ) : (
                <div className="space-y-2">
                  {visibleCategoryTeams.map((t, idx) => {
                    const members = t.members ?? [];
                    const isConfirming = confirmRemoveTeamId === t.id;
                    const isRemoving = removingTeamId === t.id;

                    // All-member gender pills
                    const memberGenders =
                      members.length > 0
                        ? members.map((m) => m.gender)
                        : t.gender
                          ? [t.gender]
                          : [];

                    return (
                      <div key={t.id} className="space-y-2">
                        <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3 flex items-center gap-3">
                          {/* Left: Index + Overlapping 2-Avatar Stack */}
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold text-slate-400 w-5 tabular-nums">
                              #{idx + 1}
                            </span>

                            {members.length >= 2 ? (
                              <div className="flex items-center -space-x-2">
                                {members.slice(0, 2).map((mb, mIdx) => (
                                  <div
                                    key={`${t.id}-av-${mIdx}`}
                                    className="rounded-full ring-2 ring-white"
                                  >
                                    <AvatarWithFrame
                                      src={mb.avatar_url}
                                      name={mb.name}
                                      size="sm"
                                      className="!w-[30px] !h-[30px]"
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <AvatarWithFrame
                                src={members[0]?.avatar_url ?? null}
                                name={members[0]?.name ?? t.name}
                                size="sm"
                                className="!w-[36px] !h-[36px]"
                              />
                            )}
                          </div>

                          {/* Middle: Individual Tappable Player Names (Line 1) + Gender & Status Pills (Line 2) */}
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[15px] font-bold text-[#0F172A] leading-snug">
                              {(() => {
                                const displayPlayers =
                                  members.length > 0
                                    ? members
                                    : splitDoublesTeamName(t.name).map((nm, idx) => ({
                                        id: `${t.id}-split-${idx}`,
                                        name: nm,
                                        avatar_url: null,
                                        gender: null,
                                        roster_id: null,
                                        player_id: null,
                                        profile_id: null,
                                      }));
                                return displayPlayers.map((mb, pIdx) => (
                                  <span key={`${t.id}-p-${pIdx}`} className="inline-flex items-center">
                                    {pIdx > 0 && <span className="text-slate-400 mr-1">–</span>}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setTappedPlayer({
                                          tournamentId: tournament.id,
                                          teamId: t.id,
                                          teamName: t.name,
                                          name: mb.name,
                                          avatarUrl: mb.avatar_url,
                                          gender: mb.gender,
                                          rosterId: mb.roster_id ?? null,
                                          playerId: mb.player_id ?? null,
                                          profileId: mb.profile_id ?? null,
                                        });
                                      }}
                                      data-testid={`player-profile-btn-${t.id}-${pIdx}`}
                                      className="py-1 px-1.5 -mx-1.5 rounded-md active:bg-emerald-50 hover:text-[#0F3D2E] hover:bg-emerald-50/70 underline decoration-dotted decoration-slate-300 underline-offset-2 text-left transition-colors"
                                    >
                                      {mb.name}
                                    </button>
                                  </span>
                                ));
                              })()}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {memberGenders.length > 0 ? (
                                memberGenders.map((g, gIdx) => (
                                  <span
                                    key={`${t.id}-g-${gIdx}`}
                                    className={cn(
                                      'inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full',
                                      g === 'male'
                                        ? 'bg-sky-100 text-sky-800'
                                        : g === 'female'
                                          ? 'bg-pink-100 text-pink-800'
                                          : 'bg-slate-100 text-slate-600',
                                    )}
                                  >
                                    <span>{g === 'male' ? '🔵 Nam' : g === 'female' ? '🩷 Nữ' : 'Chưa rõ'}</span>
                                  </span>
                                ))
                              ) : (
                                <span className="text-slate-400 font-medium">Chưa rõ giới tính</span>
                              )}

                              {t.is_fixed_pair && (
                                <span className="font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-[#0F3D2E]">
                                  🔒 Cố định
                                </span>
                              )}
                              {t.seed && (
                                <span className="font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                  ⭐ Hạt giống #{t.seed}
                                </span>
                              )}
                              {t.withdrawn && <Badge variant="danger">Bỏ cuộc</Badge>}
                            </div>
                          </div>

                          {/* Right: Remove button */}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmRemoveTeamId(isConfirming ? null : t.id)
                              }
                              disabled={isRemoving}
                              aria-label={`Gỡ ${t.name}`}
                              data-testid={`remove-team-${t.id}`}
                              className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-[#C81E3A] hover:bg-red-50 transition-colors shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {isConfirming && (
                          <div className="ml-6 px-3 py-2 rounded-xl bg-[#C81E3A]/[0.06] border border-[#C81E3A]/20 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-800 truncate">
                              Gỡ <strong>{t.name}</strong> khỏi giải đấu này?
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
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 2: Registrations */}
      {tab === 'registrations' && (
        <RegistrationsPanel
          tournamentId={tournament.id}
          isAdmin={isAdmin}
          categories={categories}
          registrations={registrations}
        />
      )}

      {/* Tab 3: Draw */}
      {tab === 'draw' && (
        <DrawAndStandingsPanel
          tournamentId={tournament.id}
          tournamentStatus={tournament.status}
          isAdmin={isAdmin}
          categories={categories}
          courts={courts}
          teams={teams}
          groups={groups}
          matches={matches}
          registrations={registrations}
          viewMode="draw"
        />
      )}

      {/* Tab 4: Schedule */}
      {tab === 'schedule' && (
        <SchedulerPanel
          tournamentId={tournament.id}
          startDate={tournament.startDate}
          isAdmin={isAdmin}
          categories={categories}
          courts={courts}
          matches={matches}
          teams={teams}
          onGoToDraw={() => setTab('draw')}
        />
      )}

      {/* Tab 5: Quick Score Operator */}
      {tab === 'operator' && (
        <QuickOperatorPanel
          tournamentId={tournament.id}
          isAdmin={isAdmin}
          matches={matches}
          teams={teams}
          hasTeamBattle={hasTeamBattleFormat(null, categories)}
        />
      )}

      {/* Tab 6: Standings */}
      {tab === 'standings' && (
        <DrawAndStandingsPanel
          tournamentId={tournament.id}
          tournamentStatus={tournament.status}
          isAdmin={isAdmin}
          categories={categories}
          courts={courts}
          teams={teams}
          groups={groups}
          matches={matches}
          registrations={registrations}
          viewMode="standings"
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
          tournamentName={tournament.name}
          tournamentSlug={tournament.slug}
          clubName={tournament.clubName}
          isAdmin={isAdmin}
          topTeams={teams.map((t) => t.name)}
        />
      )}

      {/* Tab 9: Referee Tokens */}
      {tab === 'referee' && isAdmin && (
        <RefereeTokensPanel tournamentId={tournament.id} tokens={refereeTokens} />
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
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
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
                      eventName: tournament.name,
                      clubName: tournament.clubName,
                      dateText: tournament.startDate,
                      location: tournament.location,
                      registeredCount: teams.length,
                      maxSlots: effectiveEntitlement.maxTeamsPerTournament,
                      registerUrl:
                        typeof window !== 'undefined'
                          ? `${window.location.origin}/register/${tournament.slug}`
                          : `/register/${tournament.slug}`,
                    })
                  }
                />
              </div>

              {isAdmin && tournament.status === 'completed' && (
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
          tournamentName={tournament.name}
          clubName={tournament.clubName}
          currentLogoUrl={logoUrl}
          clubLogoUrl={tournament.clubLogoUrl}
          currentScoreMode={playerScoreMode}
          currentStartDate={startDateState}
          currentStartTime={startTimeState}
          currentVenueName={venueNameState}
          currentVenueAddress={venueAddressState}
          onClose={() => setBtcSettingsOpen(false)}
          onLogoUpdated={(nextUrl) => setLogoUrl(nextUrl)}
          onScoreModeUpdated={(nextMode) => setPlayerScoreMode(nextMode)}
          onVenueScheduleUpdated={(next) => {
            setStartDateState(next.startDate);
            setStartTimeState(next.startTime);
            setVenueNameState(next.venueName);
            setVenueAddressState(next.venueAddress);
          }}
        />
      )}
      {isAdmin && (
        <TournamentPlayerClaimLinksSheet
          open={claimLinksSheetOpen}
          tournamentId={tournament.id}
          tournamentName={tournament.name}
          onClose={() => setClaimLinksSheetOpen(false)}
        />
      )}

      <TournamentPlayerProfileSheet
        target={tappedPlayer}
        isAdmin={isAdmin}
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
    </div>
  );
}
