'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Award,
  CalendarDays,
  ChevronDown,
  Image as ImageIcon,
  Layers,
  LogOut,
  Menu,
  MessageCircle,
  PenSquare,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export interface TopBarClub {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface FacebookTopBarProps {
  clubs: TopBarClub[];
  activeClubId: string | null;
  initialUnreadChat?: number;
}

export function FacebookTopBar({
  clubs,
  activeClubId,
  initialUnreadChat = 0,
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
    pathname.startsWith('/onboarding');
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
    router.push('/login');
  };

  return (
    <>
      <header
        className={cn(
          'sticky top-0 z-40 bg-white border-b border-slate-100 pt-[env(safe-area-inset-top)] print:hidden',
          isChatRoomDetail && 'hidden lg:block',
        )}
      >
        <div className="mx-auto max-w-6xl px-2.5 sm:px-5 lg:px-8 h-[52px] flex items-center justify-between gap-1.5">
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
              <span className="lg:hidden text-[20px] font-extrabold tracking-tight text-[#0F3D2E] leading-none shrink-0">
                PickGo
              </span>
              {clubs.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 group-hover:bg-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#0F3D2E] max-w-[150px] sm:max-w-[220px] truncate transition">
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
                      className="w-full px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <PenSquare className="w-4 h-4 text-[#0F3D2E]" />
                      <span>Đăng bài viết</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickCreate('story')}
                      className="w-full px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <Sparkles className="w-4 h-4 text-[#C9A227]" />
                      <span>Tạo tin Story 24h</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickCreate('tournament')}
                      className="w-full px-3.5 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                    >
                      <Trophy className="w-4 h-4 text-[#C9A227]" />
                      <span>Tạo giải đấu / Rủ kèo</span>
                    </button>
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

      {/* Left Quick Menu Drawer */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/50"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-white shadow-2xl flex flex-col pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 pb-3 border-b border-slate-100">
              <span className="text-lg font-extrabold text-[#0F3D2E]">Menu PickGo</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
                aria-label="Đóng menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {[
                {
                  label: '📅 Lịch sân & Điểm danh',
                  href: currentClubId ? `/clubs/${currentClubId}/activities` : '/clubs',
                  icon: CalendarDays,
                },
                {
                  label: '💰 Quỹ CLB & Thống kê',
                  href: currentClubId ? `/clubs/${currentClubId}/stats` : '/clubs',
                  icon: Wallet,
                },
                {
                  label: '🖼️ Bảo tàng Kỷ niệm',
                  href: currentClubId ? `/clubs/${currentClubId}/memories` : '/clubs',
                  icon: ImageIcon,
                },
                {
                  label: '🏆 Đại sảnh Danh vọng',
                  href: currentClubId ? `/clubs/${currentClubId}/hall-of-fame` : '/clubs',
                  icon: Award,
                },
                {
                  label: '🛡️ Ban điều hành CLB',
                  href: currentClubId ? `/clubs/${currentClubId}/members` : '/clubs',
                  icon: ShieldCheck,
                },
                {
                  label: '⚙️ Cài đặt & Hồ sơ',
                  href: currentClubId ? `/clubs/${currentClubId}/settings` : '/profile',
                  icon: Settings,
                },
              ].map((item) => (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100"
                >
                  <item.icon className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                  <span>{item.label}</span>
                </Link>
              ))}
            </nav>

            <div className="p-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full min-h-[44px] rounded-xl bg-red-50 text-red-700 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-red-100"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            </div>
          </div>
        </div>
      )}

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
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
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
                className="block text-center py-2.5 text-xs font-semibold text-[#0F3D2E] hover:underline"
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
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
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
