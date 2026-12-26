'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  MapPin,
  Plus,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { TransferTournamentTarget } from '@/components/admin/transfer-tournament-to-club-modal';
import type { TournamentCleanupTarget } from '@/components/admin/super-admin-delete-tournament-modal';

const TransferTournamentToClubModal = dynamic(
  () =>
    import('@/components/admin/transfer-tournament-to-club-modal').then(
      (m) => m.TransferTournamentToClubModal,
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
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import {
  HUB_AVATAR_CLASS,
  HUB_CARD_CLASS,
  HUB_STATUS_PILL_BASE,
  HUB_STATUS_PILL_TONES,
  HubHeroCard,
  HubPageFrame,
  HubSearchAndFilterBar,
} from '@/components/layout/hub-template';
import { cn, formatDateVN, STATUS_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  formatCategoryDisplayLabel,
  type TournamentCardCategoryItem,
} from '@/lib/tournament-card-summary';
import { computeExpiredGraceCountdown } from '@/lib/tournaments/admin-tournament-cleanup';

export interface TournamentHubItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string;
  end_date: string | null;
  start_time?: string | null;
  location: string;
  venue_name?: string | null;
  venue_address?: string | null;
  court_count: number;
  club_id: string | null;
  club_name: string | null;
  club_slug: string | null;
  logo_url?: string | null;
  club_logo_url?: string | null;
  organizer_type: string;
  organizer_name: string | null;
  categories?: TournamentCardCategoryItem[];
  categories_count: number;
  teams_count: number;
  players_count?: number;
  is_manager: boolean;
  auto_cleanup_exempt?: boolean;
  has_started_matches?: boolean;
}

interface TournamentsHubClientProps {
  tournaments: TournamentHubItem[];
  initialClubFilter?: string | null;
  initialQuery?: string;
  isPlatformAdmin?: boolean;
  superAdminMode?: boolean;
}

type FilterKey = 'all' | 'registration' | 'in_progress' | 'mine' | 'completed';

const FILTER_PILLS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'registration', label: 'Mở đăng ký' },
  { key: 'in_progress', label: 'Đang đấu' },
  { key: 'mine', label: 'Của tôi' },
  { key: 'completed', label: 'Đã kết thúc' },
];

const PRIORITY_RANK: Record<string, number> = {
  in_progress: 1,
  registration: 2,
  registration_open: 2,
  scheduled: 3,
  draw_completed: 4,
  draw_pending: 5,
  registration_closed: 6,
  draft: 7,
};

function isCompletedStatus(status: string): boolean {
  return status === 'completed' || status === 'archived';
}

function isRegistrationStatus(status: string): boolean {
  return status === 'registration' || status === 'registration_open';
}

function safeDateMs(value?: string | null): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function getTournamentStatusTone(status: string): string {
  if (isRegistrationStatus(status) || status === 'in_progress') {
    return HUB_STATUS_PILL_TONES.emerald;
  }
  if (
    status === 'registration_closed' ||
    status === 'draw_pending' ||
    status === 'draw_completed' ||
    status === 'scheduled'
  ) {
    return HUB_STATUS_PILL_TONES.amber;
  }
  return HUB_STATUS_PILL_TONES.slate;
}

export function TournamentsHubClient({
  tournaments,
  initialClubFilter = null,
  initialQuery = '',
  isPlatformAdmin = false,
  superAdminMode = false,
}: TournamentsHubClientProps) {
  const router = useRouter();
  const [search, setSearch] = useState(initialQuery);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [clubFilter, setClubFilter] = useState<string | null>(initialClubFilter);
  const [isCompletedExpanded, setIsCompletedExpanded] = useState(false);
  const [failedLogoUrls, setFailedLogoUrls] = useState<string[]>([]);
  const [transferTarget, setTransferTarget] = useState<TransferTournamentTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TournamentCleanupTarget | null>(null);
  const [hiddenTournamentIds, setHiddenTournamentIds] = useState<string[]>([]);
  const [transferToast, setTransferToast] = useState<{
    message: string;
    clubHref?: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (tournaments ?? []).filter((t) => {
      if (hiddenTournamentIds.includes(t.id)) return false;
      if (t.status === 'draft' && !t.is_manager) return false;
      if (clubFilter && t.club_slug !== clubFilter && t.club_id !== clubFilter) {
        return false;
      }
      if (filter === 'registration' && !isRegistrationStatus(t.status)) return false;
      if (filter === 'in_progress' && t.status !== 'in_progress') return false;
      if (filter === 'completed' && !isCompletedStatus(t.status)) return false;
      if (filter === 'mine' && !t.is_manager) return false;
      if (q) {
        const hay = [
          t.name ?? '',
          t.location ?? '',
          t.venue_name ?? '',
          t.club_name ?? '',
          t.organizer_name ?? '',
          formatCategoryDisplayLabel(Array.isArray(t.categories) ? t.categories : []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tournaments, filter, search, clubFilter, hiddenTournamentIds]);

  const { priorityTournaments, completedTournaments } = useMemo(() => {
    const active: TournamentHubItem[] = [];
    const done: TournamentHubItem[] = [];

    for (const t of filtered) {
      if (isCompletedStatus(t.status)) {
        done.push(t);
      } else if (t.status !== 'cancelled') {
        active.push(t);
      }
    }

    active.sort((a, b) => {
      const ra = PRIORITY_RANK[a.status] ?? 99;
      const rb = PRIORITY_RANK[b.status] ?? 99;
      if (ra !== rb) return ra - rb;
      return safeDateMs(a.start_date) - safeDateMs(b.start_date);
    });

    done.sort((a, b) => safeDateMs(b.start_date) - safeDateMs(a.start_date));

    return { priorityTournaments: active, completedTournaments: done };
  }, [filtered]);

  const isSearching = search.trim().length > 0;
  const effectiveCompletedExpanded =
    (isSearching && completedTournaments.length > 0) || isCompletedExpanded;

  const renderTournamentCard = (t: TournamentHubItem) => {
    const organizerLabel =
      t.organizer_type === 'independent' || !t.club_id
        ? t.organizer_name?.trim() || 'Giải độc lập'
        : t.club_name || 'CLB';

    const isReg = isRegistrationStatus(t.status);
    const isLive =
      t.status === 'in_progress' ||
      t.status === 'scheduled' ||
      t.status === 'draw_completed';
    const isDone = isCompletedStatus(t.status);

    const resolvedLogo =
      [resolveMediaUrl(t.logo_url), resolveMediaUrl(t.club_logo_url)]
        .filter((u): u is string => Boolean(u))
        .find((u) => !failedLogoUrls.includes(u)) ?? null;
    const safeCategories = Array.isArray(t.categories) ? t.categories : [];

    return (
      <div key={t.id} className={HUB_CARD_CLASS}>
        <div className="flex items-start gap-3.5">
          {/* Left: Uniform 56x56 (w-14 h-14 rounded-2xl) Tournament Logo */}
          <div className={cn(HUB_AVATAR_CLASS, 'bg-white')}>
            {resolvedLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolvedLogo}
                alt={t.name || 'Giải đấu'}
                onError={() =>
                  setFailedLogoUrls((prev) =>
                    prev.includes(resolvedLogo) ? prev : [...prev, resolvedLogo],
                  )
                }
                className="h-full w-full object-cover"
              />
            ) : (
              <Trophy className="h-7 w-7 text-[#C9A227]" />
            )}
          </div>

          {/* Right: Organizer + Unified Status Pill, Title, Metadata */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold truncate max-w-full',
                  t.organizer_type === 'independent' || !t.club_id
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-emerald-50 text-emerald-700',
                )}
              >
                <span className="truncate">
                  {t.organizer_type === 'independent' || !t.club_id
                    ? `🏆 ${organizerLabel}`
                    : `🏟️ ${organizerLabel}`}
                </span>
              </span>
              <span className={cn(HUB_STATUS_PILL_BASE, getTournamentStatusTone(t.status))}>
                {STATUS_LABELS[t.status] ?? t.status}
              </span>
            </div>

            <h2 className="mt-1.5 text-[17px] font-bold leading-snug text-[#0F172A] line-clamp-2">
              {t.name}
            </h2>

            {(t.is_manager || isPlatformAdmin) && (() => {
              const expiredDaysLeft = computeExpiredGraceCountdown({
                startDate: t.start_date,
                endDate: t.end_date,
                status: t.status,
                autoCleanupExempt: t.auto_cleanup_exempt,
                hasStartedMatches: t.has_started_matches,
              });
              if (expiredDaysLeft === null) return null;
              return (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-2.5 py-1.5 text-[11px] font-bold text-amber-900">
                  <span>
                    {expiredDaysLeft === 0
                      ? '⏰ Quá hạn • Sắp tự lưu trữ'
                      : `⏰ Quá hạn • Tự lưu trữ sau ${expiredDaysLeft} ngày`}
                  </span>
                  <Link
                    href={`/tournaments/${t.id}`}
                    className="font-extrabold text-[#0F3D2E] hover:underline whitespace-nowrap"
                  >
                    Đổi ngày / Hoàn thành →
                  </Link>
                </div>
              );
            })()}

            <div className="mt-1.5 space-y-1 text-[13px] text-slate-600 tabular-nums">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                  <span>
                    {formatDateVN(t.start_date)}
                    {t.end_date && t.end_date !== t.start_date
                      ? ` → ${formatDateVN(t.end_date)}`
                      : ''}
                  </span>
                </span>
                <span className="text-slate-300">•</span>
                {t.start_time ? (
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <span>⏰ {t.start_time}</span>
                  </span>
                ) : (
                  <span className="text-slate-400">⏰ Chưa chốt giờ</span>
                )}
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1 min-w-0">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C9A227]" />
                  {t.venue_name || t.location ? (
                    <span className="truncate max-w-[140px] sm:max-w-[200px]">
                      {t.venue_name || t.location}
                    </span>
                  ) : (
                    <span className="text-slate-400">Chưa có sân</span>
                  )}
                </span>
                <span className="text-slate-300">•</span>
                <span>{t.court_count} sân</span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1 min-w-0 max-w-full font-semibold text-[#0F3D2E]">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                  <span className="truncate">
                    {safeCategories.length > 0
                      ? formatCategoryDisplayLabel(safeCategories)
                      : `${t.categories_count ?? 0} nội dung`}
                  </span>
                </span>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-slate-700">
                  <Users className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                  <span>
                    {t.teams_count} đội/cặp • {t.players_count ?? t.teams_count} VĐV
                  </span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Unified Bottom Action Row (44px rounded-xl) */}
        <div
          className={cn(
            'mt-3.5 pt-3 border-t border-slate-100 grid gap-2.5',
            t.is_manager ? 'grid-cols-2' : 'grid-cols-1',
          )}
        >
          {isReg && (
            <Link
              href={`/register/${t.slug}`}
              className="inline-flex h-[44px] w-full items-center justify-center rounded-xl bg-[#C9A227] px-3 text-[14px] font-semibold text-[#0F172A] transition-colors hover:bg-[#D4AF37]"
            >
              Đăng ký ngay
            </Link>
          )}

          {(isLive || (!isReg && !isDone)) && (
            <Link
              href={`/live/${t.slug}`}
              className="inline-flex h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-[14px] font-semibold text-[#0F172A] transition-colors hover:bg-[#D4AF37]"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span>Xem Live</span>
            </Link>
          )}

          {isDone && (
            <Link
              href={`/live/${t.slug}?tab=standings`}
              className="inline-flex h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[14px] font-semibold text-[#0F172A] transition-colors hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
              <span>Xem lịch &amp; BXH</span>
            </Link>
          )}

          {t.is_manager && (
            <Link
              href={`/tournaments/${t.id}`}
              className="inline-flex h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
            >
              <span>Điều hành giải</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </Link>
          )}
        </div>

        {(isPlatformAdmin && (!t.club_id || superAdminMode)) && (
          <div className="mt-2 pt-2 border-t border-dashed border-slate-100 flex items-center justify-end gap-2">
            {!t.club_id && (
              <button
                type="button"
                data-testid={`hub-transfer-tournament-btn-${t.id}`}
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
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D1FAE5] transition"
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span>🛡️ Chuyển vào CLB</span>
              </button>
            )}
            {superAdminMode && (
              <button
                type="button"
                data-testid={`hub-super-admin-delete-tournament-${t.id}`}
                aria-label={`Xóa hoặc lưu trữ giải ${t.name}`}
                title="🗑️ Xóa giải rác / Lưu trữ (Super Admin)"
                onClick={() =>
                  setDeleteTarget({
                    id: t.id,
                    name: t.name,
                    slug: t.slug,
                    clubName: t.club_name,
                  })
                }
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-xs font-extrabold text-[#C81E3A] hover:bg-rose-100 transition shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <HubPageFrame>
      {transferToast && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#C9A227]/40 bg-[#0F3D2E] px-4 py-3 text-xs sm:text-sm font-semibold text-white shadow-md">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#C9A227] shrink-0" />
            <span>{transferToast.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {transferToast.clubHref && (
              <Link
                href={transferToast.clubHref}
                className="rounded-xl bg-[#C9A227] px-3 py-1.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37]"
              >
                Mở CLB →
              </Link>
            )}
            <button
              type="button"
              onClick={() => setTransferToast(null)}
              aria-label="Đóng thông báo"
              className="p-1 text-white/80 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
      {/* Unified Hub Hero Card */}
      <HubHeroCard
        badge="PICKGO • TOURNAMENT OS"
        title="Trung tâm Giải đấu"
        description="Tạo và điều hành giải đấu độc lập hoặc dưới tên CLB: bốc thăm, chia bảng, trọng tài QR & BXH trực tiếp."
        actions={
          <div className="mt-4 sm:mt-0 flex flex-wrap items-center gap-2">
            <Link
              href="/explore"
              data-testid="tournaments-hub-explore-link"
              className="inline-flex h-[46px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-2xl border border-[#C9A227]/45 bg-white/10 px-4 text-[13px] font-bold text-[#FDE68A] whitespace-nowrap backdrop-blur-xs transition-colors hover:bg-white/20"
            >
              <span>🔥 Đánh ở đâu?</span>
            </Link>
            <Link
              href="/rankings"
              data-testid="tournaments-hub-rankings-link"
              className="inline-flex h-[46px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-2xl border border-white/25 bg-white/10 px-4 text-[13px] font-bold text-white whitespace-nowrap backdrop-blur-xs transition-colors hover:bg-white/20"
            >
              <span>🏆 BXH VN &amp; TG</span>
            </Link>
            <Link
              href="/tournaments/new"
              className="inline-flex h-[46px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-2xl bg-[#C9A227] px-5 text-[13.5px] font-bold text-[#0F172A] whitespace-nowrap shadow-xs transition-colors hover:bg-[#D4AF37]"
            >
              <Plus className="h-4 w-4 shrink-0 stroke-[2.5]" />
              <span>Tạo giải đấu mới</span>
            </Link>
          </div>
        }
      />

      {/* Unified Search + 5 Horizontal Filter Pills */}
      <HubSearchAndFilterBar<FilterKey>
        search={search}
        onSearchChange={setSearch}
        placeholder="Tìm tên giải, địa điểm, đơn vị tổ chức..."
        pills={FILTER_PILLS}
        activeFilter={filter}
        onFilterChange={setFilter}
        extraChip={
          clubFilter ? (
            <button
              type="button"
              onClick={() => setClubFilter(null)}
              className="inline-flex items-center gap-1.5 self-start rounded-full border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-[#D1FAE5]"
            >
              <span>Đang lọc theo CLB: {clubFilter}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          ) : undefined
        }
      />

      {/* Tournament List */}
      <div className="mt-0 md:mt-3.5 px-0">
        {filtered.length === 0 ? (
          <div className="w-full rounded-none border-x-0 border-y border-slate-200/80 bg-white px-4 py-8 text-center md:rounded-2xl md:border md:p-8 md:shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#92400E]">
              <Trophy className="h-6 w-6" />
            </div>
            <p className="text-base font-bold text-[#0F172A]">
              🎄 Chưa có giải đấu mùa lễ hội nào phù hợp
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Khởi tranh giải Giáng sinh hoặc tất niên chỉ trong 1 phút — kết nối đồng đội cháy hết mình trên sân!
            </p>
            <Link
              href="/tournaments/new"
              className="mt-4 inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
            >
              <Plus className="h-4 w-4" />
              <span>Tạo giải đấu mới</span>
            </Link>
          </div>
        ) : filter === 'completed' ? (
          <div className="grid grid-cols-1 gap-0 divide-y-[8px] divide-slate-100 md:divide-y-0 md:gap-3.5 md:grid-cols-2">
            {completedTournaments.map(renderTournamentCard)}
          </div>
        ) : (
          <div className="space-y-2 md:space-y-3.5">
            {priorityTournaments.length > 0 ? (
              <div
                className={cn(
                  'grid grid-cols-1 gap-0 divide-y-[8px] divide-slate-100 md:divide-y-0 md:gap-3.5',
                  priorityTournaments.length > 1 && 'md:grid-cols-2',
                )}
              >
                {priorityTournaments.map(renderTournamentCard)}
              </div>
            ) : (
              <div className="w-full rounded-none border-x-0 border-b border-slate-200/80 bg-white p-6 text-center md:rounded-2xl md:border md:shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
                <p className="text-sm font-bold text-[#0F172A]">
                  🎄 Hiện chưa có giải mùa Giáng sinh nào đang mở đăng ký
                </p>
                <Link
                  href="/tournaments/new"
                  className="mt-3 inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Tạo giải đấu mới</span>
                </Link>
              </div>
            )}

            {completedTournaments.length > 0 && (
              <div className="space-y-0 md:space-y-3">
                <button
                  type="button"
                  onClick={() => setIsCompletedExpanded((v) => !v)}
                  aria-expanded={effectiveCompletedExpanded}
                  className="w-full min-h-[56px] px-3.5 py-3 flex items-center justify-between gap-2 bg-white border-x-0 border-y border-slate-200/80 rounded-none md:rounded-2xl md:border md:px-4 cursor-pointer hover:bg-slate-50/70 transition text-left md:shadow-[0_2px_8px_rgba(15,23,42,0.04)]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#C9A227]">
                      <Trophy className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[15px] font-bold text-[#0F172A] truncate">
                        Giải đấu đã hoàn thành ({completedTournaments.length})
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        Chạm để xem lịch sử &amp; BXH các giải cũ
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-1 text-xs font-bold text-[#0F3D2E]">
                    <span>{effectiveCompletedExpanded ? 'Thu gọn' : 'Xem'}</span>
                    {effectiveCompletedExpanded ? (
                      <ChevronUp className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    )}
                  </span>
                </button>

                {effectiveCompletedExpanded && (
                  <div className="grid grid-cols-1 gap-0 divide-y-[8px] divide-slate-100 md:divide-y-0 md:gap-3.5 md:grid-cols-2">
                    {completedTournaments.map(renderTournamentCard)}
                  </div>
                )}
              </div>
            )}

            {priorityTournaments.length + completedTournaments.length < 3 && (
              <div className="px-3 md:px-0 pt-2">
                <SparseStateActionCard
                  title="Hành động nhanh"
                  actions={[
                    {
                      label: 'Tạo giải đấu mới',
                      description: 'Tổ chức Round Robin, Random Partner hoặc Blacklist Top 3',
                      href: '/tournaments/new',
                      icon: <Plus className="w-4 h-4" />,
                      accent: 'primary',
                    },
                    {
                      label: 'Xem Tường nhà & CLB',
                      description: 'Kết nối đồng đội và rủ kèo sân tập',
                      href: '/feed',
                      icon: <Users className="w-4 h-4" />,
                    },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {isPlatformAdmin && (
        <>
          <TransferTournamentToClubModal
            open={Boolean(transferTarget)}
            target={transferTarget}
            onClose={() => setTransferTarget(null)}
            onTransferred={(res) => {
              setTransferTarget(null);
              setTransferToast({
                message: `Đã chuyển giải "${res.tournament_name}" vào CLB "${res.new_club_name}" (đồng bộ ${res.synced_players_count} VĐV).`,
                clubHref: `/clubs/${res.new_club_slug || res.new_club_id}`,
              });
              router.refresh();
            }}
          />
          {superAdminMode && (
            <SuperAdminDeleteTournamentModal
              open={Boolean(deleteTarget)}
              target={deleteTarget}
              onClose={() => setDeleteTarget(null)}
              onCompleted={(res) => {
                setDeleteTarget(null);
                setHiddenTournamentIds((prev) =>
                  prev.includes(res.tournament_id) ? prev : [...prev, res.tournament_id],
                );
                setTransferToast({
                  message:
                    res.mode === 'hard_delete'
                      ? `Đã xóa vĩnh viễn giải rác "${res.tournament_name}"${res.cleaned_ghosts_count ? ` (+ dọn ${res.cleaned_ghosts_count} Ghost rác)` : ''}.`
                      : `Đã lưu trữ & ẩn giải "${res.tournament_name}". Có thể khôi phục tại /admin?tab=tournaments.`,
                });
                router.refresh();
              }}
            />
          )}
        </>
      )}
    </HubPageFrame>
  );
}
