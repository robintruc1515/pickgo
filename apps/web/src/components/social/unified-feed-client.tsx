'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Layers, Star, Trophy, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  ActiveClubProvider,
  formatClubRoleLabel,
  useActiveClub,
  type ActiveClubSummary,
} from '@/components/clubs/active-club-context';
import { ClubSwitcherSheet } from '@/components/clubs/club-switcher-sheet';
import { ClubHeroWall, type HeroTrophyBanner } from '@/components/social/club-hero-wall';
import { StoriesBar } from '@/components/social/stories-bar';
import { ZaloFeedPanel } from '@/components/social/zalo-feed-panel';
import { HeaderSnowfall } from '@/components/layout/header-snowfall';
import { cn } from '@/lib/utils';

function UnifiedFeedInner({
  initialClubSlug,
}: {
  initialClubSlug: string | null;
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
        if (clubRow.cover_url.startsWith('http')) {
          coverSignedUrl = clubRow.cover_url;
        } else {
          const { data: signed } = await supabase.storage
            .from('club-media')
            .createSignedUrl(clubRow.cover_url, 3600);
          coverSignedUrl = signed?.signedUrl ?? null;
        }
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
    <div className="mx-auto max-w-2xl space-y-3 pb-10">
      {/* Nordic Pine Header */}
      <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 py-4 text-white shadow-md">
        <HeaderSnowfall />
        <div className="relative z-10 flex items-center justify-between gap-3">
          {clubs.length === 0 ? (
            <div>
              <h1 className="text-xl font-bold text-white">Tường nhà PickGo</h1>
              <p className="text-sm text-white/85">
                Cộng đồng Pickleball &amp; Bảng tin CLB
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="group flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#C9A227] bg-black/20 text-[#C9A227]">
                {selectedClub?.logo_url ? (
                  <img
                    src={selectedClub.logo_url}
                    alt={selectedClub.name}
                    className="h-full w-full object-cover"
                  />
                ) : selectedClub ? (
                  <span className="text-base font-extrabold text-white">
                    {selectedClub.name.charAt(0).toUpperCase()}
                  </span>
                ) : (
                  <Layers className="h-5 w-5" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h1 className="truncate text-xl font-bold text-white">
                    {selectedClub
                      ? selectedClub.name
                      : `Tất cả CLB (${clubs.length})`}
                  </h1>
                  <ChevronDown className="h-5 w-5 shrink-0 text-[#C9A227] transition-transform group-hover:translate-y-0.5" />
                </div>
                <p className="truncate text-sm text-white/85">
                  {selectedClub
                    ? `${formatClubRoleLabel(selectedClub.role, selectedClub.functional_role)} • ${selectedClub.member_count} thành viên`
                    : 'Hiển thị gộp bài viết & Stories từ mọi CLB'}
                </p>
              </div>
            </button>
          )}
        </div>
      </header>

      {/* 1-Tap Quick Filter Chip Strip (>= 2 clubs) */}
      {clubs.length >= 2 && (
        <div className="flex items-center justify-start gap-2 overflow-x-auto no-scrollbar whitespace-nowrap px-1 py-1">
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
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 text-center shadow-sm">
          <h2 className="text-lg font-bold text-[#0F172A]">Bạn chưa tham gia CLB nào</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Khám phá và gia nhập CLB để kết nối cùng đồng đội, xem Stories 24h và đặt lịch lên sân.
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

      {/* Stories 24h (unified across visibleClubIds) */}
      <StoriesBar
        clubIds={visibleClubIds}
        clubs={sortedClubs}
        defaultTargetClubId={defaultTargetClubId ?? undefined}
        onClubPosted={setLastPostedClubId}
      />

      {/* Unified / Filtered Feed */}
      <ZaloFeedPanel
        clubIds={visibleClubIds}
        clubs={sortedClubs}
        defaultTargetClubId={defaultTargetClubId ?? undefined}
        isStaff={isStaff}
        onSelectClub={(cid) => {
          if (clubs.some((c) => c.id === cid)) {
            setFeedScope(cid);
          }
        }}
        onClubPosted={setLastPostedClubId}
      />

      {/* Shared Club Switcher Sheet */}
      <ClubSwitcherSheet
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        mode="feed"
        selectedScope={feedScope}
        onSelectScope={(scope) => setFeedScope(scope)}
      />
    </div>
  );
}

export function UnifiedFeedClient({
  clubs,
  initialClubSlug = null,
}: {
  clubs: ActiveClubSummary[];
  initialClubSlug?: string | null;
}) {
  return (
    <ActiveClubProvider clubs={clubs}>
      <UnifiedFeedInner initialClubSlug={initialClubSlug} />
    </ActiveClubProvider>
  );
}
