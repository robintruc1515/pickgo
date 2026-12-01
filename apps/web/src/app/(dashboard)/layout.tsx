import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { PushNotificationBanner } from '@/components/notifications/push-notification-banner';
import { CelebrationOverlay } from '@/components/celebration/CelebrationOverlay';
import { HonorRevealOverlay } from '@/components/HonorRevealOverlay';
import { FacebookTopBar } from '@/components/layout/facebook-top-bar';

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

  const staffClubIds = clubs
    .filter((c) => ['owner', 'admin'].includes(c.role))
    .map((c) => c.id);

  let pendingClubRequests = 0;
  if (staffClubIds.length > 0) {
    const { count } = await supabase
      .from('club_members')
      .select('id', { count: 'exact', head: true })
      .in('club_id', staffClubIds)
      .eq('status', 'pending');
    pendingClubRequests = count ?? 0;
  }

  return (
    <div className="flex min-h-screen bg-[#F4F6F9]">
      <Sidebar
        userName={userName}
        userAvatar={profile?.avatar_url ?? null}
        clubs={clubs}
        activeClubId={activeClubId}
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
          />
        </Suspense>

        <main className="flex-1 min-w-0 px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-3 sm:p-5 sm:pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:p-8 lg:pb-8">
          <div className="mx-auto max-w-6xl">
            <PushNotificationBanner />
            {children}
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
      <CelebrationOverlay currentUserId={user.id} />
      <HonorRevealOverlay currentUserId={user.id} />
    </div>
  );
}
