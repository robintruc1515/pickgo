'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn, ROLE_LABELS, STATUS_LABELS } from '@/lib/utils';
import { ClubActionCenter, type PendingJoinRequestItem } from './club-action-center';

export interface MyClubItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  role: string;
}

export interface RecruitingClubItem {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  description: string | null;
  location_label: string | null;
  recruiting_note: string | null;
  require_member_approval: boolean;
  member_count: number;
  my_status: string | null;
  my_role: string | null;
}

export interface DashboardTournamentItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string;
  location: string;
  court_count: number;
  club_id: string;
}

interface DashboardClientProps {
  currentUserId: string;
  userName: string;
  myClubs: MyClubItem[];
  recruitingClubs: RecruitingClubItem[];
  tournaments: DashboardTournamentItem[];
  pendingJoinRequests: PendingJoinRequestItem[];
}

export function DashboardClient({
  currentUserId,
  userName,
  myClubs,
  recruitingClubs: initialRecruiting,
  tournaments,
  pendingJoinRequests,
}: DashboardClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [recruitingClubs, setRecruitingClubs] = useState<RecruitingClubItem[]>(initialRecruiting);
  const [search, setSearch] = useState('');
  const [busyClubId, setBusyClubId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const clubMap = useMemo(() => new Map(myClubs.map((c) => [c.id, c.name])), [myClubs]);

  const showToast = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3500);
  };

  const filteredRecruiting = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return recruitingClubs;
    return recruitingClubs.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.location_label ?? '').toLowerCase().includes(q) ||
        (c.recruiting_note ?? '').toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q),
    );
  }, [recruitingClubs, search]);

  const handleJoinClub = async (club: RecruitingClubItem) => {
    setBusyClubId(club.id);
    const { data, error } = await supabase.rpc('request_join_club', {
      p_club_id: club.id,
      p_note: null,
    });
    setBusyClubId(null);

    if (error) {
      const msg = error.message.includes('USER_BLOCKED_FROM_CLUB')
        ? 'Bạn không thể gửi yêu cầu tới CLB này.'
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
      showToast(`Đã gia nhập ${club.name}!`);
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
    <div className="space-y-6">
      {/* Nordic Pine Hero Header */}
      <div className="relative -mx-3 -mt-3 overflow-hidden bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 py-6 text-white shadow-md sm:mx-0 sm:mt-0 sm:rounded-2xl sm:px-6 sm:py-7">
        {/* Subtle Pickleball Court Lines */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute -right-6 -top-6 h-44 w-44 text-white/10"
          viewBox="0 0 160 160"
          fill="none"
        >
          <rect x="12" y="12" width="136" height="136" rx="12" stroke="currentColor" strokeWidth="2" />
          <line x1="12" y1="80" x2="148" y2="80" stroke="currentColor" strokeWidth="2" />
          <line x1="80" y1="12" x2="80" y2="148" stroke="currentColor" strokeWidth="1.5" />
          <rect x="44" y="54" width="72" height="52" stroke="currentColor" strokeWidth="1.5" />
        </svg>

        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>PickGo • Nordic Sporty</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Xin chào, {userName}
            </h1>
            <p className="text-sm text-emerald-100/85">
              Khám phá CLB đang tuyển thành viên, quản lý sân đấu và giải đấu của bạn.
            </p>
          </div>

          <Link href="/clubs/new" className="shrink-0">
            <Button className="min-h-[48px] w-full rounded-xl bg-[#C9A227] px-5 text-sm font-extrabold text-[#0F3D2E] shadow-sm hover:bg-[#D4AF37] sm:w-auto">
              <Plus className="mr-1.5 h-4 w-4 stroke-[2.5]" />
              Tạo câu lạc bộ mới
            </Button>
          </Link>
        </div>
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div
          className={cn(
            'flex items-center gap-2 rounded-xl border p-3.5 text-sm font-semibold shadow-sm',
            toast.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-red-200 bg-red-50 text-[#C81E3A]',
          )}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.text}</span>
        </div>
      )}

      {/* Action Center: Hộp duyệt đơn gia nhập (Owner/Admin) */}
      <ClubActionCenter
        currentUserId={currentUserId}
        initialPendingRequests={pendingJoinRequests}
        onToast={showToast}
      />

      {/* Section 1: CLB đang tuyển thành viên */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#0F172A]">
                CLB đang tuyển thành viên
              </h2>
              <p className="text-xs text-[#64748B]">
                Gửi đơn gia nhập nhanh 1 chạm hoặc vào thẳng CLB mở
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên CLB, khu vực..."
              className="min-h-[48px] rounded-xl border-[#E5E7EB] bg-white pl-10 pr-9 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus-visible:ring-[#0F3D2E]"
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
        </div>

        {filteredRecruiting.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center shadow-sm">
            <p className="text-sm font-semibold text-[#0F172A]">
              {search
                ? 'Không tìm thấy CLB nào khớp với từ khóa của bạn.'
                : 'Hiện chưa có CLB nào đang mở tuyển thành viên.'}
            </p>
            <p className="mt-1 text-xs text-[#64748B]">
              Bạn có thể tự tạo CLB mới để mời bạn bè cùng lên sân.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredRecruiting.map((club) => {
              const isBusy = busyClubId === club.id;
              const isActive = club.my_status === 'active';
              const isPending = club.my_status === 'pending';

              return (
                <div
                  key={club.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm transition-all hover:border-[#0F3D2E]/35 hover:shadow-md"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#ECFDF5] text-base font-extrabold text-[#0F3D2E]">
                          {club.logo_url ? (
                            <img
                              src={club.logo_url}
                              alt={club.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            club.name.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-bold text-[#0F172A]">
                            {club.name}
                          </h3>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                            <span className="inline-flex items-center gap-1">
                              <Users className="h-3.5 w-3.5 text-[#0F3D2E]" />
                              {club.member_count} thành viên
                            </span>
                            {club.location_label && (
                              <span className="inline-flex items-center gap-1 truncate">
                                <MapPin className="h-3.5 w-3.5 text-[#C9A227]" />
                                <span className="truncate">{club.location_label}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold',
                          club.require_member_approval
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#ECFDF5] text-[#0F3D2E]',
                        )}
                      >
                        {club.require_member_approval ? 'Cần duyệt' : 'Vào ngay'}
                      </span>
                    </div>

                    {(club.recruiting_note || club.description) && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-[#475569]">
                        {club.recruiting_note || club.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100">
                    {isActive ? (
                      <Link href={`/clubs/${club.id}`} className="block">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-[48px] w-full rounded-xl border-[#0F3D2E]/30 bg-[#ECFDF5] text-sm font-bold text-[#0F3D2E] hover:bg-[#D1FAE5]"
                        >
                          Vào CLB
                          <ArrowRight className="ml-1.5 h-4 w-4" />
                        </Button>
                      </Link>
                    ) : isPending ? (
                      <div className="flex items-center gap-2">
                        <div className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#C9A227]/40 bg-[#FEF3C7]/60 px-3 text-xs font-bold text-[#92400E]">
                          <Clock className="h-4 w-4 shrink-0" />
                          <span>Đã gửi đơn</span>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleCancelRequest(club)}
                          className="min-h-[48px] shrink-0 rounded-xl border-[#E5E7EB] px-3.5 text-xs font-semibold text-[#64748B] hover:border-[#C81E3A]/40 hover:text-[#C81E3A]"
                        >
                          {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Hủy đơn'}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleJoinClub(club)}
                        className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white shadow-sm hover:bg-[#165B43]"
                      >
                        {isBusy ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <UserPlus className="mr-2 h-4 w-4" />
                        )}
                        {club.require_member_approval ? 'Nộp đơn gia nhập' : 'Gia nhập ngay'}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Câu lạc bộ của bạn */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#0F172A]">
            <Users className="h-5 w-5 text-[#0F3D2E]" />
            Câu lạc bộ của bạn ({myClubs.length})
          </h2>
        </div>

        {myClubs.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#ECFDF5] text-[#0F3D2E]">
              <Users className="h-6 w-6" />
            </div>
            <p className="font-bold text-[#0F172A]">Bạn chưa tham gia câu lạc bộ nào</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Chọn một CLB đang tuyển thành viên ở trên hoặc tạo câu lạc bộ mới.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {myClubs.map((club) => (
              <Link key={club.id} href={`/clubs/${club.id}`} className="block">
                <div className="flex h-full flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm transition-all hover:border-[#0F3D2E]/40 hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#0F3D2E] text-sm font-extrabold text-white">
                        {club.logo_url ? (
                          <img
                            src={club.logo_url}
                            alt={club.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          club.name.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-base font-bold text-[#0F172A]">{club.name}</p>
                        <p className="truncate text-xs text-[#64748B]">/{club.slug}</p>
                      </div>
                    </div>

                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold',
                        club.role === 'owner'
                          ? 'bg-[#FEF3C7] text-[#92400E]'
                          : 'bg-[#ECFDF5] text-[#0F3D2E]',
                      )}
                    >
                      {ROLE_LABELS[club.role] ?? club.role}
                    </span>
                  </div>

                  <div className="mt-4 flex items-center text-sm font-bold text-[#0F3D2E]">
                    <span>Quản lý CLB &amp; Giải đấu</span>
                    <ArrowRight className="ml-1.5 h-4 w-4" />
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Section 3: Giải đấu gần đây */}
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#0F172A]">
          <Trophy className="h-5 w-5 text-[#C9A227]" />
          Giải đấu gần đây ({tournaments.length})
        </h2>

        {tournaments.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center text-sm text-[#64748B] shadow-sm">
            Chưa có giải đấu nào. Chọn một câu lạc bộ ở trên để tạo giải đấu mới.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {tournaments.map((t) => (
              <Link key={t.id} href={`/tournaments/${t.id}`} className="block">
                <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm transition-all hover:border-[#0F3D2E]/40 hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="mb-1 truncate text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
                        {clubMap.get(t.club_id) ?? 'CLB'}
                      </p>
                      <h3 className="truncate text-base font-bold text-[#0F172A]">{t.name}</h3>
                    </div>
                    <Badge variant={statusVariant(t.status)}>
                      {STATUS_LABELS[t.status] ?? t.status}
                    </Badge>
                  </div>
                  <div className="mt-3 space-y-1.5 text-sm text-[#64748B]">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
                      <span>{t.start_date}</span>
                      <span className="text-slate-300">•</span>
                      <span>{t.court_count} sân</span>
                    </div>
                    {t.location && (
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 shrink-0 text-[#C9A227]" />
                        <span className="truncate">{t.location}</span>
                      </div>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
