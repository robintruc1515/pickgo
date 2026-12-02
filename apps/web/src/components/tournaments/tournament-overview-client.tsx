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
  Layers,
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
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatZaloRegistrationPost } from '@tournament-os/engine';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { resolveEntitlements, type EntitlementStatus } from '@/lib/saas/entitlements';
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
import { QuickOperatorPanel } from './hot-swap-and-override';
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
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  CATEGORY_TYPE_LABELS,
  FORMAT_LABELS,
  STATUS_LABELS,
} from '@/lib/utils';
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

interface TournamentData {
  id: string;
  clubId: string | null;
  clubName: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  endDate: string | null;
  location: string;
  courtCount: number;
}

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

  const [tab, setTab] = useState<'overview' | 'registrations' | 'draw' | 'schedule' | 'operator' | 'finance' | 'sponsors' | 'referee'>(
    'overview',
  );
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
  const [manualAddOpen, setManualAddOpen] = useState(false);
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
        setHonorNotice(`Đã chốt giải & đồng bộ ${res?.trophies_count ?? 0} cúp/huy chương vào Tủ Cúp CLB.`);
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

  return (
    <div className="space-y-6">
      <Link
        href={tournament.clubId ? `/clubs/${tournament.clubId}` : '/tournaments'}
        className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900"
      >
        <ArrowLeft className="w-4 h-4" />
        {tournament.clubId ? `Quay lại ${tournament.clubName}` : 'Quay lại Trung tâm Giải đấu'}
      </Link>

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-gray-900">{tournament.name}</h1>
            <Badge variant={statusVariant(tournament.status)}>
              {STATUS_LABELS[tournament.status] ?? tournament.status}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500">
            <span className="flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-gray-400" />
              {tournament.startDate}
              {tournament.endDate ? ` → ${tournament.endDate}` : ''}
            </span>
            {tournament.location && (
              <span className="flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-gray-400" />
                {tournament.location}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <Grid3X3 className="w-4 h-4 text-gray-400" />
              {courts.length} sân
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <select
              value={tournament.status}
              onChange={(e) => handleStatusChange(e.target.value)}
              disabled={updatingStatus}
              className="h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium"
            >
              {Object.entries(STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  Trạng thái: {v}
                </option>
              ))}
            </select>
          )}
          {isAdmin && tournament.status === 'completed' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={updatingStatus}
              onClick={() => handleStatusChange('completed')}
            >
              <Trophy className="w-4 h-4 text-amber-500" />
              Đồng bộ Tủ Cúp
            </Button>
          )}
          {honorNotice && (
            <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
              {honorNotice}
            </span>
          )}
          {isAdmin && tournament.clubId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGhostSheetOpen(true)}
              className="border-emerald-300 text-[#0F3D2E] hover:bg-emerald-50"
            >
              <Plus className="w-4 h-4" />
              Thêm Ghost / Dán Zalo
            </Button>
          )}
          <Link href={`/tournaments/${tournament.id}/print`}>
            <Button variant="outline" size="sm">
              <Printer className="w-4 h-4" />
              In phiếu điểm A4
            </Button>
          </Link>
          <Link href={`/live/${tournament.slug}`} target="_blank">
            <Button variant="outline" size="sm">
              <ExternalLink className="w-4 h-4" />
              Live Portal
            </Button>
          </Link>
          <CopyZaloPostButton
            label="Copy tin Mời ĐK"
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
      </div>

      {/* Navigation Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-gray-200">
        {[
          { id: 'overview', label: 'Đội & Nội dung', icon: Users },
          {
            id: 'registrations',
            label: `Duyệt đăng ký${pendingRegCount > 0 ? ` (${pendingRegCount})` : ''}`,
            icon: ClipboardCheck,
          },
          { id: 'draw', label: 'Bốc thăm & BXH', icon: Shuffle },
          { id: 'schedule', label: 'Lịch thi đấu', icon: CalendarClock },
          { id: 'operator', label: 'Điều hành sân', icon: Zap },
          ...(isAdmin ? [{ id: 'finance', label: 'Tài chính & Gala', icon: Wallet }] : []),
          { id: 'sponsors', label: 'Tài trợ & PNG', icon: Award },
          ...(isAdmin ? [{ id: 'referee', label: 'Trọng tài', icon: KeyRound }] : []),
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as typeof tab)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap transition-colors flex items-center gap-2 ${
              tab === item.id
                ? 'border-green-600 text-green-700'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <item.icon className="w-4 h-4" />
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Overview & Teams */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-gray-500">Nội dung</p>
                <p className="text-2xl font-bold text-gray-900 mt-1">{categories.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-gray-500">Đội / VĐV</p>
                <p className="text-2xl font-bold text-gray-900 mt-1">
                  {teams.length}
                  {effectiveEntitlement.plan === 'free' && (
                    <span className="text-xs font-normal text-gray-500 ml-1">
                      / {effectiveEntitlement.maxTeamsPerTournament} (Free)
                    </span>
                  )}
                </p>
                {teamLimitError && (
                  <p className="text-xs text-red-600 mt-1">{teamLimitError}</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-gray-500">Số trận</p>
                <p className="text-2xl font-bold text-gray-900 mt-1">{matches.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-gray-500">Link đăng ký</p>
                <Link
                  href={`/register/${tournament.slug}`}
                  target="_blank"
                  className="text-sm font-medium text-green-600 hover:underline mt-2 inline-block truncate max-w-full"
                >
                  /register/{tournament.slug}
                </Link>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Layers className="w-4 h-4 text-green-600" />
                  Nội dung thi đấu
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {categories.map((cat) => {
                  const catTeamCount = teams.filter((t) => t.category_id === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => setSelectedCatId(cat.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors ${
                        selectedCatId === cat.id
                          ? 'border-green-500 bg-green-50'
                          : 'border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm text-gray-900">{cat.name}</span>
                        <Badge variant="default">{catTeamCount} đội</Badge>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">
                        {CATEGORY_TYPE_LABELS[cat.type] ?? cat.type} •{' '}
                        {FORMAT_LABELS[cat.format] ?? cat.format}
                      </p>
                    </button>
                  );
                })}
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Users className="w-4 h-4 text-green-600" />
                    Đội / VĐV tham gia ({visibleCategoryTeams.length})
                  </CardTitle>
                  <CardDescription>
                    Thêm nhanh từ thành viên CLB hoặc duyệt ở tab &ldquo;Duyệt đăng ký&rdquo;.
                  </CardDescription>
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
                {isAdmin && selectedCatId && (
                  <div className="space-y-2.5">
                    {tournament.clubId && (
                      <Button
                        type="button"
                        onClick={() => setMemberPickerOpen(true)}
                        data-testid="open-club-member-picker-btn"
                        className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm flex items-center justify-center gap-2"
                      >
                        <Users className="w-4 h-4" />
                        <span>Thêm nhanh thành viên CLB</span>
                      </Button>
                    )}

                    <button
                      type="button"
                      onClick={() => setManualAddOpen((v) => !v)}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
                    >
                      <span>+ Nhập tay tên đội / khách ngoài CLB</span>
                      {manualAddOpen ? (
                        <ChevronUp className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500" />
                      )}
                    </button>

                    {manualAddOpen && (
                      <form onSubmit={handleAddTeam} className="flex flex-col sm:flex-row gap-2 pt-1">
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
                    )}
                  </div>
                )}

                {teamActionError && (
                  <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                    {teamActionError}
                  </div>
                )}

                <div className="divide-y divide-gray-100">
                  {visibleCategoryTeams.length === 0 ? (
                    <p className="py-6 text-center text-sm text-gray-500">
                      Chưa có đội nào trong nội dung này.
                    </p>
                  ) : (
                    visibleCategoryTeams.map((t, idx) => {
                      const primaryAvatar = t.members?.[0]?.avatar_url ?? null;
                      const primaryGender = t.members?.[0]?.gender ?? t.gender ?? null;
                      const isConfirming = confirmRemoveTeamId === t.id;
                      const isRemoving = removingTeamId === t.id;

                      return (
                        <div key={t.id} className="py-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span className="text-xs text-gray-400 w-6 shrink-0 tabular-nums">
                                #{idx + 1}
                              </span>
                              {primaryAvatar && (
                                <AvatarWithFrame
                                  src={primaryAvatar}
                                  name={t.name}
                                  size="xs"
                                />
                              )}
                              <span className="font-medium text-gray-900 truncate">
                                {t.name}
                              </span>
                              {primaryGender === 'male' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 shrink-0">
                                  Nam
                                </span>
                              )}
                              {primaryGender === 'female' && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-pink-100 text-pink-800 shrink-0">
                                  Nữ
                                </span>
                              )}
                              {t.seed && <Badge variant="warning">Seed {t.seed}</Badge>}
                              {t.withdrawn && <Badge variant="danger">Bỏ cuộc</Badge>}
                            </div>

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmRemoveTeamId(isConfirming ? null : t.id)
                                }
                                disabled={isRemoving}
                                aria-label={`Gỡ ${t.name}`}
                                data-testid={`remove-team-${t.id}`}
                                className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-slate-400 hover:text-[#C81E3A] hover:bg-[#C81E3A]/10 transition-colors shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>

                          {isConfirming && (
                            <div className="ml-8 px-3 py-2 rounded-xl bg-[#C81E3A]/[0.06] border border-[#C81E3A]/20 flex items-center justify-between gap-2">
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
                    })
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {isAdmin && selectedCatId && (
            <ZaloPastePanel
              tournamentId={tournament.id}
              clubId={tournament.clubId}
              categoryId={selectedCatId}
              existingPlayers={[]}
            />
          )}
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

      {/* Tab 3: Draw & Standings */}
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

      {/* Tab 5: Quick Operator Mode + Hot-Swap + Override */}
      {tab === 'operator' && (
        <QuickOperatorPanel
          tournamentId={tournament.id}
          matches={matches}
          teams={teams}
          isAdmin={isAdmin}
        />
      )}

      {/* Tab 6: Finance & Gala */}
      {tab === 'finance' && isAdmin && (
        <FinanceGalaPanel
          tournamentId={tournament.id}
          clubId={tournament.clubId}
          isAdmin={isAdmin}
        />
      )}

      {/* Tab 7: Sponsors & 9:16 PNG */}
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

      {/* Tab 8: Referee Tokens */}
      {tab === 'referee' && isAdmin && (
        <RefereeTokensPanel tournamentId={tournament.id} tokens={refereeTokens} />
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
    </div>
  );
}
