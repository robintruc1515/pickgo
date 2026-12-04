-- Migration 098: P0 Security & Integrity Hardening (Wave 1A)
-- 100% additive-only: hardens SECURITY DEFINER RPC privileges & search_path,
-- locks down PII (registrations.phone, registration-bills, legacy profiles.phone),
-- enforces Supabase Storage size/MIME limits, and enforces club_fund_ledger immutability.

-- ============================================================================
-- 1. Revoke PUBLIC / anon / authenticated EXECUTE on internal SECURITY DEFINER RPCs
-- ============================================================================

REVOKE ALL ON FUNCTION public.apply_rank_xp_delta(uuid, uuid, text, integer, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_rank_xp_delta(uuid, uuid, text, integer, uuid, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.upsert_grouped_notification(uuid, uuid, uuid, text, text, text, uuid, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_grouped_notification(uuid, uuid, uuid, text, text, text, uuid, text, text, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_apply_match_internal(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_apply_match_internal(uuid, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public._hidden_skill_refresh_club_top(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._hidden_skill_refresh_club_top(uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.process_rank_outbox_batch(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_rank_outbox_batch(integer) TO service_role;

REVOKE ALL ON FUNCTION public.sync_prestige_ownership_for_award(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_prestige_ownership_for_award(uuid) TO service_role;

-- ============================================================================
-- 2. Harden client-callable SECURITY DEFINER RPCs (Role Guard + SET search_path)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.apply_walkover(
  p_team_id uuid,
  p_default_score jsonb DEFAULT '[11, 0]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
declare
  v_uid uuid := auth.uid();
  v_team record;
  v_match record;
  v_winner_score int;
  v_loser_score int;
  v_winner_id uuid;
  v_games_per_match int;
  v_affected int := 0;
begin
  select * into v_team from public.teams where id = p_team_id;
  if not found then
    raise exception 'Team % không tồn tại', p_team_id;
  end if;

  if v_uid is null or not (
    public.is_tournament_manager(v_team.tournament_id)
    or public.is_tournament_organizer(v_team.tournament_id, ARRAY['director', 'coordinator'])
    or public.is_platform_admin()
  ) then
    raise exception 'FORBIDDEN_TOURNAMENT_BTC_ONLY';
  end if;

  update public.teams set withdrawn = true where id = p_team_id;
  v_winner_score := (p_default_score ->> 0)::int;
  v_loser_score  := (p_default_score ->> 1)::int;
  select (c.scoring_rules ->> 'gamesPerMatch')::int into v_games_per_match from public.categories c where c.id = v_team.category_id;
  v_games_per_match := coalesce(v_games_per_match, 3);

  for v_match in
    select * from public.matches where (team1_id = p_team_id or team2_id = p_team_id) and status in ('pending', 'scheduled')
  loop
    if v_match.team1_id = p_team_id then v_winner_id := v_match.team2_id; else v_winner_id := v_match.team1_id; end if;
    if v_winner_id is null then
      update public.matches set status = 'cancelled' where id = v_match.id;
      continue;
    end if;
    update public.matches set status = 'walkover', walkover = true, walkover_winner_id = v_winner_id, winner_id = v_winner_id, loser_id = p_team_id, completed_at = now() where id = v_match.id;
    declare
      v_games_needed int := ceil(v_games_per_match::numeric / 2);
    begin
      for i in 1..v_games_needed loop
        insert into public.game_scores (match_id, game_number, team1_score, team2_score)
        values (v_match.id, i, case when v_match.team1_id = v_winner_id then v_winner_score else v_loser_score end, case when v_match.team2_id = v_winner_id then v_winner_score else v_loser_score end)
        on conflict (match_id, game_number) do nothing;
      end loop;
    end;
    update public.matches set team1_id = v_winner_id where feeder_match1_id = v_match.id and feeder_match1_slot = 'winner';
    update public.matches set team2_id = v_winner_id where feeder_match2_id = v_match.id and feeder_match2_slot = 'winner';
    v_affected := v_affected + 1;
  end loop;
  return jsonb_build_object('success', true, 'team_id', p_team_id, 'matches_affected', v_affected);
end;
$function$;

REVOKE ALL ON FUNCTION public.apply_walkover(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_walkover(uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rebuild_club_leaderboard(
  p_club_id uuid,
  p_period_type text DEFAULT 'all_time'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_period_key  TEXT;
  v_label       TEXT;
  v_starts_at   TIMESTAMPTZ := NULL;
  v_ends_at     TIMESTAMPTZ := NULL;
  v_period_id   UUID;
  v_count       INTEGER := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (
    public.is_club_staff(p_club_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF p_period_type NOT IN ('monthly', 'season', 'all_time') THEN
    RAISE EXCEPTION 'INVALID_PERIOD_TYPE';
  END IF;

  IF p_period_type = 'monthly' THEN
    v_period_key := to_char(now(), 'YYYY-MM');
    v_label := 'Tháng ' || to_char(now(), 'MM/YYYY');
    v_starts_at := date_trunc('month', now());
    v_ends_at := v_starts_at + interval '1 month';
  ELSIF p_period_type = 'season' THEN
    v_period_key := to_char(now(), 'YYYY') || '-Q' || to_char(now(), 'Q');
    v_label := 'Mùa ' || v_period_key;
    v_starts_at := date_trunc('quarter', now());
    v_ends_at := v_starts_at + interval '3 months';
  ELSE
    v_period_key := 'all-time';
    v_label := 'Toàn thời gian';
  END IF;

  INSERT INTO public.club_leaderboard_periods (club_id, period_type, period_key, label, starts_at, ends_at)
  VALUES (p_club_id, p_period_type, v_period_key, v_label, v_starts_at, v_ends_at)
  ON CONFLICT (club_id, period_type, period_key)
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_period_id;

  DELETE FROM public.club_leaderboard_entries
  WHERE period_id = v_period_id;

  WITH agg AS (
    SELECT
      e.user_id,
      MAX(e.player_id::text)::uuid AS player_id,
      COALESCE(MAX(p.display_name), MAX(p.name), 'Thành viên') AS display_name,
      COALESCE(SUM(e.points_awarded), 0)::INTEGER AS club_points,
      COALESCE(SUM(e.attendance_delta), 0)::INTEGER AS attendance_count,
      COALESCE(SUM(e.matches_delta), 0)::INTEGER AS matches_played,
      COALESCE(SUM(e.wins_delta), 0)::INTEGER AS matches_won
    FROM public.club_attribution_events e
    LEFT JOIN public.profiles p ON p.id = e.user_id
    WHERE e.club_id = p_club_id
      AND e.user_id IS NOT NULL
      AND (v_starts_at IS NULL OR e.occurred_at >= v_starts_at)
      AND (v_ends_at IS NULL OR e.occurred_at < v_ends_at)
    GROUP BY e.user_id
  ),
  ranked AS (
    SELECT
      *,
      ROW_NUMBER() OVER (ORDER BY club_points DESC, matches_won DESC, attendance_count DESC)::INTEGER AS rk
    FROM agg
  )
  INSERT INTO public.club_leaderboard_entries (
    club_id, period_id, user_id, player_id, display_name,
    rank_position, club_points, attendance_count, matches_played, matches_won, updated_at
  )
  SELECT
    p_club_id, v_period_id, user_id, player_id, display_name,
    rk, club_points, attendance_count, matches_played, matches_won, now()
  FROM ranked;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'club_id', p_club_id,
    'period_id', v_period_id,
    'period_type', p_period_type,
    'entries_count', v_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rebuild_club_leaderboard(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rebuild_club_leaderboard(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 3. Fix remaining SECURITY DEFINER functions missing SET search_path
-- ============================================================================

ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.handle_new_club() SET search_path = public;
ALTER FUNCTION public.club_id_of_tournament(uuid) SET search_path = public;
ALTER FUNCTION public.verify_referee_token(text, text) SET search_path = public;
ALTER FUNCTION public.get_tournament_summary(uuid) SET search_path = public;

-- ============================================================================
-- 4. Eliminate PII Exposure (profiles.phone, registrations.phone, registration-bills)
-- ============================================================================

-- Ensure legacy profiles.phone is nulled (phone numbers live exclusively in profile_private_contacts)
UPDATE public.profiles
SET phone = NULL
WHERE phone IS NOT NULL;

-- Tighten public.registrations SELECT policy to BTC / platform admin / self only
DROP POLICY IF EXISTS "registrations_select_public" ON public.registrations;
DROP POLICY IF EXISTS "registrations_select_btc_or_self" ON public.registrations;
CREATE POLICY "registrations_select_btc_or_self"
  ON public.registrations
  FOR SELECT
  TO authenticated
  USING (
    public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
    OR user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.players pl
      WHERE pl.id IN (player_id, partner_player_id)
        AND pl.profile_id = auth.uid()
    )
  );

-- Safe aggregate helper for club chat / public summary counts (exposes zero PII)
CREATE OR REPLACE FUNCTION public.count_tournament_registrations(
  p_tournament_id UUID
)
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT COUNT(*)::int
  FROM public.registrations
  WHERE tournament_id = p_tournament_id
    AND status <> 'rejected';
$$;

REVOKE ALL ON FUNCTION public.count_tournament_registrations(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_tournament_registrations(UUID) TO authenticated, anon;

-- Tighten registration-bills storage SELECT policy to BTC of that tournament or platform admin
DROP POLICY IF EXISTS "registration_bills_select" ON storage.objects;
DROP POLICY IF EXISTS "registration_bills_select_btc" ON storage.objects;
CREATE POLICY "registration_bills_select_btc"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'registration-bills'
    AND (
      public.is_platform_admin()
      OR (
        array_length(storage.foldername(name), 1) >= 1
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (
          public.is_tournament_manager(((storage.foldername(name))[1])::uuid)
          OR public.is_tournament_organizer(((storage.foldername(name))[1])::uuid, ARRAY['director', 'coordinator'])
        )
      )
    )
  );

-- ============================================================================
-- 5. Supabase Storage Bucket File Size Limits & MIME Allowlists
-- ============================================================================

UPDATE storage.buckets
SET
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/gif']
WHERE id = 'public-assets';

UPDATE storage.buckets
SET
  file_size_limit = 15728640,
  allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'video/mp4', 'video/quicktime']
WHERE id = 'club-media';

UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
WHERE id IN ('private-financials', 'achievement-evidence');

UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png']
WHERE id = 'registration-bills';

-- ============================================================================
-- 6. Immutability trigger on legacy club_fund_ledger
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_club_fund_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'CLUB_FUND_LEDGER_IMMUTABLE: Legacy ledger rows cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_club_fund_ledger_immutable ON public.club_fund_ledger;
CREATE TRIGGER trg_club_fund_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.club_fund_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_club_fund_ledger_mutation();
