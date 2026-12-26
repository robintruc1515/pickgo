'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Award,
  Bug,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CupSoda,
  Images,
  Layers,
  LogOut,
  Menu,
  MessageCircle,
  PenSquare,
  Plus,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { createClient } from '@/lib/supabase/client';
const PwaInstallGuide = dynamic(
  () => import('@/components/pwa/pwa-install-guide').then((m) => m.PwaInstallGuide),
  { ssr: false },
);
import { cn, ROLE_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { PickGoSantaWordmark } from '@/components/festive/christmas-decorations';

export interface TopBarClub {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface FacebookTopBarProps {
  clubs: TopBarClub[];
  activeClubId: string | null;
  userName?: string;
  userAvatar?: string | null;
  pendingClubRequests?: number;
  initialUnreadChat?: number;
  isPlatformAdmin?: boolean;
}

export function FacebookTopBar({
  clubs,
  activeClubId,
  userName = 'Thành viên PickGo',
  userAvatar = null,
  pendingClubRequests = 0,
  initialUnreadChat = 0,
  isPlatformAdmin = false,
}: FacebookTopBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  const [menuOpen, setMenuOpen] = useState(false);
  const [clubOpen, setClubOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadChat, setUnreadChat] = useState(initialUnreadChat);
  const [isStandalonePwa, setIsStandalonePwa] = useState(true);
  const [pwaSignal, setPwaSignal] = useState(0);

  useEffect(() => {
    const env = getClientBrowserEnvironment();
    setIsStandalonePwa(env.isStandalonePwa);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<number>;
      if (typeof custom.detail === 'number') {
        setUnreadChat(custom.detail);
      }
    };
    window.addEventListener('pickgo:unread-count', handler);
    return () => window.removeEventListener('pickgo:unread-count', handler);
  }, []);

  // Hide on special full-screen modes
  const isSpecialMode =
    pathname.startsWith('/referee') ||
    pathname.startsWith('/live') ||
    pathname.startsWith('/onboarding') ||
    pathname.endsWith('/tv') ||
    pathname.endsWith('/print');
  if (isSpecialMode) return null;

  // Hide on mobile when inside a full-screen Messenger chat room (group detail or DM 1-1)
  const isChatRoomDetail =
    (pathname.includes('/chat') && Boolean(searchParams.get('channel'))) ||
    /^\/chat\/dm\/[^/]+/.test(pathname);

  const clubMatch = pathname.match(/^\/clubs\/([^/]+)/);
  const currentClubId =
    clubMatch && clubMatch[1] !== 'new' ? clubMatch[1] : activeClubId ?? clubs[0]?.id ?? null;
  const currentClub = clubs.find((c) => c.id === currentClubId) ?? null;

  const chatBadge =
    unreadChat > 0 ? (unreadChat > 99 ? '99+' : String(unreadChat)) : null;

  const handleQuickCreate = (kind: 'post' | 'story' | 'tournament') => {
    setCreateOpen(false);
    if (kind === 'tournament') {
      router.push('/tournaments/new');
      return;
    }
    if (pathname === '/feed' || pathname.endsWith('/feed')) {
      window.dispatchEvent(new CustomEvent('pickgo:open-composer', { detail: kind }));
    } else {
      router.push(`/feed?compose=${kind}`);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    setSearchOpen(false);
    if (!q) {
      router.push('/tournaments');
      return;
    }
    router.push(`/tournaments?q=${encodeURIComponent(q)}`);
  };

  const handleSignOut = async () => {
    setMenuOpen(false);
    await supabase.auth.signOut();
    window.location.assign('/login');
  };

  return (
    <>
      <header
        className={cn(
          'sticky top-0 inset-x-0 w-full z-40 bg-white/95 backdrop-blur-md border-b border-[#C9A227]/25 pt-[env(safe-area-inset-top)] print:hidden',
          isChatRoomDetail && 'hidden lg:block',
        )}
      >
        <div className="mx-auto w-full max-w-6xl px-3 md:px-6 lg:px-8 h-[52px] flex items-center justify-between gap-1.5">
          {/* Left: Hamburger (mobile) + PickGo Brand + Club Switcher */}
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="lg:hidden w-11 h-11 rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0 transition"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setClubOpen(true)}
              className="flex items-center gap-1.5 min-h-[44px] min-w-0 text-left group"
              aria-label="Chuyển CLB nhanh"
            >
              <PickGoSantaWordmark
                className="lg:hidden"
                textClassName="text-[18px] sm:text-[20px] text-[#0F3D2E]"
              />
              {clubs.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 group-hover:bg-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#0F3D2E] max-w-[132px] sm:max-w-[220px] truncate transition">
                  <span className="truncate">
                    {currentClub ? currentClub.name : 'Tất cả CLB'}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#0F3D2E]" />
                </span>
              )}
            </button>
          </div>

          {/* Right: [+] [🔍] [💬] — NO Bell here */}
          <div className="flex items-center gap-1 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setCreateOpen((v) => !v)}
                aria-label="Tạo nhanh"
                className="w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-800 transition"
              >
                <Plus className="w-5 h-5" />
              </button>

              {createOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setCreateOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl bg-white border border-slate-200 shadow-xl py-1.5 z-50">
                    <button
                      type="button"
                      onClick={() => handleQuickCreate('post')}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <PenSquare className="w-4 h-4 text-[#0F3D2E]" />
                      <span>Đăng bài viết</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickCreate('story')}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <Sparkles className="w-4 h-4 text-[#C9A227]" />
                      <span>Tạo tin Story 24h</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickCreate('tournament')}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <Trophy className="w-4 h-4 text-[#C9A227]" />
                      <span>Tạo giải đấu / Rủ kèo</span>
                    </button>
                    <Link
                      href={currentClubId ? `/scar-sessions/new?clubId=${currentClubId}` : '/scar-sessions/new'}
                      onClick={() => setCreateOpen(false)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <Swords className="w-4 h-4 text-[#C81E3A]" />
                      <span>⚔️ Gạ Kèo Kiếm Sẹo</span>
                    </Link>
                    {currentClubId && (
                      <>
                        <Link
                          href={`/clubs/${currentClubId}/live?create=1`}
                          onClick={() => setCreateOpen(false)}
                          data-testid="quick-create-club-live-link"
                          className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                        >
                          <Radio className="w-4 h-4 text-[#C81E3A]" />
                          <span>🔴 Phòng Live CLB</span>
                        </Link>
                        <Link
                          href={`/clubs/${currentClubId}/water-matches?create=1`}
                          onClick={() => setCreateOpen(false)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                        >
                          <CupSoda className="w-4 h-4 text-[#0F3D2E]" />
                          <span>Mở Kèo Nước CLB</span>
                        </Link>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Tìm kiếm"
              className="w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-800 transition"
            >
              <Search className="w-4 h-4" />
            </button>

            <Link
              href={currentClubId ? `/clubs/${currentClubId}/chat` : '/chat'}
              aria-label={chatBadge ? `Tin nhắn (${chatBadge} chưa đọc)` : 'Tin nhắn'}
              className="relative w-11 h-11 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-800 transition"
            >
              <MessageCircle className="w-4 h-4" />
              {chatBadge && (
                <span className="absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C81E3A] text-white text-[10px] font-bold leading-none flex items-center justify-center border-2 border-white shadow-xs">
                  {chatBadge}
                </span>
              )}
            </Link>
          </div>
        </div>
      </header>

      {/* Left Facebook-style Menu Drawer */}
      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu PickGo"
          className="fixed inset-0 z-50 flex bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-[308px] max-w-[88vw] h-full bg-[#F8FAFC] shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between shrink-0">
              <h2 className="text-xl font-extrabold tracking-tight text-[#0F3D2E]">
                Menu
              </h2>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="w-11 h-11 rounded-full bg-slate-200/80 hover:bg-slate-200 flex items-center justify-center text-slate-700 transition"
                aria-label="Đóng menu"
              >
                <X className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3.5 pb-4 space-y-4">
              {/* 1. Profile & Active Club Card */}
              <Link
                href="/profile"
                onClick={() => setMenuOpen(false)}
                className="rounded-2xl bg-white border border-slate-200/80 p-3 flex items-center gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] active:scale-[0.98] transition"
              >
                <div className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-extrabold text-base flex items-center justify-center overflow-hidden shrink-0 ring-1 ring-[#0F3D2E]/15">
                  {userAvatar ? (
                    <img
                      src={resolveMediaUrl(userAvatar) ?? userAvatar}
                      alt={userName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    userName.charAt(0).toUpperCase()
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-bold text-[#0F172A] truncate">
                    {userName}
                  </p>
                  <p className="text-xs text-slate-500 truncate mt-0.5">
                    {currentClub
                      ? `${currentClub.name} • ${ROLE_LABELS[currentClub.role] ?? currentClub.role}`
                      : 'Xem hồ sơ cá nhân'}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </Link>

              {/* 2. TIỆN ÍCH CLB (2x2 Card Grid, single Lucide icon per card) */}
              <div className="space-y-2">
                <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  TIỆN ÍCH CLB
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    {
                      title: 'Lịch sân',
                      desc: 'Điểm danh kèo',
                      href: currentClubId ? `/clubs/${currentClubId}/activities` : '/clubs',
                      icon: CalendarDays,
                      iconWrap: 'bg-[#ECFDF5] text-[#0F3D2E]',
                    },
                    {
                      title: 'Kèo nước',
                      desc: 'Giao lưu & Sổ nước',
                      href: currentClubId ? `/clubs/${currentClubId}/water-matches` : '/clubs',
                      icon: CupSoda,
                      iconWrap: 'bg-[#FEF3C7] text-[#B45309]',
                    },
                    {
                      title: 'Kiếm sẹo',
                      desc: 'Giao lưu & Chia sân',
                      href: currentClubId ? `/scar-sessions?clubId=${currentClubId}` : '/scar-sessions',
                      icon: Swords,
                      iconWrap: 'bg-red-50 text-[#C81E3A]',
                    },
                    {
                      title: 'Quỹ CLB',
                      desc: 'Thu chi & QR',
                      href: currentClubId ? `/clubs/${currentClubId}?tab=fund` : '/clubs',
                      icon: Wallet,
                      iconWrap: 'bg-[#ECFDF5] text-[#0F3D2E]',
                    },
                    {
                      title: 'Danh vọng',
                      desc: 'Cúp & Rank',
                      href: currentClubId ? `/clubs/${currentClubId}/hall-of-fame` : '/clubs',
                      icon: Trophy,
                      iconWrap: 'bg-amber-50 text-[#B45309]',
                    },
                    {
                      title: 'Bảo tàng',
                      desc: 'Ảnh kỷ niệm',
                      href: currentClubId ? `/clubs/${currentClubId}/memories` : '/clubs',
                      icon: Images,
                      iconWrap: 'bg-amber-50 text-[#B45309]',
                    },
                    {
                      title: 'Giải đấu CLB',
                      desc: 'Bảng & Bốc thăm',
                      href: currentClubId ? `/clubs/${currentClubId}/tournaments` : '/tournaments',
                      icon: Layers,
                      iconWrap: 'bg-[#ECFDF5] text-[#0F3D2E]',
                    },
                    {
                      title: 'Bản tin nhanh',
                      desc: 'Đà Nẵng • VN • Quốc tế',
                      href: '/news',
                      icon: Zap,
                      iconWrap: 'bg-amber-50 text-[#B45309]',
                    },
                    {
                      title: 'Hôm nay đánh ở đâu?',
                      desc: 'Ca Xé vé Social gần bạn',
                      href: '/explore',
                      icon: Zap,
                      iconWrap: 'bg-emerald-50 text-[#0F3D2E]',
                    },
                    {
                      title: 'BXH VN & Thế giới',
                      desc: 'DUPR • PVNA • PPA',
                      href: '/rankings',
                      icon: Award,
                      iconWrap: 'bg-emerald-50 text-[#0F3D2E]',
                    },
                    {
                      title: 'Báo lỗi & Góp ý',
                      desc: 'Đề xuất tính năng mới',
                      href: `/feedback?from=${encodeURIComponent(pathname || '/feed')}`,
                      icon: Bug,
                      iconWrap: 'bg-rose-50 text-[#C81E3A]',
                    },
                  ].map((tile) => (
                    <Link
                      key={tile.title}
                      href={tile.href}
                      onClick={() => setMenuOpen(false)}
                      className="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-[#0F3D2E]/30 active:scale-[0.98] transition flex flex-col gap-2.5"
                    >
                      <span
                        className={cn(
                          'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                          tile.iconWrap,
                        )}
                      >
                        <tile.icon className="w-[18px] h-[18px]" strokeWidth={2} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[14px] font-bold text-[#0F172A] leading-tight truncate">
                          {tile.title}
                        </p>
                        <p className="text-[12px] text-slate-500 mt-0.5 truncate">
                          {tile.desc}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>

              {/* 3. QUẢN TRỊ & HỆ THỐNG (Slim divided white card) */}
              <div className="space-y-2">
                <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  QUẢN TRỊ &amp; HỆ THỐNG
                </p>
                <div className="rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-slate-100 overflow-hidden">
                  {isPlatformAdmin && (
                    <Link
                      href="/admin"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center justify-between gap-3 px-3.5 py-3 min-h-[54px] bg-gradient-to-r from-[#0F3D2E]/5 to-amber-50/60 hover:from-[#0F3D2E]/10 hover:to-amber-50 active:bg-slate-100 transition"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-[#0F3D2E] text-[#F4D77B] flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-[18px] h-[18px]" strokeWidth={2.2} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-extrabold text-[#0F3D2E] truncate">
                            Quản trị hệ thống
                          </span>
                          <span className="block text-[11px] font-semibold text-[#8A6D0B] truncate">
                            Super Admin Console
                          </span>
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                    </Link>
                  )}

                  {currentClub && ['owner', 'admin'].includes(currentClub.role) && (
                    <Link
                      href={`/clubs/${currentClub.id}/members`}
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center justify-between gap-3 px-3.5 py-3 min-h-[54px] hover:bg-slate-50 active:bg-slate-100 transition"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-[18px] h-[18px]" strokeWidth={2} />
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A] truncate">
                          Ban điều hành CLB
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {pendingClubRequests > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C81E3A] text-white text-[11px] font-bold flex items-center justify-center">
                            {pendingClubRequests > 99 ? '99+' : pendingClubRequests}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </span>
                    </Link>
                  )}

                  <Link
                    href={currentClubId ? `/clubs/${currentClubId}/settings` : '/profile'}
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center justify-between gap-3 px-3.5 py-3 min-h-[54px] hover:bg-slate-50 active:bg-slate-100 transition"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                        <Settings className="w-[18px] h-[18px]" strokeWidth={2} />
                      </span>
                      <span className="text-sm font-semibold text-[#0F172A] truncate">
                        Cài đặt &amp; Hồ sơ
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </Link>

                  {!isStandalonePwa && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setPwaSignal((n) => n + 1);
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-3 min-h-[54px] text-left hover:bg-slate-50 active:bg-slate-100 transition"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-amber-50 text-[#B45309] flex items-center justify-center shrink-0">
                          <Smartphone className="w-[18px] h-[18px]" strokeWidth={2} />
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A] truncate">
                          Cài App ra Màn hình chính
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Footer Sign Out */}
            <div className="px-3.5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[#F8FAFC] border-t border-slate-200/70 shrink-0">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full min-h-[46px] rounded-xl bg-red-50 text-[#C81E3A] text-sm font-semibold flex items-center justify-center gap-2 hover:bg-red-100 active:scale-[0.99] transition"
              >
                <LogOut className="w-4 h-4" strokeWidth={2} />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <PwaInstallGuide forceOpenSignal={pwaSignal} hideFloatingBanner />

      {/* Quick Club Switcher Sheet */}
      {clubOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          onClick={() => setClubOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900">Chuyển CLB nhanh</h2>
              <button
                type="button"
                onClick={() => setClubOpen(false)}
                className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-[65dvh] overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  setClubOpen(false);
                  router.push('/feed');
                }}
                className={cn(
                  'w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left text-sm font-semibold transition',
                  pathname === '/feed'
                    ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                    : 'hover:bg-slate-50 text-slate-800',
                )}
              >
                <Layers className="w-4 h-4 text-[#0F3D2E]" />
                <span>Tất cả CLB ({clubs.length})</span>
              </button>
              {clubs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setClubOpen(false);
                    router.push(`/clubs/${c.id}/feed`);
                  }}
                  className={cn(
                    'w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl text-left text-sm font-semibold transition',
                    currentClubId === c.id
                      ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                      : 'hover:bg-slate-50 text-slate-800',
                  )}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                    <span className="truncate">{c.name}</span>
                  </span>
                </button>
              ))}
              <Link
                href="/clubs"
                onClick={() => setClubOpen(false)}
                className="min-h-[44px] flex items-center justify-center text-xs font-semibold text-[#0F3D2E] hover:underline"
              >
                Xem tất cả CLB &amp; Khám phá
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Quick Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[max(2rem,env(safe-area-inset-top))]"
          onClick={() => setSearchOpen(false)}
        >
          <form
            onSubmit={handleSearchSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Tìm kiếm nhanh trên PickGo</h2>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Đóng"
                className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm giải đấu, CLB, thành viên..."
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] text-white text-sm font-semibold hover:bg-[#165B43]"
              >
                Tìm
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
