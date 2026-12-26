import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess, isClubUuid } from '@/lib/clubs/club-access';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';
import { VenueCourtsHubClient } from '@/components/venue/VenueCourtsHubClient';
import type {
  ClubCourtRow,
  ClubMemberOption,
  PaymentChannelInfo,
  SocialCourtMatchRow,
  SocialSessionEntryRow,
  SocialSessionRow,
} from '@/components/venue/venue-types';
import type { CanteenItemLite, RatingPresetBand, SkillTierNumber, SocialDivisionMode, SocialRatingSystem } from '@tournament-os/engine';
import type { SocialDrinkOrderFull } from '@/components/venue/SocialCourtBoardClient';

export const dynamic = 'force-dynamic';

export default async function ClubVenueCourtsPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId: clubParam } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login?reauth=1');

  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const baseQuery = db
    .from('clubs')
    .select('id, name, slug, is_venue_owner, default_social_fee, default_court_division_mode, default_rating_system, custom_rating_presets')
    .is('deleted_at', null)
    .neq('status', 'archived');

  const { data: club } = await (
    isClubUuid(clubParam)
      ? baseQuery.eq('id', clubParam.trim())
      : baseQuery.eq('slug', clubParam.trim())
  ).maybeSingle();

  if (!club) redirect('/clubs');

  const [{ data: membership }, { data: isHostRpc }, { data: rawEntitlements }] = await Promise.all([
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', club.id)
      .eq('user_id', user.id)
      .maybeSingle(),
    db.rpc('is_club_venue_host', { p_club_id: club.id }),
    db.rpc('get_club_effective_entitlements', { p_club_id: club.id }),
  ]);
  const clubEntitlements = (rawEntitlements ?? null) as ClubEffectiveEntitlements | null;

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!access.canEnterClub) {
    redirect(`/clubs/${club.slug}`);
  }

  const isHost = Boolean(isHostRpc === true || isPlatformAdmin);

  const [courtsRes, sessionsRes, membersRes, badgesRes, playersRes, paymentRes, canteenItemsRes] = await Promise.all([
    db
      .from('club_courts')
      .select('*')
      .eq('club_id', club.id)
      .order('sort_order', { ascending: true })
      .order('court_number', { ascending: true }),
    db
      .from('social_sessions')
      .select('*')
      .eq('club_id', club.id)
      .order('session_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('v_club_member_profiles')
      .select('user_id, display_name, gender')
      .eq('club_id', club.id),
    supabase
      .from('player_skill_badges')
      .select('profile_id, player_id, tier_order')
      .eq('club_id', club.id),
    db
      .from('players')
      .select('id, profile_id, pvna_doubles_rating, pvna_rating, pvna_verified_at, dupr_rating')
      .eq('club_id', club.id)
      .not('profile_id', 'is', null),
    db
      .from('club_payment_channels')
      .select('channel_type, label, decoded_bank_bin, decoded_account_no, account_holder_name, original_qr_storage_path')
      .eq('club_id', club.id)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from('club_canteen_items')
      .select('id, name, category, price_vnd, unit_label, image_url, is_available')
      .eq('club_id', club.id)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);

  const sessions = (sessionsRes.data ?? []) as SocialSessionRow[];
  const sessionIds = sessions.map((s) => s.id);

  const startOfTodayVn = new Date();
  startOfTodayVn.setUTCHours(startOfTodayVn.getUTCHours() - 24);

  const [entriesRes, matchesRes, drinkOrdersRes] = await Promise.all([
    sessionIds.length > 0
      ? db
          .from('social_session_entries')
          .select('*')
          .in('session_id', sessionIds)
          .order('games_played', { ascending: true })
          .order('queue_joined_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    sessionIds.length > 0
      ? db
          .from('social_court_matches')
          .select('*')
          .in('session_id', sessionIds)
          .order('started_at', { ascending: false })
          .limit(120)
      : Promise.resolve({ data: [] }),
    db
      .from('social_drink_orders')
      .select('*, items:social_drink_order_items(id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd)')
      .eq('club_id', club.id)
      .or(`status.in.(pending,preparing,delivering),created_at.gte.${startOfTodayVn.toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  const playerByProfile = new Map<
    string,
    { id: string; pvna_rating: number | null; pvna_verified: boolean; dupr_rating: number | null }
  >();
  for (const p of (playersRes.data ?? []) as Array<{
    id: string;
    profile_id: string | null;
    pvna_doubles_rating: number | null;
    pvna_rating: number | null;
    pvna_verified_at: string | null;
    dupr_rating: number | null;
  }>) {
    if (p.profile_id) {
      const pvna = p.pvna_doubles_rating ?? p.pvna_rating ?? null;
      playerByProfile.set(p.profile_id, {
        id: p.id,
        pvna_rating: pvna !== null ? Number(pvna) : null,
        pvna_verified: Boolean(p.pvna_verified_at),
        dupr_rating: p.dupr_rating !== null && p.dupr_rating !== undefined ? Number(p.dupr_rating) : null,
      });
    }
  }

  const tierByProfile = new Map<string, SkillTierNumber>();
  for (const b of badgesRes.data ?? []) {
    const order = Number(b.tier_order ?? 2);
    if (b.profile_id && order >= 1 && order <= 4) {
      tierByProfile.set(b.profile_id, order as SkillTierNumber);
    }
  }

  const clubMembers: ClubMemberOption[] = (membersRes.data ?? [])
    .filter((m): m is typeof m & { user_id: string } => Boolean(m.user_id))
    .map((m) => {
      const pInfo = playerByProfile.get(m.user_id);
      return {
        user_id: m.user_id,
        player_id: pInfo?.id ?? null,
        display_name: m.display_name || 'Thành viên',
        gender: m.gender ?? null,
        skill_tier: tierByProfile.get(m.user_id) ?? 2,
        pvna_rating: pInfo?.pvna_rating ?? null,
        pvna_verified: pInfo?.pvna_verified ?? false,
        dupr_rating: pInfo?.dupr_rating ?? null,
      };
    });

  return (
    <VenueCourtsHubClient
      clubId={club.id}
      clubSlug={club.slug}
      clubName={club.name}
      defaultSocialFee={Number(club.default_social_fee ?? 50000)}
      defaultDivisionMode={(club.default_court_division_mode ?? 'paddle_tier') as SocialDivisionMode}
      defaultRatingSystem={(club.default_rating_system ?? 'pvna') as SocialRatingSystem}
      customRatingPresets={(Array.isArray(club.custom_rating_presets) ? club.custom_rating_presets : []) as RatingPresetBand[]}
      isHost={isHost}
      initialEntitlements={clubEntitlements}
      initialCourts={(courtsRes.data ?? []) as ClubCourtRow[]}
      initialSessions={sessions}
      initialEntries={(entriesRes.data ?? []) as SocialSessionEntryRow[]}
      initialMatches={(matchesRes.data ?? []) as SocialCourtMatchRow[]}
      initialCanteenItems={(canteenItemsRes.data ?? []) as CanteenItemLite[]}
      initialDrinkOrders={(drinkOrdersRes.data ?? []) as SocialDrinkOrderFull[]}
      clubMembers={clubMembers}
      paymentChannel={
        paymentRes.data
          ? ({
              channel_type: paymentRes.data.channel_type,
              bank_name: paymentRes.data.label ?? null,
              decoded_bank_bin: paymentRes.data.decoded_bank_bin ?? null,
              decoded_account_no: paymentRes.data.decoded_account_no ?? null,
              account_name: paymentRes.data.account_holder_name ?? null,
              qr_image_url: paymentRes.data.original_qr_storage_path ?? null,
            } as PaymentChannelInfo)
          : null
      }
    />
  );
}
