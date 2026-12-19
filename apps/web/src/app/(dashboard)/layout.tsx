import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { FacebookTopBar } from '@/components/layout/facebook-top-bar';
import { OfflineStatusBanner } from '@/components/layout/offline-status-banner';
import { MobileRouteShell } from '@/components/layout/mobile-route-shell';
import {
  DashboardDeferredOverlays,
  LazyPushNotificationBanner,
} from '@/components/layout/dashboard-deferred-overlays';

export const preferredRegion = 'sin1';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getCachedUserContext();

  if (!ctx) {
    redirect('/login?reauth=1');
  }

  const { user, profile, clubs, activeClubId, userName, isPlatformAdmin } = ctx;

  return (
    <div className="flex min-h-[100dvh] w-full bg-[#F8FAFC]">
      <Sidebar
        userName={userName}
        userAvatar={profile?.avatar_url ?? null}
        clubs={clubs}
        activeClubId={activeClubId}
        isPlatformAdmin={isPlatformAdmin}
      />
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Facebook-style Top Header (Menu + PickGo + [+] [🔍] [💬], NO Bell) */}
        <Suspense fallback={null}>
          <FacebookTopBar
            clubs={clubs}
            activeClubId={activeClubId}
            userName={userName}
            userAvatar={profile?.avatar_url ?? null}
            pendingClubRequests={0}
            isPlatformAdmin={isPlatformAdmin}
          />
        </Suspense>

        <main className="flex-1 min-w-0 w-full px-0 pt-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:p-6 md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:p-8 lg:pb-8">
          <div className="mx-auto w-full max-w-6xl">
            <OfflineStatusBanner />
            <LazyPushNotificationBanner />
            <MobileRouteShell>{children}</MobileRouteShell>
          </div>
        </main>
      </div>
      <Suspense fallback={null}>
        <ZaloBottomNav
          activeClubId={activeClubId}
          userId={user.id}
          userAvatar={profile?.avatar_url ?? null}
          userName={userName}
          pendingClubRequests={0}
        />
      </Suspense>
      <DashboardDeferredOverlays userId={user.id} />
    </div>
  );
}
