'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { getCached, setCached } from '@/lib/client-cache';
import { resolveClubMediaDisplayUrl, resolveMediaUrl } from '@/lib/media/storage-adapter';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
import type { StorySticker } from '@/components/social/story-composer-modal';
import type { StoryItem } from '@/components/social/story-viewer-modal';

const StoryComposerModal = dynamic(
  () => import('@/components/social/story-composer-modal').then((m) => m.StoryComposerModal),
  { ssr: false },
);
const StoryViewerModal = dynamic(
  () => import('@/components/social/story-viewer-modal').then((m) => m.StoryViewerModal),
  { ssr: false },
);
import { SmartImage } from '@/components/ui/smart-image';
import { ChristmasHollyCorner } from '@/components/festive/christmas-decorations';

export function StoriesBar({
  clubId,
  clubIds,
  clubs,
  defaultTargetClubId,
  onClubPosted,
}: {
  clubId?: string;
  clubIds?: string[];
  clubs?: ActiveClubSummary[];
  defaultTargetClubId?: string;
  onClubPosted?: (clubId: string) => void;
}) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [authorFrames, setAuthorFrames] = useState<Map<string, AvatarFrameInfo>>(() => new Map());
  const [highlightPhotoUrl, setHighlightPhotoUrl] = useState<string | null>(null);
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set());
  const [composerOpen, setComposerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const effectiveClubIds = useMemo(() => {
    if (clubIds && clubIds.length > 0) return clubIds;
    return clubId ? [clubId] : [];
  }, [clubId, clubIds]);

  const clubNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clubs ?? []) {
      map.set(c.id, c.name);
    }
    return map;
  }, [clubs]);

  const targetClubId = defaultTargetClubId ?? clubId ?? effectiveClubIds[0] ?? '';

  const loadStories = useCallback(async () => {
    if (effectiveClubIds.length === 0) {
      setStories([]);
      return;
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user ?? null;
    if (user) {
      setCurrentUserId(user.id);
    }

    const storyQuery = supabase
      .from('club_stories')
      .select('id, club_id, author_user_id, media_path, thumbnail_path, media_type, duration_sec, caption, stickers, is_highlight, created_at')
      .is('deleted_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(36);

    const memberQuery = supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name, avatar_url');

    const memoryQuery = supabase
      .from('memory_photos')
      .select('storage_path')
      .order('created_at', { ascending: false })
      .limit(1);

    if (effectiveClubIds.length === 1) {
      storyQuery.eq('club_id', effectiveClubIds[0]);
      memberQuery.eq('club_id', effectiveClubIds[0]);
      memoryQuery.eq('club_id', effectiveClubIds[0]);
    } else {
      storyQuery.in('club_id', effectiveClubIds);
      memberQuery.in('club_id', effectiveClubIds);
      memoryQuery.in('club_id', effectiveClubIds);
    }

    const [{ data: storyRows }, { data: memberRows }, { data: viewRows }, { data: memoryRows }] = await Promise.all([
      storyQuery,
      memberQuery,
      user
        ? supabase
            .from('club_story_views')
            .select('story_id')
            .eq('viewer_user_id', user.id)
        : Promise.resolve({ data: [] }),
      memoryQuery,
    ]);

    if (memoryRows && memoryRows[0]?.storage_path) {
      const memUrl = await resolveClubMediaDisplayUrl(supabase, memoryRows[0].storage_path, 3600);
      setHighlightPhotoUrl(memUrl);
    } else {
      setHighlightPhotoUrl(null);
    }

    const memberMap = new Map((memberRows ?? []).map((m) => [m.user_id, m]));
    if (user) {
      const me = memberMap.get(user.id);
      if (me?.avatar_url) {
        setMyAvatar(resolveMediaUrl(me.avatar_url));
      }
    }
    const nextViewed = new Set((viewRows ?? []).map((v) => v.story_id));
    setViewedIds(nextViewed);

    const hydrated = await Promise.all(
      (storyRows ?? []).map(async (s) => {
        const author = memberMap.get(s.author_user_id);
        const [signedUrl, thumbnailSignedUrl] = await Promise.all([
          resolveClubMediaDisplayUrl(supabase, s.media_path, 3600),
          s.thumbnail_path
            ? resolveClubMediaDisplayUrl(supabase, s.thumbnail_path, 3600)
            : Promise.resolve(null),
        ]);
        return {
          id: s.id,
          club_id: s.club_id,
          club_name: clubNameMap.get(s.club_id) ?? null,
          author_user_id: s.author_user_id,
          author_name: author?.display_name || 'Thành viên',
          author_avatar: resolveMediaUrl(author?.avatar_url) ?? null,
          media_path: s.media_path,
          media_type: (s.media_type === 'video' ? 'video' : 'image') as 'image' | 'video',
          duration_sec: s.duration_sec,
          caption: s.caption,
          stickers: Array.isArray(s.stickers) ? (s.stickers as unknown as StorySticker[]) : [],
          is_highlight: s.is_highlight,
          created_at: s.created_at,
          signedUrl: signedUrl ?? undefined,
          thumbnailSignedUrl: thumbnailSignedUrl ?? undefined,
        };
      }),
    );

    // Sort unviewed stories first, then newest first
    hydrated.sort((a, b) => {
      const aViewed = nextViewed.has(a.id) ? 1 : 0;
      const bViewed = nextViewed.has(b.id) ? 1 : 0;
      if (aViewed !== bViewed) return aViewed - bViewed;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    const authorIds = (storyRows ?? []).map((s) => s.author_user_id).filter(Boolean);
    const frameMap = await fetchActiveFramesByUserIds(supabase, authorIds);
    setAuthorFrames(frameMap);

    setStories(hydrated);
    setCached(`stories:${effectiveClubIds.join(',')}`, hydrated);
  }, [effectiveClubIds, clubNameMap, supabase]);

  useEffect(() => {
    const cached = getCached<StoryItem[]>(`stories:${effectiveClubIds.join(',')}`, 60_000);
    if (cached && cached.length > 0) {
      setStories(cached);
    }
    void loadStories();
  }, [effectiveClubIds, loadStories]);

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail === 'story') {
        setComposerOpen(true);
      }
    };
    window.addEventListener('pickgo:open-composer', handler);
    return () => window.removeEventListener('pickgo:open-composer', handler);
  }, []);

  const realtimeKey =
    effectiveClubIds.length === 1
      ? `club-stories-${effectiveClubIds[0]}`
      : `club-stories-multi-${effectiveClubIds.length}`;
  useRealtimeResync(
    realtimeKey,
    loadStories,
    effectiveClubIds.length === 1
      ? [{ event: '*', table: 'club_stories', filter: `club_id=eq.${effectiveClubIds[0]}` }]
      : [{ event: '*', table: 'club_stories' }],
    400,
    300,
  );

  if (effectiveClubIds.length === 0) return null;

  const isCompactMode = stories.length <= 1;
  const cardHeightClass = isCompactMode ? 'h-[156px]' : 'h-[164px]';
  const highlightStoryIndex = stories.findIndex((s) => s.is_highlight);
  const highlightStory = highlightStoryIndex >= 0 ? stories[highlightStoryIndex] : null;
  const previewUrl = highlightStory?.signedUrl ?? highlightPhotoUrl;

  return (
    <>
      <div className="w-full bg-white py-3 px-3 border-b-[6px] border-slate-100 overflow-x-auto no-scrollbar md:rounded-2xl md:border md:border-slate-200/80 md:px-4 md:mb-3">
        <div className="flex items-stretch gap-2.5">
          {/* Thẻ Tạo tin dọc 9:16 kiểu Facebook */}
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className={`relative w-[104px] ${cardHeightClass} rounded-2xl shrink-0 overflow-hidden border border-[#C9A227]/40 bg-white flex flex-col text-left group active:scale-[0.98] transition`}
          >
            <div className="relative h-[66%] w-full bg-gradient-to-br from-[#0F3D2E] to-[#165B43] overflow-hidden flex items-center justify-center">
              <ChristmasHollyCorner position="top-right" className="w-12 h-9 opacity-85" />
              {myAvatar ? (
                <img
                  src={myAvatar}
                  alt="Tạo tin"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-white/15 border border-[#C9A227]/50 flex items-center justify-center text-xs font-bold text-[#FDE68A]">
                  24h
                </div>
              )}
            </div>
            <div className="relative flex-1 bg-white flex items-end justify-center pb-2.5 px-1.5">
              <span className="w-8 h-8 rounded-full bg-[#0F3D2E] text-white ring-2 ring-[#C9A227] ring-offset-2 ring-offset-white flex items-center justify-center absolute -top-4 left-1/2 -translate-x-1/2 shadow-sm">
                <Plus className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-slate-900 truncate">
                Tạo tin
              </span>
            </div>
          </button>

          {/* Các thẻ Story 24h dọc 9:16 */}
          {stories.map((st, idx) => {
            const isViewed = viewedIds.has(st.id);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setViewerIndex(idx)}
                className={`relative w-[104px] ${cardHeightClass} rounded-2xl shrink-0 overflow-hidden bg-slate-900 text-left group active:scale-[0.98] transition ${
                  isViewed
                    ? 'ring-1 ring-slate-200'
                    : 'ring-2 ring-[#C9A227]/75 shadow-[0_3px_10px_rgba(200,30,58,0.14)]'
                }`}
              >
                {st.thumbnailSignedUrl || st.signedUrl ? (
                  st.media_type === 'video' && !st.thumbnailSignedUrl ? (
                    <video
                      src={st.signedUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <SmartImage
                      thumbnailSrc={st.thumbnailSignedUrl}
                      fullSrc={st.signedUrl}
                      alt={st.author_name}
                      className="w-full h-full"
                      imgClassName="group-hover:scale-105 transition-transform"
                    />
                  )
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#0F3D2E] to-[#165B43]" />
                )}

                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/25" />

                {/* Top-left author avatar with festive Christmas gradient ring when unviewed */}
                <div
                  className={`absolute top-2 left-2 overflow-visible rounded-full p-[2px] ${
                    isViewed
                      ? 'bg-white/40 opacity-85'
                      : 'bg-gradient-to-tr from-[#C81E3A] via-[#C9A227] to-[#0F3D2E] shadow-[0_2px_8px_rgba(200,30,58,0.4)]'
                  }`}
                >
                  <AvatarWithFrame
                    src={st.author_avatar}
                    name={st.author_name}
                    size="xs"
                    frame={authorFrames.get(st.author_user_id) ?? null}
                  />
                </div>

                {/* Bottom-left white author name */}
                <span className="absolute bottom-2 left-2.5 right-2.5 text-xs font-semibold text-white drop-shadow line-clamp-2 leading-tight">
                  {st.author_name}
                </span>
              </button>
            );
          })}

          {/* Smart fill card khi CLB mới có 0-1 Story */}
          {isCompactMode && (
            previewUrl ? (
              <div className="relative flex-1 min-w-[160px] h-[156px] rounded-2xl overflow-hidden bg-gradient-to-br from-[#ECFDF5] via-white to-[#FEF3C7]/50 border border-dashed border-[#0F3D2E]/25 p-3 flex items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1 flex flex-col justify-between h-full">
                  <div>
                    <span className="inline-flex items-center rounded-full bg-[#C9A227]/20 px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                      ★ Khoảnh khắc nổi bật của CLB
                    </span>
                    <p className="text-xs font-semibold text-slate-800 mt-1.5 line-clamp-2">
                      Xem lại ảnh đẹp &amp; chia sẻ tin mới trong 24h
                    </p>
                  </div>
                  {highlightStory ? (
                    <button
                      type="button"
                      onClick={() => setViewerIndex(highlightStoryIndex)}
                      className="self-start px-3 py-1.5 rounded-xl bg-[#0F3D2E] text-white text-[11px] font-semibold"
                    >
                      Xem ngay
                    </button>
                  ) : (
                    <Link
                      href={targetClubId ? `/clubs/${targetClubId}/memories` : '/clubs'}
                      className="self-start px-3 py-1.5 rounded-xl bg-[#0F3D2E] text-white text-[11px] font-semibold"
                    >
                      Xem Bảo tàng
                    </Link>
                  )}
                </div>
                <img
                  src={previewUrl}
                  alt="Khoảnh khắc CLB"
                  className="w-16 h-full rounded-xl object-cover shrink-0 border border-white shadow-xs"
                />
              </div>
            ) : (
              <div className="flex-1 min-w-[170px] h-[156px] rounded-2xl bg-gradient-to-br from-[#ECFDF5] via-white to-[#FEF3C7]/50 border border-dashed border-[#0F3D2E]/25 p-3.5 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-bold text-[#0F3D2E]">
                    📸 Khoảnh khắc sân bóng 24h
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1 line-clamp-3 leading-snug">
                    Chia sẻ ảnh đánh sân, rủ kèo hoặc tỷ số vừa chốt cùng cả đội
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setComposerOpen(true)}
                  className="self-start inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-[11px] font-semibold transition"
                >
                  + Đăng tin ngay
                </button>
              </div>
            )
          )}
        </div>
      </div>

      {targetClubId && (
        <StoryComposerModal
          open={composerOpen}
          clubId={targetClubId}
          clubs={clubs}
          onClose={() => setComposerOpen(false)}
          onCreated={loadStories}
          onClubPosted={onClubPosted}
        />
      )}

      {viewerIndex !== null && stories.length > 0 && (
        <StoryViewerModal
          stories={stories}
          initialIndex={viewerIndex}
          currentUserId={currentUserId}
          onClose={() => {
            setViewerIndex(null);
            void loadStories();
          }}
          onRefresh={loadStories}
        />
      )}
    </>
  );
}
