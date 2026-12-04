'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import { cn, formatDateVN, STATUS_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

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
  categories_count: number;
  teams_count: number;
  is_manager: boolean;
}

interface TournamentsHubClientProps {
  tournaments: TournamentHubItem[];
  initialClubFilter?: string | null;
  initialQuery?: string;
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

export function TournamentsHubClient({
  tournaments,
  initialClubFilter = null,
  initialQuery = '',
}: TournamentsHubClientProps) {
  const [search, setSearch] = useState(initialQuery);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [clubFilter, setClubFilter] = useState<string | null>(initialClubFilter);
  const [isCompletedExpanded, setIsCompletedExpanded] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tournaments.filter((t) => {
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
          t.name,
          t.location,
          t.venue_name ?? '',
          t.club_name ?? '',
          t.organizer_name ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tournaments, filter, search, clubFilter]);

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
      return new Date(a.start_date).getTime() - new Date(b.start_date).getTime();
    });

    done.sort(
      (a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime(),
    );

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

    return (
      <div
        key={t.id}
        className="flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 shadow-sm transition-all hover:border-[#0F3D2E]/40 hover:shadow-md"
      >
        <div className="flex items-start gap-3.5">
          {/* Left: Prominent Tournament Logo (64x64 mobile, 80x80 desktop) */}
          <div className="w-16 h-16 md:w-20 md:h-20 rounded-2xl border border-slate-200/80 shadow-xs bg-white overflow-hidden flex items-center justify-center shrink-0">
            {(t.logo_url ?? t.club_logo_url) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolveMediaUrl(t.logo_url ?? t.club_logo_url) ?? ''}
                alt={t.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <Trophy className="w-8 h-8 text-[#C9A227]" />
            )}
          </div>

          {/* Right: Organizer + Status, 2-line Title, Compact Metadata */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold truncate max-w-full',
                  t.organizer_type === 'independent' || !t.club_id
                    ? 'bg-[#FEF3C7] text-[#92400E]'
                    : 'bg-[#ECFDF5] text-[#0F3D2E]',
                )}
              >
                <span className="truncate">
                  {t.organizer_type === 'independent' || !t.club_id
                    ? `🏆 ${organizerLabel}`
                    : `🏟️ ${organizerLabel}`}
                </span>
              </span>
              <Badge variant={statusVariant(t.status)} className="shrink-0">
                {STATUS_LABELS[t.status] ?? t.status}
              </Badge>
            </div>

            <h2 className="mt-1.5 text-[17px] font-bold leading-snug text-slate-900 line-clamp-2">
              {t.name}
            </h2>

            <div className="mt-2 space-y-1 text-[13px] text-slate-600 tabular-nums">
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
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1 min-w-0">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C9A227]" />
                  {t.venue_name || t.location ? (
                    <span className="truncate max-w-[160px] sm:max-w-none">
                      {t.venue_name || t.location}
                    </span>
                  ) : (
                    <span className="text-slate-400">Chưa có sân thi đấu</span>
                  )}
                </span>
                <span className="text-slate-300">•</span>
                <span>{t.court_count} sân</span>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                  <span>{t.categories_count} nội dung</span>
                </span>
                <span className="text-slate-300">•</span>
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                  <span>{t.teams_count} đội/cặp</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div
          className={cn(
            'mt-3.5 pt-3.5 border-t border-[#F1F5F9] grid gap-2.5',
            t.is_manager ? 'grid-cols-2' : 'grid-cols-1',
          )}
        >
          {isReg && (
            <Link href={`/register/${t.slug}`} className="w-full">
              <Button className="min-h-[44px] w-full rounded-xl bg-[#C9A227] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37]">
                Đăng ký ngay
              </Button>
            </Link>
          )}

          {(isLive || (!isReg && !isDone)) && (
            <Link href={`/live/${t.slug}`} className="w-full">
              <Button className="min-h-[44px] w-full rounded-xl bg-[#C9A227] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37]">
                <ExternalLink className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                Xem Live
              </Button>
            </Link>
          )}

          {isDone && (
            <Link href={`/live/${t.slug}?tab=standings`} className="w-full">
              <Button
                variant="outline"
                className="min-h-[44px] w-full rounded-xl border-[#E5E7EB] px-3 text-xs font-bold text-[#0F172A] hover:bg-slate-50"
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                Xem lịch &amp; BXH
              </Button>
            </Link>
          )}

          {t.is_manager && (
            <Link href={`/tournaments/${t.id}`} className="w-full">
              <Button className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43]">
                Điều hành giải
                <ArrowRight className="ml-1.5 h-3.5 w-3.5 shrink-0" />
              </Button>
            </Link>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-8">
      {/* Header Nordic Pine */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#124937] to-[#165B43] p-6 text-white shadow-md">
        <svg
          aria-hidden="true"
          viewBox="0 0 160 160"
          className="pointer-events-none absolute -right-4 -bottom-4 h-36 w-36 text-[#C9A227]/15"
          fill="none"
        >
          <rect x="12" y="12" width="136" height="136" rx="14" stroke="currentColor" strokeWidth="2" />
          <line x1="12" y1="80" x2="148" y2="80" stroke="currentColor" strokeWidth="2" />
          <line x1="80" y1="12" x2="80" y2="148" stroke="currentColor" strokeWidth="1.5" />
          <rect x="44" y="54" width="72" height="52" stroke="currentColor" strokeWidth="1.5" />
        </svg>

        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>PickGo • Tournament OS</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Trung tâm Giải đấu
            </h1>
            <p className="text-sm text-emerald-100/85">
              Tạo và điều hành giải đấu độc lập hoặc dưới tên CLB: bốc thăm, chia bảng, trọng tài QR &amp; BXH trực tiếp.
            </p>
          </div>

          <Link href="/tournaments/new" className="shrink-0">
            <Button className="min-h-[48px] w-full rounded-xl bg-[#C9A227] px-5 text-sm font-extrabold text-[#0F3D2E] shadow-sm hover:bg-[#D4AF37] sm:w-auto">
              <Plus className="mr-1.5 h-4 w-4 stroke-[2.5]" />
              Tạo giải đấu mới
            </Button>
          </Link>
        </div>
      </div>

      {/* Search + Status Filter Pills */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên giải, địa điểm, đơn vị tổ chức..."
              className="min-h-[46px] rounded-xl border-[#E5E7EB] bg-white pl-10 pr-9 text-base text-[#0F172A] placeholder:text-[#94A3B8] focus-visible:ring-[#0F3D2E]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#64748B] hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {clubFilter && (
            <button
              type="button"
              onClick={() => setClubFilter(null)}
              className="inline-flex items-center gap-1.5 self-start rounded-full border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-1.5 text-xs font-bold text-[#0F3D2E] hover:bg-[#D1FAE5]"
            >
              <span>Đang lọc theo CLB: {clubFilter}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {FILTER_PILLS.map((pill) => {
            const active = filter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setFilter(pill.key)}
                className={cn(
                  'shrink-0 whitespace-nowrap min-h-[44px] rounded-full px-4 text-xs font-bold transition-colors',
                  active
                    ? 'bg-[#0F3D2E] text-white shadow-sm'
                    : 'border border-[#E5E7EB] bg-white text-[#475569] hover:border-[#0F3D2E]/30 hover:text-[#0F3D2E]',
                )}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tournament List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#92400E]">
            <Trophy className="h-6 w-6" />
          </div>
          <p className="text-base font-bold text-[#0F172A]">
            Chưa có giải đấu nào phù hợp
          </p>
          <p className="mt-1 text-sm text-[#64748B]">
            Bạn có thể tự tạo giải đấu độc lập chỉ trong 1 phút mà không cần thuộc câu lạc bộ nào.
          </p>
          <Link href="/tournaments/new" className="mt-5 inline-block">
            <Button className="min-h-[46px] rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white hover:bg-[#165B43]">
              <Plus className="mr-1.5 h-4 w-4" />
              Tạo giải đấu mới
            </Button>
          </Link>
        </div>
      ) : filter === 'completed' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {completedTournaments.map(renderTournamentCard)}
        </div>
      ) : (
        <div className="space-y-4">
          {priorityTournaments.length > 0 ? (
            <div
              className={cn(
                'grid grid-cols-1 gap-4',
                priorityTournaments.length > 1 && 'md:grid-cols-2',
              )}
            >
              {priorityTournaments.map(renderTournamentCard)}
            </div>
          ) : (
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-bold text-[#0F172A]">
                Hiện chưa có giải nào đang mở đăng ký
              </p>
              <Link href="/tournaments/new" className="mt-3 inline-block">
                <Button className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]">
                  <Plus className="mr-1.5 h-4 w-4" />
                  Tạo giải đấu mới
                </Button>
              </Link>
            </div>
          )}

          {completedTournaments.length > 0 && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setIsCompletedExpanded((v) => !v)}
                aria-expanded={effectiveCompletedExpanded}
                className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl cursor-pointer hover:bg-slate-50/70 transition text-left shadow-xs"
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
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {completedTournaments.map(renderTournamentCard)}
                </div>
              )}
            </div>
          )}

          {priorityTournaments.length + completedTournaments.length < 3 && (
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
          )}
        </div>
      )}
    </div>
  );
}
