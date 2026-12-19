import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import type {
  ExternalRankingCategoryKey,
  ExternalRankingRegionScope,
} from '@tournament-os/engine';
import {
  getCachedPublicRanking,
  getCachedRankingSources,
  getCachedVnGeoSummary,
  hasRequestSupabaseAuthCookie,
} from '@/lib/cache/public-data-cache';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { Sidebar } from '@/components/layout/sidebar';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { FacebookTopBar } from '@/components/layout/facebook-top-bar';
import { MobileRouteShell } from '@/components/layout/mobile-route-shell';
import { LazyFestiveSnowfall } from '@/components/layout/dashboard-deferred-overlays';
import { PickGoSantaWordmark } from '@/components/festive/christmas-decorations';
import { RankingsHubClient } from '@/components/rankings/rankings-hub-client';
import type { PublicExternalRankingPayload } from '@/lib/external-rankings/types';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export const metadata: Metadata = {
  title: 'Bảng Xếp Hạng Pickleball VN & Thế giới | PickGo',
  description:
    'Tra cứu bảng xếp hạng DUPR Việt Nam, PVNA, PPA Tour Asia và PPA World (WPR) cập nhật tự động trên PickGo.',
};

function parseRegion(raw?: string): ExternalRankingRegionScope {
  if (raw === 'asia' || raw === 'world' || raw === 'vietnam') return raw;
  return 'vietnam';
}

export default async function RankingsPage({
  searchParams,
}: {
  searchParams: Promise<{ region?: string; source?: string; category?: string }>;
}) {
  const [sp, sources, ctx] = await Promise.all([
    searchParams,
    getCachedRankingSources(),
    (async () => {
      const hasAuth = await hasRequestSupabaseAuthCookie();
      if (!hasAuth) return null;
      return getCachedUserContext().catch(() => null);
    })(),
  ]);

  const initialRegion = parseRegion(sp.region);

  const preferredSource =
    (sp.source ? sources.find((s) => s.source_key === sp.source) : null) ??
    sources.find((s) => s.region_scope === initialRegion) ??
    sources[0] ??
    null;

  const sourceKey = preferredSource?.source_key ?? 'dupr_vietnam';
  const supportedCats: ExternalRankingCategoryKey[] =
    preferredSource?.supported_categories?.length
      ? preferredSource.supported_categories
      : ['singles_men'];
  const requestedCategory = sp.category as ExternalRankingCategoryKey | undefined;
  const categoryKey: ExternalRankingCategoryKey =
    requestedCategory && supportedCats.includes(requestedCategory)
      ? requestedCategory
      : supportedCats[0] ?? 'singles_men';

  const effectiveRegion: ExternalRankingRegionScope =
    preferredSource?.region_scope ?? initialRegion;

  const [payloadData, initialGeoSummary] = await Promise.all([
    getCachedPublicRanking(sourceKey, categoryKey, 50, 0),
    effectiveRegion === 'vietnam'
      ? getCachedVnGeoSummary(sourceKey, categoryKey)
      : Promise.resolve(null),
  ]);

  const initialPayload: PublicExternalRankingPayload = payloadData ?? {
    source: preferredSource,
    snapshot: null,
    total_entries: 0,
    entries: [],
  };

  if (ctx) {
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
              <MobileRouteShell>
                <RankingsHubClient
                  initialSources={sources}
                  initialPayload={initialPayload}
                  initialGeoSummary={initialGeoSummary}
                  initialRegion={effectiveRegion}
                  initialSourceKey={sourceKey}
                  initialCategoryKey={categoryKey}
                  isGuest={false}
                />
              </MobileRouteShell>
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
        <Suspense fallback={null}>
          <LazyFestiveSnowfall />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <Suspense fallback={null}>
        <LazyFestiveSnowfall />
      </Suspense>
      <header className="sticky top-0 z-30 border-b border-emerald-950/15 bg-[#0F3D2E] text-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto max-w-4xl px-3.5 h-14 flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2 min-w-0">
            <PickGoSantaWordmark textClassName="text-base sm:text-lg text-white" />
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href="/news"
              className="inline-flex min-h-[38px] items-center rounded-xl bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20 transition"
            >
              ⚡ Bản tin
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-[38px] items-center rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37] transition"
            >
              Đăng nhập
            </Link>
          </div>
        </div>
      </header>
      <main className="flex-1 w-full pb-10 sm:pt-4">
        <RankingsHubClient
          initialSources={sources}
          initialPayload={initialPayload}
          initialGeoSummary={initialGeoSummary}
          initialRegion={effectiveRegion}
          initialSourceKey={sourceKey}
          initialCategoryKey={categoryKey}
          isGuest
        />
      </main>
    </div>
  );
}
