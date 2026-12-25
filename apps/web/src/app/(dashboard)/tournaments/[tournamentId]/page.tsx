import { notFound, redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { safeSupabaseQuery } from '@/lib/resilience/error-recovery';
import { TournamentOverviewClient } from '@/components/tournaments/tournament-overview-client';
import type { TeamBattleSubMatchRow } from '@/components/tournaments/team-battle-standings-grid';
import { resolveEntitlements } from '@/lib/saas/entitlements';

export const preferredRegion = 'sin1';

export default async function TournamentPage({
  params,
}: {
  params: Promise<{ tournamentId: string }>;
}) {
  const { tournamentId } = await params;
  const [supabase, user] = await Promise.all([createClient(), getServerUser()]);
  if (!user) redirect('/login?reauth=1');

  const [
    { data: tournament },
    { data: isManagerRes },
    { data: isFeeOrganizerRes },
    { data: isPlatformAdminRes },
  ] = await Promise.all([
    safeSupabaseQuery(
      () =>
        supabase
          .from('tournaments')
          .select(
            'id, club_id, organizer_type, organizer_name, name, slug, status, start_date, end_date, start_time, location, venue_name, venue_address, venue_id, venue_maps_url, venue_changed_at, previous_location, venue_change_note, court_count, logo_url, player_score_mode, charter_text, charter_updated_at, payment_enabled, payment_bank_name, payment_bank_bin, payment_account_number, payment_account_holder, payment_fee_amount, payment_memo_template, payment_qr_url, payment_note, payment_updated_at, clubs!tournaments_club_id_fkey(name, logo_url)',
          )
          .eq('id', tournamentId)
          .is('deleted_at', null)
          .maybeSingle(),
      null,
    ),
    safeSupabaseQuery(
      () =>
        supabase.rpc('is_tournament_manager', {
          p_tournament_id: tournamentId,
        }),
      false,
    ),
    safeSupabaseQuery(
      () =>
        (supabase as unknown as {
          rpc: (
            fn: string,
            args: { p_tournament_id: string; p_roles: string[] },
          ) => Promise<{ data: boolean | null; error: { message: string } | null }>;
        }).rpc('is_tournament_organizer', {
          p_tournament_id: tournamentId,
          p_roles: ['director', 'coordinator'],
        }),
      false,
    ),
    safeSupabaseQuery(
      () =>
        (supabase as unknown as {
          rpc: (fn: string) => Promise<{ data: boolean | null; error: { message: string } | null }>;
        }).rpc('is_platform_admin'),
      false,
    ),
  ]);

  if (!tournament) notFound();
  const isAdmin = Boolean(isManagerRes);
  const isPlatformAdmin = Boolean(isPlatformAdminRes);
  const canManageTeamFees = Boolean(isFeeOrganizerRes) || isPlatformAdmin;

  const [
    { data: categories },
    { data: courts },
    { data: teams },
    { data: matches },
    { data: registrations },
    { data: refereeTokens },
    { data: refereeAssignments },
    { data: rawSnapshots },
    { data: rawTeamSubMatches },
    { data: privateContacts },
  ] = await Promise.all([
    safeSupabaseQuery(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('categories')
          .select('id, name, type, format, team_size, team_battle_config, club_battle_config, rotation_config, ranking_rules, scoring_rules, draw_rules, pvna_rules, group_count, advancing_per_group')
          .eq('tournament_id', tournamentId)
          .order('created_at', { ascending: true }),
      [],
    ),
    safeSupabaseQuery(
      () =>
        supabase
          .from('courts')
          .select(
            'id, name, display_order, is_active, status, show_on_live_when_maintenance, maintenance_note, livestream_url, livestream_platform',
          )
          .eq('tournament_id', tournamentId)
          .order('display_order', { ascending: true }),
      [],
    ),
    safeSupabaseQuery(
      () => {
        const teamCols = canManageTeamFees
          ? 'id, category_id, name, dress_code_note, seed, withdrawn, is_fixed_pair, fee_status, fee_paid_amount, fee_note, fee_marked_by, fee_marked_at, team_players(player_id, profiles(display_name, full_name, name, avatar_url, gender))'
          : 'id, category_id, name, dress_code_note, seed, withdrawn, is_fixed_pair, team_players(player_id, profiles(display_name, full_name, name, avatar_url, gender))';
        return (supabase.from('teams') as unknown as {
          select: (cols: string) => {
            eq: (col: string, val: string) => {
              order: (
                col: string,
                opts: { ascending: boolean },
              ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
            };
          };
        })
          .select(teamCols)
          .eq('tournament_id', tournamentId)
          .order('created_at', { ascending: true }) as PromiseLike<{
          data: Array<{
            id: string;
            category_id: string;
            name: string;
            dress_code_note?: string | null;
            seed: number | null;
            withdrawn: boolean;
            is_fixed_pair?: boolean;
            fee_status?: 'unpaid' | 'partial' | 'paid' | 'waived' | null;
            fee_paid_amount?: number | null;
            fee_note?: string | null;
            fee_marked_by?: string | null;
            fee_marked_at?: string | null;
            team_players?: Array<{
              player_id: string;
              profiles?: {
                display_name?: string | null;
                full_name?: string | null;
                name?: string | null;
                avatar_url?: string | null;
                gender?: string | null;
              } | null;
            }>;
          }> | null;
          error: { message: string } | null;
        }>;
      },
      [],
    ),
    safeSupabaseQuery(
      () =>
        supabase
          .from('matches')
          .select(
            'id, category_id, group_id, bracket_round, bracket_position, round, match_index, team1_id, team2_id, team_a_player_ids, team_b_player_ids, team_a_slot_labels, team_b_slot_labels, court_label, winner_id, loser_id, status, court_id, scheduled_time, walkover, walkover_winner_id, feeder_match1_id, feeder_match2_id, feeder_match1_slot, feeder_match2_slot, live_court_state, lineup_state, standings_points_a, standings_points_b, resolved_by_dreambreaker, resolution_note, bracket_meta, version, is_confirmed, submitted_by_user_id, submitted_by_side, submitted_at, rejection_reason, game_scores(game_number, team1_score, team2_score)',
          )
          .eq('tournament_id', tournamentId)
          .order('round', { ascending: true })
          .order('match_index', { ascending: true }),
      [],
    ),
    safeSupabaseQuery(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('registrations')
          .select('id, category_id, user_id, player_id, partner_player_id, partner_is_guest, preferred_partner_name, preferred_partner_gender, preferred_partner_phone, preferred_partner_skill_level, blacklist_review_flag, pair_mode, fee_payment_scope, squad_payload, partner_disputed_at, partner_dispute_reason, merged_into_registration_id, player_name, phone, partner_name, partner_phone, gender, team_id, bill_image_url, status, notes, created_at, pvna_check_status, pvna_player_rating, pvna_partner_rating, pvna_combined_rating, pvna_code, pvna_partner_code, pvna_profile_url, pvna_partner_profile_url, pvna_display_name, pvna_partner_display_name, pvna_tier_flag, pvna_flag_note, pvna_checked_at, assigned_skill_tier')
          .eq('tournament_id', tournamentId)
          .order('created_at', { ascending: false }),
      [],
    ),
    isAdmin
      ? safeSupabaseQuery(
          () =>
            supabase
              .from('referee_tokens')
              .select('id, token, pin, label, is_active, created_at')
              .eq('tournament_id', tournamentId)
              .order('created_at', { ascending: false }),
          [],
        )
      : Promise.resolve({ data: [] }),
    isAdmin
      ? safeSupabaseQuery(
          () =>
            supabase
              .from('referee_court_assignments')
              .select('id, referee_session_id, court_id, assigned_at')
              .eq('tournament_id', tournamentId),
          [],
        )
      : Promise.resolve({ data: [] }),
    safeSupabaseQuery(
      () =>
        supabase
          .from('standings_snapshots')
          .select('category_id, version, finalized_at')
          .eq('tournament_id', tournamentId)
          .order('version', { ascending: false }),
      [],
    ),
    safeSupabaseQuery(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('team_sub_matches')
          .select(
            'id, parent_match_id, event_id, slot_order, sub_code, sub_label, category_type, is_tiebreaker, team_a_player_ids, team_b_player_ids, court_id, scheduled_at, schedule_slot_code, calling_started_at, status, score_a, score_b, winner_side, live_state, substitution_logs, version',
          )
          .eq('tournament_id', tournamentId)
          .order('slot_order', { ascending: true }),
      [] as TeamBattleSubMatchRow[],
    ),
    isAdmin
      ? safeSupabaseQuery(
          () =>
            supabase.rpc('get_tournament_registrant_private_contacts', {
              p_tournament_id: tournamentId,
            }),
          [],
        )
      : Promise.resolve({ data: [] }),
  ]);

  const registrantPhoneMap = new Map<string, string>();
  if (isAdmin) {
    for (const c of privateContacts ?? []) {
      if (c.phone_number) registrantPhoneMap.set(c.user_id, c.phone_number);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const registrationRows = (Array.isArray(registrations) ? registrations : []) as any[];
  const safeRegistrations = registrationRows.map((r) => ({
    id: r.id,
    category_id: r.category_id,
    player_id: (r as unknown as { player_id?: string | null }).player_id ?? null,
    partner_player_id: (r as unknown as { partner_player_id?: string | null }).partner_player_id ?? null,
    partner_is_guest: Boolean((r as unknown as { partner_is_guest?: boolean | null }).partner_is_guest),
    preferred_partner_name:
      (r as unknown as { preferred_partner_name?: string | null }).preferred_partner_name ?? null,
    preferred_partner_gender:
      (r as unknown as { preferred_partner_gender?: string | null }).preferred_partner_gender ??
      null,
    preferred_partner_phone: isAdmin
      ? ((r as unknown as { preferred_partner_phone?: string | null }).preferred_partner_phone ||
          (r as unknown as { partner_phone?: string | null }).partner_phone ||
          null)
      : null,
    preferred_partner_skill_level:
      (r as unknown as { preferred_partner_skill_level?: string | null })
        .preferred_partner_skill_level ?? null,
    blacklist_review_flag:
      ((r as unknown as { blacklist_review_flag?: 'clear' | 'fuzzy_warning' | 'waived' | null }).blacklist_review_flag ?? 'clear'),
    pair_mode: ((r as unknown as { pair_mode?: 'pair' | 'solo_looking' | null }).pair_mode ?? 'pair'),
    fee_payment_scope:
      ((r as unknown as {
        fee_payment_scope?: 'pair_combined' | 'individual' | 'team_combined' | null;
      }).fee_payment_scope ?? 'pair_combined'),
    team_id: (r as unknown as { team_id?: string | null }).team_id ?? null,
    squad_payload:
      (r as unknown as { squad_payload?: Record<string, unknown> | null }).squad_payload ?? null,
    partner_disputed_at: (r as unknown as { partner_disputed_at?: string | null }).partner_disputed_at ?? null,
    partner_dispute_reason: (r as unknown as { partner_dispute_reason?: string | null }).partner_dispute_reason ?? null,
    merged_into_registration_id: (r as unknown as { merged_into_registration_id?: string | null }).merged_into_registration_id ?? null,
    player_name: r.player_name,
    gender: (r as unknown as { gender?: string | null }).gender ?? null,
    phone: isAdmin ? (r.phone || (r.user_id ? (registrantPhoneMap.get(r.user_id) ?? null) : null)) : null,
    partner_name: r.partner_name,
    bill_image_url: r.bill_image_url,
    status: r.status,
    notes: r.notes,
    created_at: r.created_at,
    pvna_check_status: r.pvna_check_status ?? 'unchecked',
    pvna_player_rating: r.pvna_player_rating ?? null,
    pvna_partner_rating: r.pvna_partner_rating ?? null,
    pvna_combined_rating: r.pvna_combined_rating ?? null,
    pvna_code: r.pvna_code ?? null,
    pvna_partner_code: r.pvna_partner_code ?? null,
    pvna_profile_url: r.pvna_profile_url ?? null,
    pvna_partner_profile_url: r.pvna_partner_profile_url ?? null,
    pvna_display_name: r.pvna_display_name ?? null,
    pvna_partner_display_name: r.pvna_partner_display_name ?? null,
    pvna_tier_flag: r.pvna_tier_flag ?? 'unverified',
    pvna_flag_note: r.pvna_flag_note ?? null,
    pvna_checked_at: r.pvna_checked_at ?? null,
    assigned_skill_tier: r.assigned_skill_tier ?? null,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const categoryIds = ((categories ?? []) as any[]).map((c) => c.id as string);
  let groupsData: Array<{ id: string; category_id: string; name: string; teamIds: string[] }> = [];

  if (categoryIds.length > 0) {
    const { data: rawGroups } = await safeSupabaseQuery(
      () =>
        supabase
          .from('groups')
          .select('id, category_id, name, group_teams(team_id)')
          .in('category_id', categoryIds)
          .order('display_order', { ascending: true }),
      [],
    );

    groupsData = (rawGroups ?? []).map((g) => ({
      id: g.id,
      category_id: g.category_id,
      name: g.name,
      teamIds: ((g.group_teams as unknown as Array<{ team_id: string }>) ?? []).map(
        (gt) => gt.team_id,
      ),
    }));
  }

  const submitterIds = Array.from(
    new Set(
      (matches ?? [])
        .map((m) => (m as unknown as { submitted_by_user_id?: string | null }).submitted_by_user_id)
        .filter((uid): uid is string => Boolean(uid)),
    ),
  );
  const submitterNameMap = new Map<string, string>();
  if (submitterIds.length > 0) {
    const { data: subProfiles } = await safeSupabaseQuery(
      () =>
        supabase
          .from('profiles')
          .select('id, display_name, full_name, name')
          .in('id', submitterIds),
      [],
    );
    for (const sp of subProfiles ?? []) {
      const label = sp.display_name || sp.full_name || sp.name;
      if (label) submitterNameMap.set(sp.id, label);
    }
  }

  const latestSnapshotByCat = new Map<
    string,
    { category_id: string; version: number; finalized_at: string }
  >();
  for (const snap of rawSnapshots ?? []) {
    if (!latestSnapshotByCat.has(snap.category_id)) {
      latestSnapshotByCat.set(snap.category_id, {
        category_id: snap.category_id,
        version: snap.version,
        finalized_at: snap.finalized_at,
      });
    }
  }
  const standingsSnapshots = Array.from(latestSnapshotByCat.values());

  const formattedMatches = (matches ?? []).map((m) => {
    const subUid =
      (m as unknown as { submitted_by_user_id?: string | null }).submitted_by_user_id ?? null;
    return {
    id: m.id,
    category_id: m.category_id,
    group_id: m.group_id,
    bracket_round: m.bracket_round,
    bracket_position: m.bracket_position,
    round: m.round,
    match_index: m.match_index,
    team1_id: m.team1_id,
    team2_id: m.team2_id,
    team_a_player_ids: (m as unknown as { team_a_player_ids?: string[] | null }).team_a_player_ids ?? null,
    team_b_player_ids: (m as unknown as { team_b_player_ids?: string[] | null }).team_b_player_ids ?? null,
    team_a_slot_labels: (m as unknown as { team_a_slot_labels?: string[] | null }).team_a_slot_labels ?? null,
    team_b_slot_labels: (m as unknown as { team_b_slot_labels?: string[] | null }).team_b_slot_labels ?? null,
    court_label: (m as unknown as { court_label?: string | null }).court_label ?? null,
    winner_id: m.winner_id,
    loser_id: m.loser_id,
    status: m.status,
    court_id: m.court_id,
    scheduled_time: m.scheduled_time,
    walkover: m.walkover,
    walkover_winner_id: m.walkover_winner_id,
    feeder_match1_id: m.feeder_match1_id,
    feeder_match2_id: m.feeder_match2_id,
    feeder_match1_slot: m.feeder_match1_slot,
    feeder_match2_slot: m.feeder_match2_slot,
    live_court_state: (m as unknown as { live_court_state?: unknown }).live_court_state ?? null,
    lineup_state:
      (m as unknown as { lineup_state?: Record<string, unknown> | null }).lineup_state ?? null,
    standings_points_a:
      (m as unknown as { standings_points_a?: number | null }).standings_points_a ?? null,
    standings_points_b:
      (m as unknown as { standings_points_b?: number | null }).standings_points_b ?? null,
    resolved_by_dreambreaker: Boolean(
      (m as unknown as { resolved_by_dreambreaker?: boolean }).resolved_by_dreambreaker,
    ),
    resolution_note: (m as unknown as { resolution_note?: string | null }).resolution_note ?? null,
    bracket_meta:
      (m as unknown as { bracket_meta?: Record<string, unknown> | null }).bracket_meta ?? null,
    version: (m as unknown as { version?: number }).version ?? 1,
    is_confirmed: Boolean((m as unknown as { is_confirmed?: boolean }).is_confirmed),
    submitted_by_user_id: subUid,
    submitted_by_name: subUid ? (submitterNameMap.get(subUid) ?? null) : null,
    submitted_by_side:
      (m as unknown as { submitted_by_side?: string | null }).submitted_by_side ?? null,
    submitted_at: (m as unknown as { submitted_at?: string | null }).submitted_at ?? null,
    rejection_reason:
      (m as unknown as { rejection_reason?: string | null }).rejection_reason ?? null,
    scores: (
      (m.game_scores as unknown as Array<{
        game_number: number;
        team1_score: number;
        team2_score: number;
      }>) ?? []
    ).sort((a, b) => a.game_number - b.game_number),
  };
  });

  const clubName =
    tournament.club_id
      ? ((tournament.clubs as unknown as { name: string } | null)?.name ?? 'CLB')
      : (tournament.organizer_name?.trim() || 'Giải độc lập');

  const [{ data: clubSub }, { data: tourPass }] = await Promise.all([
    tournament.club_id
      ? safeSupabaseQuery(
          () =>
            supabase
              .from('club_subscriptions')
              .select('plan, status')
              .eq('club_id', tournament.club_id as string)
              .maybeSingle(),
          null,
        )
      : Promise.resolve({ data: null }),
    safeSupabaseQuery(
      () =>
        supabase
          .from('tournament_passes')
          .select('is_active')
          .eq('tournament_id', tournament.id)
          .maybeSingle(),
      null,
    ),
  ]);

  const entitlement = resolveEntitlements({
    clubPlan: clubSub?.plan,
    clubSubStatus: clubSub?.status,
    hasTournamentPass: Boolean(tourPass?.is_active),
  });

  const regGenderByTeamId = new Map<string, string>();
  for (const r of registrationRows) {
    const tid = (r as unknown as { team_id?: string | null }).team_id;
    const g = (r as unknown as { gender?: string | null }).gender;
    if (tid && g && !regGenderByTeamId.has(tid)) {
      regGenderByTeamId.set(tid, g);
    }
  }

  const teamIdsList = (teams ?? []).map((t) => t.id);
  const rosterByTeamId = new Map<
    string,
    Array<{
      id: string;
      name: string;
      avatar_url: string | null;
      gender: string | null;
      role?: string | null;
      roster_id?: string | null;
      player_id?: string | null;
      profile_id?: string | null;
    }>
  >();

  if (teamIdsList.length > 0) {
    const { data: rosterRows } = await safeSupabaseQuery(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('team_roster')
          .select('id, team_id, player_id, profile_id, player_name, gender, role, is_active')
          .in('team_id', teamIdsList)
          .eq('is_active', true),
      [],
    );

    for (const rr of (rosterRows ?? []) as Array<{
      id: string;
      team_id: string;
      player_id: string | null;
      profile_id: string | null;
      player_name: string;
      gender: string | null;
      role?: string | null;
    }>) {
      const list = rosterByTeamId.get(rr.team_id) ?? [];
      list.push({
        id: rr.profile_id ?? rr.player_id ?? rr.player_name,
        name: rr.player_name,
        avatar_url: null,
        gender: rr.gender ?? null,
        role: rr.role ?? 'member',
        roster_id: rr.id,
        player_id: rr.player_id,
        profile_id: rr.profile_id,
      });
      rosterByTeamId.set(rr.team_id, list);
    }
  }

  const feeMarkerNameById = new Map<string, string>();
  if (canManageTeamFees) {
    const markerIds = Array.from(
      new Set(
        (teams ?? [])
          .map((t) => (t as unknown as { fee_marked_by?: string | null }).fee_marked_by ?? null)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (markerIds.length > 0) {
      const { data: markerProfiles } = await safeSupabaseQuery(
        () =>
          supabase
            .from('profiles')
            .select('id, display_name, full_name, name')
            .in('id', markerIds),
        [],
      );
      for (const mp of markerProfiles ?? []) {
        const label =
          mp.display_name?.trim() ||
          mp.full_name?.trim() ||
          mp.name?.trim() ||
          'BTC';
        feeMarkerNameById.set(mp.id, label);
      }
    }
  }

  const formattedTeams = (teams ?? []).map((t) => {
    const tpRows = (
      (t as unknown as {
        team_players?: Array<{
          player_id: string;
          profiles?: {
            display_name?: string | null;
            full_name?: string | null;
            name?: string | null;
            avatar_url?: string | null;
            gender?: string | null;
          } | null;
        }>;
      }).team_players ?? []
    ).map((tp) => ({
      id: tp.player_id,
      name:
        tp.profiles?.display_name ||
        tp.profiles?.full_name ||
        tp.profiles?.name ||
        t.name,
      avatar_url: tp.profiles?.avatar_url ?? null,
      gender: tp.profiles?.gender ?? null,
    }));

    const rosterRows = rosterByTeamId.get(t.id) ?? [];
    const mergedMembers =
      rosterRows.length >= tpRows.length
        ? rosterRows.map((rm) => {
            const matchedTp = tpRows.find((tp) => tp.id === rm.id);
            return {
              ...rm,
              avatar_url: matchedTp?.avatar_url ?? rm.avatar_url,
              gender: rm.gender ?? matchedTp?.gender ?? null,
            };
          })
        : tpRows;

    const feeFields = canManageTeamFees
      ? (() => {
          const rawFee = t as unknown as {
            fee_status?: 'unpaid' | 'partial' | 'paid' | 'waived' | null;
            fee_paid_amount?: number | null;
            fee_note?: string | null;
            fee_marked_by?: string | null;
            fee_marked_at?: string | null;
          };
          return {
            fee_status: rawFee.fee_status ?? 'unpaid',
            fee_paid_amount: rawFee.fee_paid_amount ?? null,
            fee_note: rawFee.fee_note ?? null,
            fee_marked_by: rawFee.fee_marked_by ?? null,
            fee_marked_by_name: rawFee.fee_marked_by
              ? feeMarkerNameById.get(rawFee.fee_marked_by) ?? 'BTC'
              : null,
            fee_marked_at: rawFee.fee_marked_at ?? null,
          };
        })()
      : {};

    return {
      id: t.id,
      category_id: t.category_id,
      name: t.name,
      dress_code_note:
        (t as unknown as { dress_code_note?: string | null }).dress_code_note ?? null,
      seed: t.seed,
      withdrawn: t.withdrawn,
      is_fixed_pair: Boolean((t as unknown as { is_fixed_pair?: boolean }).is_fixed_pair),
      members: mergedMembers,
      gender: mergedMembers[0]?.gender ?? regGenderByTeamId.get(t.id) ?? null,
      ...feeFields,
    };
  });

  return (
    <TournamentOverviewClient
      tournament={{
        id: tournament.id,
        clubId: tournament.club_id,
        clubName,
        name: tournament.name,
        slug: tournament.slug,
        status: tournament.status,
        startDate: tournament.start_date,
        endDate: tournament.end_date,
        startTime: (tournament as unknown as { start_time?: string | null }).start_time ?? null,
        location: tournament.location,
        venueName: (tournament as unknown as { venue_name?: string | null }).venue_name ?? null,
        venueAddress: (tournament as unknown as { venue_address?: string | null }).venue_address ?? null,
        venueId: (tournament as unknown as { venue_id?: string | null }).venue_id ?? null,
        venueMapsUrl: (tournament as unknown as { venue_maps_url?: string | null }).venue_maps_url ?? null,
        venueChangedAt: (tournament as unknown as { venue_changed_at?: string | null }).venue_changed_at ?? null,
        previousLocation: (tournament as unknown as { previous_location?: string | null }).previous_location ?? null,
        venueChangeNote: (tournament as unknown as { venue_change_note?: string | null }).venue_change_note ?? null,
        courtCount: tournament.court_count,
        logoUrl: tournament.logo_url ?? null,
        clubLogoUrl: (tournament.clubs as unknown as { name?: string; logo_url?: string | null } | null)?.logo_url ?? null,
        playerScoreMode: tournament.player_score_mode ?? 'director_only',
        charterText: (tournament as unknown as { charter_text?: string | null }).charter_text ?? null,
        charterUpdatedAt:
          (tournament as unknown as { charter_updated_at?: string | null }).charter_updated_at ??
          null,
        paymentConfig: {
          paymentEnabled: Boolean(tournament.payment_enabled),
          paymentBankName: tournament.payment_bank_name ?? null,
          paymentBankBin: tournament.payment_bank_bin ?? null,
          paymentAccountNumber: tournament.payment_account_number ?? null,
          paymentAccountHolder: tournament.payment_account_holder ?? null,
          paymentFeeAmount: tournament.payment_fee_amount ?? null,
          paymentMemoTemplate: tournament.payment_memo_template ?? null,
          paymentQrUrl: tournament.payment_qr_url ?? null,
          paymentNote: tournament.payment_note ?? null,
          paymentUpdatedAt: tournament.payment_updated_at ?? null,
        },
      }}
      isAdmin={isAdmin}
      canManageTeamFees={canManageTeamFees}
      canEditTournamentSettings={
        canManageTeamFees && (tournament.status as string) !== 'archived'
      }
      isPlatformAdmin={isPlatformAdmin}
      currentUserId={user.id}
      entitlement={entitlement}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categories={((categories ?? []) as any[]).map((c) => ({
        ...c,
        team_battle_config: c.team_battle_config ?? null,
        club_battle_config: c.club_battle_config ?? null,
        scoring_rules: c.scoring_rules ?? null,
        draw_rules: c.draw_rules ?? null,
        pvna_rules: c.pvna_rules ?? null,
      }))}
      courts={courts ?? []}
      teams={formattedTeams}
      groups={groupsData}
      matches={formattedMatches}
      teamSubMatches={(rawTeamSubMatches ?? []) as TeamBattleSubMatchRow[]}
      registrations={safeRegistrations}
      refereeTokens={refereeTokens ?? []}
      refereeAssignments={refereeAssignments ?? []}
      standingsSnapshots={standingsSnapshots}
    />
  );
}
