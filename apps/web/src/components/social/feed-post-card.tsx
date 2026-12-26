'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { UserProfileLink } from '@/components/UserProfileLink';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { SmartImage } from '@/components/ui/smart-image';
import {
  detectMediaOrientation,
  getFeedMediaFrameClasses,
  type MediaOrientation,
} from '@/lib/media/feed-media-layout';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { getBatchedSignedUrl } from '@/lib/storage/signed-url-batcher';
import {
  EditPostModal,
  type EditedPostSavedPatch,
} from '@/components/social/edit-post-modal';
const UgcReportBlockModal = dynamic(
  () => import('@/components/social/UgcReportBlockModal').then((m) => m.UgcReportBlockModal),
  { ssr: false },
);
import { buildPublicAppUrl } from '@/lib/app-url';
import {
  ThumbsUp,
  MessageCircle,
  Share2,
  Bookmark,
  MoreHorizontal,
  Pin,
  Pencil,
  Trash2,
  Flag,
  Globe,
  Lock,
  User,
  Trophy,
  Calendar,
  MapPin,
  Users,
  Send,
  X,
  Check,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { PollCard } from '@/components/social/poll-card';
import { WaterFeedCard } from '@/components/water/water-feed-card';
import type { WaterMatchCardSharePayload } from '@/lib/water/types';
import {
  MentionTextarea,
  renderMentionText,
  type MentionMember,
  type MentionSelection,
} from '@/components/social/mention-textarea';
import {
  encodeMentionsInText,
  stripMentionTokensToPlainText,
} from '@/lib/social/mention-utils';
import {
  FacebookTaggedPeopleInline,
  TaggedPeopleListModal,
  type TaggedPersonItem,
} from '@/components/social/tag-people-sheet';
import {
  formatVenueAreaLabel,
  VenueDetailModal,
} from '@/components/social/venue-checkin-sheet';
import { cn, STATUS_LABELS } from '@/lib/utils';

const FEED_REACTIONS: Array<{ key: string; icon: string; label: string }> = [
  { key: 'like', icon: '👍', label: 'Thích' },
  { key: 'love', icon: '❤️', label: 'Yêu thích' },
  { key: 'fire', icon: '🔥', label: 'Cháy sân' },
  { key: 'trophy', icon: '🏆', label: 'Đỉnh cao' },
  { key: 'haha', icon: '😂', label: 'Haha' },
  { key: 'wow', icon: '😮', label: 'Wow' },
];

export interface FeedMediaItem {
  id: string;
  storage_path: string;
  thumbnail_path?: string | null;
  media_type: string;
  signedUrl?: string;
  thumbnailSignedUrl?: string;
  tags: Array<{
    id: string;
    tagged_user_id: string | null;
    display_name: string;
    pos_x: number;
    pos_y: number;
  }>;
}

export interface FeedCommentItem {
  id: string;
  user_id: string;
  parent_comment_id: string | null;
  content: string;
  created_at: string;
  author_name: string;
}

export interface FeedPostData {
  id: string;
  club_id: string;
  club_name?: string | null;
  author_user_id: string;
  author_name: string;
  author_avatar: string | null;
  author_frame?: AvatarFrameInfo | null;
  post_type: string;
  content: string;
  is_pinned: boolean;
  visibility: string;
  location_label: string | null;
  venue_id?: string | null;
  checkin_venue_name?: string | null;
  checkin_area?: string | null;
  venue?: {
    id: string;
    name: string;
    address: string | null;
    district: string | null;
    city: string;
    lat: number | null;
    lng: number | null;
    is_verified: boolean;
    usage_count: number;
  } | null;
  tagged_users?: TaggedPersonItem[];
  feeling_tag: string | null;
  share_count: number;
  created_at: string;
  edited_at?: string | null;
  poll_id: string | null;
  metadata?: Record<string, unknown> | null;
  tournament?: {
    id: string;
    name: string;
    slug: string;
    status: string;
    start_date: string;
    location: string;
  } | null;
  media: FeedMediaItem[];
  reactions: Array<{ user_id: string; emoji: string }>;
  comments: FeedCommentItem[];
  isBookmarked: boolean;
  isMentioned: boolean;
}

export function FeedPostCard({
  post,
  priority = false,
  currentUserId,
  isStaff,
  members,
  onReload,
  onSelectClub,
  onPostUpdated,
}: {
  post: FeedPostData;
  priority?: boolean;
  currentUserId: string | null;
  isStaff: boolean;
  members: MentionMember[];
  onReload: () => void | Promise<void>;
  onSelectClub?: (clubId: string) => void;
  onPostUpdated?: (postId: string, patch: Partial<FeedPostData>) => void;
}) {
  const supabase = createClient();
  const [activeSlide, setActiveSlide] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [resolvedFullUrls, setResolvedFullUrls] = useState<Record<string, string>>({});
  const [mediaOrientations, setMediaOrientations] = useState<
    Record<string, MediaOrientation>
  >({});
  const lightboxTouchStartXRef = useRef<number | null>(null);
  const [showTags, setShowTags] = useState(false);
  const [heartBurst, setHeartBurst] = useState(false);
  const lastTapRef = useRef(0);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentMentions, setCommentMentions] = useState<MentionSelection>({
    mentionedUserIds: [],
    isMentionAll: false,
    mentionedUsers: [],
  });
  const [replyParentId, setReplyParentId] = useState<string | null>(null);
  const [postingComment, setPostingComment] = useState(false);
  const [interactionError, setInteractionError] = useState<string | null>(null);
  const [taggedListOpen, setTaggedListOpen] = useState(false);
  const [venueDetailOpen, setVenueDetailOpen] = useState(false);
  const articleRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const targetPostId = new URLSearchParams(window.location.search).get('post');
    if (targetPostId === post.id && articleRef.current) {
      articleRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [post.id]);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [selectedInvitees, setSelectedInvitees] = useState<string[]>([]);
  const [inviteMessage, setInviteMessage] = useState('Đánh giải này chung cặp không?');
  const [sendingInvites, setSendingInvites] = useState(false);

  const imageMedia = useMemo(
    () =>
      post.media.filter(
        (m) =>
          m.media_type !== 'video' &&
          Boolean(m.thumbnailSignedUrl || m.signedUrl || m.storage_path),
      ),
    [post.media],
  );
  const activeLightboxMedia =
    lightboxIndex !== null ? imageMedia[lightboxIndex] ?? null : null;

  // Lazily sign full-resolution .webp ONLY when the user opens Lightbox or Post Detail Modal
  useEffect(() => {
    const targets: FeedMediaItem[] = [];
    if (activeLightboxMedia) {
      targets.push(activeLightboxMedia);
    }
    if (detailOpen) {
      for (const m of post.media) {
        if (m.media_type !== 'video') targets.push(m);
      }
    }
    const missing = targets.filter(
      (m) => m.storage_path && !m.signedUrl && !resolvedFullUrls[m.id],
    );
    if (missing.length === 0) return;

    let cancelled = false;
    for (const m of missing) {
      void getBatchedSignedUrl('club-media', m.storage_path, { supabase }).then((url) => {
        if (!cancelled && url) {
          setResolvedFullUrls((prev) => (prev[m.id] === url ? prev : { ...prev, [m.id]: url }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [activeLightboxMedia, detailOpen, post.media, resolvedFullUrls, supabase]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowLeft') {
        setLightboxIndex((cur) =>
          cur !== null && cur > 0 ? cur - 1 : cur,
        );
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((cur) =>
          cur !== null && cur < imageMedia.length - 1 ? cur + 1 : cur,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [lightboxIndex, imageMedia.length]);
  const [inviteResult, setInviteResult] = useState('');
  const [shareCopied, setShareCopied] = useState(false);

  const myReaction = post.reactions.find((r) => r.user_id === currentUserId)?.emoji ?? null;

  const reactCounts = new Map<string, number>();
  for (const r of post.reactions) {
    reactCounts.set(r.emoji, (reactCounts.get(r.emoji) ?? 0) + 1);
  }
  const topReacts = Array.from(reactCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const handleReact = async (emoji: string) => {
    if (!currentUserId) return;
    setReactPickerOpen(false);
    setInteractionError(null);
    if (myReaction === emoji) {
      const { error } = await supabase
        .from('club_post_reactions')
        .delete()
        .eq('post_id', post.id)
        .eq('user_id', currentUserId);
      if (error) {
        setInteractionError('Không thể bỏ cảm xúc lúc này.');
        return;
      }
    } else {
      const { error } = await supabase.from('club_post_reactions').upsert(
        { post_id: post.id, user_id: currentUserId, emoji },
        { onConflict: 'post_id,user_id' },
      );
      if (error) {
        setInteractionError('Bạn không thể thả cảm xúc cho bài viết này.');
        return;
      }
    }
    void onReload();
  };

  const handleDoubleTapMedia = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      setHeartBurst(true);
      setTimeout(() => setHeartBurst(false), 750);
      if (myReaction !== 'love') {
        void handleReact('love');
      }
    }
    lastTapRef.current = now;
  };

  const handleToggleBookmark = async () => {
    if (!currentUserId) return;
    if (post.isBookmarked) {
      await supabase
        .from('club_post_bookmarks')
        .delete()
        .eq('post_id', post.id)
        .eq('user_id', currentUserId);
    } else {
      await supabase
        .from('club_post_bookmarks')
        .insert({ post_id: post.id, user_id: currentUserId });
    }
    void onReload();
  };

  const handleTogglePin = async () => {
    setMenuOpen(false);
    if (!isStaff) return;
    await supabase.from('club_posts').update({ is_pinned: !post.is_pinned }).eq('id', post.id);
    void onReload();
  };

  const handleDeletePost = async () => {
    setMenuOpen(false);
    await supabase
      .from('club_posts')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', post.id);
    void onReload();
  };

  const submitComment = async () => {
    if (!commentText.trim() || !currentUserId || postingComment) return;
    setPostingComment(true);
    setInteractionError(null);
    try {
      const { encodedText, activeUserIds, isMentionAll } = encodeMentionsInText(
        commentText.trim(),
        commentMentions.mentionedUsers ?? [],
      );

      const { data: createdComment, error } = await supabase
        .from('club_post_comments')
        .insert({
          post_id: post.id,
          user_id: currentUserId,
          parent_comment_id: replyParentId,
          content: encodedText,
        })
        .select('id')
        .single();

      if (error || !createdComment) {
        setInteractionError('Bạn không thể bình luận bài viết này.');
        return;
      }

      const mentionRows: Array<{
        club_id: string;
        source_type: string;
        source_id: string;
        mentioned_user_id: string | null;
        is_mention_all: boolean;
        created_by: string;
      }> = [];
      if ((commentMentions.isMentionAll || isMentionAll) && isStaff) {
        mentionRows.push({
          club_id: post.club_id,
          source_type: 'comment',
          source_id: createdComment.id,
          mentioned_user_id: null,
          is_mention_all: true,
          created_by: currentUserId,
        });
      }
      const effectiveIds =
        activeUserIds.length > 0 ? activeUserIds : commentMentions.mentionedUserIds;
      for (const uid of effectiveIds) {
        if (uid === currentUserId) continue;
        mentionRows.push({
          club_id: post.club_id,
          source_type: 'comment',
          source_id: createdComment.id,
          mentioned_user_id: uid,
          is_mention_all: false,
          created_by: currentUserId,
        });
      }
      if (mentionRows.length > 0) {
        await supabase.from('club_mentions').insert(mentionRows);
      }

      setCommentText('');
      setCommentMentions({ mentionedUserIds: [], isMentionAll: false, mentionedUsers: [] });
      setReplyParentId(null);
      await onReload();
    } finally {
      setPostingComment(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitComment();
  };

  const handleRemoveUserTag = async (taggedUserId: string) => {
    await supabase
      .from('club_post_user_tags')
      .delete()
      .eq('post_id', post.id)
      .eq('tagged_user_id', taggedUserId);
    await onReload();
  };

  const handleShare = async () => {
    const url = buildPublicAppUrl(`/clubs/${post.club_id}/feed`);
    const cleanContent = stripMentionTokensToPlainText(post.content);
    const text = `🏓 ${post.author_name}: ${cleanContent}\n👉 Xem trên PickGo: ${url}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
    await supabase
      .from('club_posts')
      .update({ share_count: (post.share_count ?? 0) + 1 })
      .eq('id', post.id);
  };

  const handleSendInvites = async () => {
    if (!post.tournament || selectedInvitees.length === 0) return;
    setSendingInvites(true);
    setInviteResult('');
    try {
      const { data, error } = await supabase.rpc('send_tournament_invites', {
        p_club_id: post.club_id,
        p_tournament_id: post.tournament.id,
        p_invitee_user_ids: selectedInvitees,
        p_post_id: post.id,
        p_message: inviteMessage.trim() || null,
      });
      if (error) {
        setInviteResult(`Lỗi: ${error.message}`);
      } else {
        const res = data as { sent_count?: number } | null;
        setInviteResult(`Đã gửi lời mời tới ${res?.sent_count ?? selectedInvitees.length} đồng đội!`);
        setSelectedInvitees([]);
      }
    } finally {
      setSendingInvites(false);
    }
  };

  const taggedUsers = post.tagged_users ?? [];
  const checkinDisplayName =
    post.checkin_venue_name || post.venue?.name || post.location_label || null;
  const checkinAreaDisplay =
    post.checkin_area ||
    (post.venue ? formatVenueAreaLabel(post.venue.district, post.venue.city) : null);

  return (
    <article
      ref={articleRef}
      id={`feed-post-${post.id}`}
      data-testid="feed-post-card"
      className={`w-full rounded-none border-x-0 bg-white md:rounded-2xl md:border md:border-slate-200/80 overflow-hidden ${
        post.isMentioned ? 'ring-2 ring-amber-400' : ''
      }`}
    >
      {/* Header Facebook-style */}
      <div className="p-3.5 flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <Link
            href={`/members/${post.author_user_id}`}
            className="shrink-0 p-0.5 overflow-visible"
          >
            <AvatarWithFrame
              src={post.author_avatar}
              name={post.author_name}
              size="md"
              frame={post.author_frame}
            />
          </Link>
          <div className="min-w-0">
            <div
              data-testid="feed-post-header-headline"
              className="text-[15px] sm:text-base leading-snug text-[#0F172A]"
            >
              <Link
                href={`/members/${post.author_user_id}`}
                className="font-bold text-[#0F172A] hover:underline"
              >
                {post.author_name}
              </Link>
              <FacebookTaggedPeopleInline
                taggedPeople={taggedUsers}
                interactiveLinks
                onOpenOthersList={() => setTaggedListOpen(true)}
              />
              {post.feeling_tag && (
                <span className="text-[14px] sm:text-[15px] text-slate-600">
                  {' '}
                  đang cảm thấy <strong>{post.feeling_tag}</strong>
                </span>
              )}
              {checkinDisplayName && (
                <span className="text-[14px] sm:text-[15px] text-slate-600">
                  {' '}
                  đang ở tại{' '}
                  <button
                    type="button"
                    data-testid="feed-post-checkin-venue-btn"
                    onClick={() => setVenueDetailOpen(true)}
                    className="font-bold text-[#0F3D2E] hover:underline text-left inline"
                  >
                    📍 {checkinDisplayName}
                  </button>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-slate-500 mt-0.5">
              <span>{new Date(post.created_at).toLocaleString('vi-VN')}</span>
              {post.edited_at && (
                <>
                  <span>•</span>
                  <span className="italic text-slate-500" data-testid="feed-post-edited-badge">
                    Đã chỉnh sửa
                  </span>
                </>
              )}
              {post.club_name && (
                <>
                  <span>•</span>
                  {onSelectClub ? (
                    <button
                      type="button"
                      onClick={() => onSelectClub(post.club_id)}
                      className="font-semibold text-[#0F3D2E] hover:underline text-left truncate max-w-[180px]"
                    >
                      {post.club_name}
                    </button>
                  ) : (
                    <Link
                      href={`/clubs/${post.club_id}/feed`}
                      className="font-semibold text-[#0F3D2E] hover:underline truncate max-w-[180px]"
                    >
                      {post.club_name}
                    </Link>
                  )}
                </>
              )}
              <span>•</span>
              {post.visibility === 'public_community' ? (
                <span className="inline-flex items-center gap-0.5 text-[#0F3D2E] font-medium">
                  <Globe className="w-3.5 h-3.5" /> Cộng đồng
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5">
                  <Lock className="w-3.5 h-3.5" /> Nội bộ CLB
                </span>
              )}
              {post.is_pinned && <Badge variant="warning">Đã ghim</Badge>}
            </div>
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-10 z-20 w-48 rounded-xl bg-white border shadow-xl py-1 text-xs font-semibold">
              {post.author_user_id === currentUserId && (
                <button
                  type="button"
                  data-testid="feed-post-edit-btn"
                  onClick={() => {
                    setMenuOpen(false);
                    setEditOpen(true);
                  }}
                  className="w-full px-3.5 min-h-[44px] flex items-center gap-2 hover:bg-[#ECFDF5] text-[#0F3D2E]"
                >
                  <Pencil className="w-4 h-4" />
                  Chỉnh sửa bài viết
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setDetailOpen(true);
                }}
                className="w-full px-3.5 min-h-[44px] flex items-center gap-2 hover:bg-gray-50"
              >
                <MessageCircle className="w-4 h-4 text-[#0F3D2E]" />
                Xem chi tiết
              </button>
              {isStaff && (
                <button
                  type="button"
                  onClick={() => void handleTogglePin()}
                  className="w-full px-3.5 min-h-[40px] flex items-center gap-2 hover:bg-gray-50"
                >
                  <Pin className="w-4 h-4 text-amber-600" />
                  {post.is_pinned ? 'Bỏ ghim bài' : 'Ghim lên đầu'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void handleToggleBookmark();
                }}
                className="w-full px-3.5 min-h-[40px] flex items-center gap-2 hover:bg-gray-50"
              >
                <Bookmark className="w-4 h-4 text-[#0F3D2E]" />
                {post.isBookmarked ? 'Bỏ lưu bài' : 'Lưu bài viết'}
              </button>
              {(post.author_user_id === currentUserId || isStaff) && (
                <button
                  type="button"
                  onClick={() => void handleDeletePost()}
                  className="w-full px-3.5 min-h-[40px] flex items-center gap-2 hover:bg-red-50 text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                  Xóa bài viết
                </button>
              )}
              {post.author_user_id !== currentUserId && (
                <button
                  type="button"
                  data-testid="feed-post-report-btn"
                  onClick={() => {
                    setMenuOpen(false);
                    setReportOpen(true);
                  }}
                  className="w-full px-3.5 min-h-[44px] flex items-center gap-2 hover:bg-rose-50 text-[#9F1239]"
                >
                  <Flag className="w-4 h-4" />
                  Báo cáo / Chặn
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Text Content */}
      <div className="px-4 pb-3 text-[15px] sm:text-base text-[#0F172A] whitespace-pre-wrap leading-relaxed">
        {renderMentionText(post.content, false, members)}
      </div>

      {/* Poll Card */}
      {post.poll_id && (
        <div className="px-4 pb-3">
          <PollCard pollId={post.poll_id} currentUserId={currentUserId} isStaff={isStaff} />
        </div>
      )}

      {/* Water Match Card */}
      {post.post_type === 'water_match_card' &&
        Boolean(post.metadata && (post.metadata as { water_card?: unknown }).water_card) && (
          <div className="px-4 pb-3">
            <WaterFeedCard
              payload={
                (post.metadata as { water_card: WaterMatchCardSharePayload }).water_card
              }
            />
          </div>
        )}

      {/* Tournament Recap / Invite Card */}
      {post.tournament && (() => {
        const isRecapOrResult =
          post.post_type === 'tournament_recap' ||
          post.post_type === 'announcement' ||
          post.tournament.status === 'completed';
        const statusText = STATUS_LABELS[post.tournament.status] ?? post.tournament.status;
        return (
        <div className="mx-4 mb-3 rounded-2xl border border-[#0F3D2E]/20 bg-gradient-to-br from-[#ECFDF5] to-white p-3.5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0F3D2E] uppercase">
                <Trophy className="w-3.5 h-3.5" />
                {isRecapOrResult ? 'Kết quả & BXH Giải đấu' : 'Thẻ Mời Giải Đấu'}
              </span>
              <h4 className="font-bold text-gray-900 text-base mt-0.5">{post.tournament.name}</h4>
            </div>
            <Badge variant={post.tournament.status === 'completed' ? 'success' : 'info'}>
              {statusText}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-[#0F3D2E]" />
              {new Date(post.tournament.start_date).toLocaleDateString('vi-VN')}
            </span>
            {post.tournament.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-green-600" />
                {post.tournament.location}
              </span>
            )}
          </div>
          {isRecapOrResult ? (
            <div className="grid grid-cols-2 gap-2">
              <Link href={`/live/${post.tournament.slug}?tab=standings`}>
                <Button className="w-full min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-xs font-semibold">
                  Xem BXH Live
                </Button>
              </Link>
              <Link href={`/live/${post.tournament.slug}?tab=matches`}>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full min-h-[44px] text-xs font-semibold border-[#0F3D2E]/40 text-[#0F3D2E]"
                >
                  Xem Kết quả
                </Button>
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Link href={`/register/${post.tournament.slug}`}>
                <Button className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-xs font-semibold">
                  Đăng ký tham gia
                </Button>
              </Link>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInviteOpen(true)}
                className="w-full min-h-[48px] text-xs font-semibold border-[#0F3D2E]/40 text-[#0F3D2E]"
              >
                <Users className="w-4 h-4" />
                Mời đồng đội
              </Button>
            </div>
          )}
        </div>
        );
      })()}

      {/* Instagram Carousel Media + Double-Tap Heart + Coordinate Tags */}
      {post.media.length > 0 && (
        <div
          className={cn(
            'relative',
            post.media[activeSlide]?.media_type === 'video'
              ? 'bg-black'
              : 'bg-[#F1F5F9] border-y border-slate-100',
          )}
        >
          <div
            className="flex overflow-x-auto snap-x snap-mandatory scroll-smooth"
            onScroll={(e) => {
              const w = e.currentTarget.clientWidth || 1;
              setActiveSlide(Math.round(e.currentTarget.scrollLeft / w));
            }}
            onClick={handleDoubleTapMedia}
          >
            {post.media.map((m) => {
              const isMulti = post.media.length > 1;
              const orientation = mediaOrientations[m.id] ?? 'unknown';
              const frame = getFeedMediaFrameClasses(orientation, isMulti);
              const imgIdx =
                m.media_type !== 'video'
                  ? imageMedia.findIndex((item) => item.id === m.id)
                  : -1;

              return (
                <div
                  key={m.id}
                  data-testid="feed-post-media-slide"
                  data-orientation={orientation}
                  className={cn(
                    'w-full shrink-0 snap-center relative flex items-center justify-center',
                    m.media_type === 'video' ? 'bg-black' : frame.slideBgClass,
                    m.media_type === 'video'
                      ? isMulti
                        ? 'max-h-[480px]'
                        : 'max-h-[520px]'
                      : frame.maxHeightClass,
                  )}
                >
                  {m.media_type === 'video' ? (
                    <video
                      src={m.signedUrl}
                      poster={m.thumbnailSignedUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className={cn(
                        'w-full object-contain',
                        isMulti ? 'max-h-[480px]' : 'max-h-[520px]',
                      )}
                    />
                  ) : (
                    <SmartImage
                      thumbnailSrc={m.thumbnailSignedUrl}
                      fullSrc={resolvedFullUrls[m.id] || m.signedUrl}
                      storageBucket="club-media"
                      priority={priority}
                      alt=""
                      onImageLoad={({ naturalWidth, naturalHeight }) => {
                        const detected = detectMediaOrientation(
                          naturalWidth,
                          naturalHeight,
                        );
                        setMediaOrientations((prev) =>
                          prev[m.id] === detected
                            ? prev
                            : { ...prev, [m.id]: detected },
                        );
                      }}
                      onClick={() => {
                        if (imgIdx >= 0) setLightboxIndex(imgIdx);
                      }}
                      className={cn(
                        'w-full bg-transparent flex items-center justify-center cursor-zoom-in',
                        frame.maxHeightClass,
                      )}
                      imgClassName={frame.imgClassName}
                    />
                  )}

                  {showTags &&
                    m.tags.map((tg) => (
                      <UserProfileLink
                        key={tg.id}
                        userId={tg.tagged_user_id}
                        stopPropagation
                        className="inline-block"
                      >
                        <span
                          style={{ left: `${tg.pos_x}%`, top: `${tg.pos_y}%` }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 bg-black/80 text-white text-xs px-2.5 py-1 rounded-full font-semibold shadow-lg hover:bg-[#0F3D2E]"
                        >
                          {tg.display_name}
                        </span>
                      </UserProfileLink>
                    ))}
                </div>
              );
            })}
          </div>

          {post.media.length > 1 && (
            <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/65 text-white text-xs font-semibold">
              {activeSlide + 1}/{post.media.length}
            </span>
          )}

          {post.media.some((m) => m.tags.length > 0) && (
            <button
              type="button"
              onClick={() => setShowTags((v) => !v)}
              className="absolute bottom-3 left-3 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
              title="Xem người được gắn thẻ"
            >
              <User className="w-4 h-4" />
            </button>
          )}

          {heartBurst && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <span className="text-7xl animate-ping">❤️</span>
            </div>
          )}
        </div>
      )}

      {activeLightboxMedia && (
        activeLightboxMedia.signedUrl ||
        resolvedFullUrls[activeLightboxMedia.id] ||
        activeLightboxMedia.thumbnailSignedUrl
      ) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
          data-testid="feed-image-lightbox"
          className="fixed inset-0 z-[90] bg-black/95 flex flex-col pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white"
          onClick={() => setLightboxIndex(null)}
          onTouchStart={(e) => {
            lightboxTouchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (lightboxTouchStartXRef.current === null || lightboxIndex === null) {
              return;
            }
            const endX =
              e.changedTouches[0]?.clientX ?? lightboxTouchStartXRef.current;
            const dx = endX - lightboxTouchStartXRef.current;
            lightboxTouchStartXRef.current = null;
            if (dx > 50 && lightboxIndex > 0) {
              setLightboxIndex(lightboxIndex - 1);
            }
            if (dx < -50 && lightboxIndex < imageMedia.length - 1) {
              setLightboxIndex(lightboxIndex + 1);
            }
          }}
        >
          <div
            className="shrink-0 flex items-center justify-between px-4 py-2 gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-xs sm:text-sm font-semibold text-white/85">
              {imageMedia.length > 1
                ? `${(lightboxIndex ?? 0) + 1} / ${imageMedia.length}`
                : 'Xem toàn bộ ảnh'}
            </span>
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Đóng ảnh phóng to"
              data-testid="feed-lightbox-close"
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 min-h-0 w-full flex items-center justify-center gap-2 px-3 py-2 overflow-hidden">
            {imageMedia.length > 1 && (
              <button
                type="button"
                disabled={lightboxIndex === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((cur) =>
                    cur !== null && cur > 0 ? cur - 1 : cur,
                  );
                }}
                aria-label="Ảnh trước"
                className="hidden sm:flex min-w-[44px] min-h-[44px] shrink-0 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-30 items-center justify-center"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            )}

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={
                resolveMediaUrl(
                  resolvedFullUrls[activeLightboxMedia.id] ||
                    activeLightboxMedia.signedUrl ||
                    activeLightboxMedia.thumbnailSignedUrl,
                ) ??
                (resolvedFullUrls[activeLightboxMedia.id] ||
                  activeLightboxMedia.signedUrl ||
                  activeLightboxMedia.thumbnailSignedUrl)
              }
              alt=""
              data-testid="feed-lightbox-img"
              onClick={(e) => e.stopPropagation()}
              className="max-h-full max-w-full w-auto h-auto object-contain rounded-lg select-none"
            />

            {imageMedia.length > 1 && (
              <button
                type="button"
                disabled={lightboxIndex === imageMedia.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIndex((cur) =>
                    cur !== null && cur < imageMedia.length - 1
                      ? cur + 1
                      : cur,
                  );
                }}
                aria-label="Ảnh tiếp theo"
                className="hidden sm:flex min-w-[44px] min-h-[44px] shrink-0 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-30 items-center justify-center"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            )}
          </div>
        </div>
      )}

      {post.media.length > 1 && (
        <div className="flex justify-center gap-1.5 py-2">
          {post.media.map((m, i) => (
            <span
              key={m.id}
              className={`w-1.5 h-1.5 rounded-full ${
                i === activeSlide ? 'bg-[#0F3D2E]' : 'bg-gray-300'
              }`}
            />
          ))}
        </div>
      )}

      {/* Reaction Summary Bar */}
      {(post.reactions.length > 0 || post.comments.length > 0 || post.share_count > 0) && (
        <div className="px-3.5 py-2 flex items-center justify-between text-xs text-gray-500 border-t border-gray-100">
          <div className="flex items-center gap-1">
            {topReacts.map(([key]) => (
              <span key={key}>{FEED_REACTIONS.find((r) => r.key === key)?.icon ?? '👍'}</span>
            ))}
            {post.reactions.length > 0 && <span className="ml-0.5">{post.reactions.length}</span>}
          </div>
          <div className="flex items-center gap-3">
            {post.comments.length > 0 && (
              <button
                type="button"
                onClick={() => setCommentsOpen(true)}
                className="hover:underline"
              >
                {post.comments.length} bình luận
              </button>
            )}
            {post.share_count > 0 && <span>{post.share_count} chia sẻ</span>}
            <button
              type="button"
              onClick={() => setDetailOpen(true)}
              className="font-semibold text-[#0F3D2E] hover:underline"
            >
              Xem chi tiết
            </button>
          </div>
        </div>
      )}

      {/* 4 Action Buttons (Facebook + Instagram Bookmark) */}
      <div className="relative px-2 py-1 border-t border-gray-100 flex items-center justify-between">
        {reactPickerOpen && (
          <div className="absolute -top-12 left-2 z-20 flex gap-1 bg-white border rounded-full px-2.5 py-1.5 shadow-xl">
            {FEED_REACTIONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => void handleReact(r.key)}
                className="text-xl hover:scale-125 transition px-1"
                title={r.label}
              >
                {r.icon}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center flex-1">
          <button
            type="button"
            onClick={() => void handleReact(myReaction ?? 'like')}
            onContextMenu={(e) => {
              e.preventDefault();
              setReactPickerOpen((v) => !v);
            }}
            className={`flex-1 min-h-[48px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-gray-50 ${
              myReaction ? 'text-[#0F3D2E]' : 'text-gray-600'
            }`}
          >
            {myReaction ? (
              <span>{FEED_REACTIONS.find((r) => r.key === myReaction)?.icon ?? '👍'}</span>
            ) : (
              <ThumbsUp className="w-4 h-4" />
            )}
            {myReaction
              ? FEED_REACTIONS.find((r) => r.key === myReaction)?.label ?? 'Thích'
              : 'Thích'}
          </button>

          <button
            type="button"
            onClick={() => setReactPickerOpen((v) => !v)}
            className="min-h-[48px] px-1.5 text-xs text-gray-400 hover:text-[#0F3D2E]"
            title="Chọn cảm xúc"
          >
            ▾
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((v) => !v)}
            className="flex-1 min-h-[48px] rounded-xl text-xs font-semibold text-gray-600 flex items-center justify-center gap-1.5 hover:bg-gray-50"
          >
            <MessageCircle className="w-4 h-4" />
            Bình luận
          </button>

          <button
            type="button"
            onClick={() => void handleShare()}
            className="flex-1 min-h-[48px] rounded-xl text-xs font-semibold text-gray-600 flex items-center justify-center gap-1.5 hover:bg-gray-50"
          >
            {shareCopied ? <Check className="w-4 h-4 text-green-600" /> : <Share2 className="w-4 h-4" />}
            {shareCopied ? 'Đã chép' : 'Chia sẻ'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleToggleBookmark()}
          className={`min-w-[44px] min-h-[48px] rounded-xl flex items-center justify-center hover:bg-gray-50 ${
            post.isBookmarked ? 'text-[#0F3D2E]' : 'text-gray-500'
          }`}
          title="Lưu bài viết"
        >
          <Bookmark className={`w-4 h-4 ${post.isBookmarked ? 'fill-current' : ''}`} />
        </button>
      </div>

      {interactionError && (
        <div className="px-3.5 py-2 text-xs font-medium text-red-600 bg-red-50 border-t border-red-100">
          {interactionError}
        </div>
      )}

      {/* Comments Bottom Sheet / Drawer */}
      {commentsOpen && (
        <div className="border-t bg-gray-50 p-3 space-y-2.5">
          {post.comments.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-2">Chưa có bình luận nào.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {post.comments.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-xl bg-white border p-2.5 text-xs ${
                    c.parent_comment_id ? 'ml-6 border-[#0F3D2E]/20' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <UserProfileLink userId={c.user_id} className="font-bold text-gray-900 hover:underline">
                      {c.author_name}
                    </UserProfileLink>
                    <button
                      type="button"
                      onClick={() => setReplyParentId(c.id)}
                      className="text-[11px] text-[#0F3D2E] font-semibold"
                    >
                      Trả lời
                    </button>
                  </div>
                  <p className="text-gray-800 mt-1">
                    {renderMentionText(c.content, false, members)}
                  </p>
                </div>
              ))}
            </div>
          )}

          {replyParentId && (
            <div className="flex items-center justify-between text-[11px] text-[#0F3D2E] bg-[#ECFDF5] px-2.5 py-1 rounded-lg">
              <span>Đang trả lời bình luận</span>
              <button type="button" onClick={() => setReplyParentId(null)}>
                Hủy
              </button>
            </div>
          )}

          <form onSubmit={handleAddComment} className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <MentionTextarea
                variant="comment"
                dropdownPlacement="top"
                clubId={post.club_id}
                value={commentText}
                onChange={setCommentText}
                members={members}
                isStaff={isStaff}
                onMentionsChange={setCommentMentions}
                onEnterSubmit={() => void submitComment()}
                dataTestId="feed-comment-textarea"
                placeholder="Viết bình luận... (gõ @ để gắn thẻ)"
              />
            </div>
            <Button
              type="submit"
              disabled={postingComment || !commentText.trim()}
              className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] shrink-0"
            >
              {postingComment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </Button>
          </form>
        </div>
      )}

      {/* Post Detail Modal */}
      {detailOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setDetailOpen(false)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white/95 backdrop-blur px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <Link
                  href={`/members/${post.author_user_id}`}
                  className="font-bold text-sm text-[#0F172A] hover:underline truncate"
                >
                  {post.author_name}
                </Link>
                {post.club_name && (
                  <>
                    <span className="text-slate-400">›</span>
                    <span className="font-semibold text-xs text-[#0F3D2E] truncate">
                      {post.club_name}
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500"
                aria-label="Đóng chi tiết bài viết"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <p className="text-[15px] text-[#0F172A] whitespace-pre-wrap leading-relaxed">
                {renderMentionText(post.content, false, members)}
              </p>

              {post.media.length > 0 && (
                <div className="space-y-2">
                  {post.media.map((m) => (
                    <div key={m.id} className="overflow-hidden rounded-xl bg-black">
                      {m.media_type === 'video' ? (
                        <video
                          src={m.signedUrl}
                          controls
                          playsInline
                          className="w-full max-h-[60vh] object-contain"
                        />
                      ) : (
                        <img
                          src={resolvedFullUrls[m.id] || m.signedUrl || m.thumbnailSignedUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="w-full max-h-[60vh] object-contain"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="border-t pt-3 space-y-2.5">
                <p className="text-xs font-bold text-slate-700">
                  Bình luận ({post.comments.length})
                </p>
                {post.comments.length === 0 ? (
                  <p className="text-xs text-gray-500 py-2">Chưa có bình luận nào.</p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {post.comments.map((c) => (
                      <div
                        key={c.id}
                        className={`rounded-xl bg-slate-50 border p-2.5 text-xs ${
                          c.parent_comment_id ? 'ml-6 border-[#0F3D2E]/20' : ''
                        }`}
                      >
                        <UserProfileLink
                          userId={c.user_id}
                          className="font-bold text-gray-900 hover:underline"
                        >
                          {c.author_name}
                        </UserProfileLink>
                        <p className="text-gray-800 mt-1">
                          {renderMentionText(c.content, false, members)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAddComment} className="flex items-end gap-2 pt-1">
                  <div className="flex-1 min-w-0">
                    <MentionTextarea
                      variant="comment"
                      dropdownPlacement="top"
                      clubId={post.club_id}
                      value={commentText}
                      onChange={setCommentText}
                      members={members}
                      isStaff={isStaff}
                      onMentionsChange={setCommentMentions}
                      onEnterSubmit={() => void submitComment()}
                      placeholder="Viết bình luận... (gõ @ để gắn thẻ)"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={postingComment || !commentText.trim()}
                    className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] shrink-0"
                  >
                    {postingComment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </Button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Invite Teammates Modal */}
      {inviteOpen && post.tournament && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-4 space-y-3 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-gray-900">
                Mời đồng đội tham gia: {post.tournament.name}
              </h3>
              <button type="button" onClick={() => setInviteOpen(false)}>
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            {inviteResult && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 p-2.5 text-xs font-semibold text-[#0F3D2E]">
                {inviteResult}
              </div>
            )}

            <Input
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder="Lời nhắn mời đánh chung..."
            />

            <div className="space-y-1.5 max-h-56 overflow-y-auto border rounded-xl p-2">
              {members
                .filter((m) => m.user_id !== currentUserId)
                .map((m) => {
                  const checked = selectedInvitees.includes(m.user_id);
                  return (
                    <label
                      key={m.user_id}
                      className="flex items-center justify-between p-2 rounded-lg hover:bg-gray-50 cursor-pointer"
                    >
                      <span className="text-sm font-medium text-gray-800">{m.display_name}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedInvitees((prev) =>
                            checked
                              ? prev.filter((id) => id !== m.user_id)
                              : [...prev, m.user_id],
                          )
                        }
                        className="w-5 h-5 rounded accent-[#0F3D2E]"
                      />
                    </label>
                  );
                })}
            </div>

            <Button
              type="button"
              disabled={sendingInvites || selectedInvitees.length === 0}
              onClick={() => void handleSendInvites()}
              className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]"
            >
              {sendingInvites && <Loader2 className="w-4 h-4 animate-spin" />}
              Gửi lời mời ({selectedInvitees.length})
            </Button>
          </div>
        </div>
      )}

      {/* Tagged People Full List Modal (cùng với ... và N người khác) */}
      <TaggedPeopleListModal
        open={taggedListOpen}
        people={taggedUsers}
        currentUserId={currentUserId}
        canRemoveUser={(uid) =>
          Boolean(currentUserId) &&
          (uid === currentUserId || post.author_user_id === currentUserId || isStaff)
        }
        onRemoveTag={handleRemoveUserTag}
        onClose={() => setTaggedListOpen(false)}
      />

      {/* Checked-in Venue Detail & Google Maps Modal */}
      <VenueDetailModal
        open={venueDetailOpen}
        venue={
          checkinDisplayName
            ? {
                id: post.venue?.id ?? post.venue_id ?? null,
                name: checkinDisplayName,
                area: checkinAreaDisplay,
                address: post.venue?.address ?? null,
                usage_count: post.venue?.usage_count ?? null,
                is_verified: post.venue?.is_verified ?? false,
                lat: post.venue?.lat ?? null,
                lng: post.venue?.lng ?? null,
              }
            : null
        }
        onClose={() => setVenueDetailOpen(false)}
      />

      {/* Edit Post Modal (Author Only) */}
      {editOpen && (
        <EditPostModal
          open={editOpen}
          post={{
            id: post.id,
            club_id: post.club_id,
            content: post.content,
            feeling_tag: post.feeling_tag,
            visibility: post.visibility,
            media: post.media,
          }}
          members={members}
          isStaff={isStaff}
          onClose={() => setEditOpen(false)}
          onSaved={(patch: EditedPostSavedPatch) => {
            onPostUpdated?.(post.id, {
              content: patch.content,
              feeling_tag: patch.feeling_tag,
              visibility: patch.visibility,
              edited_at: patch.edited_at,
              media: patch.media.map((m) => ({
                id: m.id,
                storage_path: m.storage_path,
                thumbnail_path: m.thumbnail_path ?? null,
                media_type: m.media_type,
                signedUrl: m.signedUrl,
                thumbnailSignedUrl: m.thumbnailSignedUrl,
                tags: (m.tags ?? []).map((t) => ({
                  id: t.id ?? `${m.id}-${t.tagged_user_id}-${t.pos_x}`,
                  tagged_user_id: t.tagged_user_id,
                  display_name: t.display_name,
                  pos_x: t.pos_x,
                  pos_y: t.pos_y,
                })),
              })),
            });
            setToastMsg('✓ Đã cập nhật khoảnh khắc');
            setTimeout(() => setToastMsg(null), 2600);
            void onReload();
          }}
        />
      )}

      {reportOpen && (
        <UgcReportBlockModal
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          targetType="club_post"
          targetId={post.id}
          reportedUserId={post.author_user_id}
          reportedUserName={post.author_name}
        />
      )}

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[110] rounded-full bg-[#0F3D2E] text-white px-4 py-2.5 text-xs font-bold shadow-xl border border-[#C9A227]/50 whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </article>
  );
}
