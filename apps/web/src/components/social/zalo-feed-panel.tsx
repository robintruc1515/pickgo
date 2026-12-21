'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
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
import {
  isDirectMediaPath,
  resolveClubMediaDisplayUrlsBatch,
  resolveMediaUrl,
} from '@/lib/media/storage-adapter';
import { getSwrCache, setSwrCache } from '@/lib/cache/swr-cache';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
const PollCreatorModal = dynamic(
  () => import('@/components/social/poll-creator-modal').then((m) => m.PollCreatorModal),
  { ssr: false },
);
const FeedComposerModal = dynamic(
  () => import('@/components/social/feed-composer-modal').then((m) => m.FeedComposerModal),
  { ssr: false },
);
import type { AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import {
  FeedPostCard,
  type FeedPostData,
  type FeedMediaItem,
  type FeedCommentItem,
} from '@/components/social/feed-post-card';
import type { MentionMember } from '@/components/social/mention-textarea';
import { QuickNewsStrip } from '@/components/news/quick-news-strip';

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
  clubIds,
  clubs,
  defaultTargetClubId,
  isStaff,
  showFullPageLink = false,
  topSlot,
  onSelectClub,
  onClubPosted,
}: {
  clubId?: string;
  clubIds?: string[];
  clubs?: ActiveClubSummary[];
  defaultTargetClubId?: string;
  isStaff: boolean;
  showFullPageLink?: boolean;
  topSlot?: React.ReactNode;
  onSelectClub?: (clubId: string) => void;
  onClubPosted?: (clubId: string) => void;
}) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [myAvatar] = useState<string | null>(null);
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [posts, setPosts] = useState<FeedPostData[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [unreadMentionsCount, setUnreadMentionsCount] = useState(0);
  const [pageLimit, setPageLimit] = useState(25);
  const [hasMore, setHasMore] = useState(false);

  const [filterTab, setFilterTab] = useState<'club' | 'invites' | 'community'>('club');
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<'post' | 'media' | 'invite'>('post');
  const [composerInitialVisibility, setComposerInitialVisibility] = useState<
    'club_only' | 'public_community'
  >('club_only');
  const [showPollModal, setShowPollModal] = useState(false);
  const [loading, setLoading] = useState(true);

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

  const loadFeed = useCallback(async () => {
    const postSelect =
      'id, club_id, author_user_id, tournament_id, post_type, content, is_pinned, visibility, location_label, venue_id, checkin_venue_name, checkin_area, feeling_tag, share_count, created_at, edited_at, metadata, tournaments(id, name, slug, status, start_date, location), pickleball_venues(id, name, address, district, city, lat, lng, is_verified, usage_count)';

    const memberQuery = supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name, avatar_url, role');
    const pollQuery = supabase
      .from('club_polls')
      .select('id, post_id')
      .not('post_id', 'is', null);

    if (effectiveClubIds.length === 1) {
      const singleId = effectiveClubIds[0]!;
      memberQuery.eq('club_id', singleId);
      pollQuery.eq('club_id', singleId);
    } else if (effectiveClubIds.length > 1) {
      memberQuery.in('club_id', effectiveClubIds);
      pollQuery.in('club_id', effectiveClubIds);
    }

    const communityPostQuery = supabase
      .from('club_posts')
      .select(postSelect)
      .eq('visibility', 'public_community')
      .is('deleted_at', null)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(pageLimit);

    const clubOnlyPostQuery =
      filterTab !== 'community' && effectiveClubIds.length > 0
        ? supabase
            .from('club_posts')
            .select(postSelect)
            .in('club_id', effectiveClubIds)
            .is('deleted_at', null)
            .order('is_pinned', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(pageLimit)
        : null;

    const [
      {
        data: { session },
      },
      { data: memberRows },
      { data: communityPostRows },
      clubPostRes,
      { data: pollRows },
    ] = await Promise.all([
      supabase.auth.getSession(),
      effectiveClubIds.length > 0 ? memberQuery : Promise.resolve({ data: [] }),
      communityPostQuery,
      clubOnlyPostQuery ?? Promise.resolve({ data: [] }),
      effectiveClubIds.length > 0 ? pollQuery : Promise.resolve({ data: [] }),
    ]);

    const mergedPostMap = new Map<string, NonNullable<typeof communityPostRows>[number]>();
    for (const row of clubPostRes.data ?? []) {
      mergedPostMap.set(row.id, row);
    }
    for (const row of communityPostRows ?? []) {
      if (!mergedPostMap.has(row.id)) {
        mergedPostMap.set(row.id, row);
      }
    }
    const postRows = Array.from(mergedPostMap.values()).sort((a, b) => {
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    setHasMore(
      (communityPostRows?.length ?? 0) >= pageLimit ||
        (clubPostRes.data?.length ?? 0) >= pageLimit,
    );
    const user = session?.user ?? null;
    if (user) {
      setCurrentUserId(user.id);
    }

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
      { data: postUserTagRows },
    ] = await Promise.all([
      postIds.length > 0
        ? supabase
            .from('club_post_media')
            .select('id, post_id, storage_path, thumbnail_path, media_type, sort_order, club_post_media_tags(id, tagged_user_id, pos_x, pos_y)')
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
            .eq('source_type', 'post')
            .eq('is_read', false)
            .or(
              effectiveClubIds.length > 0
                ? `mentioned_user_id.eq.${user.id},is_mention_all.eq.true`
                : `mentioned_user_id.eq.${user.id}`,
            )
        : Promise.resolve({ data: [] }),
      user
        ? supabase
            .from('tournament_invitations')
            .select('id, tournament_id, event_name, message, tournaments(name, slug), profiles!tournament_invitations_inviter_user_id_fkey(display_name, name)')
            .eq('invitee_user_id', user.id)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      postIds.length > 0
        ? supabase
            .from('club_post_user_tags')
            .select('post_id, tagged_user_id, created_at')
            .in('post_id', postIds)
            .order('created_at', { ascending: true })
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

    // Fetch missing public profiles & source club names for cross-club / public_community posts
    const missingUserIdsSet = new Set<string>();
    const missingClubIdsSet = new Set<string>();
    for (const p of postRows) {
      if (p.author_user_id && !memberMap.has(p.author_user_id)) {
        missingUserIdsSet.add(p.author_user_id);
      }
      if (p.club_id && !clubNameMap.has(p.club_id)) {
        missingClubIdsSet.add(p.club_id);
      }
    }
    for (const c of commentRows ?? []) {
      if (c.user_id && !memberMap.has(c.user_id)) {
        missingUserIdsSet.add(c.user_id);
      }
    }
    for (const m of mediaRows ?? []) {
      const rawTags =
        (m.club_post_media_tags as unknown as Array<{ tagged_user_id: string | null }>) ?? [];
      for (const tg of rawTags) {
        if (tg.tagged_user_id && !memberMap.has(tg.tagged_user_id)) {
          missingUserIdsSet.add(tg.tagged_user_id);
        }
      }
    }
    for (const ut of postUserTagRows ?? []) {
      if (ut.tagged_user_id && !memberMap.has(ut.tagged_user_id)) {
        missingUserIdsSet.add(ut.tagged_user_id);
      }
    }

    const missingUserIds = Array.from(missingUserIdsSet);
    const missingClubIds = Array.from(missingClubIdsSet);
    const allAuthorIds = Array.from(
      new Set(postRows.map((p) => p.author_user_id).filter(Boolean)),
    );

    const [{ data: extraProfiles }, { data: extraClubs }, { data: activeFrameRows }] =
      await Promise.all([
        missingUserIds.length > 0
          ? supabase
              .from('profiles')
              .select('id, display_name, full_name, name, avatar_url')
              .in('id', missingUserIds)
          : Promise.resolve({ data: [] }),
        missingClubIds.length > 0
          ? supabase.from('clubs').select('id, name').in('id', missingClubIds)
          : Promise.resolve({ data: [] }),
        allAuthorIds.length > 0
          ? supabase
              .from('player_active_frame')
              .select(
                'user_id, asset_key, prestige_asset_definitions(asset_key, name, rarity, asset_url)',
              )
              .in('user_id', allAuthorIds)
          : Promise.resolve({ data: [] }),
      ]);

    const activeFrameMap = new Map<string, AvatarFrameInfo>();
    for (const row of activeFrameRows ?? []) {
      const def = row.prestige_asset_definitions as unknown as {
        asset_key: string;
        name: string;
        rarity: string;
        asset_url: string | null;
      } | null;
      if (def) {
        activeFrameMap.set(row.user_id, {
          key: def.asset_key,
          name: def.name,
          rarity: def.rarity,
          asset_url: def.asset_url,
        });
      }
    }

    const extraProfileMap = new Map(
      (extraProfiles ?? []).map((pr) => [
        pr.id,
        {
          display_name: pr.display_name || pr.full_name || pr.name || 'Thành viên CLB',
          avatar_url: pr.avatar_url ?? null,
        },
      ]),
    );
    const extraClubMap = new Map((extraClubs ?? []).map((cl) => [cl.id, cl.name]));

    const resolvePerson = (uid: string | null | undefined) => {
      if (!uid) return { display_name: 'Thành viên CLB', avatar_url: null as string | null };
      const m = memberMap.get(uid);
      if (m) return { display_name: m.display_name, avatar_url: m.avatar_url };
      return extraProfileMap.get(uid) ?? { display_name: 'Thành viên CLB', avatar_url: null };
    };

    // Batch-resolve feed media:
    // - For images with thumbnail_path, ONLY sign the thumbnail on the feed list.
    //   Full storage_path is lazily signed only when the user opens Lightbox / Detail.
    // - Direct `r2:` / HTTP(S) URLs resolve synchronously in 0ms without touching Supabase Storage.
    const mediaRowsList = mediaRows ?? [];
    const mediaPathsToResolve: string[] = [];
    for (const m of mediaRowsList) {
      if (m.media_type === 'video') {
        if (m.storage_path) mediaPathsToResolve.push(m.storage_path);
        if (m.thumbnail_path) mediaPathsToResolve.push(m.thumbnail_path);
      } else {
        const listPath = m.thumbnail_path || m.storage_path;
        if (listPath) mediaPathsToResolve.push(listPath);
      }
    }
    const signedMediaMap = await resolveClubMediaDisplayUrlsBatch(
      supabase,
      mediaPathsToResolve,
      3600,
    );

    const mediaByPost: Record<string, FeedMediaItem[]> = {};
    for (const m of mediaRowsList) {
      const thumbPath = m.thumbnail_path?.trim() || null;
      const fullPath = m.storage_path?.trim() || '';
      const thumbnailSignedUrl = thumbPath ? signedMediaMap.get(thumbPath) : undefined;
      const directFullUrl = isDirectMediaPath(fullPath)
        ? resolveMediaUrl(fullPath, 'club-media') ?? undefined
        : undefined;
      const signedUrl =
        m.media_type === 'video' || !thumbPath
          ? (fullPath ? signedMediaMap.get(fullPath) : undefined) ?? directFullUrl
          : directFullUrl;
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
        thumbnail_path: m.thumbnail_path ?? null,
        media_type: m.media_type,
        signedUrl: signedUrl ?? undefined,
        thumbnailSignedUrl: thumbnailSignedUrl ?? undefined,
        tags: rawTags.map((tg) => ({
          id: tg.id,
          tagged_user_id: tg.tagged_user_id,
          display_name: tg.tagged_user_id
            ? resolvePerson(tg.tagged_user_id).display_name
            : 'Thành viên',
          pos_x: Number(tg.pos_x),
          pos_y: Number(tg.pos_y),
        })),
      };
      if (!mediaByPost[m.post_id]) mediaByPost[m.post_id] = [];
      mediaByPost[m.post_id].push(item);
    }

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
        author_name: resolvePerson(c.user_id).display_name,
      });
    }

    const taggedUsersByPost: Record<
      string,
      Array<{ user_id: string; display_name: string; avatar_url: string | null }>
    > = {};
    for (const ut of postUserTagRows ?? []) {
      const resolved = resolvePerson(ut.tagged_user_id);
      if (!taggedUsersByPost[ut.post_id]) taggedUsersByPost[ut.post_id] = [];
      taggedUsersByPost[ut.post_id].push({
        user_id: ut.tagged_user_id,
        display_name: resolved.display_name,
        avatar_url: resolved.avatar_url,
      });
    }

    const hydratedPosts: FeedPostData[] = (postRows ?? []).map((p) => {
      const author = resolvePerson(p.author_user_id);
      const tour = p.tournaments as unknown as FeedPostData['tournament'];
      const venueObj = p.pickleball_venues as unknown as FeedPostData['venue'];
      const metaPollId =
        p.metadata && typeof (p.metadata as Record<string, unknown>).poll_id === 'string'
          ? ((p.metadata as Record<string, unknown>).poll_id as string)
          : null;
      const postTaggedUsers = taggedUsersByPost[p.id] ?? [];
      const isTaggedUser =
        Boolean(user?.id) && postTaggedUsers.some((tu) => tu.user_id === user?.id);
      return {
        id: p.id,
        club_id: p.club_id,
        club_name:
          clubNameMap.get(p.club_id) ??
          extraClubMap.get(p.club_id) ??
          (p.visibility === 'public_community' ? 'Cộng đồng PickGo' : null),
        author_user_id: p.author_user_id,
        author_name: author.display_name,
        author_avatar: author.avatar_url,
        author_frame: activeFrameMap.get(p.author_user_id) ?? null,
        post_type: p.post_type,
        content: p.content,
        is_pinned: p.is_pinned,
        visibility: p.visibility,
        location_label: p.location_label,
        venue_id: p.venue_id ?? null,
        checkin_venue_name: p.checkin_venue_name ?? venueObj?.name ?? p.location_label ?? null,
        checkin_area: p.checkin_area ?? null,
        venue: venueObj ?? null,
        tagged_users: postTaggedUsers,
        feeling_tag: p.feeling_tag,
        share_count: p.share_count,
        created_at: p.created_at,
        edited_at: (p as { edited_at?: string | null }).edited_at ?? null,
        poll_id: pMap[p.id] || metaPollId,
        metadata: (p.metadata as Record<string, unknown> | null) ?? null,
        tournament: tour,
        media: mediaByPost[p.id] ?? [],
        reactions: reactsByPost[p.id] ?? [],
        comments: commentsByPost[p.id] ?? [],
        isBookmarked: bookmarkSet.has(p.id),
        isMentioned: mentionSet.has(p.id) || isTaggedUser,
      };
    });

    setPosts(hydratedPosts);
    setLoading(false);
    setSwrCache(`feed:${effectiveClubIds.join(',') || 'all'}:${filterTab}`, hydratedPosts);
  }, [effectiveClubIds, clubNameMap, pageLimit, filterTab, supabase]);

  useEffect(() => {
    const cached = getSwrCache<FeedPostData[]>(
      `feed:${effectiveClubIds.join(',') || 'all'}:${filterTab}`,
    );
    if (cached) {
      setPosts(cached);
      setLoading(false);
    }
    void loadFeed();
  }, [loadFeed, effectiveClubIds, filterTab]);

  const realtimeKey =
    effectiveClubIds.length === 1
      ? `zalo-feed-${effectiveClubIds[0]}`
      : `zalo-feed-multi-${effectiveClubIds.length}`;
  useRealtimeResync(
    realtimeKey,
    loadFeed,
    [
      effectiveClubIds.length === 1
        ? { event: '*', table: 'club_posts', filter: `club_id=eq.${effectiveClubIds[0]}` }
        : { event: '*', table: 'club_posts' },
      { event: '*', table: 'club_post_reactions' },
      { event: '*', table: 'club_post_comments' },
      { event: '*', table: 'tournament_invitations' },
    ],
    400,
    300,
  );

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<string>;
      if (custom.detail === 'post') {
        setComposerMode('post');
        setComposerOpen(true);
      }
    };
    window.addEventListener('pickgo:open-composer', handler);
    return () => window.removeEventListener('pickgo:open-composer', handler);
  }, []);

  const filteredPosts = useMemo(() => {
    if (filterTab === 'club') {
      if (effectiveClubIds.length === 0) {
        return posts.filter((p) => p.visibility === 'public_community');
      }
      const idSet = new Set(effectiveClubIds);
      return posts.filter((p) => idSet.has(p.club_id) || p.visibility === 'public_community');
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
  }, [posts, filterTab, effectiveClubIds]);

  const handlePollCreated = async (pollId: string, question: string) => {
    if (!currentUserId || !targetClubId) return;
    const { data: newPost, error: pollPostErr } = await supabase
      .from('club_posts')
      .insert({
        club_id: targetClubId,
        author_user_id: currentUserId,
        post_type: 'poll',
        visibility: 'club_only',
        is_public: false,
        content: `📊 Bình chọn: ${question}`,
        metadata: { poll_id: pollId },
      })
      .select('id')
      .single();

    if (pollPostErr) {
      return;
    }
    if (newPost) {
      await supabase.from('club_polls').update({ post_id: newPost.id }).eq('id', pollId);
    }
    onClubPosted?.(targetClubId);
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
    if (!currentUserId || effectiveClubIds.length === 0) return;
    await supabase
      .from('club_mentions')
      .update({ is_read: true })
      .in('club_id', effectiveClubIds)
      .eq('source_type', 'post')
      .eq('is_read', false);
    setUnreadMentionsCount(0);
  };

  return (
    <div className="space-y-0">
      {/* Facebook Post Composer (ẩn khi 0 CLB) */}
      {effectiveClubIds.length > 0 && (
        <div className="w-full bg-white px-3.5 py-3 border-b-[6px] border-slate-100 md:rounded-2xl md:border md:border-slate-200/80 md:mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-full bg-[#ECFDF5] border border-[#C9A227]/50 text-[#0F3D2E] font-bold flex items-center justify-center overflow-hidden shrink-0">
              {myAvatar ? (
                <img src={resolveMediaUrl(myAvatar) ?? myAvatar} alt="" className="w-full h-full object-cover" />
              ) : (
                'T'
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setComposerMode('post');
                setComposerInitialVisibility(
                  filterTab === 'community' ? 'public_community' : 'club_only',
                );
                setComposerOpen(true);
              }}
              className="flex-1 min-h-[40px] rounded-full bg-slate-100/90 hover:bg-slate-200/70 px-4 text-left text-sm text-slate-500 truncate transition"
            >
              Bạn đang nghĩ gì? Rủ kèo Giáng sinh lên sân nào...
            </button>
            <button
              type="button"
              onClick={() => {
                setComposerMode('media');
                setComposerOpen(true);
              }}
              aria-label="Đăng ảnh hoặc video"
              className="w-10 h-10 rounded-full hover:bg-slate-100 flex items-center justify-center text-[#165B43] shrink-0 transition"
            >
              <ImagePlus className="w-5 h-5" />
            </button>
          </div>

          <div className="pt-2.5 mt-2.5 border-t border-slate-100 grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => {
                setComposerMode('media');
                setComposerOpen(true);
              }}
              className="min-h-[44px] rounded-xl hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition"
            >
              <ImagePlus className="w-4 h-4 text-[#165B43] shrink-0" />
              <span>Ảnh/Video</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setComposerMode('invite');
                setComposerOpen(true);
              }}
              className="min-h-[44px] rounded-xl hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition"
            >
              <Trophy className="w-4 h-4 text-[#C9A227] shrink-0" />
              <span>Rủ kèo</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPollModal(true)}
              className="min-h-[44px] rounded-xl hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition"
            >
              <BarChart3 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span>Bình chọn</span>
            </button>
          </div>
        </div>
      )}

      {/* Vertical Stories 24h Strip */}
      {topSlot}

      {/* Khối Tin Nhanh Pickleball (Đà Nẵng • Việt Nam • Quốc tế) */}
      <QuickNewsStrip />

      {/* Thanh lọc Newsfeed */}
      <div className="w-full bg-white border-b border-slate-100 px-3 py-2 grid grid-cols-3 gap-1 md:rounded-2xl md:border md:border-slate-200/80 md:mb-3">
        {[
          { key: 'club', label: 'Tất cả' },
          { key: 'invites', label: `Giải & Rủ kèo${pendingInvites.length > 0 ? ` (${pendingInvites.length})` : ''}` },
          { key: 'community', label: 'Cộng đồng mở' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setFilterTab(t.key as typeof filterTab)}
            className={`min-h-[38px] rounded-full text-xs sm:text-sm font-semibold transition px-2 truncate ${
              filterTab === t.key
                ? 'bg-[#0F3D2E] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Lời mời giải đấu đang chờ */}
      {pendingInvites.length > 0 && (filterTab === 'invites' || filterTab === 'club') && (
        <div className="w-full rounded-none border-x-0 border-b border-[#0F3D2E]/20 bg-[#ECFDF5]/60 p-3.5 space-y-2.5 md:rounded-2xl md:border md:mb-3">
          <p className="text-xs font-bold text-[#0F3D2E] uppercase tracking-wide">
            🏆 Bạn có {pendingInvites.length} lời mời tham gia giải đấu
          </p>
          {pendingInvites.map((inv) => (
            <div key={inv.id} className="bg-white rounded-xl border p-3 space-y-2">
              <div>
                <p className="text-[15px] font-bold text-[#0F172A]">{inv.tournament_name}</p>
                <p className="text-[13px] text-slate-600">
                  Từ <strong>{inv.inviter_name}</strong>
                  {inv.message ? ` • "${inv.message}"` : ''}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link href={`/register/${inv.tournament_slug}`}>
                  <Button className="w-full min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-xs font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    Xem giải &amp; Đăng ký
                  </Button>
                </Link>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleDeclineInvite(inv.id)}
                  className="w-full min-h-[44px] text-xs text-slate-600"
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
        <div className="py-12 flex justify-center text-slate-500 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
          Đang tải Tường nhà...
        </div>
      ) : filteredPosts.length === 0 ? (
        <Card className="w-full rounded-none border-x-0 border-y border-[#E5E7EB] md:rounded-2xl md:border">
          <CardContent className="py-12 px-4 text-center space-y-3">
            <p className="text-sm font-medium text-slate-600">
              {filterTab === 'community'
                ? '🎄 Chưa có bài viết Cộng đồng mở nào — Hãy gửi lời chúc Giáng sinh đầu tiên!'
                : '🎄 Tường nhà đang chờ khoảnh khắc lên sân mùa Giáng sinh đầu tiên của CLB!'}
            </p>
            {filterTab === 'community' && targetClubId && (
              <Button
                type="button"
                onClick={() => {
                  setComposerMode('post');
                  setComposerInitialVisibility('public_community');
                  setComposerOpen(true);
                }}
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-sm font-semibold text-white"
              >
                + Chia sẻ ra cộng đồng
              </Button>
            )}
            {filterTab === 'community' && !targetClubId && (
              <Link
                href="/clubs"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-sm font-semibold text-white hover:bg-[#165B43]"
              >
                + Tham gia CLB để chia sẻ ra cộng đồng
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="divide-y-[8px] divide-slate-100 md:divide-y-0 md:space-y-3">
          {filteredPosts.map((post, idx) => (
            <FeedPostCard
              key={post.id}
              post={post}
              priority={idx === 0}
              currentUserId={currentUserId}
              isStaff={isStaff}
              members={members}
              onReload={loadFeed}
              onSelectClub={onSelectClub}
              onPostUpdated={(postId, patch) => {
                setPosts((prev) =>
                  prev.map((item) => (item.id === postId ? { ...item, ...patch } : item)),
                );
              }}
            />
          ))}
          {hasMore && (
            <div className="pt-2 text-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPageLimit((n) => n + 25)}
                className="min-h-[44px] rounded-xl border-[#0F3D2E]/30 text-sm font-semibold text-[#0F3D2E] hover:bg-[#ECFDF5]"
              >
                Tải thêm bài viết
              </Button>
            </div>
          )}
        </div>
      )}

      {targetClubId && (
        <>
          <FeedComposerModal
            open={composerOpen}
            clubId={targetClubId}
            clubs={clubs}
            isStaff={isStaff}
            members={members}
            initialMode={composerMode}
            initialVisibility={composerInitialVisibility}
            onClose={() => setComposerOpen(false)}
            onCreated={loadFeed}
            onClubPosted={onClubPosted}
          />

          <PollCreatorModal
            open={showPollModal}
            clubId={targetClubId}
            onClose={() => setShowPollModal(false)}
            onCreated={handlePollCreated}
          />
        </>
      )}
    </div>
  );
}
