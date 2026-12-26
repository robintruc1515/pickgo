'use client';

import { useEffect, useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  X,
  Eye,
  Flag,
  Star,
  Send,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  MoreHorizontal,
  Pencil,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import type { StorySticker } from '@/components/social/story-composer-modal';
import { EditStorySheet } from '@/components/social/EditStorySheet';
const UgcReportBlockModal = dynamic(
  () => import('@/components/social/UgcReportBlockModal').then((m) => m.UgcReportBlockModal),
  { ssr: false },
);
import { UserProfileLink } from '@/components/UserProfileLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface StoryItem {
  id: string;
  club_id: string;
  club_name?: string | null;
  author_user_id: string;
  author_name: string;
  author_avatar: string | null;
  media_path: string;
  media_type: 'image' | 'video';
  thumbnailSignedUrl?: string;
  duration_sec: number;
  caption: string | null;
  stickers: StorySticker[];
  is_highlight: boolean;
  highlight_title?: string | null;
  created_at: string;
  edited_at?: string | null;
  signedUrl?: string;
}

const STORY_EMOJIS = ['❤️', '🔥', '👏', '😂', '🏆'];

export function StoryViewerModal({
  stories,
  initialIndex,
  currentUserId,
  onClose,
  onRefresh,
}: {
  stories: StoryItem[];
  initialIndex: number;
  currentUserId: string | null;
  onClose: () => void;
  onRefresh?: () => void | Promise<void>;
}) {
  const supabase = createClient();
  const [index, setIndex] = useState(initialIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [floatingEmoji, setFloatingEmoji] = useState<string | null>(null);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [storyOverrides, setStoryOverrides] = useState<Record<string, Partial<StoryItem>>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [viewCount, setViewCount] = useState(0);
  const [viewersList, setViewersList] = useState<Array<{ viewer_user_id: string; viewed_at: string }>>([]);
  const [rsvpDone, setRsvpDone] = useState(false);

  const rawStory = stories[index];
  const story = rawStory ? { ...rawStory, ...(storyOverrides[rawStory.id] ?? {}) } : undefined;

  const markViewed = useCallback(
    async (storyId: string) => {
      if (!currentUserId) return;
      await supabase
        .from('club_story_views')
        .upsert({ story_id: storyId, viewer_user_id: currentUserId }, { onConflict: 'story_id,viewer_user_id' });
    },
    [currentUserId, supabase],
  );

  useEffect(() => {
    if (!story) return;
    setProgress(0);
    setRsvpDone(false);
    void markViewed(story.id);

    if (story.author_user_id === currentUserId) {
      void supabase
        .from('club_story_views')
        .select('viewer_user_id, viewed_at')
        .eq('story_id', story.id)
        .then(({ data }) => {
          setViewersList(data ?? []);
          setViewCount(data?.length ?? 0);
        });
    }
  }, [story, currentUserId, markViewed, supabase]);

  useEffect(() => {
    if (!story || paused || viewersOpen || menuOpen || editOpen || reportOpen) return;
    const durationMs = Math.max(3, story.duration_sec || 5) * 1000;
    const stepMs = 50;
    const timer = setInterval(() => {
      setProgress((prev) => {
        const next = prev + (stepMs / durationMs) * 100;
        if (next >= 100) {
          if (index < stories.length - 1) {
            setIndex((i) => i + 1);
          } else {
            onClose();
          }
          return 0;
        }
        return next;
      });
    }, stepMs);

    return () => clearInterval(timer);
  }, [story, paused, viewersOpen, menuOpen, editOpen, index, stories.length, onClose]);

  if (!story) return null;

  const isAuthor = story.author_user_id === currentUserId;

  const handleReact = async (emoji: string) => {
    if (!currentUserId) return;
    setFloatingEmoji(emoji);
    setTimeout(() => setFloatingEmoji(null), 900);
    await supabase.from('club_story_reactions').insert({
      story_id: story.id,
      user_id: currentUserId,
      emoji,
    });
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !currentUserId) return;
    await supabase.from('club_story_reactions').insert({
      story_id: story.id,
      user_id: currentUserId,
      emoji: '💬',
      reply_text: replyText.trim(),
    });
    setReplyText('');
    setFloatingEmoji('💬');
    setTimeout(() => setFloatingEmoji(null), 900);
  };

  const handleToggleHighlight = async () => {
    if (!isAuthor) return;
    await supabase
      .from('club_stories')
      .update({
        is_highlight: !story.is_highlight,
        highlight_title: !story.is_highlight ? 'Khoảnh khắc' : null,
      })
      .eq('id', story.id);
    if (onRefresh) void onRefresh();
  };

  const handleStickerRsvp = async (activityId: string) => {
    if (!currentUserId) return;
    let { data: playerRow } = await supabase
      .from('players')
      .select('id')
      .eq('club_id', story.club_id)
      .eq('profile_id', currentUserId)
      .maybeSingle();

    if (!playerRow) {
      const { data: created } = await supabase
        .from('players')
        .insert({ club_id: story.club_id, profile_id: currentUserId, name: 'Thành viên' })
        .select('id')
        .single();
      playerRow = created;
    }

    if (playerRow) {
      await supabase.from('club_activity_rsvps').upsert(
        { activity_id: activityId, player_id: playerRow.id, user_id: currentUserId, status: 'going' },
        { onConflict: 'activity_id,player_id' },
      );
      setRsvpDone(true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between text-white select-none">
      {/* Progress bars */}
      <div className="px-3 pt-3 space-y-2 z-20">
        <div className="flex gap-1">
          {stories.map((s, i) => (
            <div key={s.id} className="h-1 flex-1 rounded-full bg-white/30 overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-75"
                style={{
                  width: i < index ? '100%' : i === index ? `${progress}%` : '0%',
                }}
              />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <UserProfileLink
            userId={story.author_user_id}
            onClick={onClose}
            className="flex items-center gap-2.5 min-w-0"
          >
            <div className="w-9 h-9 rounded-full bg-white/20 overflow-hidden flex items-center justify-center font-bold text-sm">
              {story.author_avatar ? (
                <img src={resolveMediaUrl(story.author_avatar) ?? undefined} alt="" className="w-full h-full object-cover" />
              ) : (
                story.author_name.charAt(0).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-sm font-bold truncate hover:underline">{story.author_name}</p>
                {story.club_name && (
                  <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold text-emerald-200">
                    {story.club_name}
                  </span>
                )}
              </div>
              <p className="text-xs text-white/75">
                {new Date(story.created_at).toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {story.edited_at ? ' • Đã chỉnh sửa' : ''}
              </p>
            </div>
          </UserProfileLink>

          <div className="flex items-center gap-1 shrink-0 relative">
            {!isAuthor && (
              <button
                type="button"
                data-testid="story-report-btn"
                onClick={() => setReportOpen(true)}
                aria-label="Báo cáo tin 24h"
                className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-rose-500/40 flex items-center justify-center text-white/90"
              >
                <Flag className="w-4 h-4" />
              </button>
            )}
            {isAuthor && (
              <>
                <button
                  type="button"
                  data-testid="story-menu-btn"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Tùy chọn tin"
                  className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>
                {menuOpen && (
                  <div className="absolute right-12 top-12 z-40 w-44 rounded-xl bg-white text-slate-900 shadow-2xl border border-slate-100 py-1 text-xs font-bold">
                    <button
                      type="button"
                      data-testid="story-edit-btn"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditOpen(true);
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-2 hover:bg-[#ECFDF5] text-[#0F3D2E]"
                    >
                      <Pencil className="w-4 h-4" /> Chỉnh sửa
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void handleToggleHighlight();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-2 hover:bg-slate-50 text-slate-700"
                    >
                      <Star className="w-4 h-4 text-[#C9A227]" />
                      {story.is_highlight ? 'Bỏ Highlight' : 'Lưu Highlight'}
                    </button>
                  </div>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Media Stage */}
      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden my-2"
        onMouseDown={() => setPaused(true)}
        onMouseUp={() => setPaused(false)}
        onTouchStart={() => setPaused(true)}
        onTouchEnd={() => setPaused(false)}
      >
        {story.signedUrl &&
          (story.media_type === 'video' ? (
            <video
              src={story.signedUrl}
              autoPlay
              playsInline
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <img
              src={story.signedUrl}
              alt={story.caption || 'Story'}
              className="max-h-full max-w-full object-contain"
            />
          ))}

        {/* Tap zones */}
        <button
          type="button"
          onClick={() => index > 0 && setIndex((i) => i - 1)}
          className="absolute inset-y-0 left-0 w-1/4 z-10 flex items-center justify-start pl-2 opacity-0 hover:opacity-100"
          aria-label="Tin trước"
        >
          <ChevronLeft className="w-7 h-7 bg-black/40 rounded-full p-1" />
        </button>
        <button
          type="button"
          onClick={() => (index < stories.length - 1 ? setIndex((i) => i + 1) : onClose())}
          className="absolute inset-y-0 right-0 w-1/4 z-10 flex items-center justify-end pr-2 opacity-0 hover:opacity-100"
          aria-label="Tin tiếp"
        >
          <ChevronRight className="w-7 h-7 bg-black/40 rounded-full p-1" />
        </button>

        {/* Interactive Pickleball Stickers */}
        {(story.stickers ?? []).map((st) => (
          <div
            key={st.id}
            style={{ left: `${st.posX}%`, top: `${st.posY}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 z-20"
          >
            {st.type === 'tournament_invite' && st.tournamentSlug ? (
              <Link
                href={`/register/${st.tournamentSlug}`}
                onClick={onClose}
                className="block bg-white text-gray-900 px-3.5 py-2 rounded-2xl shadow-xl text-center space-y-1 border border-amber-200"
              >
                <div className="text-xs font-bold">{st.label}</div>
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#0F3D2E] text-white text-[11px] font-semibold">
                  {st.sublabel || 'Đăng ký ngay'}
                </span>
              </Link>
            ) : st.type === 'activity_rsvp' && st.activityId ? (
              <button
                type="button"
                onClick={() => void handleStickerRsvp(st.activityId!)}
                className="bg-white text-gray-900 px-3.5 py-2 rounded-2xl shadow-xl text-center space-y-1 border border-[#0F3D2E]/20"
              >
                <div className="text-xs font-bold">{st.label}</div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-green-600 text-white text-[11px] font-semibold">
                  {rsvpDone ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" /> Đã điểm danh!
                    </>
                  ) : (
                    'Điểm danh 1 chạm'
                  )}
                </span>
              </button>
            ) : (
              <div className="bg-white/95 text-gray-900 px-3 py-1.5 rounded-xl shadow-lg text-xs font-bold">
                {st.label}
              </div>
            )}
          </div>
        ))}

        {floatingEmoji && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30">
            <span className="text-6xl animate-bounce">{floatingEmoji}</span>
          </div>
        )}

        {story.caption && (
          <div className="absolute bottom-3 inset-x-4 text-center z-20">
            <span className="inline-block bg-black/60 backdrop-blur px-3.5 py-1.5 rounded-xl text-sm">
              {story.caption}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="p-3 bg-gradient-to-t from-black/90 to-transparent space-y-2 z-20">
        {isAuthor ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setViewersOpen((v) => !v)}
              className="min-h-[48px] px-4 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Eye className="w-4 h-4" />
              {viewCount} người đã xem
            </button>
            <button
              type="button"
              onClick={() => void handleToggleHighlight()}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                story.is_highlight ? 'bg-amber-500 text-white' : 'bg-white/15 hover:bg-white/25'
              }`}
            >
              <Star className="w-4 h-4" />
              {story.is_highlight ? 'Đã lưu Highlight' : 'Lưu Tin nổi bật'}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <form onSubmit={handleSendReply} className="flex-1 flex gap-1.5">
              <Input
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Gửi lời nhắn..."
                className="bg-white/15 border-white/20 text-white placeholder:text-white/70 h-11"
              />
              {replyText.trim() && (
                <Button type="submit" className="min-h-[44px] bg-[#0F3D2E]">
                  <Send className="w-4 h-4" />
                </Button>
              )}
            </form>
            <div className="flex items-center gap-1">
              {STORY_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => void handleReact(em)}
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/25 text-lg flex items-center justify-center"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Viewers drawer */}
      {viewersOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-white text-gray-900 rounded-t-2xl p-4 max-h-[50vh] overflow-y-auto space-y-2">
          <div className="flex items-center justify-between border-b pb-2">
            <h4 className="font-bold text-sm">Người đã xem ({viewCount})</h4>
            <button type="button" onClick={() => setViewersOpen(false)}>
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>
          {viewersList.length === 0 ? (
            <p className="text-xs text-gray-500 py-4 text-center">Chưa có ai xem tin này.</p>
          ) : (
            viewersList.map((v) => (
              <UserProfileLink
                key={v.viewer_user_id}
                userId={v.viewer_user_id}
                onClick={onClose}
                className="text-xs py-1.5 flex justify-between hover:text-[#0F3D2E]"
              >
                <span className="font-medium hover:underline">Thành viên CLB</span>
                <span className="text-gray-400">
                  {new Date(v.viewed_at).toLocaleTimeString('vi-VN')}
                </span>
              </UserProfileLink>
            ))
          )}
        </div>
      )}

      {editOpen && (
        <EditStorySheet
          open={editOpen}
          story={story}
          onClose={() => setEditOpen(false)}
          onSaved={(patch) => {
            setStoryOverrides((prev) => ({
              ...prev,
              [story.id]: {
                caption: patch.caption,
                is_highlight: patch.is_highlight,
                highlight_title: patch.highlight_title,
                stickers: patch.stickers,
                edited_at: patch.edited_at,
              },
            }));
            setToastMsg('✓ Đã cập nhật tin 24h');
            setTimeout(() => setToastMsg(null), 2400);
            if (onRefresh) void onRefresh();
          }}
        />
      )}

      {reportOpen && story && (
        <UgcReportBlockModal
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          targetType="club_story"
          targetId={story.id}
          reportedUserId={story.author_user_id}
          reportedUserName={story.author_name}
        />
      )}

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[110] rounded-full bg-[#0F3D2E] text-white px-4 py-2 text-xs font-bold shadow-xl border border-[#C9A227]/50 whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
