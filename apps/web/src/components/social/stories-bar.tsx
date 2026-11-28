'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { StoryComposerModal, type StorySticker } from '@/components/social/story-composer-modal';
import { StoryViewerModal, type StoryItem } from '@/components/social/story-viewer-modal';

export function StoriesBar({ clubId }: { clubId: string }) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set());
  const [composerOpen, setComposerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const loadStories = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      setCurrentUserId(user.id);
      const { data: prof } = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', user.id)
        .maybeSingle();
      setMyAvatar(prof?.avatar_url ?? null);
    }

    const [{ data: storyRows }, { data: memberRows }, { data: viewRows }] = await Promise.all([
      supabase
        .from('club_stories')
        .select('id, club_id, author_user_id, media_path, media_type, duration_sec, caption, stickers, is_highlight, created_at')
        .eq('club_id', clubId)
        .is('deleted_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name, avatar_url')
        .eq('club_id', clubId),
      user
        ? supabase
            .from('club_story_views')
            .select('story_id')
            .eq('viewer_user_id', user.id)
        : Promise.resolve({ data: [] }),
    ]);

    const memberMap = new Map((memberRows ?? []).map((m) => [m.user_id, m]));
    setViewedIds(new Set((viewRows ?? []).map((v) => v.story_id)));

    const hydrated = await Promise.all(
      (storyRows ?? []).map(async (s) => {
        const author = memberMap.get(s.author_user_id);
        const { data: signed } = await supabase.storage
          .from('club-media')
          .createSignedUrl(s.media_path, 3600);
        return {
          id: s.id,
          club_id: s.club_id,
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

    setStories(hydrated);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadStories();
  }, [loadStories]);

  useRealtimeResync(`club-stories-${clubId}`, loadStories, [
    { event: '*', table: 'club_stories', filter: `club_id=eq.${clubId}` },
  ]);

  return (
    <>
      <div className="bg-white rounded-2xl border border-gray-200 p-3 shadow-sm overflow-x-auto">
        <div className="flex items-start gap-3">
          {/* Ô Tạo tin */}
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="flex flex-col items-center gap-1.5 shrink-0 w-16"
          >
            <div className="relative w-14 h-14 rounded-full p-0.5 border-2 border-dashed border-[#0068FF] flex items-center justify-center bg-blue-50 overflow-hidden">
              {myAvatar ? (
                <img src={myAvatar} alt="Tạo tin" className="w-full h-full rounded-full object-cover" />
              ) : (
                <span className="text-base font-bold text-[#0068FF]">+</span>
              )}
              <span className="absolute bottom-0 right-0 w-5 h-5 rounded-full bg-[#0068FF] text-white border-2 border-white flex items-center justify-center">
                <Plus className="w-3.5 h-3.5" />
              </span>
            </div>
            <span className="text-[11px] font-semibold text-gray-700 truncate w-full text-center">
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
                className="flex flex-col items-center gap-1.5 shrink-0 w-16"
              >
                <div
                  className={`w-14 h-14 rounded-full p-[2.5px] ${
                    isViewed
                      ? 'bg-gray-300'
                      : 'bg-gradient-to-tr from-[#0068FF] via-purple-500 to-orange-500'
                  }`}
                >
                  <div className="w-full h-full rounded-full border-2 border-white bg-gray-100 overflow-hidden flex items-center justify-center">
                    {st.author_avatar ? (
                      <img
                        src={st.author_avatar}
                        alt={st.author_name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-bold text-gray-700">
                        {st.author_name.charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-[11px] font-medium text-gray-700 truncate w-full text-center">
                  {st.author_name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <StoryComposerModal
        open={composerOpen}
        clubId={clubId}
        onClose={() => setComposerOpen(false)}
        onCreated={loadStories}
      />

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
