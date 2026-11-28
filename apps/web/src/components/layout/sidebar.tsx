'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Trophy,
  Home,
  Users,
  Menu,
  X,
  ChevronRight,
  LogOut,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import { PwaInstallGuide, PwaInstallTriggerButton } from '@/components/pwa/pwa-install-guide';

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
}

export function Sidebar({ userName, userAvatar, clubs }: SidebarProps) {
  const [open, setOpen] = useState(false);
  const [pwaSignal, setPwaSignal] = useState(0);
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
  };

  const navItems = [
    { href: '/dashboard', label: 'Trang chủ', icon: Home },
    { href: '/profile', label: 'Hồ sơ cá nhân', icon: Users },
  ];

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + '/');

  const sidebar = (
    <div className="flex h-full flex-col bg-white border-r border-gray-200">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-5 border-b border-gray-100">
        <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-green-600 text-white">
          <Trophy className="w-5 h-5" />
        </div>
        <span className="text-lg font-bold text-gray-900">TournamentOS</span>
        <button
          className="ml-auto lg:hidden"
          onClick={() => setOpen(false)}
        >
          <X className="w-5 h-5 text-gray-500" />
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
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              isActive(item.href)
                ? 'bg-green-50 text-green-700'
                : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900',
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
                  'flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors',
                  isActive(`/clubs/${club.id}`)
                    ? 'bg-green-50 text-green-700 font-medium'
                    : 'text-gray-600 hover:bg-gray-50',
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
            <div className="w-8 h-8 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-sm font-semibold overflow-hidden shrink-0">
              {userAvatar ? (
                <img src={userAvatar} alt="" className="w-8 h-8 rounded-full object-cover" />
              ) : (
                userName.charAt(0).toUpperCase()
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 truncate">{userName || 'Người dùng'}</p>
              <p className="text-[11px] text-gray-400">Xem hồ sơ</p>
            </div>
          </Link>
          <button
            onClick={handleSignOut}
            className="p-1.5 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
            title="Đăng xuất"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile toggle */}
      <button
        className="fixed top-4 left-4 z-50 lg:hidden print:hidden p-2 rounded-lg bg-white border border-gray-200 shadow-sm"
        onClick={() => setOpen(true)}
      >
        <Menu className="w-5 h-5 text-gray-700" />
      </button>

      {/* Mobile overlay */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden print:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-64 transition-transform duration-200 lg:static lg:translate-x-0 print:hidden',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        {sidebar}
      </aside>
      <PwaInstallGuide forceOpenSignal={pwaSignal} />
    </>
  );
}
