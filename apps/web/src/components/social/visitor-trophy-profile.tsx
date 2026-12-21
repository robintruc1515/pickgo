'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
const TaggedTournamentPhotosStrip = dynamic(
  () =>
    import('@/components/profile/tagged-tournament-photos-strip').then(
      (m) => m.TaggedTournamentPhotosStrip,
    ),
  { ssr: false },
);
import {
  ArrowLeft,
  Award,
  Clock,
  Crown,
  Grid3X3,
  Hand,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Swords,
  Tag,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { SmartImage } from '@/components/ui/smart-image';
import {
  ClubTopBadge,
  SkillTierBadge,
  type ClubTopHonorData,
  type PublicSkillBadgeData,
} from '@/components/skill/skill-badges';
import { PersonalFormTab } from '@/components/profile/personal-form/PersonalFormTab';
import { pickAuthoritativeSkillBadge } from '@/lib/skill-tier';
import { resolveClubMediaDisplayUrlsBatch, resolveMediaUrl } from '@/lib/media/storage-adapter';
import { MemberH2HCard } from '@/components/social/member-h2h-card';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import {
  TournamentTrophyCard,
  TrophyCertificateSheet,
  type TournamentTrophyData,
} from '@/components/prestige/TournamentTrophyCard';
import { GroupedTitleDetailSheet } from '@/components/prestige/GroupedTitleDetailSheet';
import { ClubQuickAwardSheet } from '@/components/prestige/ClubQuickAwardSheet';
import {
  HUB_CARD_CLASS,
  HUB_PILL_ACTIVE,
  HUB_PILL_BASE,
  HUB_PILL_INACTIVE,
  HUB_PILL_STRIP_CLASS,
  HubPageFrame,
} from '@/components/layout/hub-template';
import { cn } from '@/lib/utils';
import {
  getRarityDotClass,
  getRarityViLabel,
  getTitleCategoryGroup,
  groupEarnedTitles,
  localizeTitleName,
  type GroupedEarnedTitle,
} from '@/lib/prestige-vi';

interface VisitorCabinetPayload {
  profile: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    cover_url: string | null;
    bio: string | null;
    dominant_hand: string | null;
    play_style: string | null;
    trophy_cabinet_visibility: 'public' | 'club_only' | 'private';
  };
  equipped_frame: AvatarFrameInfo | null;
  featured_title: {
    id: string;
    name: string;
    rarity: string;
    icon_asset: string | null;
  } | null;
  can_view_cabinet: boolean;
  is_owner: boolean;
  is_super_admin?: boolean;
  shares_club: boolean;
  titles: Array<{
    id: string;
    scope_type: 'global' | 'club';
    club_id: string | null;
    club_name: string | null;
    awarded_at: string | null;
    reason: string | null;
    title_key: string;
    title_name: string;
    category: string;
    rarity: string;
    icon_asset: string | null;
  }>;
  grants: Array<{
    id: string;
    club_id: string;
    club_name: string;
    granted_at: string | null;
    note: string | null;
    award_name: string;
    award_type: string;
    event_name: string | null;
    result: string | null;
  }>;
  trophies?: Array<{
    id: string;
    tournament_id: string;
    tournament_slug?: string | null;
    tournament_name: string;
    club_name?: string | null;
    tier_key: string;
    tier_name: string;
    placement: number;
    asset_key: string;
    asset_name: string;
    asset_url: string;
    rarity: string;
    awarded_at: string;
  }>;
}

interface SharedClubBadge {
  clubId: string;
  clubName: string;
  role: string;
}

interface MemberPostPreview {
  id: string;
  content: string | null;
  created_at: string;
  club_name: string | null;
}

interface TaggedPhotoPreview {
  id: string;
  url: string;
}

const GENDER_LABEL: Record<string, string> = {
  male: 'Nam',
  female: 'Nữ',
  other: 'Khác',
};

export function VisitorTrophyProfile({
  targetUserId,
  backHref = '/feed',
  backLabel = 'Quay lại',
}: {
  targetUserId: string;
  backHref?: string;
  backLabel?: string;
}) {
  const router = useRouter();
  const supabase = createClient();
  const h2hSectionRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<VisitorCabinetPayload | null>(null);
  const [gender, setGender] = useState<string | null>(null);
  const [skillBadge, setSkillBadge] = useState<PublicSkillBadgeData | null>(null);
  const [clubTopHonors, setClubTopHonors] = useState<ClubTopHonorData[]>([]);
  const [sharedClubs, setSharedClubs] = useState<SharedClubBadge[]>([]);
  const [career, setCareer] = useState<{ tournaments: number; matches: number; winRate: number } | null>(null);
  const [friendsCount, setFriendsCount] = useState(0);
  const [posts, setPosts] = useState<MemberPostPreview[]>([]);
  const [taggedPhotos, setTaggedPhotos] = useState<TaggedPhotoPreview[]>([]);
  const [taggedCount, setTaggedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'posts' | 'tagged' | 'awards'>('awards');
  const [filter, setFilter] = useState<'all' | 'tournament' | 'social_club'>('all');
  const [selectedTitleGroup, setSelectedTitleGroup] = useState<
    GroupedEarnedTitle<VisitorCabinetPayload['titles'][number]> | null
  >(null);
  const [selectedTrophy, setSelectedTrophy] = useState<TournamentTrophyData | null>(null);
  const [staffClubs, setStaffClubs] = useState<Array<{ clubId: string; clubName: string }>>([]);
  const [quickAwardOpen, setQuickAwardOpen] = useState(false);
  const [awardToast, setAwardToast] = useState<string | null>(null);
  const [coverLightbox, setCoverLightbox] = useState(false);
  const [h2hExpandSignal, setH2HExpandSignal] = useState(0);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [friendState, setFriendState] = useState<{
    status: 'none' | 'pending' | 'accepted' | 'declined' | 'blocked';
    requester_id?: string;
    blocked_by?: string | null;
  }>({ status: 'none' });
  const [socialBusy, setSocialBusy] = useState(false);

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push(backHref);
    }
  };

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const [
        { data: authData },
        { data: res, error },
        { data: friendRes },
        { data: profExtra },
        { data: memberClubs },
        { data: playerRows },
        { data: postRows },
        { data: mediaTagRows },
        { data: profileSkillBadgeRows },
        { data: honorRows },
        { count: acceptedFriendCount },
      ] = await Promise.all([
        supabase.auth.getUser(),
        supabase.rpc('get_visitor_trophy_cabinet', { p_target_user_id: targetUserId }),
        supabase.rpc('get_friendship_status', { p_other_user_id: targetUserId }),
        supabase.from('profiles').select('gender').eq('id', targetUserId).maybeSingle(),
        supabase
          .from('club_members')
          .select('club_id, role, clubs(name)')
          .eq('user_id', targetUserId)
          .eq('status', 'active'),
        supabase.from('players').select('id').eq('profile_id', targetUserId).limit(50),
        supabase
          .from('club_posts')
          .select('id, content, created_at, clubs(name)')
          .eq('author_user_id', targetUserId)
          .order('created_at', { ascending: false })
          .limit(18),
        supabase
          .from('club_post_media_tags')
          .select('id, club_post_media(storage_path, thumbnail_path)')
          .eq('tagged_user_id', targetUserId)
          .limit(24),
        supabase
          .from('player_skill_badges')
          .select('player_id, tier_code, tier_name, tier_order, updated_at')
          .eq('profile_id', targetUserId),
        supabase
          .from('club_top_tier_honors')
          .select('club_id, top_rank, title_label, tier_code, tier_name')
          .eq('profile_id', targetUserId)
          .order('top_rank', { ascending: true }),
        supabase
          .from('user_friendships')
          .select('id', { count: 'exact', head: true })
          .or(`user_a_id.eq.${targetUserId},user_b_id.eq.${targetUserId}`)
          .eq('status', 'accepted'),
      ]);

      if (!mounted) return;
      if (error) setErrorMsg(error.message);
      setMyUserId(authData.user?.id ?? null);
      if (friendRes && typeof friendRes === 'object') {
        setFriendState(friendRes as typeof friendState);
      }
      setData((res as unknown as VisitorCabinetPayload | null) ?? null);
      setGender(profExtra?.gender ?? null);
      setFriendsCount(acceptedFriendCount ?? 0);

      const linkedPlayerIds = (playerRows ?? []).map((p) => p.id);
      let combinedBadgeRows = profileSkillBadgeRows ?? [];
      if (linkedPlayerIds.length > 0) {
        const { data: playerBadgeRows } = await supabase
          .from('player_skill_badges')
          .select('player_id, tier_code, tier_name, tier_order, updated_at')
          .in('player_id', linkedPlayerIds);
        if (mounted && playerBadgeRows && playerBadgeRows.length > 0) {
          combinedBadgeRows = [...combinedBadgeRows, ...playerBadgeRows];
        }
      }
      if (!mounted) return;
      setSkillBadge(pickAuthoritativeSkillBadge(combinedBadgeRows));
      setClubTopHonors((honorRows as ClubTopHonorData[] | null) ?? []);

      const targetShared = (memberClubs ?? [])
        .map((m): SharedClubBadge | null => {
          const c = m.clubs as unknown as { name: string } | null;
          return c ? { clubId: m.club_id, clubName: c.name, role: String(m.role) } : null;
        })
        .filter((x): x is SharedClubBadge => x !== null);
      setSharedClubs(targetShared);

      if (authData.user?.id && authData.user.id !== targetUserId && targetShared.length > 0) {
        const { data: myStaffRows } = await supabase
          .from('club_members')
          .select('club_id, role')
          .eq('user_id', authData.user.id)
          .eq('status', 'active')
          .in('role', ['owner', 'admin']);
        if (mounted && myStaffRows) {
          const myStaffIds = new Set(myStaffRows.map((r) => r.club_id));
          setStaffClubs(
            targetShared
              .filter((c) => myStaffIds.has(c.clubId))
              .map((c) => ({ clubId: c.clubId, clubName: c.clubName })),
          );
        }
      }

      setPosts(
        (postRows ?? []).map((p) => ({
          id: p.id,
          content: p.content,
          created_at: p.created_at,
          club_name: (p.clubs as unknown as { name: string } | null)?.name ?? null,
        })),
      );

      const rawTagRows = mediaTagRows ?? [];
      setTaggedCount(rawTagRows.length);
      const tagPaths = rawTagRows
        .map((row) => {
          const media = row.club_post_media as unknown as {
            storage_path: string;
            thumbnail_path: string | null;
          } | null;
          const p = media?.thumbnail_path || media?.storage_path || null;
          return p ? { id: row.id, path: p } : null;
        })
        .filter((x): x is { id: string; path: string } => x !== null);

      const signedTagMap = await resolveClubMediaDisplayUrlsBatch(
        supabase,
        tagPaths.map((tp) => tp.path),
        3600,
      );
      const resolvedTags = tagPaths
        .map((tp) => {
          const url = signedTagMap.get(tp.path.trim());
          return url ? { id: tp.id, url } : null;
        })
        .filter((x): x is TaggedPhotoPreview => x !== null);
      if (mounted) {
        setTaggedPhotos(resolvedTags);
      }

      const playerIds = (playerRows ?? []).map((p) => p.id);
      if (playerIds.length > 0) {
        const { data: statsRows } = await supabase
          .from('v_player_career_stats')
          .select('tournaments_played, matches_played, matches_won')
          .in('player_id', playerIds);

        if (mounted) {
          if (statsRows && statsRows.length > 0) {
            const tours = statsRows.reduce((s, r) => s + Number(r.tournaments_played || 0), 0);
            const matches = statsRows.reduce((s, r) => s + Number(r.matches_played || 0), 0);
            const wins = statsRows.reduce((s, r) => s + Number(r.matches_won || 0), 0);
            setCareer({
              tournaments: tours,
              matches,
              winRate: matches > 0 ? Math.round((wins / matches) * 100) : 0,
            });
          } else {
            setCareer({ tournaments: 0, matches: 0, winRate: 0 });
          }
        }
      } else if (mounted) {
        setCareer({ tournaments: 0, matches: 0, winRate: 0 });
      }

      setLoading(false);
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [targetUserId, supabase]);

  const handleFriendAction = async (
    action: 'send' | 'accept' | 'decline' | 'cancel_or_unfriend' | 'unblock',
  ) => {
    setSocialBusy(true);
    try {
      if (action === 'send') {
        const { data: res } = await supabase.rpc('send_friend_request', { p_target_user_id: targetUserId });
        if (res && typeof res === 'object') {
          setFriendState({
            ...(res as typeof friendState),
            requester_id: myUserId ?? undefined,
          });
        }
      } else if (action === 'accept' || action === 'decline') {
        const { data: res } = await supabase.rpc('respond_friend_request', {
          p_target_user_id: targetUserId,
          p_accept: action === 'accept',
        });
        if (res && typeof res === 'object') setFriendState(res as typeof friendState);
      } else if (action === 'cancel_or_unfriend') {
        const { data: res } = await supabase.rpc('cancel_or_unfriend', { p_target_user_id: targetUserId });
        if (res && typeof res === 'object') setFriendState(res as typeof friendState);
      } else if (action === 'unblock') {
        const { data: res } = await supabase.rpc('block_or_unblock_user', {
          p_target_user_id: targetUserId,
          p_block: false,
        });
        if (res && typeof res === 'object') setFriendState(res as typeof friendState);
      }
    } finally {
      setSocialBusy(false);
    }
  };

  const handleOpenDm = async () => {
    if (friendState.status === 'blocked') return;
    setSocialBusy(true);
    const { data: threadId, error } = await supabase.rpc('get_or_create_dm_thread', {
      p_other_user_id: targetUserId,
    });
    setSocialBusy(false);
    if (!error && threadId) {
      router.push(`/chat/dm/${threadId}`);
    }
  };

  const handleJumpToH2H = () => {
    setActiveTab('awards');
    setH2HExpandSignal((n) => n + 1);
    setTimeout(() => {
      h2hSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const filteredTitles = useMemo(() => {
    if (!data) return [];
    if (filter === 'all') return data.titles;
    return data.titles.filter(
      (t) => getTitleCategoryGroup(t.title_key, t.category) === filter,
    );
  }, [data, filter]);

  const groupedFilteredTitles = useMemo(() => {
    return groupEarnedTitles(filteredTitles, (t) => ({
      key: t.title_key,
      name: t.title_name,
      category: t.category,
      rarity: t.rarity,
      scopeType: t.scope_type,
      clubName: t.club_name,
      awardedAt: t.awarded_at,
    }));
  }, [filteredTitles]);

  const groupedShowcase = useMemo(() => {
    if (!data) return [];
    return groupEarnedTitles(data.titles, (t) => ({
      key: t.title_key,
      name: t.title_name,
      category: t.category,
      rarity: t.rarity,
      scopeType: t.scope_type,
      clubName: t.club_name,
      awardedAt: t.awarded_at,
    })).slice(0, 4);
  }, [data]);

  if (loading) {
    return (
      <HubPageFrame className="mx-auto max-w-2xl pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-10">
        <div className="mx-4 mt-3 sm:mx-0 sm:mt-0 overflow-hidden rounded-3xl border border-slate-200/80 bg-white animate-pulse">
          <div className="aspect-[16/9] max-h-52 w-full bg-slate-200" />
          <div className="px-4 pb-4 space-y-3">
            <div className="h-20 w-20 -mt-10 rounded-full bg-slate-200 ring-4 ring-white" />
            <div className="h-6 w-48 rounded bg-slate-200" />
            <div className="h-4 w-64 rounded bg-slate-100" />
            <div className="h-16 w-full rounded-2xl bg-slate-100" />
          </div>
        </div>
      </HubPageFrame>
    );
  }

  if (!data) {
    return (
      <HubPageFrame className="mx-auto max-w-2xl pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-10">
        <div className="px-4 pt-6 sm:px-0">
          <div className={cn(HUB_CARD_CLASS, 'p-6 text-center items-center space-y-3')}>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-[#0F172A]">Không tìm thấy hồ sơ VĐV</h2>
            <p className="text-[13.5px] text-slate-500">
              {errorMsg || 'Hồ sơ này không tồn tại hoặc đang ở chế độ riêng tư.'}
            </p>
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-5 text-[14px] font-semibold text-white hover:bg-[#165B43] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{backLabel}</span>
            </button>
          </div>
        </div>
      </HubPageFrame>
    );
  }

  const { profile, equipped_frame, featured_title, can_view_cabinet, grants } = data;
  const isIncomingRequest =
    friendState.status === 'pending' && friendState.requester_id !== myUserId;
  const isLeftPrimaryDark =
    friendState.status === 'none' || friendState.status === 'declined';

  return (
    <HubPageFrame className="mx-auto max-w-2xl pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-10">
      {/* 1. Floating Profile Header Card matching /profile */}
      <section className="w-full mx-0 mt-0 overflow-hidden rounded-none border-x-0 border-t-0 border-b-[6px] border-slate-100 md:rounded-3xl md:border md:border-slate-200/80 bg-white md:shadow-[0_2px_10px_rgba(15,23,42,0.05)]">
        {/* Top Half: Clean 16:9 Cover Photo + Frosted Top-Left Back Button */}
        <div className="relative aspect-[16/9] max-h-52 w-full overflow-hidden bg-gradient-to-br from-[#0F3D2E] to-[#165B43]">
          {profile.cover_url ? (
            <button
              type="button"
              onClick={() => setCoverLightbox(true)}
              className="block h-full w-full cursor-zoom-in focus:outline-none"
              aria-label="Phóng to ảnh bìa"
            >
              <SmartImage
                src={profile.cover_url}
                alt="Ảnh bìa"
                priority
                aspectRatio="16/9"
                className="h-full w-full"
              />
            </button>
          ) : (
            <svg
              aria-hidden
              viewBox="0 0 320 180"
              className="pointer-events-none h-full w-full opacity-20"
              fill="none"
            >
              <rect x="24" y="20" width="272" height="140" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="160" y1="20" x2="160" y2="160" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="104" y1="20" x2="104" y2="160" stroke="#C9A227" strokeWidth="1.2" />
              <line x1="216" y1="20" x2="216" y2="160" stroke="#C9A227" strokeWidth="1.2" />
              <line x1="24" y1="90" x2="104" y2="90" stroke="#C9A227" strokeWidth="1" />
              <line x1="216" y1="90" x2="296" y2="90" stroke="#C9A227" strokeWidth="1" />
            </svg>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/25 via-transparent to-transparent" />
          <button
            type="button"
            onClick={handleBack}
            aria-label={backLabel}
            className="absolute left-3 top-3 z-10 inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-white/20 bg-black/35 text-white backdrop-blur-sm transition hover:bg-black/50"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        </div>

        {/* Bottom Half: White Profile Info & Action Cluster */}
        <div className="bg-white px-4 pb-4">
          {/* Overlapping Avatar (80x80 / -mt-10) */}
          <div className="relative z-10 -mt-10 mb-2.5 flex items-end justify-between gap-2 overflow-visible">
            <AvatarWithFrame
              src={profile.avatar_url}
              name={profile.display_name}
              size="xl"
              frame={equipped_frame}
              className={
                equipped_frame?.key && equipped_frame.key !== 'frame_default'
                  ? 'drop-shadow-[0_6px_14px_rgba(15,23,42,0.24)]'
                  : 'ring-4 ring-white rounded-full shadow-md'
              }
            />
            {featured_title ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/50 bg-[#FFFDF5] px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E] shrink-0">
                <Crown className="h-3.5 w-3.5 text-[#C9A227]" />
                {localizeTitleName(null, featured_title.name)}
              </span>
            ) : (
              <span className="pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#C9A227]">
                VĐV PickGo
              </span>
            )}
          </div>

          {/* Identity */}
          <h1 className="text-[20px] font-extrabold tracking-tight text-[#0F172A]">
            {profile.display_name}
          </h1>

          {/* Badges */}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {skillBadge && (
              <SkillTierBadge
                tierCode={skillBadge.tier_code}
                tierName={skillBadge.tier_name}
                size="xs"
              />
            )}
            {clubTopHonors.map((h) => (
              <ClubTopBadge
                key={`${h.club_id ?? 'club'}-${h.top_rank}`}
                topRank={h.top_rank}
                titleLabel={h.title_label}
                size="xs"
              />
            ))}
            {gender && GENDER_LABEL[gender] && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[12px] font-semibold text-slate-700">
                {GENDER_LABEL[gender]}
              </span>
            )}
            {profile.dominant_hand && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[12px] font-semibold text-[#0F3D2E]">
                <Hand className="h-3 w-3 text-[#C9A227]" />
                Tay {profile.dominant_hand === 'left' ? 'trái' : 'phải'}
              </span>
            )}
            {profile.play_style && (
              <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[12px] font-semibold text-[#0F3D2E]">
                {profile.play_style}
              </span>
            )}
          </div>

          {profile.bio && (
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-slate-600">{profile.bio}</p>
          )}

          {/* Friends & Shared Clubs Pills */}
          {(friendsCount > 0 || sharedClubs.length > 0) && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {friendsCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 text-[12px] font-semibold text-[#0F172A]">
                  <Users className="h-3.5 w-3.5 text-[#0F3D2E]" />
                  <span>{friendsCount} bạn bè</span>
                </span>
              )}
              {sharedClubs.map((c) => (
                <span
                  key={c.clubId}
                  className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-semibold text-[#0F3D2E]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#165B43]" />
                  <span>
                    {c.clubName}
                    {c.role === 'owner' ? ' (Chủ CLB)' : c.role === 'admin' ? ' (Phó nhóm)' : ''}
                  </span>
                </span>
              ))}
            </div>
          )}

          {/* 3-Stat Strip matching /profile */}
          <div className="mt-3 grid grid-cols-3 divide-x divide-slate-200/80 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] py-2.5 text-center tabular-nums">
            <div>
              <p className="text-lg font-extrabold text-[#0F3D2E]">{career?.tournaments ?? 0}</p>
              <p className="text-[12px] font-medium text-slate-500">Số giải</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-[#0F3D2E]">{career?.matches ?? 0}</p>
              <p className="text-[12px] font-medium text-slate-500">Số trận</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-[#C9A227]">{career?.winRate ?? 0}%</p>
              <p className="text-[12px] font-medium text-slate-500">Tỷ lệ thắng</p>
            </div>
          </div>

          {/* 2-Row Mobile-Standard Action Buttons */}
          {!data.is_owner && (
            <>
              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                {friendState.status === 'blocked' ? (
                  friendState.blocked_by === myUserId ? (
                    <button
                      type="button"
                      disabled={socialBusy}
                      onClick={() => void handleFriendAction('unblock')}
                      className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[14px] font-semibold text-[#C81E3A] transition-colors hover:bg-rose-100 disabled:opacity-50"
                    >
                      Bỏ chặn
                    </button>
                  ) : (
                    <span className="inline-flex h-[46px] items-center justify-center rounded-xl bg-slate-100 px-3 text-[14px] font-semibold text-slate-500">
                      Đã chặn
                    </span>
                  )
                ) : friendState.status === 'accepted' ? (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('cancel_or_unfriend')}
                    className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] px-3 text-[14px] font-semibold text-[#0F3D2E] transition-colors hover:bg-[#D1FAE5] disabled:opacity-50"
                  >
                    <UserCheck className="h-4 w-4 shrink-0" />
                    <span>Bạn bè</span>
                  </button>
                ) : friendState.status === 'pending' && friendState.requester_id === myUserId ? (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('cancel_or_unfriend')}
                    className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-[13.5px] font-semibold text-slate-700 transition-colors hover:bg-slate-200 disabled:opacity-50"
                  >
                    <Clock className="h-4 w-4 shrink-0" />
                    <span className="truncate">Đã gửi lời mời</span>
                  </button>
                ) : friendState.status === 'pending' ? (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('accept')}
                    className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-[14px] font-bold text-[#0F172A] transition-colors hover:bg-[#D4AF37] disabled:opacity-50"
                  >
                    <UserCheck className="h-4 w-4 shrink-0" />
                    <span>Chấp nhận</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('send')}
                    className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43] disabled:opacity-50"
                  >
                    <UserPlus className="h-4 w-4 shrink-0" />
                    <span>Kết bạn</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={socialBusy || friendState.status === 'blocked'}
                  onClick={() => void handleOpenDm()}
                  className={cn(
                    'inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 text-[14px] transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    isLeftPrimaryDark
                      ? 'bg-[#C9A227] font-bold text-[#0F172A] hover:bg-[#D4AF37]'
                      : 'bg-[#0F3D2E] font-semibold text-white hover:bg-[#165B43]',
                  )}
                >
                  <MessageCircle className="h-4 w-4 shrink-0" />
                  <span>Nhắn tin</span>
                </button>
              </div>

              {isIncomingRequest && (
                <div className="mt-2 flex justify-start">
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('decline')}
                    className="text-[13px] font-semibold text-[#C81E3A] hover:underline disabled:opacity-50"
                  >
                    Từ chối lời mời kết bạn
                  </button>
                </div>
              )}

              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={handleJumpToH2H}
                  className="inline-flex h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#C9A227] bg-white px-4 text-[14px] font-semibold text-[#0F3D2E] transition-colors hover:bg-[#FFFDF5]"
                >
                  <Swords className="h-4 w-4 shrink-0 text-[#C81E3A]" />
                  <span>So sánh Đối đầu (H2H) &amp; Đồng đội</span>
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* 2. Unified Horizontal Pill Tabs (3 tabs: Bài viết | Được gắn thẻ | Thành tích) */}
      <div className="w-full bg-white border-b border-slate-100 px-3 py-2.5 md:bg-transparent md:border-b-0 md:px-0 md:mt-4">
        <div className={HUB_PILL_STRIP_CLASS}>
          {([
            { id: 'posts', label: 'Bài viết', icon: Grid3X3 },
            {
              id: 'tagged',
              label: taggedCount > 0 ? `Được gắn thẻ (${taggedCount})` : 'Được gắn thẻ',
              icon: Tag,
            },
            { id: 'awards', label: 'Thành tích', icon: Trophy },
          ] as const).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  HUB_PILL_BASE,
                  active ? HUB_PILL_ACTIVE : HUB_PILL_INACTIVE,
                )}
              >
                <Icon className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-[#C9A227]' : '')} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Tab Contents using Unified Card Shell */}
      <div className="mt-0 md:mt-3 px-0 space-y-2 md:space-y-3">
        {/* TAB 1: Bài viết */}
        {activeTab === 'posts' && (
          <div className={cn(HUB_CARD_CLASS, 'space-y-2.5')}>
            {posts.length === 0 ? (
              <div className="py-8 text-center text-[13.5px] text-slate-500">
                <ImageIcon className="w-7 h-7 mx-auto mb-2 text-slate-300" />
                Chưa có bài viết nào hiển thị với bạn.
              </div>
            ) : (
              posts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-3.5 text-[14px]"
                >
                  <p className="text-[12.5px] font-semibold text-[#0F3D2E] mb-1">
                    {p.club_name ?? 'Cộng đồng'} • {new Date(p.created_at).toLocaleDateString('vi-VN')}
                  </p>
                  <p className="text-slate-800 whitespace-pre-line leading-relaxed">
                    {p.content || '(Bài đăng ảnh/media)'}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: Được gắn thẻ */}
        {activeTab === 'tagged' && (
          <div>
            <TaggedTournamentPhotosStrip targetUserId={targetUserId} title="Ảnh giải đấu được gắn thẻ" />
            {taggedPhotos.length > 0 ? (
              <div className="grid grid-cols-3 gap-0.5 md:gap-2">
                {taggedPhotos.map((img) => (
                  <div
                    key={img.id}
                    className="aspect-square rounded-none md:rounded-2xl overflow-hidden bg-slate-100 md:border md:border-slate-200/80"
                  >
                    <SmartImage src={img.url} aspectRatio="1/1" alt="" className="w-full h-full" />
                  </div>
                ))}
              </div>
            ) : (
              <div className={cn(HUB_CARD_CLASS, 'py-8 text-center text-[13.5px] text-slate-500')}>
                <Tag className="w-7 h-7 mx-auto mb-2 text-slate-300" />
                {taggedCount > 0
                  ? `VĐV này được gắn thẻ trong ${taggedCount} khoảnh khắc cùng CLB.`
                  : 'Chưa có ảnh gắn thẻ nào hiển thị với bạn.'}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Thành tích (H2H thu gọn + Tủ Cúp + Danh hiệu + Phong độ) */}
        {activeTab === 'awards' && (
          <div className="space-y-3">
            {!data.is_owner && (
              <div ref={h2hSectionRef}>
                <MemberH2HCard
                  targetUserId={targetUserId}
                  targetName={profile.display_name}
                  expandSignal={h2hExpandSignal}
                />
              </div>
            )}

            {!can_view_cabinet ? (
              <div className={cn(HUB_CARD_CLASS, 'py-8 text-center items-center space-y-2')}>
                <Lock className="w-7 h-7 text-slate-400" />
                <p className="text-[15px] font-bold text-[#0F172A]">
                  Tủ Cúp đang ở chế độ giới hạn
                </p>
                <p className="text-[13px] text-slate-500">
                  VĐV chỉ chia sẻ Tủ Cúp với thành viên cùng CLB hoặc chưa bật chế độ công khai.
                </p>
              </div>
            ) : (
              <>
                {groupedShowcase.length > 0 && (
                  <div className="rounded-2xl border border-[#C9A227]/60 bg-gradient-to-br from-[#0F3D2E] via-[#165B43] to-[#071D15] p-4 text-white shadow-[0_2px_10px_rgba(15,23,42,0.08)] space-y-2.5">
                    <p className="text-[12px] font-extrabold uppercase tracking-wider text-[#FDE68A] flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[#FDE68A]" />
                      Danh hiệu tiêu biểu
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {groupedShowcase.map((group) => (
                        <button
                          key={group.groupKey}
                          type="button"
                          onClick={() => setSelectedTitleGroup(group)}
                          className="relative flex flex-col items-center rounded-2xl border border-[#C9A227]/40 bg-black/25 p-2.5 text-center hover:border-[#FDE68A] transition"
                        >
                          {group.count > 1 && (
                            <span className="absolute right-1.5 top-1.5 rounded-full bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                              ×{group.count}
                            </span>
                          )}
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10">
                            <PickleballTitleIcon
                              titleKey={group.titleKey}
                              rarity={group.rarity}
                              size={22}
                              inverted
                            />
                          </div>
                          <p className="mt-1.5 w-full text-[13px] font-bold text-white truncate">
                            {group.titleName}
                          </p>
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-[#FDE68A]">
                            <span className={`h-1.5 w-1.5 rounded-full ${getRarityDotClass(group.rarity)}`} />
                            {getRarityViLabel(group.rarity)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(data.trophies?.length ?? 0) > 0 && (
                  <div className={cn(HUB_CARD_CLASS, 'space-y-3')}>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[15px] font-bold text-[#0F172A] flex items-center gap-1.5">
                        <Trophy className="h-4 w-4 text-[#C9A227]" />
                        Tủ Cúp Giải Đấu ({data.trophies?.length ?? 0})
                      </h2>
                      <span className="text-[12px] text-slate-500">Chạm để xem chi tiết</span>
                    </div>
                    <div className="space-y-2.5">
                      {(data.trophies ?? []).map((tr) => (
                        <TournamentTrophyCard
                          key={tr.id}
                          trophy={tr}
                          onSelect={setSelectedTrophy}
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className={cn(HUB_CARD_CLASS, 'space-y-3')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[#0F172A] flex items-center gap-1.5">
                      <Award className="h-4 w-4 text-[#C9A227]" />
                      Bộ sưu tập Danh hiệu ({groupedFilteredTitles.length})
                    </h2>
                    {!data.is_owner && staffClubs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setQuickAwardOpen(true)}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#C9A227]/60 bg-[#FFFDF5] px-3 py-1.5 text-[12.5px] font-bold text-[#0F3D2E] hover:bg-[#FEF3C7] transition"
                      >
                        <Award className="h-3.5 w-3.5 text-[#C9A227]" />
                        Trao danh hiệu CLB
                      </button>
                    )}
                  </div>

                  {awardToast && (
                    <p className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-[13px] font-semibold text-[#0F3D2E]">
                      {awardToast}
                    </p>
                  )}

                  <div className="flex gap-2 overflow-x-auto pb-0.5 no-scrollbar">
                    {([
                      { id: 'all', label: 'Tất cả' },
                      { id: 'tournament', label: 'Giải đấu' },
                      { id: 'social_club', label: 'Giao lưu & CLB' },
                    ] as const).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilter(tab.id)}
                        className={cn(
                          'h-8 px-3.5 rounded-full text-[12.5px] font-semibold whitespace-nowrap shrink-0 transition-colors',
                          filter === tab.id ? HUB_PILL_ACTIVE : HUB_PILL_INACTIVE,
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {groupedFilteredTitles.length === 0 ? (
                    <p className="text-[13px] text-slate-500">Chưa có danh hiệu nào ở mục này.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      {groupedFilteredTitles.map((group) => (
                        <button
                          key={group.groupKey}
                          type="button"
                          onClick={() => setSelectedTitleGroup(group)}
                          className="relative flex flex-col items-start gap-2 rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-xs hover:border-[#C9A227] transition"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                              <PickleballTitleIcon
                                titleKey={group.titleKey}
                                rarity={group.rarity}
                                size={20}
                              />
                            </span>
                            {group.count > 1 && (
                              <span className="rounded-full bg-[#C9A227] px-2 py-0.5 text-[10px] font-extrabold text-[#0F172A]">
                                ×{group.count}
                              </span>
                            )}
                          </div>
                          <div className="w-full min-w-0 space-y-1">
                            <p className="text-[13px] font-bold text-[#0F172A] line-clamp-2 leading-snug">
                              {group.titleName}
                            </p>
                            <p className="flex items-center gap-1.5 text-[12px] text-slate-500 truncate">
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${getRarityDotClass(group.rarity)}`} />
                              <span className="truncate">{group.primaryScopeLabel}</span>
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {grants.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <p className="text-[12px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                        <Trophy className="h-3.5 w-3.5 text-[#C9A227]" />
                        Cúp &amp; Huy chương CLB ({grants.length})
                      </p>
                      <div className="space-y-1.5">
                        {grants.map((g) => (
                          <div key={g.id} className="rounded-xl bg-[#F8FAFC] border border-slate-200/60 px-3 py-2 text-[13px]">
                            <p className="font-bold text-[#0F172A]">
                              {g.award_name} — {g.club_name}
                            </p>
                            {(g.event_name || g.note) && (
                              <p className="text-[12px] text-slate-500">
                                {g.event_name ? `${g.event_name}${g.result ? ` (${g.result})` : ''}` : g.note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Personal Form stats inside Thành tích tab */}
                <PersonalFormTab
                  targetUserId={targetUserId}
                  isOwnProfile={myUserId === targetUserId}
                />
              </>
            )}
          </div>
        )}
      </div>

      {/* Cover Lightbox */}
      {coverLightbox && profile.cover_url && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setCoverLightbox(false)}
        >
          <button
            type="button"
            onClick={() => setCoverLightbox(false)}
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white"
            aria-label="Đóng ảnh bìa"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={resolveMediaUrl(profile.cover_url) ?? undefined}
            alt="Ảnh bìa phóng to"
            className="max-h-[85vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      {/* Title Group Detail Bottom Sheet */}
      <GroupedTitleDetailSheet
        group={selectedTitleGroup}
        onClose={() => setSelectedTitleGroup(null)}
        extractInstance={(t) => ({
          id: t.id,
          scopeType: t.scope_type,
          clubName: t.club_name,
          awardedAt: t.awarded_at,
          reason: t.reason,
          titleKey: t.title_key,
          titleName: localizeTitleName(t.title_key, t.title_name),
          rarity: t.rarity,
        })}
      />

      {/* Trophy Certificate Bottom Sheet */}
      <TrophyCertificateSheet
        trophy={selectedTrophy}
        playerName={profile.display_name}
        onClose={() => setSelectedTrophy(null)}
      />

      {/* Club Staff Quick Social Award Bottom Sheet */}
      <ClubQuickAwardSheet
        open={quickAwardOpen}
        targetUserId={targetUserId}
        targetName={profile.display_name}
        staffClubs={staffClubs}
        onClose={() => setQuickAwardOpen(false)}
        onAwarded={async (awardedTitleName) => {
          setAwardToast(`Đã trao danh hiệu "${awardedTitleName}" cho ${profile.display_name}!`);
          const { data: refreshed } = await supabase.rpc('get_visitor_trophy_cabinet', {
            p_target_user_id: targetUserId,
          });
          if (refreshed) {
            setData(refreshed as unknown as VisitorCabinetPayload);
          }
        }}
      />
    </HubPageFrame>
  );
}
