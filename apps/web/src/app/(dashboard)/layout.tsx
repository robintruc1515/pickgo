import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { PushNotificationBanner } from '@/components/notifications/push-notification-banner';
import { CelebrationOverlay } from '@/components/celebration/CelebrationOverlay';
import { HonorRevealOverlay } from '@/components/HonorRevealOverlay';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { Trophy } from 'lucide-react';
import Link from 'next/link';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [supabase, user] = await Promise.all([createClient(), getServerUser()]);

  if (!user) {
    redirect('/login');
  }

  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase
      .from('profiles')
      .select('name, display_name, avatar_url')
      .eq('id', user.id)
      .single(),
    supabase
      .from('club_members')
      .select('role, clubs(id, name, slug)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: true }),
  ]);

  const clubs = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as { id: string; name: string; slug: string } | null;
      if (!club) return null;
      return {
        id: club.id,
        name: club.name,
        slug: club.slug,
        role: m.role,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const userName =
    profile?.name ||
    (user.user_metadata?.full_name as string | undefined) ||
    user.email ||
    'Người dùng';

  const activeClubId = clubs[0]?.id ?? null;

  return (
    <div className="flex min-h-screen bg-[#F4F6F9]">
      <Sidebar
        userName={userName}
        userAvatar={profile?.avatar_url ?? null}
        clubs={clubs}
        activeClubId={activeClubId}
      />
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Global App Header with Facebook-style Notification Bell + iOS Safe Area */}
        <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-white/95 backdrop-blur-md border-b border-slate-200/80 print:hidden">
          <div className="mx-auto max-w-6xl px-3 sm:px-5 lg:px-8 h-13 flex items-center justify-between gap-3">
            <Link
              href={activeClubId ? `/clubs/${activeClubId}/feed` : '/feed'}
              className="flex items-center gap-2 lg:hidden"
            >
              <div className="w-8 h-8 rounded-lg bg-[#0F3D2E] text-white flex items-center justify-center shadow-xs">
                <Trophy className="w-4 h-4 text-[#C9A227]" />
              </div>
              <span className="text-base font-bold tracking-tight text-[#0F3D2E]">PickGo</span>
            </Link>
            <div className="hidden lg:block text-xs font-medium text-slate-500">
              PickGo — Cộng đồng & Điều hành Pickleball
            </div>
            <NotificationBell userId={user.id} />
          </div>
        </header>

        <main className="flex-1 min-w-0 px-3 pb-24 pt-3 sm:p-5 sm:pb-24 lg:p-8 lg:pb-8">
          <div className="mx-auto max-w-6xl">
            <PushNotificationBanner />
            {children}
          </div>
        </main>
      </div>
      <Suspense fallback={null}>
        <ZaloBottomNav activeClubId={activeClubId} />
      </Suspense>
      <CelebrationOverlay currentUserId={user.id} />
      <HonorRevealOverlay currentUserId={user.id} />
    </div>
  );
}
