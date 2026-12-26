import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedAuthUser } from '@/lib/supabase/server-cache';
import { ProfileHeaderActions } from '@/components/profile/profile-header-actions';
import {
  ProfileInstagramTabs,
  type LegacyTimelineItem,
  type PartnerSummaryItem,
  type ProfilePostGridItem,
  type ProfileInviteItem,
  type RivalSummaryItem,
} from '@/components/profile/profile-instagram-tabs';
import type { CardPrivacy } from '@/components/profile/player-card-panel';
import type { StoryItem } from '@/components/social/story-viewer-modal';
import type { StorySticker } from '@/components/social/story-composer-modal';
import { getClubRoleLabel } from '@/lib/prestige-labels';
import { pickAuthoritativeSkillBadge } from '@/lib/skill-tier';
import { resolveClubMediaDisplayUrlsBatch, resolveMediaUrl } from '@/lib/media/storage-adapter';
import { HubPageFrame } from '@/components/layout/hub-template';
import { WrappedEntryBanner } from '@/components/wrapped/WrappedEntryBanner';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export default async function MyProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [supabase, user, resolvedSearchParams] = await Promise.all([
    createClient(),
    getCachedAuthUser(),
    searchParams,
  ]);
  const rawOpenCard = resolvedSearchParams.openCard;
  const openCard = typeof rawOpenCard === 'string' ? rawOpenCard : null;

  if (!user) redirect('/login?reauth=1');

  const [
    { data: profile },
    { data: privateContact },
    { data: myPlayers },
    { data: memberships },
    { data: highlightRows },
    { data: myPosts },
    { data: mediaTagRows },
    { data: inviteRows },
    { data: cardRow },
    { data: careerRankRows },
    { data: legacyRows },
    { data: friendshipRows },
    { data: activePrestigeRow },
    { data: clubTopHonorRows },
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, name, display_name, full_name, bio, avatar_url, cover_url, dominant_hand, play_style, gender, equipped_frame_id, featured_title_award_id')
      .eq('id', user.id)
      .single(),
    supabase
      .from('profile_private_contacts')
      .select('phone_number')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase.from('players').select('id, club_id').eq('profile_id', user.id),
    supabase
      .from('club_members')
      .select('role, clubs(id, name, slug)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: true }),
    supabase
      .from('club_stories')
      .select('id, club_id, author_user_id, media_path, media_type, duration_sec, caption, stickers, is_highlight, highlight_title, created_at, edited_at')
      .eq('author_user_id', user.id)
      .eq('is_highlight', true)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(12),
    supabase
      .from('club_posts')
      .select('id, club_id, content, feeling_tag, visibility, created_at, edited_at, club_post_media(id, storage_path, thumbnail_path, media_type, sort_order)')
      .eq('author_user_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(24),
    supabase
      .from('club_post_media_tags')
      .select('id, club_post_media(storage_path, thumbnail_path)')
      .eq('tagged_user_id', user.id)
      .limit(24),
    supabase
      .from('tournament_invitations')
      .select('id, tournament_id, event_name, message, status, tournaments(name, slug), profiles!tournament_invitations_inviter_user_id_fkey(display_name, name)')
      .eq('invitee_user_id', user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
    supabase
      .from('player_cards')
      .select('variant, privacy_level, featured_title')
      .eq('profile_id', user.id)
      .maybeSingle(),
    supabase
      .from('member_ranks')
      .select('branch, total_xp')
      .eq('profile_id', user.id)
      .eq('scope', 'career'),
    supabase
      .from('legacy_entries')
      .select('id, entry_type, title, subtitle, occurred_at')
      .eq('profile_id', user.id)
      .order('occurred_at', { ascending: false })
      .limit(20),
    supabase
      .from('user_friendships')
      .select('status, requester_id')
      .or(`user_a_id.eq.${user.id},user_b_id.eq.${user.id}`)
      .in('status', ['accepted', 'pending']),
    supabase
      .from('player_active_frame')
      .select('asset_key, prestige_asset_definitions(asset_key, name, rarity, asset_url, css_fallback_ring)')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_top_tier_honors')
      .select('club_id, top_rank, title_label, tier_code, tier_name')
      .eq('profile_id', user.id)
      .order('top_rank', { ascending: true }),
  ]);

  const friendsCount = (friendshipRows ?? []).filter((f) => f.status === 'accepted').length;
  const pendingFriendRequestsCount = (friendshipRows ?? []).filter(
    (f) => f.status === 'pending' && f.requester_id !== user.id,
  ).length;

  const clubs = (memberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as { id: string; name: string; slug?: string | null } | null;
      return c ? { id: c.id, name: c.name, slug: c.slug ?? null, role: m.role } : null;
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const playerIds = (myPlayers ?? []).map((p) => p.id);
  const displayName = profile?.display_name || profile?.name || 'Thành viên';
  const clubIds = clubs.map((c) => c.id);
  const orCond =
    playerIds.length > 0
      ? playerIds.flatMap((id) => [`player_a_id.eq.${id}`, `player_b_id.eq.${id}`]).join(',')
      : '';

  const mediaTagPaths = (mediaTagRows ?? [])
    .map((t) => {
      const media = t.club_post_media as unknown as {
        storage_path: string;
        thumbnail_path?: string | null;
      } | null;
      return {
        id: `pm-${t.id}`,
        path: media?.thumbnail_path || media?.storage_path || null,
      };
    })
    .filter((x): x is { id: string; path: string } => Boolean(x.path));

  // Stage 2: run all dependent DB queries + 1 batched media URL resolution in parallel
  const profileMediaPathsToResolve: string[] = [];
  for (const h of highlightRows ?? []) {
    if (h.media_path) profileMediaPathsToResolve.push(h.media_path);
  }
  for (const p of myPosts ?? []) {
    const media =
      (p.club_post_media as unknown as Array<{
        storage_path: string;
        thumbnail_path?: string | null;
        sort_order: number;
      }>) ?? [];
    const firstMedia = media.sort((a, b) => a.sort_order - b.sort_order)[0];
    const gridPath = firstMedia?.thumbnail_path || firstMedia?.storage_path;
    if (gridPath) profileMediaPathsToResolve.push(gridPath);
  }
  for (const tp of mediaTagPaths) {
    if (tp.path) profileMediaPathsToResolve.push(tp.path);
  }

  const [
    { data: careerRows },
    { data: badgeRows },
    { data: memoryTags },
    { data: rivRows },
    { data: partRows },
    { data: clubPlayers },
    { data: equippedFrameRow },
    { data: featuredTitleRow },
    { data: skillBadgeRows },
    signedProfileMediaMap,
  ] = await Promise.all([
    playerIds.length > 0
      ? supabase.from('v_player_career_stats').select('*').in('player_id', playerIds)
      : Promise.resolve({ data: [] }),
    playerIds.length > 0
      ? supabase
          .from('player_badges')
          .select('id, club_badges(name, icon, badge_group, rarity)')
          .in('player_id', playerIds)
      : Promise.resolve({ data: [] }),
    playerIds.length > 0
      ? supabase
          .from('memory_photo_tags')
          .select('photo_id, memory_photos(storage_path)')
          .in('player_id', playerIds)
          .limit(24)
      : Promise.resolve({ data: [] }),
    playerIds.length > 0
      ? supabase.from('rivalry_pair_stats').select('*').or(orCond).limit(20)
      : Promise.resolve({ data: [] }),
    playerIds.length > 0
      ? supabase.from('partnership_stats').select('*').or(orCond).limit(20)
      : Promise.resolve({ data: [] }),
    playerIds.length > 0 && clubIds.length > 0
      ? supabase.from('v_public_players').select('id, name').in('club_id', clubIds)
      : Promise.resolve({ data: [] }),
    profile?.equipped_frame_id
      ? supabase
          .from('avatar_frame_definitions')
          .select('id, key, name, rarity, css_ring_class, badge_icon')
          .eq('id', profile.equipped_frame_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    profile?.featured_title_award_id
      ? supabase
          .from('title_awards')
          .select('id, title_definitions(name)')
          .eq('id', profile.featured_title_award_id)
          .eq('status', 'approved')
          .maybeSingle()
      : Promise.resolve({ data: null }),
    playerIds.length > 0
      ? supabase
          .from('player_skill_badges')
          .select('player_id, tier_code, tier_name, tier_order, updated_at')
          .or(`profile_id.eq.${user.id},player_id.in.(${playerIds.join(',')})`)
      : supabase
          .from('player_skill_badges')
          .select('player_id, tier_code, tier_name, tier_order, updated_at')
          .eq('profile_id', user.id),
    resolveClubMediaDisplayUrlsBatch(supabase, profileMediaPathsToResolve, 3600),
  ]);

  const highlights: StoryItem[] = (highlightRows ?? []).map((h) => ({
    id: h.id,
    club_id: h.club_id,
    author_user_id: h.author_user_id,
    author_name: displayName,
    author_avatar: resolveMediaUrl(profile?.avatar_url) ?? null,
    media_path: h.media_path,
    media_type: (h.media_type === 'video' ? 'video' : 'image') as 'image' | 'video',
    duration_sec: h.duration_sec,
    caption: h.caption,
    stickers: Array.isArray(h.stickers) ? (h.stickers as unknown as StorySticker[]) : [],
    is_highlight: h.is_highlight,
    highlight_title: (h as { highlight_title?: string | null }).highlight_title ?? null,
    created_at: h.created_at,
    edited_at: (h as { edited_at?: string | null }).edited_at ?? null,
    signedUrl: h.media_path ? signedProfileMediaMap.get(h.media_path.trim()) ?? undefined : undefined,
  }));

  const postGrid: ProfilePostGridItem[] = (myPosts ?? []).map((p) => {
    const media = (
      (p.club_post_media as unknown as Array<{
        id: string;
        storage_path: string;
        thumbnail_path?: string | null;
        media_type?: string;
        sort_order: number;
      }>) ?? []
    ).sort((a, b) => a.sort_order - b.sort_order);
    const firstMedia = media[0];
    const thumbnailUrl = firstMedia?.thumbnail_path
      ? signedProfileMediaMap.get(firstMedia.thumbnail_path.trim()) ?? null
      : null;
    const imageUrl =
      thumbnailUrl ??
      (firstMedia?.storage_path
        ? signedProfileMediaMap.get(firstMedia.storage_path.trim()) ?? null
        : null);
    return {
      postId: p.id,
      clubId: (p as { club_id?: string }).club_id ?? '',
      content: p.content,
      feelingTag: (p as { feeling_tag?: string | null }).feeling_tag ?? null,
      visibility: (p as { visibility?: string }).visibility ?? 'club_only',
      createdAt: p.created_at,
      editedAt: (p as { edited_at?: string | null }).edited_at ?? null,
      imageUrl,
      thumbnailUrl,
      media: media.map((m) => ({
        id: m.id,
        storage_path: m.storage_path,
        thumbnail_path: m.thumbnail_path ?? null,
        media_type: m.media_type ?? 'image',
        thumbnailSignedUrl: m.thumbnail_path
          ? signedProfileMediaMap.get(m.thumbnail_path.trim()) ?? undefined
          : undefined,
        signedUrl: m.storage_path
          ? signedProfileMediaMap.get(m.storage_path.trim()) ?? undefined
          : undefined,
      })),
    };
  });

  const resolvedMediaTags = mediaTagPaths
    .map((tp) => {
      const url = signedProfileMediaMap.get(tp.path.trim());
      return url ? { id: tp.id, url } : null;
    })
    .filter((x): x is { id: string; url: string } => x !== null);

  const memoryTagPaths = (memoryTags ?? [])
    .map((t) => ({
      id: `mem-${t.photo_id}`,
      path: (t.memory_photos as unknown as { storage_path: string } | null)?.storage_path ?? null,
    }))
    .filter((x): x is { id: string; path: string } => Boolean(x.path));

  const signedMemoryTagMap =
    memoryTagPaths.length > 0
      ? await resolveClubMediaDisplayUrlsBatch(
          supabase,
          memoryTagPaths.map((tp) => tp.path),
          3600,
        )
      : new Map<string, string>();

  const resolvedMemoryTags = memoryTagPaths
    .map((tp) => {
      const url = signedMemoryTagMap.get(tp.path.trim());
      return url ? { id: tp.id, url } : null;
    })
    .filter((x): x is { id: string; url: string } => x !== null);

  const taggedImages = [...resolvedMediaTags, ...resolvedMemoryTags].filter(
    (x): x is { id: string; url: string } => x !== null,
  );

  const badges = (badgeRows ?? []).map((b) => {
    const cb = b.club_badges as unknown as {
      name: string;
      icon: string;
      badge_group?: string;
      rarity?: string;
    } | null;
    return {
      id: b.id,
      name: cb?.name ?? 'Huy hiệu',
      icon: cb?.icon ?? '🏅',
      badge_group: cb?.badge_group ?? 'community',
      rarity: cb?.rarity ?? 'common',
    };
  });

  const invitations: ProfileInviteItem[] = (inviteRows ?? []).map((inv) => {
    const t = inv.tournaments as unknown as { name: string; slug: string } | null;
    const p = inv.profiles as unknown as { display_name: string | null; name: string } | null;
    return {
      id: inv.id,
      tournamentId: inv.tournament_id,
      tournamentName: t?.name || inv.event_name || 'Giải đấu CLB',
      tournamentSlug: t?.slug || '',
      inviterName: p?.display_name || p?.name || 'Đồng đội',
      message: inv.message,
      status: inv.status,
    };
  });

  const totalTours = (careerRows ?? []).reduce((s, r) => s + (r.tournaments_played ?? 0), 0);
  const totalMatches = (careerRows ?? []).reduce((s, r) => s + (r.matches_played ?? 0), 0);
  const totalWins = (careerRows ?? []).reduce((s, r) => s + (r.matches_won ?? 0), 0);
  const overallWinRate = totalMatches > 0 ? Math.round((totalWins / totalMatches) * 100) : 0;

  const careerXp = (careerRankRows ?? []).reduce((s, r) => s + (r.total_xp ?? 0), 0);
  const primaryClubName = clubs[0]?.name ?? 'PickGo Pickleball';

  let rivals: RivalSummaryItem[] = [];
  let partners: PartnerSummaryItem[] = [];
  if (playerIds.length > 0) {
    const mySet = new Set(playerIds);
    const pNameMap = new Map((clubPlayers ?? []).map((p) => [p.id, p.name]));

    rivals = (rivRows ?? []).map((r) => {
      const iAmA = mySet.has(r.player_a_id);
      const opponentId = iAmA ? r.player_b_id : r.player_a_id;
      return {
        id: r.id,
        opponentName: pNameMap.get(opponentId) || 'Đối thủ',
        matchesPlayed: r.matches_played,
        myWins: iAmA ? r.wins_a : r.wins_b,
        opponentWins: iAmA ? r.wins_b : r.wins_a,
      };
    });

    partners = (partRows ?? []).map((p) => {
      const partnerId = mySet.has(p.player_a_id) ? p.player_b_id : p.player_a_id;
      return {
        id: p.id,
        partnerName: pNameMap.get(partnerId) || 'Đồng đội',
        matchesTogether: p.matches_together,
        winsTogether: p.wins_together,
      };
    });
  }

  const legacyTimeline: LegacyTimelineItem[] = [
    ...(legacyRows ?? []).map((l) => ({
      id: l.id,
      entryType: l.entry_type,
      title: l.title,
      subtitle: l.subtitle,
      occurredAt: l.occurred_at,
    })),
    ...clubs.map((c) => ({
      id: `club-${c.id}`,
      entryType: 'club_joined',
      title: `Gia nhập ${c.name}`,
      subtitle: `Vai trò: ${getClubRoleLabel(c.role)}`,
      occurredAt: new Date().toISOString(),
    })),
  ];

  const skillTierRaw = user.user_metadata?.skill_tier as string | undefined;
  const skillTierLabel =
    skillTierRaw === 'so_cap'
      ? 'Sơ cấp'
      : skillTierRaw === 'nang_cao'
        ? 'Nâng cao'
        : skillTierRaw === 'trung_cap'
          ? 'Trung cấp'
          : null;

  const skillBadgeRow = pickAuthoritativeSkillBadge(skillBadgeRows);

  const resolvedSkillTierCode =
    (skillBadgeRow?.tier_code as 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4' | undefined) ??
    (skillTierRaw === 'tier_1' || skillTierRaw === 'so_cap'
      ? 'tier_1'
      : skillTierRaw === 'tier_2' || skillTierRaw === 'trung_cap'
        ? 'tier_2'
        : skillTierRaw === 'tier_3' || skillTierRaw === 'nang_cao'
          ? 'tier_3'
          : skillTierRaw === 'tier_4'
            ? 'tier_4'
            : null);

  const resolvedSkillTierLabel =
    skillBadgeRow?.tier_name ??
    (resolvedSkillTierCode === 'tier_1'
      ? 'Vợt Đồng'
      : resolvedSkillTierCode === 'tier_2'
        ? 'Vợt Bạc'
        : resolvedSkillTierCode === 'tier_3'
          ? 'Vợt Vàng'
          : resolvedSkillTierCode === 'tier_4'
            ? 'Vợt Bạch Kim'
            : skillTierLabel);

  const prestigeAsset = activePrestigeRow?.prestige_asset_definitions as unknown as {
    asset_key: string;
    name: string;
    rarity: string;
    asset_url: string;
    css_fallback_ring: string | null;
  } | null;

  const resolvedEquippedFrame = prestigeAsset
    ? {
        key: prestigeAsset.asset_key,
        name: prestigeAsset.name,
        rarity: prestigeAsset.rarity,
        asset_url: prestigeAsset.asset_url,
        css_ring_class: prestigeAsset.css_fallback_ring,
      }
    : equippedFrameRow;

  const resolvedFeaturedTitle =
    (featuredTitleRow?.title_definitions as unknown as { name?: string } | null)?.name ??
    cardRow?.featured_title;

  return (
    <HubPageFrame className="mx-auto max-w-2xl pb-4 lg:pb-10">
      <ProfileHeaderActions
        profileId={user.id}
        displayName={displayName}
        fullName={profile?.full_name ?? null}
        bio={profile?.bio ?? null}
        avatarUrl={profile?.avatar_url ?? null}
        coverUrl={profile?.cover_url ?? null}
        gender={(profile?.gender as 'male' | 'female' | 'other' | null) ?? null}
        dominantHand={profile?.dominant_hand ?? null}
        playStyle={profile?.play_style ?? null}
        skillTierLabel={resolvedSkillTierLabel}
        skillTierCode={resolvedSkillTierCode}
        clubTopHonors={(clubTopHonorRows ?? []) as Array<{
          club_id: string;
          top_rank: 1 | 2 | 3;
          title_label: string;
          tier_code: 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4';
          tier_name: string;
        }>}
        tournamentsPlayed={totalTours}
        totalMatches={totalMatches}
        winRate={overallWinRate}
        clubName={primaryClubName}
        clubSlug={clubs[0]?.slug ?? null}
        primaryClubId={clubs[0]?.id ?? null}
        primaryPlayerId={playerIds[0] ?? null}
        initialOpenCard={openCard}
        friendsCount={friendsCount}
        pendingFriendRequestsCount={pendingFriendRequestsCount}
        careerXp={careerXp}
        matchesWon={totalWins}
        badges={badges.map((b) => ({
          id: b.id,
          name: b.name,
          icon: b.icon,
          rarity: b.rarity,
        }))}
        isVerified={totalMatches > 0 || badges.length > 0}
        initialVariant={cardRow?.variant || 'classic'}
        initialPrivacy={(cardRow?.privacy_level as CardPrivacy) || 'club_only'}
        featuredTitle={resolvedFeaturedTitle}
        equippedFrame={resolvedEquippedFrame}
      />

      <div className="px-3 pb-3 md:px-0">
        <WrappedEntryBanner dismissible={false} />
      </div>

      <ProfileInstagramTabs
        currentUserId={user.id}
        highlights={highlights}
        postGrid={postGrid}
        taggedImages={taggedImages}
        careerRows={careerRows ?? []}
        badges={badges}
        invitations={invitations}
        rivals={rivals}
        partners={partners}
        legacyTimeline={legacyTimeline}
        activeClubs={clubs}
      />
    </HubPageFrame>
  );
}
