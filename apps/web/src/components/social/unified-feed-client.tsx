'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronDown, Layers, Star, Trophy, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveClubMediaDisplayUrl } from '@/lib/media/storage-adapter';
import {
  ActiveClubProvider,
  formatClubRoleLabel,
  useActiveClub,
  type ActiveClubSummary,
} from '@/components/clubs/active-club-context';
const ClubSwitcherSheet = dynamic(
  () => import('@/components/clubs/club-switcher-sheet').then((m) => m.ClubSwitcherSheet),
  { ssr: false },
);
import { ClubHeroWall, type HeroTrophyBanner } from '@/components/social/club-hero-wall';
import { StoriesBar } from '@/components/social/stories-bar';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';
import { HeaderSnowfall } from '@/components/layout/header-snowfall';
import { FestiveGreetingStrip } from '@/components/festive/christmas-decorations';
import { WrappedEntryBanner } from '@/components/wrapped/WrappedEntryBanner';
import { cn } from '@/lib/utils';

function UnifiedFeedInner({
  initialClubSlug,
  initialCompose,
}: {
  initialClubSlug: string | null;
  initialCompose: string | null;
}) {
  const supabase = createClient();
  const {
    clubs,
    sortedClubs,
    pinnedClubIds,
    setLastPostedClubId,
    resolveDefaultPostClubId,
  } = useActiveClub();

  const initialScope = useMemo<'all' | string>(() => {
    if (initialClubSlug) {
      const matched = clubs.find(
        (c) => c.slug === initialClubSlug || c.id === initialClubSlug,
      );
      if (matched) return matched.id;
    }
    if (clubs.length === 1) return clubs[0]!.id;
    return 'all';
  }, [clubs, initialClubSlug]);

  const [feedScope, setFeedScope] = useState<'all' | string>(initialScope);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    if (!initialCompose) return;
    const detail = initialCompose === 'story' ? 'story' : 'post';
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('pickgo:open-composer', { detail }));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [initialCompose]);

  // Single-club Hero Wall data (only loaded when viewing a specific club)
  const [heroData, setHeroData] = useState<{
    clubId: string;
    motto: string | null;
    coverSignedUrl: string | null;
    banners: HeroTrophyBanner[];
  } | null>(null);

  const selectedClub = useMemo(
    () => (feedScope === 'all' ? null : clubs.find((c) => c.id === feedScope) ?? null),
    [feedScope, clubs],
  );

  useEffect(() => {
    if (!selectedClub) {
      setHeroData(null);
      return;
    }
    let active = true;
    const loadHero = async () => {
      const [{ data: clubRow }, { data: trophyRows }] = await Promise.all([
        supabase
          .from('clubs')
          .select('motto, cover_url')
          .eq('id', selectedClub.id)
          .maybeSingle(),
        supabase
          .from('club_trophies')
          .select('id, team_name, season_label, placement, tournaments(name), categories(name)')
          .eq('club_id', selectedClub.id)
          .eq('placement', 1)
          .order('awarded_at', { ascending: false })
          .limit(6),
      ]);

      let coverSignedUrl: string | null = null;
      if (clubRow?.cover_url) {
        coverSignedUrl = await resolveClubMediaDisplayUrl(supabase, clubRow.cover_url, 3600);
      }

      const banners: HeroTrophyBanner[] = (trophyRows ?? []).map((t) => {
        const tour = t.tournaments as unknown as { name: string } | null;
        const cat = t.categories as unknown as { name: string } | null;
        return {
          id: t.id,
          team_name: t.team_name,
          season_label: t.season_label,
          placement: t.placement,
          tournament_name: tour?.name ?? 'Giải đấu CLB',
          category_name: cat?.name ?? '',
        };
      });

      if (active) {
        setHeroData({
          clubId: selectedClub.id,
          motto: clubRow?.motto ?? null,
          coverSignedUrl,
          banners,
        });
      }
    };
    void loadHero();
    return () => {
      active = false;
    };
  }, [selectedClub, supabase]);

  const activeClubIds = useMemo(() => clubs.map((c) => c.id), [clubs]);
  const visibleClubIds = useMemo(
    () => (feedScope === 'all' ? activeClubIds : [feedScope]),
    [feedScope, activeClubIds],
  );

  const isStaff = useMemo(() => {
    if (selectedClub) {
      return (
        ['owner', 'admin', 'staff'].includes(selectedClub.role) ||
        ['owner', 'admin', 'organizer', 'moderator'].includes(
          selectedClub.functional_role ?? '',
        )
      );
    }
    return clubs.some((c) => ['owner', 'admin', 'staff'].includes(c.role));
  }, [selectedClub, clubs]);

  const pinSet = useMemo(() => new Set(pinnedClubIds), [pinnedClubIds]);
  const defaultTargetClubId = resolveDefaultPostClubId(
    feedScope === 'all' ? null : feedScope,
  );

  return (
    <div className="w-full md:max-w-2xl md:mx-auto space-y-0 pb-6 md:pb-10">
      <FestiveGreetingStrip />

      <div className="px-3 pt-2.5 md:px-0 space-y-2">
        <WrappedEntryBanner dismissible />
        <Link
          href="/explore?tab=sos"
          className="flex min-h-[44px] items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50/90 px-3.5 py-2 text-xs font-extrabold text-[#9F1239] hover:bg-rose-100 transition"
        >
          <span>🆘 Thiếu chân gấp? Xem hoặc đăng tin gọi người ngay</span>
          <span className="shrink-0 rounded-full bg-[#C81E3A] px-2.5 py-1 text-[11px] font-bold text-white">
            Mở SOS
          </span>
        </Link>
      </div>

      {/* 1-Tap Quick Filter Chip Strip (>= 2 clubs) */}
      {clubs.length >= 2 && (
        <div className="w-full bg-white border-b border-slate-100 flex items-center justify-start gap-2 overflow-x-auto no-scrollbar whitespace-nowrap px-3 py-2 md:rounded-t-2xl md:border md:border-b-0">
          <button
            type="button"
            onClick={() => setFeedScope('all')}
            className={cn(
              'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition',
              feedScope === 'all'
                ? 'bg-[#0F3D2E] text-white shadow-sm'
                : 'border border-slate-200 bg-white text-[#0F172A] hover:bg-slate-50',
            )}
          >
            Tất cả ({clubs.length})
          </button>

          {sortedClubs.map((club) => {
            const isActive = feedScope === club.id;
            const isPinned = pinSet.has(club.id);
            return (
              <button
                key={club.id}
                type="button"
                onClick={() => setFeedScope(club.id)}
                className={cn(
                  'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition',
                  isActive
                    ? 'bg-[#0F3D2E] text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-[#0F172A] hover:bg-slate-50',
                )}
              >
                {isPinned && (
                  <Star
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      isActive ? 'fill-[#C9A227] text-[#C9A227]' : 'fill-[#C9A227] text-[#C9A227]',
                    )}
                  />
                )}
                <span>{club.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 0 Clubs Empty Banner */}
      {clubs.length === 0 && (
        <div className="w-full rounded-none border-x-0 border-b border-[#E5E7EB] bg-white p-6 text-center md:rounded-2xl md:border md:shadow-sm">
          <h2 className="text-lg font-bold text-[#0F172A]">🎄 Mùa Giáng sinh này lên sân cùng đồng đội!</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Bạn chưa tham gia CLB nào. Khám phá và gia nhập CLB ngay để chia sẻ khoảnh khắc lễ hội, xem Stories 24h và rủ kèo cuối năm.
          </p>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Link
              href="/clubs"
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white hover:bg-[#165B43]"
            >
              <Users className="h-4 w-4 text-[#C9A227]" />
              Khám phá &amp; Gia nhập CLB
            </Link>
            <Link
              href="/tournaments"
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#C9A227] bg-[#FEF3C7]/60 px-5 text-sm font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]"
            >
              <Trophy className="h-4 w-4 text-[#C9A227]" />
              Trung tâm Giải đấu
            </Link>
          </div>
        </div>
      )}

      {/* Hero Wall only shown when viewing a specific single club */}
      {selectedClub && heroData && heroData.clubId === selectedClub.id && (
        <ClubHeroWall
          clubId={selectedClub.id}
          clubName={selectedClub.name}
          motto={heroData.motto}
          coverSignedUrl={heroData.coverSignedUrl}
          memberCount={selectedClub.member_count}
          banners={heroData.banners}
          activeTab="feed"
          isStaff={isStaff}
        />
      )}

      {/* Unified / Filtered Feed with 1-row Facebook Composer above Vertical Stories */}
      <ZaloFeedPanel
        clubIds={visibleClubIds}
        clubs={sortedClubs}
        defaultTargetClubId={defaultTargetClubId ?? undefined}
        isStaff={isStaff}
        topSlot={
          <StoriesBar
            clubIds={visibleClubIds}
            clubs={sortedClubs}
            defaultTargetClubId={defaultTargetClubId ?? undefined}
            onClubPosted={setLastPostedClubId}
          />
        }
        onSelectClub={(cid) => {
          if (clubs.some((c) => c.id === cid)) {
            setFeedScope(cid);
          }
        }}
        onClubPosted={setLastPostedClubId}
      />

      {/* Shared Club Switcher Sheet */}
      {switcherOpen && (
        <ClubSwitcherSheet
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          mode="feed"
          selectedScope={feedScope}
          onSelectScope={(scope) => setFeedScope(scope)}
        />
      )}
    </div>
  );
}

export function UnifiedFeedClient({
  clubs,
  initialClubSlug = null,
  initialCompose = null,
}: {
  clubs: ActiveClubSummary[];
  initialClubSlug?: string | null;
  initialCompose?: string | null;
}) {
  return (
    <ActiveClubProvider clubs={clubs}>
      <UnifiedFeedInner initialClubSlug={initialClubSlug} initialCompose={initialCompose} />
    </ActiveClubProvider>
  );
}
