import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { FestiveSnowfall } from '@/components/festive/festive-snowfall';
import { PickGoSantaWordmark } from '@/components/festive/christmas-decorations';
import { FacebookTopBar } from '@/components/layout/facebook-top-bar';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { NewsHubClient } from '@/components/news/news-hub-client';
import type { NewsItemRow, NewsRegionScope } from '@/lib/news-bot/types';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Bản Tin Pickleball Đà Nẵng • Việt Nam • Quốc Tế | PickGo',
  description:
    'Bản tin nhanh 15 giây về giải đấu, mở đăng ký và sự kiện Pickleball tại Đà Nẵng, Việt Nam và Quốc tế.',
};

export default async function PickGoNewsPage({
  searchParams,
}: {
  searchParams: Promise<{ region?: string }>;
}) {
  const [supabase, ctx, sp] = await Promise.all([
    createClient(),
    getCachedUserContext(),
    searchParams,
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const { data: rawNews } = await db
    .from('news_items')
    .select('*')
    .eq('status', 'published')
    .order('is_breaking', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(90);

  const items = (rawNews ?? []) as NewsItemRow[];
  const rawRegion = (sp.region ?? '').trim();
  const initialRegion: 'all' | NewsRegionScope =
    rawRegion === 'danang' || rawRegion === 'vietnam' || rawRegion === 'international'
      ? rawRegion
      : 'all';

  if (ctx) {
    const { user, profile, clubs, activeClubId, staffClubIds, userName, isPlatformAdmin } = ctx;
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
      <div className="flex min-h-[100dvh] w-full bg-[#F8FAFC]">
        <Sidebar
          userName={userName}
          userAvatar={profile?.avatar_url ?? null}
          clubs={clubs}
          activeClubId={activeClubId}
          isPlatformAdmin={isPlatformAdmin}
        />
        <div className="flex-1 min-w-0 flex flex-col">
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
              <NewsHubClient
                initialItems={items}
                initialRegion={initialRegion}
                isPlatformAdmin={isPlatformAdmin}
              />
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
      </div>
    );
  }

  // Public Guest Shell (e.g. opened directly from a shared Zalo group link)
  return (
    <div className="min-h-[100dvh] w-full bg-[#F8FAFC] flex flex-col">
      <header className="sticky top-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-b border-[#C9A227]/25 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto w-full max-w-3xl px-4 h-[52px] flex items-center justify-between">
          <Link href="/" prefetch={false} className="inline-flex items-center min-h-[44px]">
            <PickGoSantaWordmark textClassName="text-[20px] text-[#0F3D2E]" />
          </Link>
          <Link
            href="/login?next=/news"
            prefetch={false}
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43] transition"
          >
            Đăng nhập
          </Link>
        </div>
      </header>
      <main className="flex-1 w-full pb-10">
        <NewsHubClient initialItems={items} initialRegion={initialRegion} />
      </main>
    </div>
  );
}
