'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
import { StoryComposerModal, type StorySticker } from '@/components/social/story-composer-modal';
import { StoryViewerModal, type StoryItem } from '@/components/social/story-viewer-modal';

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
  const [stories, setStories] = useState<StoryItem[]>([]);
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
      .select('id, club_id, author_user_id, media_path, media_type, duration_sec, caption, stickers, is_highlight, created_at')
      .is('deleted_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(36);

    const memberQuery = supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name, avatar_url');

    if (effectiveClubIds.length === 1) {
      storyQuery.eq('club_id', effectiveClubIds[0]);
      memberQuery.eq('club_id', effectiveClubIds[0]);
    } else {
      storyQuery.in('club_id', effectiveClubIds);
      memberQuery.in('club_id', effectiveClubIds);
    }

    const [{ data: storyRows }, { data: memberRows }, { data: viewRows }] = await Promise.all([
      storyQuery,
      memberQuery,
      user
        ? supabase
            .from('club_story_views')
            .select('story_id')
            .eq('viewer_user_id', user.id)
        : Promise.resolve({ data: [] }),
    ]);

    const memberMap = new Map((memberRows ?? []).map((m) => [m.user_id, m]));
    const nextViewed = new Set((viewRows ?? []).map((v) => v.story_id));
    setViewedIds(nextViewed);

    const hydrated = await Promise.all(
      (storyRows ?? []).map(async (s) => {
        const author = memberMap.get(s.author_user_id);
        const { data: signed } = await supabase.storage
          .from('club-media')
          .createSignedUrl(s.media_path, 3600);
        return {
          id: s.id,
          club_id: s.club_id,
          club_name: clubNameMap.get(s.club_id) ?? null,
          author_user_id: s.author_user_id,
          author_name: author?.display_name || 'Thành viên',
          author_avatar: author?.avatar_url ?? null,
          media_path: s.media_path,
          media_type: (s.media_type === 'video' ? 'video' : 'image') as 'image' | 'video',
          duration_sec: s.duration_sec,
          caption: s.caption,
          stickers: Array.isArray(s.stickers) ? (s.stickers as unknown as StorySticker[]) : [],
          is_highlight: s.is_highlight,
          created_at: s.created_at,
          signedUrl: signed?.signedUrl,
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

    setStories(hydrated);
  }, [effectiveClubIds, clubNameMap, supabase]);

  useEffect(() => {
    void loadStories();
  }, [loadStories]);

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
  );

  if (effectiveClubIds.length === 0) return null;

  return (
    <>
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-3.5 shadow-sm overflow-x-auto no-scrollbar">
        <div className="flex items-start gap-3">
          {/* Ô Tạo tin */}
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="flex flex-col items-center gap-1.5 shrink-0 w-[68px]"
          >
            <div className="relative w-14 h-14 rounded-full p-0.5 border-2 border-dashed border-[#0F3D2E] flex items-center justify-center bg-[#ECFDF5] overflow-hidden">
              <span className="text-base font-bold text-[#0F3D2E]">+</span>
              <span className="absolute bottom-0 right-0 w-5 h-5 rounded-full bg-[#0F3D2E] text-white border-2 border-white flex items-center justify-center">
                <Plus className="w-3.5 h-3.5" />
              </span>
            </div>
            <span className="text-[13px] font-semibold text-[#0F172A] truncate w-full text-center">
              Tạo tin
            </span>
          </button>

          {/* Danh sách Stories 24h */}
          {stories.map((st, idx) => {
            const isViewed = viewedIds.has(st.id);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setViewerIndex(idx)}
                className="flex flex-col items-center gap-1.5 shrink-0 w-[68px]"
              >
                <div
                  className={`w-14 h-14 rounded-full p-[2.5px] ${
                    isViewed
                      ? 'bg-slate-300'
                      : 'bg-gradient-to-tr from-[#0F3D2E] via-[#C9A227] to-[#C81E3A]'
                  }`}
                >
                  <div className="w-full h-full rounded-full border-2 border-white bg-slate-100 overflow-hidden flex items-center justify-center">
                    {st.author_avatar ? (
                      <img
                        src={st.author_avatar}
                        alt={st.author_name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-bold text-slate-700">
                        {st.author_name.charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-[13px] font-semibold text-[#0F172A] truncate w-full text-center">
                  {st.author_name}
                </span>
              </button>
            );
          })}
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
