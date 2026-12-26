import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import {
  isClubFeatureEnabled,
  type ClubEffectiveEntitlements,
} from '@/lib/clubs/club-entitlements';
import { ClubDetailClient } from '@/components/clubs/club-detail-client';
import { ClubLiveBanner } from '@/components/club-live/club-live-banner';
import {
  ClubGuestPreviewClient,
  type ClubGuestPreviewData,
} from '@/components/clubs/club-guest-preview-client';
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
  const { clubId: clubParam } = await params;
  const [supabase, ctx] = await Promise.all([
    createClient(),
    getCachedUserContext(),
  ]);

  if (!ctx) redirect('/login?reauth=1');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseClubQuery = (supabase as any)
    .from('clubs')
    .select(
      'id, name, slug, logo_url, description, invite_code, invite_link_enabled, require_member_approval, chat_wallpaper_url, permissions, is_recruiting, location_label, recruiting_note, region_city, region_district, home_venue_id, home_venue_name, home_maps_url, lat, lng, location_source, is_venue_owner, venue_operating_hours, default_social_fee',
    )
    .is('deleted_at', null)
    .neq('status', 'archived');

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseClubQuery.eq('id', clubParam.trim())
      : baseClubQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  const fallbackClubHref =
    ctx.activeClubId && ctx.activeClubId !== clubParam.trim()
      ? `/clubs/${ctx.activeClubId}`
      : '/clubs';

  const renderSuperAdminGuestPreview = async () => {
    const { data: previewRaw } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: { p_club_ref: string },
        ) => Promise<{ data: unknown; error: unknown }>;
      }
    ).rpc('get_club_guest_preview', { p_club_ref: clubParam.trim() });
    const preview = previewRaw as ClubGuestPreviewData | null;
    if (!preview?.found || !preview.club) {
      redirect(fallbackClubHref);
    }
    return (
      <ClubGuestPreviewClient
        preview={preview}
        initialBypassEnabled={superAdminClubBypassEnabled}
      />
    );
  };

  if (!club) {
    if (isPlatformAdmin) {
      return renderSuperAdminGuestPreview();
    }
    redirect(fallbackClubHref);
  }

  const resolvedClubId = club.id;

  const [
    { data: myMembership },
    { data: tournaments },
    { data: members },
    { data: guests },
  ] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', resolvedClubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, end_date, location, court_count')
      .eq('club_id', resolvedClubId)
      .is('deleted_at', null)
      .order('start_date', { ascending: false }),
    supabase
      .from('club_members')
      .select(
        'id, user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url, gender)',
      )
      .eq('club_id', resolvedClubId)
      .in('status', ['active', 'pending', 'blocked'])
      .order('joined_at', { ascending: true }),
    supabase
      .from('players')
      .select('id, name, gender, skill_tier, created_at')
      .eq('club_id', resolvedClubId)
      .is('profile_id', null)
      .eq('is_archived', false)
      .order('created_at', { ascending: false }),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: myMembership?.role,
    membershipStatus: myMembership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!access.canEnterClub) {
    if (isPlatformAdmin) {
      return renderSuperAdminGuestPreview();
    }
    redirect('/dashboard');
  }

  const isStaff = access.isActualClubStaff;
  const privatePhoneMap = new Map<string, string>();
  if (isStaff) {
    const { data: contacts } = await supabase.rpc('get_club_member_private_contacts', {
      p_club_id: resolvedClubId,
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

  const [{ data: clubTopRows }, { data: clubBadgeRows }, { data: activeSocialSession }, { data: rawEntitlements }] = await Promise.all([
    supabase
      .from('club_top_tier_honors')
      .select('top_rank, title_label, tier_code, tier_name, player_id, profile_id, players(name)')
      .eq('club_id', resolvedClubId)
      .order('top_rank', { ascending: true }),
    supabase
      .from('player_skill_badges')
      .select('player_id, profile_id, tier_code, tier_name, tier_order, players(name)')
      .eq('club_id', resolvedClubId)
      .not('player_id', 'is', null),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('social_sessions')
      .select('id, title, session_date, start_time, end_time, max_players, member_fee, guest_fee, public_slug, status, matching_mode')
      .eq('club_id', resolvedClubId)
      .in('status', ['open', 'in_progress'])
      .order('session_date', { ascending: true })
      .limit(1)
      .maybeSingle(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).rpc('get_club_effective_entitlements', {
      p_club_id: resolvedClubId,
    }),
  ]);
  const clubEntitlements = (rawEntitlements ?? null) as ClubEffectiveEntitlements | null;
  const hasVenueFeature = isClubFeatureEnabled(clubEntitlements, 'venue_court_management');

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
    <div className="space-y-0 md:space-y-4">
      <ClubLiveBanner clubId={club.id} clubPathSegment={club.slug || club.id} />
      {hasVenueFeature && activeSocialSession && (
        <div className="mx-3 mt-3 md:mx-0 rounded-2xl bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white p-3.5 shadow-sm flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#FDE68A]">
              🏓 Ca Xé Vé hôm nay
            </div>
            <div className="text-sm font-extrabold truncate">{activeSocialSession.title}</div>
            <div className="text-[11px] text-emerald-100 tabular-nums">
              {String(activeSocialSession.session_date)} ·{' '}
              {String(activeSocialSession.start_time ?? '').slice(0, 5)}–
              {String(activeSocialSession.end_time ?? '').slice(0, 5)} · Vé{' '}
              {Math.round(Number(activeSocialSession.member_fee ?? 0)).toLocaleString('vi-VN')}đ
            </div>
          </div>
          <a
            href={`/social/${activeSocialSession.public_slug}`}
            className="min-h-[42px] px-4 rounded-xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center shrink-0 transition"
          >
            Đăng ký 1 chạm
          </a>
        </div>
      )}
      <ClubDetailClient
        club={{
          id: club.id,
          name: club.name,
          slug: club.slug,
          logo_url: club.logo_url,
          description: club.description ?? null,
          invite_code: club.invite_code ?? null,
          invite_link_enabled: club.invite_link_enabled ?? true,
          require_member_approval: club.require_member_approval ?? true,
          is_recruiting: club.is_recruiting ?? true,
          location_label: club.location_label ?? null,
          region_city: (club as { region_city?: string | null }).region_city ?? null,
          region_district: (club as { region_district?: string | null }).region_district ?? null,
          home_venue_id: (club as { home_venue_id?: string | null }).home_venue_id ?? null,
          home_venue_name: (club as { home_venue_name?: string | null }).home_venue_name ?? null,
          home_maps_url: (club as { home_maps_url?: string | null }).home_maps_url ?? null,
          lat: (club as { lat?: number | null }).lat ?? null,
          lng: (club as { lng?: number | null }).lng ?? null,
          location_source: (club as { location_source?: string | null }).location_source ?? null,
          recruiting_note: club.recruiting_note ?? null,
          chat_wallpaper_url: club.chat_wallpaper_url ?? null,
          permissions: (club.permissions as ClubPermissions | null) ?? DEFAULT_PERMS,
          is_venue_owner: Boolean((club as { is_venue_owner?: boolean }).is_venue_owner),
          venue_operating_hours:
            (club as { venue_operating_hours?: { open?: string; close?: string } | null })
              .venue_operating_hours ?? null,
          default_social_fee: Number(
            (club as { default_social_fee?: number | null }).default_social_fee ?? 50000,
          ),
        }}
        myUserId={user.id}
        myRole={access.effectiveRole}
        isPlatformAdmin={isPlatformAdmin}
        superAdminClubBypassEnabled={superAdminClubBypassEnabled}
        isSystemSuperAdminMode={access.isSystemSuperAdminMode}
        tournaments={tournaments ?? []}
        initialMembers={formattedMembers}
        initialGuests={guests ?? []}
        initialEntitlements={clubEntitlements}
      />
      <ClubSkillShowcase topHonors={topHonors} playerBadges={playerBadges} />
    </div>
  );
}
