'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  BarChart3,
  Loader2,
  ImagePlus,
  Trophy,
  ExternalLink,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PollCreatorModal } from '@/components/social/poll-creator-modal';
import { FeedComposerModal } from '@/components/social/feed-composer-modal';
import {
  FeedPostCard,
  type FeedPostData,
  type FeedMediaItem,
  type FeedCommentItem,
} from '@/components/social/feed-post-card';
import type { MentionMember } from '@/components/social/mention-textarea';

interface PendingInvite {
  id: string;
  tournament_id: string;
  tournament_name: string;
  tournament_slug: string;
  inviter_name: string;
  message: string | null;
}

export function ZaloFeedPanel({
  clubId,
  isStaff,
  showFullPageLink = false,
}: {
  clubId: string;
  isStaff: boolean;
  showFullPageLink?: boolean;
}) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [posts, setPosts] = useState<FeedPostData[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [unreadMentionsCount, setUnreadMentionsCount] = useState(0);

  const [filterTab, setFilterTab] = useState<'club' | 'invites' | 'community'>('club');
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<'post' | 'media' | 'invite'>('post');
  const [showPollModal, setShowPollModal] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadFeed = useCallback(async () => {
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

    const [{ data: memberRows }, { data: postRows }, { data: pollRows }] = await Promise.all([
      supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name, avatar_url, role')
        .eq('club_id', clubId),
      supabase
        .from('club_posts')
        .select(
          'id, club_id, author_user_id, tournament_id, post_type, content, is_pinned, visibility, location_label, feeling_tag, share_count, created_at, metadata, tournaments(id, name, slug, status, start_date, location)',
        )
        .or(`club_id.eq.${clubId},visibility.eq.public_community`)
        .is('deleted_at', null)
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(40),
      supabase
        .from('club_polls')
        .select('id, post_id')
        .eq('club_id', clubId)
        .not('post_id', 'is', null),
    ]);

    const mappedMembers: MentionMember[] = (memberRows ?? []).map((m) => ({
      user_id: m.user_id,
      display_name: m.display_name || 'Thành viên',
      avatar_url: m.avatar_url,
      role: m.role,
    }));
    setMembers(mappedMembers);
    const memberMap = new Map(mappedMembers.map((m) => [m.user_id, m]));

    const pMap: Record<string, string> = {};
    for (const pr of pollRows ?? []) {
      if (pr.post_id) pMap[pr.post_id] = pr.id;
    }

    const postIds = (postRows ?? []).map((p) => p.id);

    const [
      { data: mediaRows },
      { data: reactRows },
      { data: commentRows },
      { data: bookmarkRows },
      { data: mentionRows },
      { data: inviteRows },
    ] = await Promise.all([
      postIds.length > 0
        ? supabase
            .from('club_post_media')
            .select('id, post_id, storage_path, media_type, sort_order, club_post_media_tags(id, tagged_user_id, pos_x, pos_y)')
            .in('post_id', postIds)
            .order('sort_order', { ascending: true })
        : Promise.resolve({ data: [] }),
      postIds.length > 0
        ? supabase.from('club_post_reactions').select('post_id, user_id, emoji').in('post_id', postIds)
        : Promise.resolve({ data: [] }),
      postIds.length > 0
        ? supabase
            .from('club_post_comments')
            .select('id, post_id, user_id, parent_comment_id, content, created_at')
            .in('post_id', postIds)
            .is('deleted_at', null)
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [] }),
      user && postIds.length > 0
        ? supabase
            .from('club_post_bookmarks')
            .select('post_id')
            .eq('user_id', user.id)
            .in('post_id', postIds)
        : Promise.resolve({ data: [] }),
      user
        ? supabase
            .from('club_mentions')
            .select('source_id')
            .eq('club_id', clubId)
            .eq('source_type', 'post')
            .eq('is_read', false)
            .or(`mentioned_user_id.eq.${user.id},is_mention_all.eq.true`)
        : Promise.resolve({ data: [] }),
      user
        ? supabase
            .from('tournament_invitations')
            .select('id, tournament_id, event_name, message, tournaments(name, slug), profiles!tournament_invitations_inviter_user_id_fkey(display_name, name)')
            .eq('invitee_user_id', user.id)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    const bookmarkSet = new Set((bookmarkRows ?? []).map((b) => b.post_id));
    const mentionSet = new Set((mentionRows ?? []).map((m) => m.source_id));
    setUnreadMentionsCount(mentionSet.size);

    setPendingInvites(
      (inviteRows ?? []).map((inv) => {
        const t = inv.tournaments as unknown as { name: string; slug: string } | null;
        const pr = inv.profiles as unknown as { display_name: string | null; name: string } | null;
        return {
          id: inv.id,
          tournament_id: inv.tournament_id,
          tournament_name: t?.name || inv.event_name || 'Giải đấu CLB',
          tournament_slug: t?.slug || '',
          inviter_name: pr?.display_name || pr?.name || 'Đồng đội',
          message: inv.message,
        };
      }),
    );

    // Resolve signed URLs for feed media
    const mediaByPost: Record<string, FeedMediaItem[]> = {};
    await Promise.all(
      (mediaRows ?? []).map(async (m) => {
        const { data: signed } = await supabase.storage
          .from('club-media')
          .createSignedUrl(m.storage_path, 3600);
        const rawTags =
          (m.club_post_media_tags as unknown as Array<{
            id: string;
            tagged_user_id: string | null;
            pos_x: number;
            pos_y: number;
          }>) ?? [];
        const item: FeedMediaItem = {
          id: m.id,
          storage_path: m.storage_path,
          media_type: m.media_type,
          signedUrl: signed?.signedUrl,
          tags: rawTags.map((tg) => ({
            id: tg.id,
            tagged_user_id: tg.tagged_user_id,
            display_name: tg.tagged_user_id
              ? memberMap.get(tg.tagged_user_id)?.display_name || 'Thành viên'
              : 'Thành viên',
            pos_x: Number(tg.pos_x),
            pos_y: Number(tg.pos_y),
          })),
        };
        if (!mediaByPost[m.post_id]) mediaByPost[m.post_id] = [];
        mediaByPost[m.post_id].push(item);
      }),
    );

    const reactsByPost: Record<string, Array<{ user_id: string; emoji: string }>> = {};
    for (const r of reactRows ?? []) {
      if (!reactsByPost[r.post_id]) reactsByPost[r.post_id] = [];
      reactsByPost[r.post_id].push({ user_id: r.user_id, emoji: r.emoji });
    }

    const commentsByPost: Record<string, FeedCommentItem[]> = {};
    for (const c of commentRows ?? []) {
      if (!commentsByPost[c.post_id]) commentsByPost[c.post_id] = [];
      commentsByPost[c.post_id].push({
        id: c.id,
        user_id: c.user_id,
        parent_comment_id: c.parent_comment_id,
        content: c.content,
        created_at: c.created_at,
        author_name: memberMap.get(c.user_id)?.display_name || 'Thành viên',
      });
    }

    const hydratedPosts: FeedPostData[] = (postRows ?? []).map((p) => {
      const author = memberMap.get(p.author_user_id);
      const tour = p.tournaments as unknown as FeedPostData['tournament'];
      const metaPollId =
        p.metadata && typeof (p.metadata as Record<string, unknown>).poll_id === 'string'
          ? ((p.metadata as Record<string, unknown>).poll_id as string)
          : null;
      return {
        id: p.id,
        club_id: p.club_id,
        author_user_id: p.author_user_id,
        author_name: author?.display_name || 'Thành viên CLB',
        author_avatar: author?.avatar_url ?? null,
        post_type: p.post_type,
        content: p.content,
        is_pinned: p.is_pinned,
        visibility: p.visibility,
        location_label: p.location_label,
        feeling_tag: p.feeling_tag,
        share_count: p.share_count,
        created_at: p.created_at,
        poll_id: pMap[p.id] || metaPollId,
        tournament: tour,
        media: mediaByPost[p.id] ?? [],
        reactions: reactsByPost[p.id] ?? [],
        comments: commentsByPost[p.id] ?? [],
        isBookmarked: bookmarkSet.has(p.id),
        isMentioned: mentionSet.has(p.id),
      };
    });

    setPosts(hydratedPosts);
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  useRealtimeResync(`zalo-feed-${clubId}`, loadFeed, [
    { event: '*', table: 'club_posts', filter: `club_id=eq.${clubId}` },
    { event: '*', table: 'club_post_reactions' },
    { event: '*', table: 'club_post_comments' },
    { event: '*', table: 'tournament_invitations' },
  ]);

  const filteredPosts = useMemo(() => {
    if (filterTab === 'club') {
      return posts.filter((p) => p.club_id === clubId);
    }
    if (filterTab === 'invites') {
      return posts.filter(
        (p) =>
          p.post_type === 'tournament_invite' ||
          p.post_type === 'partner_finder' ||
          Boolean(p.tournament),
      );
    }
    return posts.filter((p) => p.visibility === 'public_community');
  }, [posts, filterTab, clubId]);

  const handlePollCreated = async (pollId: string, question: string) => {
    if (!currentUserId) return;
    const { data: newPost } = await supabase
      .from('club_posts')
      .insert({
        club_id: clubId,
        author_user_id: currentUserId,
        post_type: 'poll',
        content: `📊 Bình chọn: ${question}`,
        metadata: { poll_id: pollId },
      })
      .select('id')
      .single();

    if (newPost) {
      await supabase.from('club_polls').update({ post_id: newPost.id }).eq('id', pollId);
    }
    await loadFeed();
  };

  const handleDeclineInvite = async (invId: string) => {
    await supabase
      .from('tournament_invitations')
      .update({ status: 'declined', responded_at: new Date().toISOString() })
      .eq('id', invId);
    setPendingInvites((prev) => prev.filter((i) => i.id !== invId));
  };

  const handleMarkMentionsRead = async () => {
    if (!currentUserId) return;
    await supabase
      .from('club_mentions')
      .update({ is_read: true })
      .eq('club_id', clubId)
      .eq('source_type', 'post')
      .eq('is_read', false);
    setUnreadMentionsCount(0);
  };

  return (
    <div className="space-y-3">
      {/* Thanh lọc Newsfeed */}
      <div className="bg-white rounded-2xl border border-gray-200 p-1.5 grid grid-cols-3 gap-1 shadow-sm">
        {[
          { key: 'club', label: 'Bảng tin CLB' },
          { key: 'invites', label: `Giải & Rủ kèo${pendingInvites.length > 0 ? ` (${pendingInvites.length})` : ''}` },
          { key: 'community', label: 'Cộng đồng mở' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setFilterTab(t.key as typeof filterTab)}
            className={`min-h-[44px] rounded-xl text-xs font-semibold transition px-2 truncate ${
              filterTab === t.key
                ? 'bg-[#E5F1FF] text-[#0068FF]'
                : 'text-gray-600 hover:bg-gray-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Hộp đăng bài kiểu Facebook */}
      <Card>
        <CardContent className="p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <div className="w-10 h-10 rounded-full bg-blue-100 text-[#0068FF] font-bold flex items-center justify-center overflow-hidden shrink-0">
                {myAvatar ? (
                  <img src={myAvatar} alt="" className="w-full h-full object-cover" />
                ) : (
                  'T'
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setComposerMode('post');
                  setComposerOpen(true);
                }}
                className="flex-1 min-h-[44px] rounded-full bg-gray-100 hover:bg-gray-200/70 px-4 text-left text-sm text-gray-500 truncate transition"
              >
                Bạn đang ở sân nào? Chia sẻ khoảnh khắc...
              </button>
            </div>
            {unreadMentionsCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleMarkMentionsRead()}
                className="min-h-[40px] border-amber-300 bg-amber-50 text-amber-800 shrink-0"
              >
                <Bell className="w-4 h-4" />
                {unreadMentionsCount}
              </Button>
            )}
            {showFullPageLink && (
              <Link href={`/clubs/${clubId}/feed`}>
                <Button type="button" size="sm" variant="outline" className="min-h-[40px]">
                  <ExternalLink className="w-4 h-4" />
                </Button>
              </Link>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-2 border-t">
            <button
              type="button"
              onClick={() => {
                setComposerMode('media');
                setComposerOpen(true);
              }}
              className="min-h-[44px] rounded-xl hover:bg-gray-50 text-xs font-semibold text-gray-700 flex items-center justify-center gap-1.5"
            >
              <ImagePlus className="w-4 h-4 text-emerald-600" />
              Ảnh/Video
            </button>
            <button
              type="button"
              onClick={() => {
                setComposerMode('invite');
                setComposerOpen(true);
              }}
              className="min-h-[44px] rounded-xl hover:bg-gray-50 text-xs font-semibold text-gray-700 flex items-center justify-center gap-1.5"
            >
              <Trophy className="w-4 h-4 text-amber-600" />
              Mời giải/Kèo
            </button>
            <button
              type="button"
              onClick={() => setShowPollModal(true)}
              className="min-h-[44px] rounded-xl hover:bg-gray-50 text-xs font-semibold text-gray-700 flex items-center justify-center gap-1.5"
            >
              <BarChart3 className="w-4 h-4 text-[#0068FF]" />
              Bình chọn
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Lời mời giải đấu đang chờ */}
      {pendingInvites.length > 0 && (filterTab === 'invites' || filterTab === 'club') && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-2.5">
          <p className="text-xs font-bold text-[#0068FF] uppercase tracking-wide">
            🏆 Bạn có {pendingInvites.length} lời mời tham gia giải đấu
          </p>
          {pendingInvites.map((inv) => (
            <div key={inv.id} className="bg-white rounded-xl border p-3 space-y-2">
              <div>
                <p className="text-sm font-bold text-gray-900">{inv.tournament_name}</p>
                <p className="text-xs text-gray-500">
                  Từ <strong>{inv.inviter_name}</strong>
                  {inv.message ? ` • "${inv.message}"` : ''}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link href={`/register/${inv.tournament_slug}`}>
                  <Button className="w-full min-h-[44px] bg-[#0068FF] hover:bg-[#0057D9] text-xs">
                    <CheckCircle2 className="w-4 h-4" />
                    Xem giải & Đăng ký
                  </Button>
                </Link>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleDeclineInvite(inv.id)}
                  className="w-full min-h-[44px] text-xs text-gray-600"
                >
                  <XCircle className="w-4 h-4" />
                  Từ chối
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Feed List */}
      {loading ? (
        <div className="py-12 flex justify-center text-gray-500 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Đang tải Tường nhà...
        </div>
      ) : filteredPosts.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-gray-500">
            Chưa có bài viết nào trong mục này.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredPosts.map((post) => (
            <FeedPostCard
              key={post.id}
              post={post}
              currentUserId={currentUserId}
              isStaff={isStaff}
              members={members}
              onReload={loadFeed}
            />
          ))}
        </div>
      )}

      <FeedComposerModal
        open={composerOpen}
        clubId={clubId}
        isStaff={isStaff}
        members={members}
        initialMode={composerMode}
        onClose={() => setComposerOpen(false)}
        onCreated={loadFeed}
      />

      <PollCreatorModal
        open={showPollModal}
        clubId={clubId}
        onClose={() => setShowPollModal(false)}
        onCreated={handlePollCreated}
      />
    </div>
  );
}
