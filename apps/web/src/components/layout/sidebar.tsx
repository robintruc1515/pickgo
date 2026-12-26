'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Trophy,
  Home,
  Users,
  MessageCircle,
  Newspaper,
  Zap,
  Award,
  Bell,
  X,
  ChevronRight,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  ChristmasFairyLights,
  PickGoSantaWordmark,
} from '@/components/festive/christmas-decorations';
import { createClient } from '@/lib/supabase/client';
import { PwaInstallTriggerButton } from '@/components/pwa/pwa-install-guide';

const PwaInstallGuide = dynamic(
  () => import('@/components/pwa/pwa-install-guide').then((m) => m.PwaInstallGuide),
  { ssr: false },
);

interface SidebarClub {
  id: string;
  name: string;
  slug: string;
  role: string;
}

interface SidebarProps {
  userName: string;
  userAvatar: string | null;
  clubs: SidebarClub[];
  activeClubId?: string | null;
  isPlatformAdmin?: boolean;
}

export function Sidebar({
  userName,
  userAvatar,
  clubs,
  activeClubId,
  isPlatformAdmin = false,
}: SidebarProps) {
  const [open, setOpen] = useState(false);
  const [pwaSignal, setPwaSignal] = useState(0);
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    window.location.assign('/login');
  };

  const clubMatch = pathname.match(/^\/clubs\/([^/]+)/);
  const currentClubId =
    clubMatch && clubMatch[1] !== 'new' ? clubMatch[1] : activeClubId ?? clubs[0]?.id ?? null;

  const navItems = [
    {
      href: currentClubId ? `/clubs/${currentClubId}/feed` : '/feed',
      label: 'Tường nhà',
      icon: Newspaper,
    },
    { href: '/clubs', label: 'Câu lạc bộ', icon: Home },
    {
      href: currentClubId ? `/clubs/${currentClubId}/chat` : '/chat',
      label: 'Tin nhắn',
      icon: MessageCircle,
    },
    {
      href: '/tournaments',
      label: 'Giải đấu',
      icon: Trophy,
    },
    {
      href: '/news',
      label: 'Bản tin Pickleball',
      icon: Zap,
    },
    {
      href: '/rankings',
      label: 'BXH VN & Thế giới',
      icon: Award,
    },
    { href: '/notifications', label: 'Thông báo', icon: Bell },
    { href: '/profile', label: 'Cá nhân', icon: Users },
    ...(isPlatformAdmin
      ? [{ href: '/admin', label: 'Quản trị hệ thống', icon: ShieldCheck }]
      : []),
  ];

  const isActive = (href: string) => {
    if (href === '/clubs') {
      return (
        pathname === '/clubs' ||
        (pathname.startsWith('/clubs/') &&
          !pathname.includes('/chat') &&
          !pathname.includes('/feed') &&
          !pathname.includes('/tournaments'))
      );
    }
    if (href.endsWith('/chat') || href === '/chat') {
      return pathname === '/chat' || pathname.startsWith('/chat/') || pathname.includes('/chat');
    }
    if (href.endsWith('/feed') || href === '/feed') {
      return pathname === '/feed' || pathname.includes('/feed');
    }
    if (href === '/tournaments') {
      return pathname === '/tournaments' || pathname.includes('/tournaments');
    }
    return pathname === href || pathname.startsWith(href + '/');
  };

  const sidebar = (
    <div className="flex h-full flex-col bg-white border-r border-gray-200">
      {/* Header */}
      <div className="relative overflow-hidden flex items-center gap-3 px-4 pt-6 pb-4 zalo-header-gradient text-white">
        <ChristmasFairyLights compact />
        <div className="relative z-10 flex items-center justify-center w-9 h-9 rounded-lg bg-white/20 border border-[#C9A227]/45 text-[#FDE68A]">
          <Trophy className="w-5 h-5" />
        </div>
        <PickGoSantaWordmark
          className="relative z-10"
          textClassName="text-lg text-white"
        />
        <button
          type="button"
          aria-label="Đóng thanh bên"
          className="relative z-10 ml-auto lg:hidden w-11 h-11 rounded-xl flex items-center justify-center"
          onClick={() => setOpen(false)}
        >
          <X className="w-5 h-5 text-white" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3 min-h-[44px] text-sm font-medium transition-colors',
              isActive(item.href)
                ? 'bg-[#ECFDF5] text-[#0F3D2E] font-semibold'
                : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]',
            )}
          >
            <item.icon className="w-4 h-4" />
            {item.label}
          </Link>
        ))}

        {/* Clubs section */}
        <div className="pt-4">
          <h4 className="px-3 mb-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">
            Câu lạc bộ
          </h4>
          {clubs.length === 0 ? (
            <p className="px-3 text-xs text-gray-400">Chưa tham gia CLB nào</p>
          ) : (
            clubs.map((club) => (
              <Link
                key={club.id}
                href={`/clubs/${club.id}`}
                onClick={() => setOpen(false)}
                className={cn(
                  'flex items-center justify-between rounded-xl px-3 min-h-[44px] text-sm transition-colors',
                  isActive(`/clubs/${club.id}`)
                    ? 'bg-[#ECFDF5] text-[#0F3D2E] font-semibold'
                    : 'text-slate-600 hover:bg-slate-50',
                )}
              >
                <span className="flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  <span className="truncate max-w-[140px]">{club.name}</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 opacity-40" />
              </Link>
            ))
          )}
        </div>
      </nav>

      {/* User footer */}
      <div className="border-t border-gray-100 p-3 space-y-2">
        <PwaInstallTriggerButton onClick={() => setPwaSignal((n) => n + 1)} className="w-full" />
        <div className="flex items-center gap-2">
          <Link
            href="/profile"
            className="flex-1 min-w-0 flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-gray-50 transition-colors"
          >
            <div className="w-9 h-9 rounded-full bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center text-sm font-semibold overflow-hidden shrink-0">
              {userAvatar ? (
                <img src={resolveMediaUrl(userAvatar) ?? userAvatar} alt="" className="w-9 h-9 rounded-full object-cover" />
              ) : (
                userName.charAt(0).toUpperCase()
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-[#0F172A] truncate">{userName || 'Người dùng'}</p>
              <p className="text-[11px] text-slate-400">Xem hồ sơ</p>
            </div>
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Đăng xuất"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-slate-400 hover:text-[#C81E3A] hover:bg-[#C81E3A]/10 transition-colors shrink-0"
            title="Đăng xuất"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  if (
    pathname.endsWith('/tv') ||
    pathname.endsWith('/print') ||
    pathname.startsWith('/onboarding')
  ) {
    return null;
  }

  return (
    <>
      {/* Sidebar (Desktop; mobile uses 5-tab ZaloBottomNav) */}
      <aside
        className={cn(
          'hidden lg:block lg:sticky lg:top-0 lg:h-screen w-64 shrink-0 print:hidden',
          open && 'block fixed inset-y-0 left-0 z-50',
        )}
      >
        {sidebar}
      </aside>
      <PwaInstallGuide forceOpenSignal={pwaSignal} hideFloatingBanner />
    </>
  );
}
