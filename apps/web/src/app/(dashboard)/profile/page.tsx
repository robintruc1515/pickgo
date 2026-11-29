import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Edit, Hand, Lock, Phone } from 'lucide-react';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ProfileQuickActions } from '@/components/profile/profile-quick-actions';
import { ClubHistoryPanel } from '@/components/profile/club-history-panel';
import { PushNotificationSetting } from '@/components/notifications/push-notification-banner';
import {
  ProfileInstagramTabs,
  type LegacyTimelineItem,
  type PartnerSummaryItem,
  type ProfilePostGridItem,
  type ProfileInviteItem,
  type RivalSummaryItem,
} from '@/components/profile/profile-instagram-tabs';
import {
  PlayerCardPanel,
  type CardPrivacy,
  type CardVariant,
} from '@/components/profile/player-card-panel';
import type { StoryItem } from '@/components/social/story-viewer-modal';
import type { StorySticker } from '@/components/social/story-composer-modal';

export default async function MyProfilePage() {
  const [supabase, user] = await Promise.all([createClient(), getServerUser()]);

  if (!user) redirect('/login');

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
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, name, display_name, full_name, bio, avatar_url, cover_url, dominant_hand, play_style, gender')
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
      .select('role, clubs(id, name)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: true }),
    supabase
      .from('club_stories')
      .select('id, club_id, author_user_id, media_path, media_type, duration_sec, caption, stickers, is_highlight, created_at')
      .eq('author_user_id', user.id)
      .eq('is_highlight', true)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(12),
    supabase
      .from('club_posts')
      .select('id, content, created_at, club_post_media(storage_path, sort_order)')
      .eq('author_user_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(24),
    supabase
      .from('club_post_media_tags')
      .select('id, club_post_media(storage_path)')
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
  ]);

  const clubs = (memberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as { id: string; name: string } | null;
      return c ? { id: c.id, name: c.name, role: m.role } : null;
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const playerIds = (myPlayers ?? []).map((p) => p.id);
  const [{ data: careerRows }, { data: badgeRows }, { data: memoryTags }] = await Promise.all([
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
  ]);

  const displayName = profile?.display_name || profile?.name || 'Thành viên';

  const highlights: StoryItem[] = await Promise.all(
    (highlightRows ?? []).map(async (h) => {
      const { data: signed } = await supabase.storage
        .from('club-media')
        .createSignedUrl(h.media_path, 3600);
      return {
        id: h.id,
        club_id: h.club_id,
        author_user_id: h.author_user_id,
        author_name: displayName,
        author_avatar: profile?.avatar_url ?? null,
        media_path: h.media_path,
        media_type: (h.media_type === 'video' ? 'video' : 'image') as 'image' | 'video',
        duration_sec: h.duration_sec,
        caption: h.caption,
        stickers: Array.isArray(h.stickers) ? (h.stickers as unknown as StorySticker[]) : [],
        is_highlight: h.is_highlight,
        created_at: h.created_at,
        signedUrl: signed?.signedUrl,
      };
    }),
  );

  const postGrid: ProfilePostGridItem[] = await Promise.all(
    (myPosts ?? []).map(async (p) => {
      const media = (p.club_post_media as unknown as Array<{ storage_path: string; sort_order: number }>) ?? [];
      const firstPath = media.sort((a, b) => a.sort_order - b.sort_order)[0]?.storage_path;
      let imageUrl: string | null = null;
      if (firstPath) {
        const { data: signed } = await supabase.storage.from('club-media').createSignedUrl(firstPath, 3600);
        imageUrl = signed?.signedUrl ?? null;
      }
      return {
        postId: p.id,
        content: p.content,
        createdAt: p.created_at,
        imageUrl,
      };
    }),
  );

  const taggedPaths = [
    ...(mediaTagRows ?? []).map((t) => ({
      id: `pm-${t.id}`,
      path: (t.club_post_media as unknown as { storage_path: string } | null)?.storage_path ?? null,
    })),
    ...(memoryTags ?? []).map((t) => ({
      id: `mem-${t.photo_id}`,
      path: (t.memory_photos as unknown as { storage_path: string } | null)?.storage_path ?? null,
    })),
  ].filter((x): x is { id: string; path: string } => Boolean(x.path));

  const taggedImages = (
    await Promise.all(
      taggedPaths.map(async (tp) => {
        const { data: signed } = await supabase.storage.from('club-media').createSignedUrl(tp.path, 3600);
        return signed?.signedUrl ? { id: tp.id, url: signed.signedUrl } : null;
      }),
    )
  ).filter((x): x is { id: string; url: string } => x !== null);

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
    const orCond = playerIds.flatMap((id) => [`player_a_id.eq.${id}`, `player_b_id.eq.${id}`]).join(',');
    const [{ data: rivRows }, { data: partRows }, { data: clubPlayers }] = await Promise.all([
      supabase.from('rivalry_pair_stats').select('*').or(orCond).limit(20),
      supabase.from('partnership_stats').select('*').or(orCond).limit(20),
      supabase.from('v_public_players').select('id, name').in('club_id', clubs.map((c) => c.id)),
    ]);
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
      subtitle: `Vai trò: ${c.role}`,
      occurredAt: new Date().toISOString(),
    })),
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-10">
      <Card className="overflow-hidden">
        <div className="aspect-[16/6] w-full bg-gradient-to-r from-[#0F3D2E] to-[#165B43]">
          {profile?.cover_url && (
            <img src={profile.cover_url} alt="Ảnh bìa" className="w-full h-full object-cover" />
          )}
        </div>
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-4 -mt-12 mb-3">
            <div className="w-24 h-24 rounded-full border-4 border-white shadow bg-blue-100 overflow-hidden flex items-center justify-center">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt={displayName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold text-[#0F3D2E]">
                  {displayName.charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            <Link href="/onboarding/profile">
              <Button variant="outline" className="min-h-[48px]">
                <Edit className="w-4 h-4" />
                Chỉnh sửa hồ sơ
              </Button>
            </Link>
          </div>

          <h1 className="text-xl font-bold text-gray-900">{displayName}</h1>
          {profile?.full_name && <p className="text-xs text-gray-500">{profile.full_name}</p>}
          {profile?.bio && <p className="text-sm text-gray-700 mt-2">{profile.bio}</p>}

          <div className="flex flex-wrap gap-2 mt-2.5">
            {profile?.gender && (
              <Badge variant="default">
                {profile.gender === 'male'
                  ? 'Nam'
                  : profile.gender === 'female'
                    ? 'Nữ'
                    : 'Khác'}
              </Badge>
            )}
            {profile?.dominant_hand && (
              <Badge variant="info">
                <Hand className="w-3 h-3 mr-1" />
                {profile.dominant_hand === 'left' ? 'Tay trái' : 'Tay phải'}
              </Badge>
            )}
            {profile?.play_style && <Badge variant="success">{profile.play_style}</Badge>}
            {privateContact?.phone_number && (
              <Badge variant="warning" title="Bảo mật: Chỉ bạn & Chủ/Phó CLB nhìn thấy">
                <Lock className="w-3 h-3 mr-1" />
                <Phone className="w-3 h-3 mr-1" />
                {privateContact.phone_number}
              </Badge>
            )}
          </div>

          {/* Thanh thống kê nhanh kiểu Instagram + Thể thao */}
          <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t text-center">
            <div>
              <p className="text-base font-bold text-gray-900">{totalTours}</p>
              <p className="text-[11px] text-gray-500">Số giải</p>
            </div>
            <div>
              <p className="text-base font-bold text-gray-900">{totalMatches}</p>
              <p className="text-[11px] text-gray-500">Số trận</p>
            </div>
            <div>
              <p className="text-base font-bold text-[#0F3D2E]">{overallWinRate}%</p>
              <p className="text-[11px] text-gray-500">Tỷ lệ thắng</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <PlayerCardPanel
        profileId={user.id}
        displayName={displayName}
        avatarUrl={profile?.avatar_url ?? null}
        clubName={primaryClubName}
        clubSlug={clubs[0]?.id ?? null}
        careerXp={careerXp}
        tournamentsPlayed={totalTours}
        matchesWon={totalWins}
        matchesPlayed={totalMatches}
        winRate={overallWinRate}
        badgeCount={badges.length}
        badges={badges.map((b) => ({
          id: b.id,
          name: b.name,
          icon: b.icon,
          rarity: b.rarity,
        }))}
        dominantHand={profile?.dominant_hand ?? null}
        playStyle={profile?.play_style ?? null}
        isVerified={totalMatches > 0 || badges.length > 0}
        initialVariant={cardRow?.variant || 'classic'}
        initialPrivacy={(cardRow?.privacy_level as CardPrivacy) || 'club_only'}
        featuredTitle={cardRow?.featured_title}
      />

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
      />

      <ClubHistoryPanel />

      <PushNotificationSetting />

      <ProfileQuickActions clubs={clubs} />
    </div>
  );
}
