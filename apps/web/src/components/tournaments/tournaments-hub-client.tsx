'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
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
import { cn, STATUS_LABELS } from '@/lib/utils';

export interface TournamentHubItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string;
  end_date: string | null;
  location: string;
  court_count: number;
  club_id: string | null;
  club_name: string | null;
  club_slug: string | null;
  organizer_type: string;
  organizer_name: string | null;
  categories_count: number;
  teams_count: number;
  is_manager: boolean;
}

interface TournamentsHubClientProps {
  tournaments: TournamentHubItem[];
  initialClubFilter?: string | null;
}

type FilterKey = 'all' | 'registration' | 'in_progress' | 'mine' | 'completed';

const FILTER_PILLS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'registration', label: 'Đang mở đăng ký' },
  { key: 'in_progress', label: 'Đang thi đấu' },
  { key: 'mine', label: 'Giải của tôi' },
  { key: 'completed', label: 'Đã kết thúc' },
];

export function TournamentsHubClient({
  tournaments,
  initialClubFilter = null,
}: TournamentsHubClientProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [clubFilter, setClubFilter] = useState<string | null>(initialClubFilter);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tournaments.filter((t) => {
      if (clubFilter && t.club_slug !== clubFilter && t.club_id !== clubFilter) {
        return false;
      }
      if (filter === 'registration' && t.status !== 'registration') return false;
      if (filter === 'in_progress' && t.status !== 'in_progress') return false;
      if (filter === 'completed' && t.status !== 'completed') return false;
      if (filter === 'mine' && !t.is_manager) return false;
      if (q) {
        const hay = [
          t.name,
          t.location,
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

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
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
              className="min-h-[46px] rounded-xl border-[#E5E7EB] bg-white pl-10 pr-9 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus-visible:ring-[#0F3D2E]"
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

        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
          {FILTER_PILLS.map((pill) => {
            const active = filter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setFilter(pill.key)}
                className={cn(
                  'shrink-0 rounded-full px-4 py-2 text-xs font-bold transition-colors',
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

      {/* Tournament Cards */}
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
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((t) => {
            const organizerLabel =
              t.organizer_type === 'independent' || !t.club_id
                ? t.organizer_name?.trim() || 'Giải độc lập'
                : t.club_name || 'CLB';

            return (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm transition-all hover:border-[#0F3D2E]/40 hover:shadow-md"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                          t.organizer_type === 'independent' || !t.club_id
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#ECFDF5] text-[#0F3D2E]',
                        )}
                      >
                        {t.organizer_type === 'independent' || !t.club_id
                          ? `🏆 ${organizerLabel}`
                          : `🏟️ ${organizerLabel}`}
                      </span>
                      <h2 className="mt-2 truncate text-lg font-extrabold text-[#0F172A]">
                        {t.name}
                      </h2>
                    </div>
                    <Badge variant={statusVariant(t.status)} className="shrink-0">
                      {STATUS_LABELS[t.status] ?? t.status}
                    </Badge>
                  </div>

                  <div className="mt-3 space-y-1.5 text-sm text-[#64748B]">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
                      <span>
                        {t.start_date}
                        {t.end_date && t.end_date !== t.start_date ? ` → ${t.end_date}` : ''}
                      </span>
                      <span className="text-slate-300">•</span>
                      <span>{t.court_count} sân</span>
                    </div>
                    {t.location && (
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 shrink-0 text-[#C9A227]" />
                        <span className="truncate">{t.location}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-4 pt-1 text-xs font-semibold text-[#475569]">
                      <span className="inline-flex items-center gap-1">
                        <Layers className="h-3.5 w-3.5 text-[#0F3D2E]" />
                        {t.categories_count} nội dung
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-[#0F3D2E]" />
                        {t.teams_count} đội/cặp
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#F1F5F9] pt-4">
                  {t.is_manager && (
                    <Link href={`/tournaments/${t.id}`} className="flex-1 sm:flex-initial">
                      <Button className="min-h-[42px] w-full rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]">
                        Điều hành giải
                        <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  )}

                  {t.status === 'registration' && (
                    <Link href={`/register/${t.slug}`} className="flex-1 sm:flex-initial">
                      <Button className="min-h-[42px] w-full rounded-xl bg-[#C9A227] px-4 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37]">
                        Đăng ký ngay
                      </Button>
                    </Link>
                  )}

                  <Link href={`/live/${t.slug}`} className="flex-1 sm:flex-initial">
                    <Button
                      variant="outline"
                      className="min-h-[42px] w-full rounded-xl border-[#E5E7EB] px-4 text-xs font-bold text-[#0F172A] hover:bg-slate-50"
                    >
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5 text-[#0F3D2E]" />
                      {t.status === 'registration' ? 'Xem Live' : 'Xem lịch & BXH'}
                    </Button>
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
