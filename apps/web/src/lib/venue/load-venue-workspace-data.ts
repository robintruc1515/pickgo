import type {
  CanteenItemLite,
  RatingPresetBand,
  SkillTierNumber,
} from '@tournament-os/engine';
import type { SocialDrinkOrderFull } from '@/components/venue/SocialCourtBoardClient';
import type {
  ClubCourtRow,
  ClubMemberOption,
  PaymentChannelInfo,
  SocialCourtMatchRow,
  SocialSessionEntryRow,
  SocialSessionRow,
} from '@/components/venue/venue-types';

export interface VenueWorkspaceData {
  courts: ClubCourtRow[];
  sessions: SocialSessionRow[];
  entries: SocialSessionEntryRow[];
  matches: SocialCourtMatchRow[];
  canteenItems: CanteenItemLite[];
  drinkOrders: SocialDrinkOrderFull[];
  clubMembers: ClubMemberOption[];
  paymentChannel: PaymentChannelInfo | null;
  sessionEntryCounts: Record<string, number>;
}

export async function loadVenueWorkspaceData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  clubId: string,
  options: {
    isHost: boolean;
    canReadOrders?: boolean;
    canSeeCashierNotes?: boolean;
  },
): Promise<VenueWorkspaceData> {
  const db = supabase;
  const shouldReadOrders = options.canReadOrders ?? options.isHost;
  const shouldSeeNotes = options.canSeeCashierNotes ?? options.isHost;
  const startOfTodayVn = new Date();
  startOfTodayVn.setUTCHours(startOfTodayVn.getUTCHours() - 24);

  const [courtsRes, sessionsRes, membersRes, badgesRes, playersRes, paymentRes, canteenItemsRes] =
    await Promise.all([
      db
        .from('club_courts')
        .select('*')
        .eq('club_id', clubId)
        .order('sort_order', { ascending: true })
        .order('court_number', { ascending: true }),
      db
        .from('social_sessions')
        .select('*')
        .eq('club_id', clubId)
        .order('session_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name, gender')
        .eq('club_id', clubId),
      supabase
        .from('player_skill_badges')
        .select('profile_id, player_id, tier_order')
        .eq('club_id', clubId),
      db
        .from('players')
        .select('id, profile_id, pvna_doubles_rating, pvna_rating, pvna_verified_at, dupr_rating')
        .eq('club_id', clubId)
        .not('profile_id', 'is', null),
      db
        .from('club_payment_channels')
        .select(
          'channel_type, label, decoded_bank_bin, decoded_account_no, account_holder_name, original_qr_storage_path',
        )
        .eq('club_id', clubId)
        .eq('is_active', true)
        .order('is_default', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('club_canteen_items')
        .select('id, name, category, price_vnd, unit_label, image_url, is_available, track_inventory, case_size, stock_qty, low_stock_threshold')
        .eq('club_id', clubId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
    ]);

  const sessions = (sessionsRes.data ?? []) as SocialSessionRow[];
  const sessionIds = sessions.map((s) => s.id);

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
    shouldReadOrders
      ? db
          .from('social_drink_orders')
          .select(
            '*, items:social_drink_order_items(id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd)',
          )
          .eq('club_id', clubId)
          .or(
            `status.in.(pending,preparing,delivering),created_at.gte.${startOfTodayVn.toISOString()}`,
          )
          .order('created_at', { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [] }),
  ]);

  const entries = (entriesRes.data ?? []) as SocialSessionEntryRow[];
  const sessionEntryCounts: Record<string, number> = {};
  for (const e of entries) {
    if (e.checkin_status !== 'cancelled' && e.checkin_status !== 'left') {
      sessionEntryCounts[e.session_id] = (sessionEntryCounts[e.session_id] ?? 0) + 1;
    }
  }

  // Zero PII: redact cashier notes when caller lacks collect_payments / view_revenue_reports
  const safeEntries = shouldSeeNotes
    ? entries
    : entries.map((e) => ({ ...e, payment_note: null }));

  const safeDrinkOrders = ((drinkOrdersRes.data ?? []) as SocialDrinkOrderFull[]).map((o) =>
    shouldSeeNotes ? o : { ...o, payment_note: null },
  );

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
        dupr_rating:
          p.dupr_rating !== null && p.dupr_rating !== undefined ? Number(p.dupr_rating) : null,
      });
    }
  }

  const tierByProfile = new Map<string, SkillTierNumber>();
  for (const b of (badgesRes.data ?? []) as Array<{
    profile_id: string | null;
    tier_order: number | null;
  }>) {
    const order = Number(b.tier_order ?? 2);
    if (b.profile_id && order >= 1 && order <= 4) {
      tierByProfile.set(b.profile_id, order as SkillTierNumber);
    }
  }

  const clubMembers: ClubMemberOption[] = (
    (membersRes.data ?? []) as Array<{
      user_id: string | null;
      display_name: string | null;
      gender: string | null;
    }>
  )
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

  return {
    courts: (courtsRes.data ?? []) as ClubCourtRow[],
    sessions,
    entries: safeEntries,
    matches: (matchesRes.data ?? []) as SocialCourtMatchRow[],
    canteenItems: (canteenItemsRes.data ?? []) as CanteenItemLite[],
    drinkOrders: safeDrinkOrders,
    clubMembers,
    paymentChannel: paymentRes.data
      ? ({
          channel_type: paymentRes.data.channel_type,
          bank_name: paymentRes.data.label ?? null,
          decoded_bank_bin: paymentRes.data.decoded_bank_bin ?? null,
          decoded_account_no: paymentRes.data.decoded_account_no ?? null,
          account_name: paymentRes.data.account_holder_name ?? null,
          qr_image_url: paymentRes.data.original_qr_storage_path ?? null,
        } as PaymentChannelInfo)
      : null,
    sessionEntryCounts,
  };
}

export type { RatingPresetBand };
