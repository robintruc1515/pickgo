import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubDetailClient } from '@/components/clubs/club-detail-client';
import {
  ClubSkillShowcase,
  type ClubPlayerBadgeItem,
  type ClubTopHonorItem,
} from '@/components/skill/club-skill-showcase';
import type { PublicSkillTierCode } from '@/components/skill/skill-badges';
import type { ClubPermissions } from '@/components/clubs/club-options-panel';

const DEFAULT_PERMS: ClubPermissions = {
  edit_club_info: 'staff_only',
  send_messages: 'all_members',
  pin_messages: 'staff_only',
  create_polls: 'all_members',
  create_activities: 'all_members',
  create_posts: 'all_members',
  invite_members: 'all_members',
};

export default async function ClubDetailPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const [
    { data: club },
    { data: recruitingMeta },
    { data: myMembership },
    { data: tournaments },
    { data: members },
  ] = await Promise.all([
    supabase
      .from('clubs')
      .select(
        'id, name, slug, logo_url, description, invite_code, invite_link_enabled, require_member_approval, chat_wallpaper_url, permissions',
      )
      .eq('id', clubId)
      .maybeSingle(),
    supabase
      .from('clubs')
      .select('is_recruiting, location_label, recruiting_note')
      .eq('id', clubId)
      .maybeSingle(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, end_date, location, court_count')
      .eq('club_id', clubId)
      .order('start_date', { ascending: false }),
    supabase
      .from('club_members')
      .select(
        'id, user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url, gender)',
      )
      .eq('club_id', clubId)
      .in('status', ['active', 'pending', 'blocked'])
      .order('joined_at', { ascending: true }),
  ]);

  if (!club) notFound();

  if (!myMembership || myMembership.status !== 'active') {
    redirect('/dashboard');
  }

  const isStaff = myMembership.role === 'owner' || myMembership.role === 'admin';
  const privatePhoneMap = new Map<string, string>();
  if (isStaff) {
    const { data: contacts } = await supabase.rpc('get_club_member_private_contacts', {
      p_club_id: clubId,
    });
    for (const c of contacts ?? []) {
      if (c.phone_number) privatePhoneMap.set(c.user_id, c.phone_number);
    }
  }

  const formattedMembers = (members ?? []).map((m) => {
    const p = m.profiles as unknown as {
      display_name: string | null;
      name: string;
      avatar_url: string | null;
      gender: 'male' | 'female' | 'other' | null;
    } | null;
    return {
      membershipId: m.id,
      userId: m.user_id,
      role: m.role as 'owner' | 'admin' | 'member',
      status: m.status as 'active' | 'pending' | 'blocked' | 'left',
      blockedReason: m.blocked_reason ?? null,
      joinedAt: m.joined_at,
      name: p?.display_name || p?.name || 'Thành viên PickGo',
      avatarUrl: p?.avatar_url ?? null,
      gender: p?.gender ?? null,
      phoneNumber: isStaff ? (privatePhoneMap.get(m.user_id) ?? null) : null,
    };
  });

  const [{ data: clubTopRows }, { data: clubBadgeRows }] = await Promise.all([
    supabase
      .from('club_top_tier_honors')
      .select('top_rank, title_label, tier_code, tier_name, player_id, profile_id, players(name)')
      .eq('club_id', clubId)
      .order('top_rank', { ascending: true }),
    supabase
      .from('player_skill_badges')
      .select('player_id, profile_id, tier_code, tier_name, tier_order, players(name)')
      .eq('club_id', clubId)
      .not('player_id', 'is', null),
  ]);

  const topHonors: ClubTopHonorItem[] = (clubTopRows ?? []).map((row) => ({
    top_rank: row.top_rank as 1 | 2 | 3,
    title_label: row.title_label,
    tier_code: row.tier_code as PublicSkillTierCode,
    tier_name: row.tier_name,
    player_id: row.player_id,
    profile_id: row.profile_id,
    player_name:
      (row.players as unknown as { name?: string } | null)?.name ?? 'VĐV CLB',
  }));

  const playerBadges: ClubPlayerBadgeItem[] = (clubBadgeRows ?? [])
    .filter((row) => Boolean(row.player_id))
    .map((row) => ({
      player_id: row.player_id as string,
      profile_id: row.profile_id,
      player_name:
        (row.players as unknown as { name?: string } | null)?.name ?? 'VĐV CLB',
      tier_code: row.tier_code as PublicSkillTierCode,
      tier_name: row.tier_name,
      tier_order: row.tier_order,
    }));

  return (
    <div className="space-y-4">
      <ClubDetailClient
        club={{
          id: club.id,
          name: club.name,
          slug: club.slug,
          logo_url: club.logo_url,
          description: club.description ?? null,
          invite_code: club.invite_code ?? null,
          invite_link_enabled: club.invite_link_enabled ?? true,
          require_member_approval: club.require_member_approval ?? false,
          is_recruiting: recruitingMeta?.is_recruiting ?? true,
          location_label: recruitingMeta?.location_label ?? null,
          recruiting_note: recruitingMeta?.recruiting_note ?? null,
          chat_wallpaper_url: club.chat_wallpaper_url ?? null,
          permissions: (club.permissions as ClubPermissions | null) ?? DEFAULT_PERMS,
        }}
        myUserId={user.id}
        myRole={myMembership.role as 'owner' | 'admin' | 'member'}
        tournaments={tournaments ?? []}
        initialMembers={formattedMembers}
      />
      <ClubSkillShowcase topHonors={topHonors} playerBadges={playerBadges} />
    </div>
  );
}
