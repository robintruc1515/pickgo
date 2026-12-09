import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { safeSupabaseQuery } from '@/lib/resilience/error-recovery';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { PushNotificationBanner } from '@/components/notifications/push-notification-banner';
import { CelebrationOverlay } from '@/components/celebration/CelebrationOverlay';
import { HonorRevealOverlay } from '@/components/HonorRevealOverlay';
import { SkillPromotionModal } from '@/components/skill/skill-promotion-modal';
import { FacebookTopBar } from '@/components/layout/facebook-top-bar';
import { OfflineStatusBanner } from '@/components/layout/offline-status-banner';
import { MobileRouteShell } from '@/components/layout/mobile-route-shell';
import { FestiveSnowfall } from '@/components/festive/festive-snowfall';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);

  if (!ctx) {
    redirect('/login?reauth=1');
  }

  const { user, profile, clubs, activeClubId, staffClubIds, userName, isPlatformAdmin } = ctx;

  let pendingClubRequests = 0;
  if (staffClubIds.length > 0) {
    const { data: pendingCount } = await safeSupabaseQuery(async () => {
      const { count, error } = await supabase
        .from('club_members')
        .select('id', { count: 'exact', head: true })
        .in('club_id', staffClubIds)
        .eq('status', 'pending');
      return { data: count ?? 0, error };
    }, 0);
    pendingClubRequests = pendingCount;
  }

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
            pendingClubRequests={pendingClubRequests}
            isPlatformAdmin={isPlatformAdmin}
          />
        </Suspense>

        <main className="flex-1 min-w-0 w-full px-0 pt-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:p-6 md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:p-8 lg:pb-8">
          <div className="mx-auto w-full max-w-6xl">
            <OfflineStatusBanner />
            <PushNotificationBanner />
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
          pendingClubRequests={pendingClubRequests}
        />
      </Suspense>
      <Suspense fallback={null}>
        <FestiveSnowfall />
      </Suspense>
      <CelebrationOverlay currentUserId={user.id} />
      <HonorRevealOverlay currentUserId={user.id} />
      <SkillPromotionModal />
    </div>
  );
}
