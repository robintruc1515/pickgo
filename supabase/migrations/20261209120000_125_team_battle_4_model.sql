-- ============================================================================
-- Migration 125: Team Battle 4-Player Model (2M + 2F, 3 Group Sub-Matches /
--                4 Knockout Sub-Matches + Point-Diff & Final Battle Tiebreaker)
-- 100% Additive-Only — Preserves all existing round_robin / knockout / rr_to_ko
--                      and water_matches flows without regression.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1.1. Additive Extensions on categories (events), teams, team_roster, matches,
--      registrations, and storage policies for private-financials team bills
-- ---------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS team_size INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS team_battle_config JSONB DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS ranking_rules JSONB DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_categories_team_size'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT chk_categories_team_size
      CHECK (team_size BETWEEN 1 AND 8);
  END IF;
END $$;

-- Backfill team_size = 1 for existing singles categories cleanly
UPDATE public.categories
SET team_size = 1
WHERE type IN ('mens_singles', 'womens_singles')
  AND team_size = 2
  AND team_battle_config IS NULL;

ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS dress_code_note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS captain_player_id UUID REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE public.team_roster
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_roster_role'
  ) THEN
    ALTER TABLE public.team_roster
      ADD CONSTRAINT chk_team_roster_role
      CHECK (role IN ('captain', 'member', 'substitute'));
  END IF;
END $$;

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS resolution_note TEXT DEFAULT NULL;

-- Expand registrations.fee_payment_scope constraint to support 'team_combined'
-- and add squad_payload JSONB for 4-player Team Battle squad registrations
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS squad_payload JSONB DEFAULT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_fee_payment_scope'
  ) THEN
    ALTER TABLE public.registrations
      DROP CONSTRAINT chk_registrations_fee_payment_scope;
  END IF;

  ALTER TABLE public.registrations
    ADD CONSTRAINT chk_registrations_fee_payment_scope
    CHECK (fee_payment_scope IN ('pair_combined', 'individual', 'team_combined'));
END $$;

-- Scoped RLS policies on private-financials for tournament team bill uploads
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'private_financials_tournament_bills_insert'
  ) THEN
    CREATE POLICY private_financials_tournament_bills_insert
      ON storage.objects
      FOR INSERT
      TO anon, authenticated
      WITH CHECK (
        bucket_id = 'private-financials'
        AND (storage.foldername(name))[1] = 'tournament-bills'
        AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'private_financials_tournament_bills_select_btc'
  ) THEN
    CREATE POLICY private_financials_tournament_bills_select_btc
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'private-financials'
        AND (storage.foldername(name))[1] = 'tournament-bills'
        AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (
          public.is_platform_admin()
          OR public.is_tournament_manager(((storage.foldername(name))[2])::uuid)
          OR public.is_tournament_organizer(
            ((storage.foldername(name))[2])::uuid,
            ARRAY['director'::text, 'coordinator'::text]
          )
        )
      );
  END IF;
END $$;

-- Hard Rule: 1 player belongs to at most 1 active non-withdrawn team in the same event (category_id)
CREATE OR REPLACE FUNCTION public.trg_fn_prevent_duplicate_team_roster_player()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_category_id UUID;
  v_withdrawn BOOLEAN := false;
BEGIN
  IF COALESCE(NEW.is_active, true) = false THEN
    RETURN NEW;
  END IF;

  IF NEW.player_id IS NULL AND NEW.profile_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT category_id, COALESCE(withdrawn, false)
  INTO v_category_id, v_withdrawn
  FROM public.teams
  WHERE id = NEW.team_id;

  IF v_category_id IS NULL OR v_withdrawn = true THEN
    RETURN NEW;
  END IF;

  IF NEW.player_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.team_roster tr
    JOIN public.teams t ON t.id = tr.team_id
    WHERE t.category_id = v_category_id
      AND t.withdrawn = false
      AND tr.is_active = true
      AND tr.team_id <> NEW.team_id
      AND tr.player_id = NEW.player_id
  ) THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT';
  END IF;

  IF NEW.profile_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.team_roster tr
    JOIN public.teams t ON t.id = tr.team_id
    WHERE t.category_id = v_category_id
      AND t.withdrawn = false
      AND tr.is_active = true
      AND tr.team_id <> NEW.team_id
      AND tr.profile_id = NEW.profile_id
  ) THEN
    RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_prevent_duplicate_team_roster_player() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_team_roster_player ON public.team_roster;
CREATE TRIGGER trg_prevent_duplicate_team_roster_player
  BEFORE INSERT OR UPDATE OF team_id, player_id, profile_id, is_active
  ON public.team_roster
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_prevent_duplicate_team_roster_player();

-- Cleanup trigger if BTC rejects a pending Team Battle squad registration
CREATE OR REPLACE FUNCTION public.trg_fn_cleanup_rejected_team_battle_squad()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_played BOOLEAN := false;
BEGIN
  IF NEW.status = 'rejected'
     AND OLD.status IS DISTINCT FROM 'rejected'
     AND NEW.team_id IS NOT NULL
     AND (NEW.squad_payload IS NOT NULL OR NEW.fee_payment_scope = 'team_combined') THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.matches m
      WHERE (m.team1_id = NEW.team_id OR m.team2_id = NEW.team_id)
        AND m.status IN ('in_progress', 'completed', 'walkover')
    ) INTO v_has_played;

    IF NOT v_has_played THEN
      UPDATE public.teams
      SET withdrawn = true
      WHERE id = NEW.team_id;

      UPDATE public.team_roster
      SET is_active = false
      WHERE team_id = NEW.team_id;

      UPDATE public.tournament_player_claim_links
      SET status = 'revoked', updated_at = now()
      WHERE team_id = NEW.team_id
        AND status = 'active';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_cleanup_rejected_team_battle_squad() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cleanup_rejected_team_battle_squad ON public.registrations;
CREATE TRIGGER trg_cleanup_rejected_team_battle_squad
  AFTER UPDATE OF status
  ON public.registrations
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_cleanup_rejected_team_battle_squad();

-- Allow 4-player Team Battle squad rows through enforce_registration_blacklist_guard
-- without disturbing 1-player or 2-player rules
CREATE OR REPLACE FUNCTION public.enforce_registration_blacklist_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_draw_rules JSONB;
  v_raw_variant TEXT;
  v_mode TEXT;
  v_enforce BOOLEAN;
  v_require_club_dir BOOLEAN;
  v_is_doubles BOOLEAN;
  v_is_random_partner BOOLEAN;
  v_is_team_battle BOOLEAN := false;
  v_g1 TEXT;
  v_g2 TEXT;
  v_guest_name TEXT;
  v_guest_phone TEXT;
  v_guest_skill TEXT;
  v_partner_db_name TEXT;
  v_gender_override BOOLEAN := false;
  v_series_key TEXT;
  v_scope TEXT;
  v_last_n INTEGER;
  v_max_order INTEGER := 0;
  v_fuzzy_hit BOOLEAN := false;
  v_check JSONB;
  v_conflict RECORD;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected'
     OR NEW.merged_into_registration_id IS NOT NULL
     OR NEW.partner_disputed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.category_id::text));

  SELECT c.id, c.type, c.format, c.draw_rules, c.team_battle_config, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = NEW.category_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  v_is_team_battle := COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false);

  -- Team Battle 4-player squad registrations are validated atomically by register_team_battle_squad
  IF v_is_team_battle AND (NEW.squad_payload IS NOT NULL OR NEW.fee_payment_scope = 'team_combined' OR NEW.team_id IS NOT NULL) THEN
    NEW.pair_mode := 'pair';
    NEW.blacklist_review_flag := COALESCE(NEW.blacklist_review_flag, 'clear');
    RETURN NEW;
  END IF;

  v_draw_rules := COALESCE(v_cat.draw_rules, '{}'::jsonb);
  v_is_doubles := v_cat.type IN ('mixed_doubles', 'mens_doubles', 'womens_doubles');
  v_raw_variant := COALESCE(v_draw_rules->>'rr_variant', '');
  v_mode := COALESCE(v_draw_rules->>'team_formation_mode', '');
  v_enforce := COALESCE((v_draw_rules->>'enforce_blacklist')::boolean, false);
  v_require_club_dir := COALESCE(
    (v_draw_rules->>'require_club_directory_partner')::boolean,
    v_raw_variant IN ('choose_partner', 'choose_partner_blacklist') OR v_mode = 'self_register'
  );
  v_is_random_partner := v_is_doubles AND (
    v_raw_variant = 'random_partner'
    OR (v_mode = 'random_draw' AND v_enforce)
  );

  IF NULLIF(BTRIM(COALESCE(NEW.gender_override_reason, '')), '') IS NOT NULL
     AND public.is_tournament_manager(NEW.tournament_id) THEN
    v_gender_override := true;
  END IF;

  IF NEW.player_id IS NOT NULL THEN
    SELECT gender::text INTO v_g1 FROM public.players WHERE id = NEW.player_id;
  END IF;
  v_g1 := COALESCE(NULLIF(v_g1, ''), NEW.gender::text);

  IF NOT v_is_doubles THEN
    NEW.pair_mode := 'pair';
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.partner_is_guest := false;
    NEW.preferred_partner_name := NULL;
    NEW.preferred_partner_gender := NULL;
    NEW.preferred_partner_phone := NULL;
    NEW.preferred_partner_skill_level := NULL;
    NEW.blacklist_review_flag := 'clear';

    IF NEW.player_id IS NOT NULL THEN
      SELECT id INTO v_conflict
      FROM public.registrations
      WHERE category_id = NEW.category_id
        AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND status IN ('pending', 'approved')
        AND merged_into_registration_id IS NULL
        AND partner_disputed_at IS NULL
        AND player_id = NEW.player_id
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED:%', COALESCE(NEW.player_name, 'VĐV');
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF v_is_random_partner THEN
    NEW.pair_mode := 'pair';
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.partner_is_guest := false;
    NEW.preferred_partner_name := NULL;
    NEW.preferred_partner_gender := NULL;
    NEW.preferred_partner_phone := NULL;
    NEW.preferred_partner_skill_level := NULL;
    NEW.blacklist_review_flag := 'clear';

    IF NEW.player_id IS NOT NULL THEN
      SELECT id INTO v_conflict
      FROM public.registrations
      WHERE category_id = NEW.category_id
        AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND status IN ('pending', 'approved')
        AND merged_into_registration_id IS NULL
        AND partner_disputed_at IS NULL
        AND (player_id = NEW.player_id OR partner_player_id = NEW.player_id)
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED:%', COALESCE(NEW.player_name, 'VĐV');
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.status = 'approved'
     AND NEW.team_id IS NOT NULL
     AND NEW.partner_player_id IS NULL
     AND NULLIF(BTRIM(COALESCE(NEW.partner_name, '')), '') IS NULL
     AND NOT COALESCE(NEW.partner_is_guest, false) THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking' THEN
    RAISE EXCEPTION 'PARTNER_REQUIRED';
  END IF;
  NEW.pair_mode := 'pair';

  IF NEW.player_id IS NOT NULL THEN
    SELECT id INTO v_conflict
    FROM public.registrations
    WHERE category_id = NEW.category_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND status IN ('pending', 'approved')
      AND merged_into_registration_id IS NULL
      AND partner_disputed_at IS NULL
      AND (player_id = NEW.player_id OR partner_player_id = NEW.player_id)
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_REGISTERED:%', COALESCE(NEW.player_name, 'VĐV');
    END IF;
  END IF;

  IF NEW.partner_player_id IS NOT NULL THEN
    IF v_cat.club_id IS NOT NULL AND v_require_club_dir THEN
      SELECT p.name, p.gender::text
      INTO v_partner_db_name, v_g2
      FROM public.players p
      WHERE p.id = NEW.partner_player_id
        AND p.club_id = v_cat.club_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PARTNER_NOT_IN_CLUB_DIRECTORY';
      END IF;
    ELSE
      SELECT p.name, p.gender::text
      INTO v_partner_db_name, v_g2
      FROM public.players p
      WHERE p.id = NEW.partner_player_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PARTNER_NOT_IN_CLUB_DIRECTORY';
      END IF;
    END IF;

    NEW.partner_name := v_partner_db_name;

    IF NOT COALESCE(NEW.partner_is_guest, false) THEN
      NEW.preferred_partner_name := NULL;
      NEW.preferred_partner_gender := NULL;
      NEW.preferred_partner_phone := NULL;
      NEW.preferred_partner_skill_level := NULL;
      NEW.partner_phone := NULL;
      IF NEW.blacklist_review_flag = 'fuzzy_warning' THEN
        NEW.blacklist_review_flag := 'clear';
      END IF;
    END IF;

    IF NEW.player_id IS NOT NULL AND NEW.player_id = NEW.partner_player_id THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    IF NOT v_gender_override THEN
      IF v_cat.type = 'mixed_doubles' THEN
        IF v_g1 IS NULL OR v_g1 NOT IN ('male', 'female') THEN
          RAISE EXCEPTION 'GENDER_REQUIRED_SELF';
        END IF;
        IF v_g2 IS NULL OR v_g2 NOT IN ('male', 'female') OR v_g1 = v_g2 THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MIXED';
        END IF;
      ELSIF v_cat.type = 'mens_doubles' THEN
        IF v_g1 IS DISTINCT FROM 'male' OR v_g2 IS DISTINCT FROM 'male' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
        END IF;
      ELSIF v_cat.type = 'womens_doubles' THEN
        IF v_g1 IS DISTINCT FROM 'female' OR v_g2 IS DISTINCT FROM 'female' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
        END IF;
      END IF;
    END IF;

    IF (v_raw_variant = 'choose_partner_blacklist' OR v_enforce) AND NEW.player_id IS NOT NULL THEN
      v_check := public.check_pair_blacklist_for_event(
        NEW.category_id,
        NEW.player_id,
        NEW.partner_player_id
      );

      IF COALESCE((v_check->>'blocked')::boolean, false) THEN
        RAISE EXCEPTION 'PAIR_BLACKLISTED:%:%',
          COALESCE(v_check->>'source_season_label', 'Mùa trước'),
          COALESCE(v_check->>'source_rank', '3');
      END IF;

      IF (v_check->>'status') = 'waived' THEN
        NEW.blacklist_review_flag := 'waived';
      END IF;
    END IF;

    SELECT
      r.id,
      r.player_id,
      r.player_name,
      r.partner_player_id,
      r.partner_name
    INTO v_conflict
    FROM public.registrations r
    WHERE r.category_id = NEW.category_id
      AND r.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND r.status IN ('pending', 'approved')
      AND r.merged_into_registration_id IS NULL
      AND r.partner_disputed_at IS NULL
      AND (r.player_id = NEW.partner_player_id OR r.partner_player_id = NEW.partner_player_id)
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'PARTNER_ALREADY_TAKEN:%:%',
        COALESCE(
          NEW.partner_name,
          CASE WHEN v_conflict.player_id = NEW.partner_player_id THEN v_conflict.player_name ELSE v_conflict.partner_name END,
          'VĐV'
        ),
        COALESCE(
          CASE WHEN v_conflict.player_id = NEW.partner_player_id THEN v_conflict.partner_name ELSE v_conflict.player_name END,
          'người chơi khác'
        );
    END IF;

    RETURN NEW;
  END IF;

  IF COALESCE(NEW.partner_is_guest, false) = true THEN
    v_guest_name := NULLIF(BTRIM(COALESCE(NEW.preferred_partner_name, NEW.partner_name, '')), '');
    IF v_guest_name IS NULL THEN
      RAISE EXCEPTION 'PARTNER_REQUIRED';
    END IF;

    v_guest_phone := NULLIF(BTRIM(COALESCE(NEW.preferred_partner_phone, NEW.partner_phone, '')), '');
    v_guest_skill := LOWER(BTRIM(COALESCE(NEW.preferred_partner_skill_level, '')));
    IF v_guest_skill NOT IN ('beginner', 'intermediate', 'advanced') THEN
      v_guest_skill := NULL;
    END IF;

    v_g2 := LOWER(BTRIM(COALESCE(NEW.preferred_partner_gender, '')));

    IF NOT v_gender_override THEN
      IF v_cat.type = 'mixed_doubles' THEN
        IF v_g1 IS NULL OR v_g1 NOT IN ('male', 'female') THEN
          RAISE EXCEPTION 'GENDER_REQUIRED_SELF';
        END IF;
        IF v_g2 NOT IN ('male', 'female') OR v_g1 = v_g2 THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MIXED';
        END IF;
      ELSIF v_cat.type = 'mens_doubles' THEN
        IF v_g1 IS DISTINCT FROM 'male' OR v_g2 IS DISTINCT FROM 'male' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
        END IF;
      ELSIF v_cat.type = 'womens_doubles' THEN
        IF v_g1 IS DISTINCT FROM 'female' OR v_g2 IS DISTINCT FROM 'female' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
        END IF;
      END IF;
    END IF;

    IF v_g2 NOT IN ('male', 'female') THEN
      v_g2 := NULL;
    END IF;

    NEW.preferred_partner_name := v_guest_name;
    NEW.partner_name := v_guest_name;
    NEW.preferred_partner_gender := v_g2;
    NEW.preferred_partner_phone := v_guest_phone;
    NEW.partner_phone := v_guest_phone;
    NEW.preferred_partner_skill_level := v_guest_skill;
    NEW.blacklist_review_flag := 'clear';

    v_series_key := NULLIF(BTRIM(COALESCE(v_draw_rules->>'blacklist_series_key', '')), '');
    IF (v_raw_variant = 'choose_partner_blacklist' OR v_enforce)
       AND v_cat.club_id IS NOT NULL
       AND v_series_key IS NOT NULL THEN
      v_scope := COALESCE(v_draw_rules->>'blacklist_scope', 'permanent');
      v_last_n := NULLIF(v_draw_rules->>'blacklist_last_n_seasons', '')::integer;

      IF v_scope = 'last_n_seasons' AND v_last_n IS NOT NULL AND v_last_n > 0 THEN
        SELECT COALESCE(MAX(source_season_order), 0)
        INTO v_max_order
        FROM public.club_pair_blacklists
        WHERE club_id = v_cat.club_id
          AND series_key = v_series_key;
      END IF;

      SELECT EXISTS (
        SELECT 1
        FROM public.club_pair_blacklists b
        JOIN public.players pa ON pa.id = b.player_a_id
        JOIN public.players pb ON pb.id = b.player_b_id
        WHERE b.club_id = v_cat.club_id
          AND b.series_key = v_series_key
          AND b.status = 'active'
          AND (
            v_scope <> 'last_n_seasons'
            OR v_last_n IS NULL
            OR v_last_n <= 0
            OR b.source_season_order > (v_max_order - v_last_n)
          )
          AND (
            (
              (
                (NEW.player_id IS NOT NULL AND b.player_a_id = NEW.player_id)
                OR (NEW.player_id IS NULL AND public.is_fuzzy_vn_name_match(NEW.player_name, pa.name))
              )
              AND public.is_fuzzy_vn_name_match(v_guest_name, pb.name)
            )
            OR (
              (
                (NEW.player_id IS NOT NULL AND b.player_b_id = NEW.player_id)
                OR (NEW.player_id IS NULL AND public.is_fuzzy_vn_name_match(NEW.player_name, pb.name))
              )
              AND public.is_fuzzy_vn_name_match(v_guest_name, pa.name)
            )
          )
      )
      INTO v_fuzzy_hit;

      IF v_fuzzy_hit THEN
        NEW.blacklist_review_flag := 'fuzzy_warning';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PARTNER_REQUIRED';
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_registration_blacklist_guard() FROM PUBLIC, anon, authenticated;

-- Upgrade approve_registration to also handle 1-tap approval of pending Team Battle squads
CREATE OR REPLACE FUNCTION public.approve_registration(
  p_registration_id            UUID,
  p_existing_partner_player_id UUID DEFAULT NULL,
  p_existing_partner_user_id   UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_reg RECORD;
  v_club_id UUID;
  v_team_name TEXT;
  v_team_id UUID;
  v_p1_player_id UUID;
  v_p1_profile_id UUID;
  v_p1_gender public.gender_type;
  v_p2_player_id UUID;
  v_p2_profile_id UUID;
  v_p2_name TEXT;
  v_p2_gender public.gender_type;
  v_p2_skill TEXT;
  v_created_ghost_id UUID := NULL;
  v_linked_existing BOOLEAN := false;
  v_need_create_ghost BOOLEAN := false;
  v_is_fixed_pair BOOLEAN := false;
  v_norm_name TEXT;
  v_bl_check JSONB;
  v_member_prof RECORD;
BEGIN
  SELECT *
  INTO v_reg
  FROM public.registrations
  WHERE id = p_registration_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'code', 'REGISTRATION_NOT_FOUND');
  END IF;

  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = v_reg.tournament_id;

  IF v_uid IS NULL OR NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_reg.tournament_id)
    OR public.is_tournament_organizer(v_reg.tournament_id, ARRAY['director', 'coordinator'])
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- Team Battle Squad 1-tap approval: team & 4 roster members were pre-created atomically
  IF v_reg.team_id IS NOT NULL AND v_reg.status = 'pending' THEN
    SELECT name INTO v_team_name FROM public.teams WHERE id = v_reg.team_id;

    UPDATE public.teams
    SET withdrawn = false
    WHERE id = v_reg.team_id;

    UPDATE public.team_roster
    SET is_active = true
    WHERE team_id = v_reg.team_id;

    UPDATE public.registrations
    SET status = 'approved'
    WHERE id = v_reg.id;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_reg.tournament_id,
      v_uid,
      'approve_team_battle_squad',
      'registration',
      v_reg.id,
      jsonb_build_object(
        'team_id', v_reg.team_id,
        'team_name', v_team_name,
        'category_id', v_reg.category_id
      )
    );

    RETURN jsonb_build_object(
      'status', 'approved',
      'team_id', v_reg.team_id,
      'team_name', COALESCE(v_team_name, v_reg.player_name),
      'is_squad', true
    );
  END IF;

  IF v_reg.status = 'approved' OR v_reg.team_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'status', 'already_approved',
      'team_id', v_reg.team_id,
      'partner_player_id', v_reg.partner_player_id,
      'idempotent', true
    );
  END IF;

  IF v_reg.category_id IS NULL THEN
    RETURN jsonb_build_object('status', 'error', 'code', 'CATEGORY_REQUIRED');
  END IF;

  v_p1_player_id := v_reg.player_id;
  v_p1_gender := v_reg.gender;

  IF v_p1_player_id IS NOT NULL THEN
    SELECT p.id, p.profile_id, COALESCE(p.gender, v_reg.gender)
    INTO v_p1_player_id, v_p1_profile_id, v_p1_gender
    FROM public.players p
    WHERE p.id = v_p1_player_id;
  ELSIF v_reg.user_id IS NOT NULL AND v_club_id IS NOT NULL THEN
    SELECT p.id, p.profile_id, COALESCE(p.gender, v_reg.gender)
    INTO v_p1_player_id, v_p1_profile_id, v_p1_gender
    FROM public.players p
    WHERE p.club_id = v_club_id
      AND p.profile_id = v_reg.user_id
    ORDER BY p.created_at ASC
    LIMIT 1;
  END IF;

  v_p1_profile_id := COALESCE(v_p1_profile_id, v_reg.user_id);

  IF p_existing_partner_player_id IS NOT NULL OR p_existing_partner_user_id IS NOT NULL THEN
    IF p_existing_partner_player_id IS NOT NULL THEN
      SELECT p.id, p.profile_id, p.name, p.gender
      INTO v_p2_player_id, v_p2_profile_id, v_p2_name, v_p2_gender
      FROM public.players p
      WHERE p.id = p_existing_partner_player_id
        AND (v_club_id IS NULL OR p.club_id = v_club_id);

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PARTNER_NOT_IN_CLUB_DIRECTORY';
      END IF;
    ELSIF p_existing_partner_user_id IS NOT NULL AND v_club_id IS NOT NULL THEN
      SELECT
        pr.id,
        COALESCE(NULLIF(BTRIM(pr.display_name), ''), NULLIF(BTRIM(pr.full_name), ''), NULLIF(BTRIM(pr.name), ''), 'Thành viên CLB') AS resolved_name,
        pr.gender
      INTO v_member_prof
      FROM public.profiles pr
      JOIN public.club_members cm ON cm.user_id = pr.id AND cm.club_id = v_club_id AND cm.status = 'active'
      WHERE pr.id = p_existing_partner_user_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PARTNER_NOT_IN_CLUB_DIRECTORY';
      END IF;

      SELECT p.id, p.profile_id, p.name, p.gender
      INTO v_p2_player_id, v_p2_profile_id, v_p2_name, v_p2_gender
      FROM public.players p
      WHERE p.club_id = v_club_id
        AND p.profile_id = p_existing_partner_user_id
      ORDER BY p.created_at ASC
      LIMIT 1;

      IF v_p2_player_id IS NULL THEN
        INSERT INTO public.players (club_id, profile_id, name, gender)
        VALUES (
          v_club_id,
          p_existing_partner_user_id,
          v_member_prof.resolved_name,
          COALESCE(
            v_member_prof.gender,
            CASE WHEN v_reg.preferred_partner_gender IN ('male', 'female') THEN v_reg.preferred_partner_gender::public.gender_type ELSE NULL END
          )
        )
        RETURNING id, profile_id, name, gender
        INTO v_p2_player_id, v_p2_profile_id, v_p2_name, v_p2_gender;
      END IF;
    END IF;

    IF v_p2_gender IS NULL AND v_reg.preferred_partner_gender IN ('male', 'female') THEN
      v_p2_gender := v_reg.preferred_partner_gender::public.gender_type;
      UPDATE public.players
      SET gender = v_p2_gender, updated_at = now()
      WHERE id = v_p2_player_id
        AND gender IS NULL;
    END IF;

    IF (v_p1_player_id IS NOT NULL AND v_p1_player_id = v_p2_player_id)
       OR (v_p1_profile_id IS NOT NULL AND v_p1_profile_id = v_p2_profile_id) THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    IF v_p1_player_id IS NOT NULL THEN
      v_bl_check := public.check_pair_blacklist_for_event(
        v_reg.category_id,
        v_p1_player_id,
        v_p2_player_id
      );
      IF COALESCE((v_bl_check->>'blocked')::boolean, false) THEN
        RETURN jsonb_build_object(
          'status', 'error',
          'code', 'PAIR_BLACKLISTED',
          'message', 'Cặp VĐV này đang nằm trong danh sách Blacklist Top 3 (' || COALESCE(v_bl_check->>'source_season_label', 'Mùa trước') || ').'
        );
      END IF;
    END IF;

    v_linked_existing := true;
    v_is_fixed_pair := true;

  ELSIF v_reg.partner_player_id IS NOT NULL THEN
    SELECT p.id, p.profile_id, p.name, p.gender
    INTO v_p2_player_id, v_p2_profile_id, v_p2_name, v_p2_gender
    FROM public.players p
    WHERE p.id = v_reg.partner_player_id;

    v_p2_name := COALESCE(NULLIF(BTRIM(v_p2_name), ''), NULLIF(BTRIM(v_reg.partner_name), ''));
    v_is_fixed_pair := true;

  ELSIF COALESCE(v_reg.partner_is_guest, false) = true THEN
    v_p2_name := NULLIF(BTRIM(COALESCE(v_reg.preferred_partner_name, v_reg.partner_name, '')), '');
    IF v_p2_name IS NULL THEN
      RETURN jsonb_build_object(
        'status', 'error',
        'code', 'PARTNER_NAME_REQUIRED',
        'message', 'Thiếu họ tên đồng đội khách.'
      );
    END IF;
    v_p2_gender := CASE
      WHEN v_reg.preferred_partner_gender IN ('male', 'female')
        THEN v_reg.preferred_partner_gender::public.gender_type
      ELSE NULL
    END;
    v_p2_skill := CASE
      WHEN v_reg.preferred_partner_skill_level IN ('beginner', 'intermediate', 'advanced')
        THEN v_reg.preferred_partner_skill_level
      ELSE NULL
    END;
    v_need_create_ghost := true;
    v_is_fixed_pair := true;

  ELSIF NULLIF(BTRIM(COALESCE(v_reg.partner_name, '')), '') IS NOT NULL THEN
    v_p2_name := BTRIM(v_reg.partner_name);
    v_is_fixed_pair := true;
  END IF;

  v_team_name := CASE
    WHEN NULLIF(BTRIM(COALESCE(v_p2_name, '')), '') IS NOT NULL
      THEN BTRIM(v_reg.player_name) || ' - ' || BTRIM(v_p2_name)
    ELSE BTRIM(v_reg.player_name)
  END;
  v_norm_name := LOWER(REGEXP_REPLACE(v_team_name, '\s+', ' ', 'g'));

  IF (v_p1_profile_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_players tp
        JOIN public.teams t ON t.id = tp.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tp.player_id = v_p1_profile_id
      ))
     OR (v_p2_profile_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_players tp
        JOIN public.teams t ON t.id = tp.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tp.player_id = v_p2_profile_id
      ))
     OR (v_p1_player_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_roster tr
        JOIN public.teams t ON t.id = tr.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tr.is_active = true
          AND tr.player_id = v_p1_player_id
      ))
     OR (v_p2_player_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.team_roster tr
        JOIN public.teams t ON t.id = tr.team_id
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND tr.is_active = true
          AND tr.player_id = v_p2_player_id
      ))
     OR EXISTS (
        SELECT 1
        FROM public.teams t
        WHERE t.category_id = v_reg.category_id
          AND t.withdrawn = false
          AND LOWER(REGEXP_REPLACE(BTRIM(t.name), '\s+', ' ', 'g')) = v_norm_name
      )
  THEN
    RETURN jsonb_build_object(
      'status', 'duplicate',
      'code', 'PLAYER_ALREADY_IN_EVENT',
      'message', 'VĐV này đã có trong danh sách thi đấu'
    );
  END IF;

  IF v_need_create_ghost THEN
    INSERT INTO public.players (club_id, profile_id, name, gender, skill_tier)
    VALUES (v_club_id, NULL, v_p2_name, v_p2_gender, v_p2_skill)
    RETURNING id INTO v_created_ghost_id;

    v_p2_player_id := v_created_ghost_id;
    v_p2_profile_id := NULL;

    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      v_reg.tournament_id,
      v_uid,
      'create_guest_partner_ghost_player',
      'player',
      v_created_ghost_id,
      jsonb_build_object(
        'registration_id', v_reg.id,
        'category_id', v_reg.category_id,
        'display_name', v_p2_name,
        'gender', v_reg.preferred_partner_gender,
        'skill_tier', v_p2_skill
      )
    );
  END IF;

  INSERT INTO public.teams (tournament_id, category_id, name, is_fixed_pair)
  VALUES (v_reg.tournament_id, v_reg.category_id, v_team_name, v_is_fixed_pair)
  RETURNING id INTO v_team_id;

  INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
  VALUES (v_team_id, v_p1_player_id, v_p1_profile_id, BTRIM(v_reg.player_name), v_p1_gender, true);

  IF v_is_fixed_pair AND v_p2_name IS NOT NULL THEN
    INSERT INTO public.team_roster (team_id, player_id, profile_id, player_name, gender, is_active)
    VALUES (v_team_id, v_p2_player_id, v_p2_profile_id, v_p2_name, v_p2_gender, true);
  END IF;

  IF v_p1_profile_id IS NOT NULL THEN
    INSERT INTO public.team_players (team_id, player_id)
    VALUES (v_team_id, v_p1_profile_id)
    ON CONFLICT DO NOTHING;
  END IF;

  IF v_p2_profile_id IS NOT NULL AND v_p2_profile_id IS DISTINCT FROM v_p1_profile_id THEN
    INSERT INTO public.team_players (team_id, player_id)
    VALUES (v_team_id, v_p2_profile_id)
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.registrations
  SET
    status = 'approved',
    player_id = COALESCE(player_id, v_p1_player_id),
    partner_player_id = COALESCE(v_p2_player_id, partner_player_id),
    partner_name = COALESCE(v_p2_name, partner_name),
    partner_is_guest = CASE WHEN v_linked_existing THEN false ELSE partner_is_guest END,
    team_id = v_team_id
  WHERE id = v_reg.id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_reg.tournament_id,
    v_uid,
    'approve_registration',
    'registration',
    v_reg.id,
    jsonb_build_object(
      'team_id', v_team_id,
      'team_name', v_team_name,
      'category_id', v_reg.category_id,
      'partner_player_id', v_p2_player_id,
      'created_ghost_player_id', v_created_ghost_id,
      'linked_existing_club_player', v_linked_existing
    )
  );

  RETURN jsonb_build_object(
    'status', 'approved',
    'team_id', v_team_id,
    'team_name', v_team_name,
    'partner_player_id', v_p2_player_id,
    'created_ghost_player_id', v_created_ghost_id,
    'linked_existing_club_player', v_linked_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_registration(UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_registration(UUID, UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 1.2. Parent Team Match (matches) -> Child Sub-Matches (team_sub_matches)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.team_sub_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  club_id UUID REFERENCES public.clubs(id) ON DELETE CASCADE,
  slot_order SMALLINT NOT NULL,
  sub_code TEXT NOT NULL,
  sub_label TEXT NOT NULL,
  category_type TEXT NOT NULL,
  is_tiebreaker BOOLEAN NOT NULL DEFAULT false,
  team_a_player_ids UUID[] NOT NULL DEFAULT '{}',
  team_b_player_ids UUID[] NOT NULL DEFAULT '{}',
  court_id UUID REFERENCES public.courts(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ,
  calling_started_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'calling', 'in_progress', 'submitted', 'confirmed', 'walkover', 'cancelled')),
  score_a INTEGER NOT NULL DEFAULT 0,
  score_b INTEGER NOT NULL DEFAULT 0,
  winner_side TEXT CHECK (winner_side IN ('a', 'b')),
  live_state JSONB DEFAULT NULL,
  substitution_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  confirmed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (parent_match_id, slot_order)
);

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_event_parent
  ON public.team_sub_matches (event_id, parent_match_id, slot_order);

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_tournament_status
  ON public.team_sub_matches (tournament_id, status);

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_court
  ON public.team_sub_matches (court_id)
  WHERE court_id IS NOT NULL;

GRANT SELECT ON public.team_sub_matches TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.team_sub_matches TO authenticated;

ALTER TABLE public.team_sub_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS team_sub_matches_select ON public.team_sub_matches;
CREATE POLICY team_sub_matches_select
  ON public.team_sub_matches
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tournaments t
      WHERE t.id = team_sub_matches.tournament_id
        AND (
          t.is_public = true
          OR (t.club_id IS NOT NULL AND public.is_club_member(t.club_id))
          OR public.is_tournament_scorer_or_manager(t.id)
          OR public.is_platform_admin()
        )
    )
  );

DROP POLICY IF EXISTS team_sub_matches_insert ON public.team_sub_matches;
CREATE POLICY team_sub_matches_insert
  ON public.team_sub_matches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text, 'scorer'::text])
    OR public.is_tournament_manager(tournament_id)
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS team_sub_matches_update ON public.team_sub_matches;
CREATE POLICY team_sub_matches_update
  ON public.team_sub_matches
  FOR UPDATE
  TO authenticated
  USING (
    public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text, 'scorer'::text])
    OR public.is_tournament_manager(tournament_id)
    OR public.is_platform_admin()
  )
  WITH CHECK (
    public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text, 'scorer'::text])
    OR public.is_tournament_manager(tournament_id)
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS team_sub_matches_delete ON public.team_sub_matches;
CREATE POLICY team_sub_matches_delete
  ON public.team_sub_matches
  FOR DELETE
  TO authenticated
  USING (
    public.is_tournament_organizer(tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_tournament_manager(tournament_id)
    OR public.is_platform_admin()
  );

DROP TRIGGER IF EXISTS trg_team_sub_matches_updated_at ON public.team_sub_matches;
CREATE TRIGGER trg_team_sub_matches_updated_at
  BEFORE UPDATE ON public.team_sub_matches
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.team_sub_matches REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'team_sub_matches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.team_sub_matches;
  END IF;
END $$;

-- Notification trigger when a sub-match is called to court (5-minute late countdown + Web Push)
CREATE OR REPLACE FUNCTION public.trg_fn_notify_team_sub_match_court_call()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_court_label TEXT := 'Sân thi đấu';
  v_tour RECORD;
  v_parent RECORD;
  v_recipient RECORD;
  v_court_key TEXT := COALESCE(NEW.court_id::text, '');
BEGIN
  IF NEW.status <> 'calling' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status = 'calling'
     AND OLD.calling_started_at IS NOT DISTINCT FROM NEW.calling_started_at
     AND OLD.court_id IS NOT DISTINCT FROM NEW.court_id THEN
    RETURN NEW;
  END IF;

  IF NEW.court_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(name), ''), 'Sân thi đấu')
    INTO v_court_label
    FROM public.courts
    WHERE id = NEW.court_id;
  END IF;

  SELECT id, club_id, name, slug
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  SELECT id, team1_id, team2_id
  INTO v_parent
  FROM public.matches
  WHERE id = NEW.parent_match_id;

  FOR v_recipient IN
    SELECT DISTINCT COALESCE(tr.profile_id, p.profile_id) AS user_id
    FROM public.team_roster tr
    LEFT JOIN public.players p ON p.id = tr.player_id
    WHERE tr.team_id IN (v_parent.team1_id, v_parent.team2_id)
      AND tr.is_active = true
      AND COALESCE(tr.profile_id, p.profile_id) IS NOT NULL
      AND (
        (COALESCE(array_length(NEW.team_a_player_ids, 1), 0) = 0 AND tr.team_id = v_parent.team1_id)
        OR (COALESCE(array_length(NEW.team_b_player_ids, 1), 0) = 0 AND tr.team_id = v_parent.team2_id)
        OR tr.player_id = ANY(NEW.team_a_player_ids)
        OR tr.player_id = ANY(NEW.team_b_player_ids)
      )
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.user_notifications un
      WHERE un.recipient_user_id = v_recipient.user_id
        AND un.type = 'court_call'
        AND un.entity_id = NEW.id
        AND COALESCE(un.metadata->>'court_id', '') = v_court_key
        AND un.created_at >= now() - interval '90 seconds'
    ) THEN
      INSERT INTO public.user_notifications (
        recipient_user_id,
        actor_user_id,
        actor_count,
        club_id,
        type,
        category,
        entity_type,
        entity_id,
        group_key,
        title,
        body,
        target_url,
        metadata
      ) VALUES (
        v_recipient.user_id,
        NULL,
        1,
        v_tour.club_id,
        'court_call',
        'tournament',
        'match',
        NEW.id,
        'sub_court_call:' || NEW.id::text || ':' || v_court_key,
        format('📢 Gọi vào %s — %s (Đếm ngược 05:00)', v_court_label, NEW.sub_label),
        format('Mời cặp VĐV di chuyển ra %s ngay (quá 5 phút xử thua theo điều lệ %s).', v_court_label, COALESCE(NULLIF(BTRIM(v_tour.name), ''), 'giải đấu')),
        '/live/' || COALESCE(NULLIF(BTRIM(v_tour.slug), ''), NEW.tournament_id::text),
        jsonb_build_object(
          'court_id', NEW.court_id,
          'court_name', v_court_label,
          'tournament_id', NEW.tournament_id,
          'parent_match_id', NEW.parent_match_id,
          'sub_match_id', NEW.id,
          'sub_code', NEW.sub_code
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_fn_notify_team_sub_match_court_call() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_team_sub_match_court_call ON public.team_sub_matches;
CREATE TRIGGER trg_notify_team_sub_match_court_call
  AFTER INSERT OR UPDATE OF status, calling_started_at, court_id
  ON public.team_sub_matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_team_sub_match_court_call();

-- ---------------------------------------------------------------------------
-- 1.3. Atomic Team Battle RPCs
-- ---------------------------------------------------------------------------

-- Zero-PII Public Directory & Squad Availability for /register/[slug]
CREATE OR REPLACE FUNCTION public.get_team_battle_public_directory(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_players JSONB := '[]'::jsonb;
  v_taken JSONB := '[]'::jsonb;
  v_teams JSONB := '[]'::jsonb;
  v_team_count INTEGER := 0;
BEGIN
  SELECT c.id, c.tournament_id, c.team_size, c.team_battle_config, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'event_id', p_event_id,
      'club_id', NULL,
      'team_battle_config', NULL,
      'players', '[]'::jsonb,
      'taken_players', '[]'::jsonb,
      'existing_teams', '[]'::jsonb,
      'team_count', 0
    );
  END IF;

  IF v_cat.club_id IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'profile_id', p.profile_id,
          'name', p.name,
          'gender', p.gender,
          'avatar_url', pr.avatar_url
        )
        ORDER BY p.name ASC
      ),
      '[]'::jsonb
    )
    INTO v_players
    FROM public.players p
    LEFT JOIN public.profiles pr ON pr.id = p.profile_id
    WHERE p.club_id = v_cat.club_id;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'player_id', tr.player_id,
        'profile_id', tr.profile_id,
        'player_name', tr.player_name,
        'team_id', t.id,
        'team_name', t.name
      )
    ),
    '[]'::jsonb
  )
  INTO v_taken
  FROM public.team_roster tr
  JOIN public.teams t ON t.id = tr.team_id
  WHERE t.category_id = p_event_id
    AND t.withdrawn = false
    AND tr.is_active = true;

  SELECT
    COUNT(*)::int,
    COALESCE(
      jsonb_agg(
        jsonb_build_object('id', t.id, 'name', t.name)
        ORDER BY t.created_at ASC
      ),
      '[]'::jsonb
    )
  INTO v_team_count, v_teams
  FROM public.teams t
  WHERE t.category_id = p_event_id
    AND t.withdrawn = false;

  RETURN jsonb_build_object(
    'event_id', v_cat.id,
    'club_id', v_cat.club_id,
    'team_size', v_cat.team_size,
    'team_battle_config', v_cat.team_battle_config,
    'players', v_players,
    'taken_players', v_taken,
    'existing_teams', v_teams,
    'team_count', v_team_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_team_battle_public_directory(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_team_battle_public_directory(UUID) TO anon, authenticated;

-- RPC 1: register_team_battle_squad
CREATE OR REPLACE FUNCTION public.register_team_battle_squad(
  p_event_id           UUID,
  p_team_name          TEXT,
  p_dress_code_note    TEXT DEFAULT NULL,
  p_captain_player_id  UUID DEFAULT NULL,
  p_members            JSONB DEFAULT '[]'::jsonb,
  p_payment_proof_path TEXT DEFAULT NULL,
  p_captain_phone      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_cfg JSONB;
  v_roster_size INTEGER;
  v_req_male INTEGER;
  v_req_female INTEGER;
  v_max_teams INTEGER;
  v_fee_per_team INTEGER;
  v_active_team_count INTEGER;
  v_clean_team_name TEXT := BTRIM(COALESCE(p_team_name, ''));
  v_norm_team_name TEXT;
  v_clean_dress_note TEXT := NULLIF(BTRIM(COALESCE(p_dress_code_note, '')), '');
  v_clean_phone TEXT := NULLIF(BTRIM(COALESCE(p_captain_phone, '')), '');
  v_is_btc BOOLEAN := false;
  v_reg_status public.registration_status;
  v_member JSONB;
  v_idx INTEGER := 0;
  v_m_name TEXT;
  v_m_gender TEXT;
  v_m_player_id UUID;
  v_m_profile_id UUID;
  v_m_role TEXT;
  v_male_count INTEGER := 0;
  v_female_count INTEGER := 0;
  v_seen_player_ids UUID[] := '{}'::uuid[];
  v_seen_profile_ids UUID[] := '{}'::uuid[];
  v_seen_norm_names TEXT[] := '{}'::text[];
  v_resolved_members JSONB := '[]'::jsonb;
  v_captain_resolved_pid UUID := NULL;
  v_captain_resolved_uid UUID := NULL;
  v_captain_name TEXT := NULL;
  v_captain_gender public.gender_type := NULL;
  v_team_id UUID;
  v_roster_id UUID;
  v_reg_id UUID;
  v_token TEXT;
  v_link_id UUID;
  v_claim_links JSONB := '[]'::jsonb;
  v_link_creator UUID;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'EVENT_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_event_id::text));

  SELECT
    c.id,
    c.tournament_id,
    c.team_size,
    c.team_battle_config,
    t.club_id,
    t.status AS tournament_status,
    t.created_by AS tournament_creator,
    t.payment_fee_amount
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'NOT_TEAM_BATTLE_EVENT';
  END IF;

  v_is_btc := v_uid IS NOT NULL AND (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_tournament_organizer(v_cat.tournament_id, ARRAY['director'::text, 'coordinator'::text])
    OR public.is_platform_admin()
  );

  IF v_cat.tournament_status <> 'registration' AND NOT v_is_btc THEN
    RAISE EXCEPTION 'TOURNAMENT_REGISTRATION_CLOSED';
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_roster_size := GREATEST(2, COALESCE((v_cfg ->> 'roster_size')::int, v_cat.team_size, 4));
  v_req_male := COALESCE((v_cfg ->> 'required_male')::int, 2);
  v_req_female := COALESCE((v_cfg ->> 'required_female')::int, 2);
  v_max_teams := GREATEST(2, COALESCE((v_cfg ->> 'max_teams')::int, 12));
  v_fee_per_team := COALESCE(
    (v_cfg ->> 'fee_per_team')::int,
    v_cat.payment_fee_amount,
    COALESCE((v_cfg ->> 'fee_per_player')::int, 200000) * v_roster_size
  );

  IF char_length(v_clean_team_name) < 2 THEN
    RAISE EXCEPTION 'TEAM_NAME_REQUIRED';
  END IF;
  v_norm_team_name := LOWER(REGEXP_REPLACE(v_clean_team_name, '\s+', ' ', 'g'));

  SELECT COUNT(*)::int
  INTO v_active_team_count
  FROM public.teams t
  WHERE t.category_id = p_event_id
    AND t.withdrawn = false;

  IF v_active_team_count >= v_max_teams THEN
    RAISE EXCEPTION 'MAX_TEAMS_REACHED:%', v_max_teams;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teams t
    WHERE t.category_id = p_event_id
      AND t.withdrawn = false
      AND LOWER(REGEXP_REPLACE(BTRIM(t.name), '\s+', ' ', 'g')) = v_norm_team_name
  ) THEN
    RAISE EXCEPTION 'TEAM_NAME_TAKEN:%', v_clean_team_name;
  END IF;

  IF jsonb_typeof(p_members) <> 'array' OR jsonb_array_length(p_members) <> v_roster_size THEN
    RAISE EXCEPTION 'INVALID_ROSTER_SIZE:%', v_roster_size;
  END IF;

  -- Pass 1: Validate all 4 members (gender counts, intra-squad duplicates, cross-team locks)
  FOR v_member IN SELECT * FROM jsonb_array_elements(p_members)
  LOOP
    v_idx := v_idx + 1;
    v_m_player_id := NULLIF(BTRIM(COALESCE(v_member ->> 'player_id', '')), '')::uuid;
    v_m_profile_id := NULLIF(BTRIM(COALESCE(v_member ->> 'profile_id', '')), '')::uuid;
    v_m_name := BTRIM(COALESCE(v_member ->> 'name', v_member ->> 'display_name', ''));
    v_m_gender := LOWER(BTRIM(COALESCE(v_member ->> 'gender', '')));
    v_m_role := LOWER(BTRIM(COALESCE(v_member ->> 'role', '')));

    IF v_m_player_id IS NOT NULL THEN
      SELECT
        p.id,
        p.profile_id,
        COALESCE(NULLIF(v_m_name, ''), p.name),
        COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
      INTO v_m_player_id, v_m_profile_id, v_m_name, v_m_gender
      FROM public.players p
      WHERE p.id = v_m_player_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'PLAYER_NOT_FOUND';
      END IF;
    ELSIF v_m_profile_id IS NOT NULL THEN
      IF v_cat.club_id IS NOT NULL THEN
        SELECT p.id, COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
        INTO v_m_player_id, v_m_gender
        FROM public.players p
        WHERE p.club_id = v_cat.club_id
          AND p.profile_id = v_m_profile_id
        ORDER BY p.created_at ASC
        LIMIT 1;
      END IF;
    ELSIF v_idx = 1
      AND v_uid IS NOT NULL
      AND NOT v_is_btc
      AND EXISTS (
        SELECT 1
        FROM public.profiles pr
        WHERE pr.id = v_uid
          AND public.normalize_vn_name_match(
            COALESCE(NULLIF(pr.display_name, ''), NULLIF(pr.full_name, ''), pr.name, '')
          ) = public.normalize_vn_name_match(v_m_name)
      )
    THEN
      v_m_profile_id := v_uid;
      IF v_cat.club_id IS NOT NULL THEN
        SELECT p.id, COALESCE(NULLIF(v_m_gender, ''), p.gender::text)
        INTO v_m_player_id, v_m_gender
        FROM public.players p
        WHERE p.club_id = v_cat.club_id
          AND p.profile_id = v_uid
        ORDER BY p.created_at ASC
        LIMIT 1;
      END IF;
    END IF;

    IF char_length(COALESCE(v_m_name, '')) < 2 THEN
      RAISE EXCEPTION 'MEMBER_NAME_REQUIRED:%', v_idx;
    END IF;

    IF v_m_gender NOT IN ('male', 'female') THEN
      RAISE EXCEPTION 'INVALID_MEMBER_GENDER:%', v_m_name;
    END IF;

    IF v_m_gender = 'male' THEN
      v_male_count := v_male_count + 1;
    ELSE
      v_female_count := v_female_count + 1;
    END IF;

    -- Backfill gender on existing player row if missing
    IF v_m_player_id IS NOT NULL THEN
      UPDATE public.players
      SET gender = v_m_gender::public.gender_type, updated_at = now()
      WHERE id = v_m_player_id AND gender IS NULL;
    END IF;
    IF v_idx = 1 AND v_uid IS NOT NULL THEN
      UPDATE public.profiles
      SET gender = v_m_gender::public.gender_type
      WHERE id = v_uid AND gender IS NULL;
    END IF;

    -- Intra-squad duplicate checks
    IF v_m_player_id IS NOT NULL THEN
      IF v_m_player_id = ANY(v_seen_player_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_player_ids := array_append(v_seen_player_ids, v_m_player_id);
    END IF;

    IF v_m_profile_id IS NOT NULL THEN
      IF v_m_profile_id = ANY(v_seen_profile_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_profile_ids := array_append(v_seen_profile_ids, v_m_profile_id);
    END IF;

    IF v_m_player_id IS NULL AND v_m_profile_id IS NULL THEN
      IF public.normalize_vn_name_match(v_m_name) = ANY(v_seen_norm_names) THEN
        RAISE EXCEPTION 'DUPLICATE_PLAYER_IN_SQUAD:%', v_m_name;
      END IF;
      v_seen_norm_names := array_append(v_seen_norm_names, public.normalize_vn_name_match(v_m_name));
    END IF;

    -- Cross-team duplicate checks in the same event
    IF v_m_player_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.team_roster tr
      JOIN public.teams t ON t.id = tr.team_id
      WHERE t.category_id = p_event_id
        AND t.withdrawn = false
        AND tr.is_active = true
        AND tr.player_id = v_m_player_id
    ) THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT:%', v_m_name;
    END IF;

    IF v_m_profile_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.team_roster tr
      JOIN public.teams t ON t.id = tr.team_id
      WHERE t.category_id = p_event_id
        AND t.withdrawn = false
        AND tr.is_active = true
        AND tr.profile_id = v_m_profile_id
    ) THEN
      RAISE EXCEPTION 'PLAYER_ALREADY_IN_EVENT:%', v_m_name;
    END IF;

    IF (p_captain_player_id IS NOT NULL AND v_m_player_id = p_captain_player_id)
       OR v_m_role = 'captain'
       OR (v_idx = 1 AND v_captain_name IS NULL) THEN
      v_m_role := 'captain';
    ELSE
      v_m_role := 'member';
    END IF;

    v_resolved_members := v_resolved_members || jsonb_build_array(
      jsonb_build_object(
        'slot', v_idx,
        'player_id', v_m_player_id,
        'profile_id', v_m_profile_id,
        'name', v_m_name,
        'gender', v_m_gender,
        'role', v_m_role
      )
    );
  END LOOP;

  IF v_male_count <> v_req_male OR v_female_count <> v_req_female THEN
    RAISE EXCEPTION 'INVALID_GENDER_COMPOSITION:%M_%F_EXPECTED_%M_%F',
      v_male_count, v_female_count, v_req_male, v_req_female;
  END IF;

  -- Pass 2: Create Ghost Players where needed, create Team + 4 team_roster rows + claim tokens
  INSERT INTO public.teams (
    tournament_id,
    category_id,
    name,
    dress_code_note,
    is_fixed_pair
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    v_clean_team_name,
    v_clean_dress_note,
    true
  )
  RETURNING id INTO v_team_id;

  v_link_creator := COALESCE(v_uid, v_cat.tournament_creator);

  FOR v_member IN SELECT * FROM jsonb_array_elements(v_resolved_members)
  LOOP
    v_idx := (v_member ->> 'slot')::int;
    v_m_player_id := NULLIF(v_member ->> 'player_id', '')::uuid;
    v_m_profile_id := NULLIF(v_member ->> 'profile_id', '')::uuid;
    v_m_name := v_member ->> 'name';
    v_m_gender := v_member ->> 'gender';
    v_m_role := CASE
      WHEN v_captain_name IS NULL AND ((v_member ->> 'role') = 'captain' OR v_idx = 1)
        THEN 'captain'
      ELSE 'member'
    END;

    IF v_m_player_id IS NULL THEN
      INSERT INTO public.players (
        club_id,
        profile_id,
        name,
        gender
      )
      VALUES (
        v_cat.club_id,
        v_m_profile_id,
        v_m_name,
        v_m_gender::public.gender_type
      )
      RETURNING id INTO v_m_player_id;
    END IF;

    IF v_m_role = 'captain' THEN
      v_captain_resolved_pid := v_m_player_id;
      v_captain_resolved_uid := v_m_profile_id;
      v_captain_name := v_m_name;
      v_captain_gender := v_m_gender::public.gender_type;
    END IF;

    INSERT INTO public.team_roster (
      team_id,
      player_id,
      profile_id,
      player_name,
      gender,
      role,
      is_active
    )
    VALUES (
      v_team_id,
      v_m_player_id,
      v_m_profile_id,
      v_m_name,
      v_m_gender::public.gender_type,
      v_m_role,
      true
    )
    RETURNING id INTO v_roster_id;

    IF v_m_profile_id IS NOT NULL THEN
      INSERT INTO public.team_players (team_id, player_id)
      VALUES (v_team_id, v_m_profile_id)
      ON CONFLICT DO NOTHING;
    ELSE
      -- Auto-generate claim token for teammates without a linked user account
      v_token := encode(gen_random_bytes(18), 'hex');
      INSERT INTO public.tournament_player_claim_links (
        tournament_id,
        category_id,
        team_id,
        roster_id,
        player_id,
        player_name,
        token,
        created_by,
        expires_at
      )
      VALUES (
        v_cat.tournament_id,
        p_event_id,
        v_team_id,
        v_roster_id,
        v_m_player_id,
        v_m_name,
        v_token,
        v_link_creator,
        now() + interval '14 days'
      )
      RETURNING id INTO v_link_id;

      v_claim_links := v_claim_links || jsonb_build_array(
        jsonb_build_object(
          'link_id', v_link_id,
          'roster_id', v_roster_id,
          'player_id', v_m_player_id,
          'player_name', v_m_name,
          'gender', v_m_gender,
          'role', v_m_role,
          'token', v_token
        )
      );
    END IF;
  END LOOP;

  UPDATE public.teams
  SET captain_player_id = v_captain_resolved_pid
  WHERE id = v_team_id;

  v_reg_status := CASE WHEN v_is_btc THEN 'approved'::public.registration_status ELSE 'pending'::public.registration_status END;

  INSERT INTO public.registrations (
    tournament_id,
    category_id,
    user_id,
    player_id,
    player_name,
    phone,
    gender,
    pair_mode,
    fee_payment_scope,
    team_id,
    bill_image_url,
    notes,
    squad_payload,
    status
  )
  VALUES (
    v_cat.tournament_id,
    p_event_id,
    COALESCE(v_captain_resolved_uid, v_uid),
    v_captain_resolved_pid,
    COALESCE(v_captain_name, v_clean_team_name),
    v_clean_phone,
    v_captain_gender,
    'pair',
    'team_combined',
    v_team_id,
    NULLIF(BTRIM(COALESCE(p_payment_proof_path, '')), ''),
    v_clean_dress_note,
    jsonb_build_object(
      'team_name', v_clean_team_name,
      'dress_code_note', v_clean_dress_note,
      'fee_amount', v_fee_per_team,
      'roster_size', v_roster_size,
      'members', v_resolved_members
    ),
    v_reg_status
  )
  RETURNING id INTO v_reg_id;

  INSERT INTO public.audit_logs (
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'register_team_battle_squad',
    'team',
    v_team_id,
    jsonb_build_object(
      'registration_id', v_reg_id,
      'event_id', p_event_id,
      'team_name', v_clean_team_name,
      'dress_code_note', v_clean_dress_note,
      'fee_amount', v_fee_per_team,
      'claim_links_count', jsonb_array_length(v_claim_links)
    )
  );

  RETURN jsonb_build_object(
    'registration_id', v_reg_id,
    'team_id', v_team_id,
    'team_name', v_clean_team_name,
    'status', v_reg_status::text,
    'fee_amount', v_fee_per_team,
    'claim_links', v_claim_links
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_team_battle_squad(UUID, TEXT, TEXT, UUID, JSONB, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_team_battle_squad(UUID, TEXT, TEXT, UUID, JSONB, TEXT, TEXT) TO anon, authenticated;

-- Internal helper: spawn sub-matches without external auth check so system progression can call it safely
CREATE OR REPLACE FUNCTION public._spawn_team_battle_sub_matches_internal(
  p_parent_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent RECORD;
  v_cat RECORD;
  v_cfg JSONB;
  v_is_group BOOLEAN;
  v_slots JSONB;
  v_slot JSONB;
  v_slot_order SMALLINT;
  v_sub_code TEXT;
  v_sub_label TEXT;
  v_cat_type TEXT;
  v_team_a_males UUID[] := '{}'::uuid[];
  v_team_a_females UUID[] := '{}'::uuid[];
  v_team_b_males UUID[] := '{}'::uuid[];
  v_team_b_females UUID[] := '{}'::uuid[];
  v_a_ids UUID[];
  v_b_ids UUID[];
  v_spawned INTEGER := 0;
BEGIN
  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = p_parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_parent.category_id;

  IF NOT FOUND OR NOT COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('spawned', 0, 'reason', 'NOT_TEAM_BATTLE');
  END IF;

  IF COALESCE((v_parent.bracket_meta ->> 'is_bye')::boolean, false) = true THEN
    RETURN jsonb_build_object('spawned', 0, 'reason', 'BYE_MATCH');
  END IF;

  -- Group Tiebreak Playoff match: single Final Battle slot
  IF COALESCE((v_parent.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = true THEN
    INSERT INTO public.team_sub_matches (
      parent_match_id, event_id, tournament_id, club_id,
      slot_order, sub_code, sub_label, category_type, is_tiebreaker,
      court_id, status
    )
    VALUES (
      v_parent.id, v_cat.id, v_parent.tournament_id, v_cat.club_id,
      1, 'FINAL_BATTLE', '💥 FINAL BATTLE PHÂN HẠNG BẢNG (Chạm 11)', 'dreambreaker', true,
      v_parent.court_id, 'scheduled'
    )
    ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

    RETURN jsonb_build_object('spawned', 1, 'stage_type', 'group_tiebreaker');
  END IF;

  v_cfg := COALESCE(v_cat.team_battle_config, '{}'::jsonb);
  v_is_group := (v_parent.group_id IS NOT NULL);

  IF v_is_group THEN
    v_slots := COALESCE(
      v_cfg -> 'group_sub_matches',
      '[
        {"slot": 1, "code": "MD", "label": "Đôi nam", "category": "mens_doubles", "points": 1},
        {"slot": 2, "code": "WD", "label": "Đôi nữ", "category": "womens_doubles", "points": 1},
        {"slot": 3, "code": "XD", "label": "Đôi nam nữ", "category": "mixed_doubles", "points": 1}
      ]'::jsonb
    );
  ELSE
    v_slots := COALESCE(
      v_cfg -> 'knockout_sub_matches',
      '[
        {"slot": 1, "code": "MD", "label": "Đôi nam", "category": "mens_doubles", "points": 1},
        {"slot": 2, "code": "WD", "label": "Đôi nữ", "category": "womens_doubles", "points": 1},
        {"slot": 3, "code": "XD1", "label": "Đôi nam nữ 1", "category": "mixed_doubles", "points": 1},
        {"slot": 4, "code": "XD2", "label": "Đôi nam nữ 2", "category": "mixed_doubles", "points": 1}
      ]'::jsonb
    );
  END IF;

  IF v_parent.team1_id IS NOT NULL THEN
    SELECT
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'male' AND tr.player_id IS NOT NULL), '{}'::uuid[]),
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'female' AND tr.player_id IS NOT NULL), '{}'::uuid[])
    INTO v_team_a_males, v_team_a_females
    FROM public.team_roster tr
    WHERE tr.team_id = v_parent.team1_id
      AND tr.is_active = true;
  END IF;

  IF v_parent.team2_id IS NOT NULL THEN
    SELECT
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'male' AND tr.player_id IS NOT NULL), '{}'::uuid[]),
      COALESCE(array_agg(tr.player_id ORDER BY tr.created_at ASC) FILTER (WHERE tr.gender = 'female' AND tr.player_id IS NOT NULL), '{}'::uuid[])
    INTO v_team_b_males, v_team_b_females
    FROM public.team_roster tr
    WHERE tr.team_id = v_parent.team2_id
      AND tr.is_active = true;
  END IF;

  FOR v_slot IN SELECT * FROM jsonb_array_elements(v_slots)
  LOOP
    v_slot_order := COALESCE((v_slot ->> 'slot')::smallint, (v_spawned + 1)::smallint);
    v_sub_code := COALESCE(v_slot ->> 'code', 'SUB' || v_slot_order::text);
    v_sub_label := COALESCE(v_slot ->> 'label', v_sub_code);
    v_cat_type := COALESCE(v_slot ->> 'category', 'mixed_doubles');

    IF v_cat_type = 'mens_doubles' THEN
      v_a_ids := v_team_a_males[1:2];
      v_b_ids := v_team_b_males[1:2];
    ELSIF v_cat_type = 'womens_doubles' THEN
      v_a_ids := v_team_a_females[1:2];
      v_b_ids := v_team_b_females[1:2];
    ELSE
      v_a_ids := '{}'::uuid[];
      v_b_ids := '{}'::uuid[];
    END IF;

    INSERT INTO public.team_sub_matches (
      parent_match_id,
      event_id,
      tournament_id,
      club_id,
      slot_order,
      sub_code,
      sub_label,
      category_type,
      is_tiebreaker,
      team_a_player_ids,
      team_b_player_ids
    )
    VALUES (
      v_parent.id,
      v_cat.id,
      v_parent.tournament_id,
      v_cat.club_id,
      v_slot_order,
      v_sub_code,
      v_sub_label,
      v_cat_type,
      false,
      COALESCE(v_a_ids, '{}'::uuid[]),
      COALESCE(v_b_ids, '{}'::uuid[])
    )
    ON CONFLICT (parent_match_id, slot_order)
    DO UPDATE SET
      team_a_player_ids = CASE
        WHEN COALESCE(array_length(team_sub_matches.team_a_player_ids, 1), 0) = 0
             AND COALESCE(array_length(EXCLUDED.team_a_player_ids, 1), 0) > 0
          THEN EXCLUDED.team_a_player_ids
        ELSE team_sub_matches.team_a_player_ids
      END,
      team_b_player_ids = CASE
        WHEN COALESCE(array_length(team_sub_matches.team_b_player_ids, 1), 0) = 0
             AND COALESCE(array_length(EXCLUDED.team_b_player_ids, 1), 0) > 0
          THEN EXCLUDED.team_b_player_ids
        ELSE team_sub_matches.team_b_player_ids
      END;

    v_spawned := v_spawned + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'parent_match_id', v_parent.id,
    'stage_type', CASE WHEN v_is_group THEN 'group' ELSE 'knockout' END,
    'spawned', v_spawned
  );
END;
$$;

REVOKE ALL ON FUNCTION public._spawn_team_battle_sub_matches_internal(UUID) FROM PUBLIC, anon, authenticated;

-- RPC 2: spawn_team_battle_sub_matches
CREATE OR REPLACE FUNCTION public.spawn_team_battle_sub_matches(
  p_parent_match_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_tour_id UUID;
  v_club_id UUID;
BEGIN
  SELECT m.tournament_id, t.club_id
  INTO v_tour_id, v_club_id
  FROM public.matches m
  JOIN public.tournaments t ON t.id = m.tournament_id
  WHERE m.id = p_parent_match_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    public.is_tournament_scorer_or_manager(v_tour_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  RETURN public._spawn_team_battle_sub_matches_internal(p_parent_match_id);
END;
$$;

REVOKE ALL ON FUNCTION public.spawn_team_battle_sub_matches(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spawn_team_battle_sub_matches(UUID) TO authenticated;

-- Helper RPC: Auto-assign Courts 1..N (default Courts 1-6, leaving 7-8 reserve) across each turn
CREATE OR REPLACE FUNCTION public.assign_team_battle_courts_by_turn(
  p_event_id            UUID,
  p_primary_court_count INTEGER DEFAULT 6
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_court_ids UUID[];
  v_court_len INTEGER;
  v_turn RECORD;
  v_sub RECORD;
  v_idx INTEGER;
  v_assigned INTEGER := 0;
BEGIN
  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(array_agg(ct.id ORDER BY ct.display_order ASC, ct.name ASC), '{}'::uuid[])
  INTO v_court_ids
  FROM (
    SELECT id, display_order, name
    FROM public.courts
    WHERE tournament_id = v_cat.tournament_id
    ORDER BY display_order ASC, name ASC
    LIMIT GREATEST(1, COALESCE(p_primary_court_count, 6))
  ) ct;

  v_court_len := COALESCE(array_length(v_court_ids, 1), 0);
  IF v_court_len = 0 THEN
    RAISE EXCEPTION 'NO_COURTS_CONFIGURED';
  END IF;

  -- Ensure all parent matches in this event have spawned sub-matches first
  FOR v_turn IN
    SELECT id FROM public.matches WHERE category_id = p_event_id
  LOOP
    PERFORM public._spawn_team_battle_sub_matches_internal(v_turn.id);
  END LOOP;

  -- Assign courts turn-by-turn across group sub-matches (e.g. Turn 1: 6 sub-matches -> Courts 1..6)
  FOR v_turn IN
    SELECT DISTINCT m.round
    FROM public.matches m
    WHERE m.category_id = p_event_id
      AND m.group_id IS NOT NULL
    ORDER BY m.round ASC
  LOOP
    v_idx := 0;
    FOR v_sub IN
      SELECT sm.id
      FROM public.team_sub_matches sm
      JOIN public.matches m ON m.id = sm.parent_match_id
      WHERE m.category_id = p_event_id
        AND m.group_id IS NOT NULL
        AND m.round = v_turn.round
        AND sm.status NOT IN ('confirmed', 'walkover', 'cancelled')
      ORDER BY m.match_index ASC, sm.slot_order ASC
    LOOP
      v_idx := v_idx + 1;
      UPDATE public.team_sub_matches
      SET court_id = v_court_ids[((v_idx - 1) % v_court_len) + 1]
      WHERE id = v_sub.id;
      v_assigned := v_assigned + 1;
    END LOOP;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'assign_team_battle_courts_by_turn',
    'category',
    p_event_id,
    jsonb_build_object('primary_court_count', v_court_len, 'assigned_sub_matches', v_assigned)
  );

  RETURN jsonb_build_object(
    'assigned_sub_matches', v_assigned,
    'primary_courts_used', v_court_len
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_team_battle_courts_by_turn(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_team_battle_courts_by_turn(UUID, INTEGER) TO authenticated;

-- Lineup & Court Picker RPC (BTC/Scorer or Team Captain)
CREATE OR REPLACE FUNCTION public.set_team_sub_match_lineup(
  p_sub_match_id UUID,
  p_side         TEXT DEFAULT NULL,
  p_player_ids   UUID[] DEFAULT NULL,
  p_court_id     UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_sub RECORD;
  v_parent RECORD;
  v_club_id UUID;
  v_is_staff BOOLEAN := false;
  v_is_captain BOOLEAN := false;
  v_team_id UUID;
  v_male_cnt INTEGER := 0;
  v_female_cnt INTEGER := 0;
  v_roster_cnt INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent FROM public.matches WHERE id = v_sub.parent_match_id;
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_sub.tournament_id;

  v_is_staff := (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  );

  IF p_side IS NOT NULL AND p_player_ids IS NOT NULL THEN
    IF p_side NOT IN ('a', 'b') THEN
      RAISE EXCEPTION 'INVALID_SIDE';
    END IF;

    v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
    IF v_team_id IS NULL THEN
      RAISE EXCEPTION 'TEAM_NOT_ASSIGNED';
    END IF;

    IF NOT v_is_staff THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.team_roster tr
        WHERE tr.team_id = v_team_id
          AND tr.is_active = true
          AND tr.role = 'captain'
          AND tr.profile_id = v_uid
      ) INTO v_is_captain;

      IF NOT v_is_captain THEN
        RAISE EXCEPTION 'FORBIDDEN';
      END IF;
    END IF;

    IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
      RAISE EXCEPTION 'SUB_MATCH_ALREADY_FINALIZED';
    END IF;

    IF COALESCE(array_length(p_player_ids, 1), 0) <> 2 OR p_player_ids[1] = p_player_ids[2] THEN
      RAISE EXCEPTION 'DOUBLES_PAIR_REQUIRED';
    END IF;

    SELECT
      COUNT(*)::int,
      COUNT(*) FILTER (WHERE tr.gender = 'male')::int,
      COUNT(*) FILTER (WHERE tr.gender = 'female')::int
    INTO v_roster_cnt, v_male_cnt, v_female_cnt
    FROM public.team_roster tr
    WHERE tr.team_id = v_team_id
      AND tr.is_active = true
      AND tr.player_id = ANY(p_player_ids);

    IF v_roster_cnt <> 2 THEN
      RAISE EXCEPTION 'PLAYER_NOT_IN_TEAM_ROSTER';
    END IF;

    IF v_sub.category_type = 'mens_doubles' AND v_male_cnt <> 2 THEN
      RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
    ELSIF v_sub.category_type = 'womens_doubles' AND v_female_cnt <> 2 THEN
      RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
    ELSIF v_sub.category_type = 'mixed_doubles' AND NOT (v_male_cnt = 1 AND v_female_cnt = 1) THEN
      RAISE EXCEPTION 'GENDER_MISMATCH_MIXED';
    END IF;

    IF p_side = 'a' THEN
      UPDATE public.team_sub_matches
      SET team_a_player_ids = p_player_ids
      WHERE id = p_sub_match_id;
    ELSE
      UPDATE public.team_sub_matches
      SET team_b_player_ids = p_player_ids
      WHERE id = p_sub_match_id;
    END IF;
  END IF;

  IF p_court_id IS NOT NULL THEN
    IF NOT v_is_staff THEN
      RAISE EXCEPTION 'FORBIDDEN_COURT_ASSIGNMENT';
    END IF;
    UPDATE public.team_sub_matches
    SET court_id = p_court_id
    WHERE id = p_sub_match_id;
  END IF;

  RETURN jsonb_build_object('updated', true, 'sub_match_id', p_sub_match_id);
END;
$$;

REVOKE ALL ON FUNCTION public.set_team_sub_match_lineup(UUID, TEXT, UUID[], UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_team_sub_match_lineup(UUID, TEXT, UUID[], UUID) TO authenticated;

-- Court Call RPC (starts 05:00 late forfeit countdown + triggers Web Push)
CREATE OR REPLACE FUNCTION public.call_team_sub_match_to_court(
  p_sub_match_id  UUID,
  p_court_id      UUID DEFAULT NULL,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin   TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_club_id UUID;
  v_cfg JSONB;
  v_authorized BOOLEAN := false;
  v_now TIMESTAMPTZ := now();
  v_forfeit_mins INTEGER := 5;
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT t.club_id, COALESCE(c.team_battle_config, '{}'::jsonb)
  INTO v_club_id, v_cfg
  FROM public.tournaments t
  JOIN public.categories c ON c.id = v_sub.event_id
  WHERE t.id = v_sub.tournament_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.referee_tokens rt
      WHERE rt.tournament_id = v_sub.tournament_id
        AND rt.token = p_referee_token
        AND rt.pin = p_referee_pin
        AND rt.is_active = true
        AND (rt.expires_at IS NULL OR rt.expires_at > now())
    ) INTO v_authorized;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
    RAISE EXCEPTION 'SUB_MATCH_ALREADY_FINALIZED';
  END IF;

  v_forfeit_mins := GREATEST(1, COALESCE((v_cfg ->> 'late_forfeit_minutes')::int, 5));

  UPDATE public.team_sub_matches
  SET status = 'calling',
      calling_started_at = v_now,
      court_id = COALESCE(p_court_id, court_id)
  WHERE id = p_sub_match_id;

  UPDATE public.matches
  SET status = CASE
    WHEN status IN ('pending', 'scheduled') THEN 'in_progress'::public.match_status
    ELSE status
  END,
  started_at = COALESCE(started_at, v_now)
  WHERE id = v_sub.parent_match_id;

  RETURN jsonb_build_object(
    'sub_match_id', p_sub_match_id,
    'status', 'calling',
    'calling_started_at', v_now,
    'late_forfeit_minutes', v_forfeit_mins
  );
END;
$$;

REVOKE ALL ON FUNCTION public.call_team_sub_match_to_court(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.call_team_sub_match_to_court(UUID, UUID, TEXT, TEXT) TO anon, authenticated;

-- Live Rally Score Sync RPC for LandscapeRefereeCourt (844x390)
CREATE OR REPLACE FUNCTION public.sync_team_sub_match_live_score(
  p_sub_match_id     UUID,
  p_score_a          INTEGER,
  p_score_b          INTEGER,
  p_live_state       JSONB,
  p_expected_version INTEGER,
  p_referee_token    TEXT DEFAULT NULL,
  p_referee_pin      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_club_id UUID;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_new_version INTEGER;
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT club_id INTO v_club_id
  FROM public.tournaments
  WHERE id = v_sub.tournament_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      IF v_ref.court_id IS NOT NULL AND v_sub.court_id IS NOT NULL AND v_sub.court_id IS DISTINCT FROM v_ref.court_id THEN
        RAISE EXCEPTION 'FORBIDDEN_WRONG_COURT';
      END IF;
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
    RAISE EXCEPTION 'SUB_MATCH_ALREADY_CONFIRMED';
  END IF;

  IF COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET score_a = GREATEST(0, COALESCE(p_score_a, 0)),
      score_b = GREATEST(0, COALESCE(p_score_b, 0)),
      live_state = p_live_state,
      status = 'in_progress',
      version = v_new_version
  WHERE id = p_sub_match_id;

  UPDATE public.matches
  SET status = CASE
        WHEN status IN ('pending', 'scheduled', 'calling') THEN 'in_progress'::public.match_status
        ELSE status
      END,
      started_at = COALESCE(started_at, now())
  WHERE id = v_sub.parent_match_id;

  RETURN jsonb_build_object(
    'sub_match_id', p_sub_match_id,
    'version', v_new_version,
    'status', 'in_progress'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_team_sub_match_live_score(UUID, INTEGER, INTEGER, JSONB, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_team_sub_match_live_score(UUID, INTEGER, INTEGER, JSONB, INTEGER, TEXT, TEXT) TO anon, authenticated;

-- RPC 3: submit_team_sub_match_score (Atomic Sub-Match Confirmation + Parent Aggregation + KO 2-2 Tiebreak + Final Battle Spawner)
CREATE OR REPLACE FUNCTION public.submit_team_sub_match_score(
  p_sub_match_id         UUID,
  p_score_a              INTEGER,
  p_score_b              INTEGER,
  p_expected_version     INTEGER,
  p_live_state           JSONB DEFAULT NULL,
  p_is_walkover          BOOLEAN DEFAULT false,
  p_reason               TEXT DEFAULT NULL,
  p_referee_token        TEXT DEFAULT NULL,
  p_referee_pin          TEXT DEFAULT NULL,
  p_walkover_winner_side TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_parent RECORD;
  v_cat RECORD;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_target_score INTEGER := 11;
  v_win_by_two BOOLEAN := false;
  v_cap_score INTEGER := NULL;
  v_hi INTEGER;
  v_lo INTEGER;
  v_winner_side TEXT;
  v_eff_score_a INTEGER;
  v_eff_score_b INTEGER;
  v_new_version INTEGER;
  v_clean_reason TEXT := NULLIF(BTRIM(COALESCE(p_reason, '')), '');
  v_was_finalized BOOLEAN := false;
  v_is_group BOOLEAN;
  v_is_group_tiebreaker BOOLEAN;
  v_reg_total INTEGER := 0;
  v_reg_done INTEGER := 0;
  v_team_score_a INTEGER := 0;
  v_team_score_b INTEGER := 0;
  v_total_diff_a INTEGER := 0;
  v_fb RECORD;
  v_has_fb BOOLEAN := false;
  v_parent_done BOOLEAN := false;
  v_parent_winner_id UUID := NULL;
  v_parent_loser_id UUID := NULL;
  v_resolution_method TEXT := 'in_progress';
  v_resolution_note TEXT := NULL;
  v_final_battle_spawned BOOLEAN := false;
  v_downstream RECORD;
BEGIN
  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent
  FROM public.matches
  WHERE id = v_sub.parent_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_MATCH_NOT_FOUND';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = v_sub.event_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      IF v_ref.court_id IS NOT NULL AND v_sub.court_id IS NOT NULL AND v_sub.court_id IS DISTINCT FROM v_ref.court_id THEN
        RAISE EXCEPTION 'FORBIDDEN_WRONG_COURT';
      END IF;
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF COALESCE(v_sub.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  v_was_finalized := v_sub.status IN ('confirmed', 'walkover');
  IF v_was_finalized AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  -- Resolve scoring rules (default Team Battle / Final Battle: 1 game to 11, NO win-by-2)
  IF v_sub.is_tiebreaker THEN
    v_target_score := COALESCE(
      (v_cat.team_battle_config #>> '{knockout_tiebreak_policy,final_battle_rules,target_score}')::int,
      11
    );
    v_win_by_two := COALESCE(
      (v_cat.team_battle_config #>> '{knockout_tiebreak_policy,final_battle_rules,win_by_two}')::boolean,
      false
    );
  ELSE
    v_target_score := COALESCE(
      (v_cat.scoring_rules ->> 'pointsToWin')::int,
      (v_cat.scoring_rules ->> 'target_score')::int,
      11
    );
    v_win_by_two := COALESCE(
      (v_cat.scoring_rules ->> 'mustWinByTwo')::boolean,
      (v_cat.scoring_rules ->> 'win_by_two')::boolean,
      false
    );
    v_cap_score := NULLIF(
      COALESCE(v_cat.scoring_rules ->> 'maxPoints', v_cat.scoring_rules ->> 'cap_score', ''),
      ''
    )::int;
  END IF;

  IF COALESCE(p_is_walkover, false) THEN
    IF p_walkover_winner_side IN ('a', 'b') THEN
      v_winner_side := p_walkover_winner_side;
    ELSIF COALESCE(p_score_a, 0) > COALESCE(p_score_b, 0) THEN
      v_winner_side := 'a';
    ELSIF COALESCE(p_score_b, 0) > COALESCE(p_score_a, 0) THEN
      v_winner_side := 'b';
    ELSE
      RAISE EXCEPTION 'WALKOVER_WINNER_REQUIRED';
    END IF;
    v_eff_score_a := CASE WHEN v_winner_side = 'a' THEN GREATEST(COALESCE(p_score_a, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_a, 0), 0), v_target_score - 1) END;
    v_eff_score_b := CASE WHEN v_winner_side = 'b' THEN GREATEST(COALESCE(p_score_b, 0), v_target_score) ELSE LEAST(GREATEST(COALESCE(p_score_b, 0), 0), v_target_score - 1) END;
  ELSE
    v_eff_score_a := COALESCE(p_score_a, -1);
    v_eff_score_b := COALESCE(p_score_b, -1);

    IF v_eff_score_a < 0 OR v_eff_score_b < 0 OR v_eff_score_a = v_eff_score_b THEN
      RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm số không hợp lệ';
    END IF;

    v_hi := GREATEST(v_eff_score_a, v_eff_score_b);
    v_lo := LEAST(v_eff_score_a, v_eff_score_b);

    IF NOT v_win_by_two THEN
      -- Strict touch-target rule (e.g. 11-10 valid, 12-10 blocked!)
      IF v_hi <> v_target_score OR v_lo >= v_target_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Luật chạm % không cách 2 yêu cầu điểm thắng đúng bằng %', v_target_score, v_target_score;
      END IF;
    ELSE
      IF v_cap_score IS NOT NULL AND v_hi > v_cap_score THEN
        RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Vượt quá trần điểm %', v_cap_score;
      END IF;
      IF v_cap_score IS NOT NULL AND v_hi = v_cap_score THEN
        IF v_hi - v_lo < 1 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE';
        END IF;
      ELSE
        IF v_hi < v_target_score OR (v_hi - v_lo) < 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Cần chạm % và cách 2 điểm', v_target_score;
        END IF;
        IF v_hi > v_target_score AND (v_hi - v_lo) <> 2 THEN
          RAISE EXCEPTION 'INVALID_SUB_MATCH_SCORE:Điểm kéo dài chỉ được chênh đúng 2 điểm';
        END IF;
      END IF;
    END IF;

    v_winner_side := CASE WHEN v_eff_score_a > v_eff_score_b THEN 'a' ELSE 'b' END;
  END IF;

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET score_a = v_eff_score_a,
      score_b = v_eff_score_b,
      winner_side = v_winner_side,
      status = CASE WHEN COALESCE(p_is_walkover, false) THEN 'walkover' ELSE 'confirmed' END,
      live_state = COALESCE(p_live_state, live_state),
      version = v_new_version,
      confirmed_by = auth.uid(),
      confirmed_at = now()
  WHERE id = p_sub_match_id;

  IF v_was_finalized OR COALESCE(p_is_walkover, false) THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_cat.club_id,
      v_sub.tournament_id,
      auth.uid(),
      CASE WHEN COALESCE(p_is_walkover, false) THEN 'team_sub_match_walkover' ELSE 'team_sub_match_score_edited' END,
      'match',
      v_sub.parent_match_id,
      jsonb_build_object(
        'sub_match_id', p_sub_match_id,
        'sub_code', v_sub.sub_code,
        'prev_score_a', v_sub.score_a,
        'prev_score_b', v_sub.score_b,
        'new_score_a', v_eff_score_a,
        'new_score_b', v_eff_score_b,
        'reason', v_clean_reason
      )
    );
  END IF;

  -- Aggregate sub-matches onto parent Team Match
  v_is_group_tiebreaker := COALESCE((v_parent.bracket_meta ->> 'is_group_tiebreaker')::boolean, false);
  v_is_group := (v_parent.group_id IS NOT NULL) AND NOT v_is_group_tiebreaker;

  SELECT
    COUNT(*) FILTER (WHERE is_tiebreaker = false)::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover'))::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover') AND winner_side = 'a')::int,
    COUNT(*) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover') AND winner_side = 'b')::int,
    COALESCE(SUM(score_a - score_b) FILTER (WHERE is_tiebreaker = false AND status IN ('confirmed', 'walkover')), 0)::int
  INTO v_reg_total, v_reg_done, v_team_score_a, v_team_score_b, v_total_diff_a
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id;

  SELECT * INTO v_fb
  FROM public.team_sub_matches
  WHERE parent_match_id = v_parent.id
    AND is_tiebreaker = true
  ORDER BY slot_order DESC
  LIMIT 1;
  v_has_fb := FOUND;

  IF v_is_group_tiebreaker THEN
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      v_team_score_a := CASE WHEN v_fb.winner_side = 'a' THEN 1 ELSE 0 END;
      v_team_score_b := CASE WHEN v_fb.winner_side = 'b' THEN 1 ELSE 0 END;
      v_parent_done := true;
      v_parent_winner_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
      v_parent_loser_id := CASE WHEN v_fb.winner_side = 'a' THEN v_parent.team2_id ELSE v_parent.team1_id END;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle phân hạng bảng (%s–%s)', v_fb.score_a, v_fb.score_b);
    END IF;

  ELSIF v_is_group THEN
    -- Group Stage (3 sub-matches): all 3 sub-matches are played for group standings points
    IF v_reg_total > 0 AND v_reg_done = v_reg_total THEN
      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSIF v_team_score_b > v_team_score_a THEN
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format(
        'Vòng bảng: %s–%s (HS điểm %s)',
        v_team_score_a,
        v_team_score_b,
        CASE WHEN v_total_diff_a >= 0 THEN '+' || v_total_diff_a::text ELSE v_total_diff_a::text END
      );
    END IF;

  ELSE
    -- Knockout Stage (4 regular sub-matches + optional slot-5 Final Battle)
    IF v_has_fb AND v_fb.status IN ('confirmed', 'walkover') THEN
      IF v_fb.winner_side = 'a' THEN
        v_team_score_a := v_team_score_a + 1;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_team_score_b := v_team_score_b + 1;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_parent_done := true;
      v_resolution_method := 'final_battle';
      v_resolution_note := format('Thắng Final Battle (%s–%s)', v_fb.score_a, v_fb.score_b);

    ELSIF v_reg_total > 0 AND (
      v_team_score_a > (v_reg_total / 2)
      OR v_team_score_b > (v_reg_total / 2)
      OR (v_reg_done = v_reg_total AND v_team_score_a <> v_team_score_b)
    ) THEN
      -- Remove any unplayed tiebreaker if an edited score resolved the tie cleanly
      DELETE FROM public.team_sub_matches
      WHERE parent_match_id = v_parent.id
        AND is_tiebreaker = true
        AND status NOT IN ('confirmed', 'walkover');

      v_parent_done := true;
      IF v_team_score_a > v_team_score_b THEN
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
      ELSE
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
      END IF;
      v_resolution_method := 'sub_match_score';
      v_resolution_note := format('Thắng đồng đội %s–%s', v_team_score_a, v_team_score_b);

    ELSIF v_reg_total > 0 AND v_reg_done = v_reg_total AND v_team_score_a = v_team_score_b THEN
      -- Tied 2-2 after all 4 regular sub-matches!
      IF v_total_diff_a > 0 THEN
        DELETE FROM public.team_sub_matches
        WHERE parent_match_id = v_parent.id
          AND is_tiebreaker = true
          AND status NOT IN ('confirmed', 'walkover');

        v_parent_done := true;
        v_parent_winner_id := v_parent.team1_id;
        v_parent_loser_id := v_parent.team2_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format('Hòa %s–%s, thắng hiệu số điểm (+%s)', v_team_score_a, v_team_score_b, v_total_diff_a);
      ELSIF v_total_diff_a < 0 THEN
        DELETE FROM public.team_sub_matches
        WHERE parent_match_id = v_parent.id
          AND is_tiebreaker = true
          AND status NOT IN ('confirmed', 'walkover');

        v_parent_done := true;
        v_parent_winner_id := v_parent.team2_id;
        v_parent_loser_id := v_parent.team1_id;
        v_resolution_method := 'total_point_diff';
        v_resolution_note := format('Hòa %s–%s, thắng hiệu số điểm (+%s)', v_team_score_a, v_team_score_b, ABS(v_total_diff_a));
      ELSE
        -- Absolute 2-2 tie AND total_diff_a = 0 -> Spawn Slot 5 FINAL BATTLE!
        v_parent_done := false;
        v_resolution_method := 'final_battle_required';
        v_resolution_note := '💥 Hòa tuyệt đối 2–2 (HS 0) — Kích hoạt FINAL BATTLE chạm 11!';

        IF NOT v_has_fb THEN
          INSERT INTO public.team_sub_matches (
            parent_match_id,
            event_id,
            tournament_id,
            club_id,
            slot_order,
            sub_code,
            sub_label,
            category_type,
            is_tiebreaker,
            court_id,
            status
          )
          VALUES (
            v_parent.id,
            v_cat.id,
            v_parent.tournament_id,
            v_cat.club_id,
            (v_reg_total + 1)::smallint,
            'FINAL_BATTLE',
            '💥 FINAL BATTLE (Chạm 11)',
            'dreambreaker',
            true,
            v_sub.court_id,
            'scheduled'
          )
          ON CONFLICT (parent_match_id, slot_order) DO NOTHING;

          v_final_battle_spawned := true;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Sync live/final team score onto game_scores (game 1) for universal PickGo bracket/scoreboard compatibility
  DELETE FROM public.game_scores WHERE match_id = v_parent.id;
  INSERT INTO public.game_scores (match_id, game_number, team1_score, team2_score)
  VALUES (v_parent.id, 1, v_team_score_a, v_team_score_b);

  IF v_parent_done THEN
    UPDATE public.matches
    SET status = 'completed'::public.match_status,
        winner_id = v_parent_winner_id,
        loser_id = v_parent_loser_id,
        is_confirmed = true,
        confirmed_at = COALESCE(confirmed_at, now()),
        confirmed_by_user_id = COALESCE(auth.uid(), confirmed_by_user_id),
        completed_at = COALESCE(completed_at, now()),
        started_at = COALESCE(started_at, now()),
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_point_diff_a', v_total_diff_a,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;

    -- Knockout DAG progression (Winner -> Next Round, Semi-Final Loser -> 3rd-Place H3)
    IF v_parent.group_id IS NULL AND v_parent_winner_id IS NOT NULL THEN
      FOR v_downstream IN
        SELECT * FROM public.matches
        WHERE feeder_match1_id = v_parent.id OR feeder_match2_id = v_parent.id
        FOR UPDATE
      LOOP
        IF v_downstream.feeder_match1_id = v_parent.id THEN
          UPDATE public.matches
          SET team1_id = CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND (CASE WHEN v_downstream.feeder_match1_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                     AND team2_id IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        IF v_downstream.feeder_match2_id = v_parent.id THEN
          UPDATE public.matches
          SET team2_id = CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END,
              status = CASE
                WHEN status = 'pending'
                     AND team1_id IS NOT NULL
                     AND (CASE WHEN v_downstream.feeder_match2_slot = 'loser' THEN v_parent_loser_id ELSE v_parent_winner_id END) IS NOT NULL
                  THEN 'scheduled'::public.match_status
                ELSE status
              END
          WHERE id = v_downstream.id;
        END IF;

        PERFORM public._spawn_team_battle_sub_matches_internal(v_downstream.id);
      END LOOP;
    END IF;
  ELSE
    UPDATE public.matches
    SET status = 'in_progress'::public.match_status,
        winner_id = NULL,
        loser_id = NULL,
        is_confirmed = false,
        started_at = COALESCE(started_at, now()),
        resolution_note = v_resolution_note,
        bracket_meta = COALESCE(bracket_meta, '{}'::jsonb) || jsonb_build_object(
          'team_score_a', v_team_score_a,
          'team_score_b', v_team_score_b,
          'total_point_diff_a', v_total_diff_a,
          'resolution_method', v_resolution_method,
          'resolution_note', v_resolution_note
        ),
        version = COALESCE(version, 1) + 1
    WHERE id = v_parent.id;
  END IF;

  RETURN jsonb_build_object(
    'sub_match_id', p_sub_match_id,
    'parent_match_id', v_parent.id,
    'new_version', v_new_version,
    'sub_winner_side', v_winner_side,
    'team_score_a', v_team_score_a,
    'team_score_b', v_team_score_b,
    'total_point_diff_a', v_total_diff_a,
    'parent_completed', v_parent_done,
    'parent_winner_id', v_parent_winner_id,
    'resolution_method', v_resolution_method,
    'resolution_note', v_resolution_note,
    'final_battle_spawned', v_final_battle_spawned
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_team_sub_match_score(UUID, INTEGER, INTEGER, INTEGER, JSONB, BOOLEAN, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_team_sub_match_score(UUID, INTEGER, INTEGER, INTEGER, JSONB, BOOLEAN, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- RPC 4: log_sub_match_substitution (Time Out / Player Substitution within official 4-player squad)
CREATE OR REPLACE FUNCTION public.log_sub_match_substitution(
  p_sub_match_id  UUID,
  p_side          TEXT,
  p_player_out_id UUID,
  p_player_in_id  UUID,
  p_note          TEXT DEFAULT NULL,
  p_referee_token TEXT DEFAULT NULL,
  p_referee_pin   TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_parent RECORD;
  v_club_id UUID;
  v_ref RECORD;
  v_authorized BOOLEAN := false;
  v_confirmed_by_label TEXT := 'BTC';
  v_team_id UUID;
  v_current_ids UUID[];
  v_next_ids UUID[] := '{}'::uuid[];
  v_pid UUID;
  v_out_name TEXT;
  v_in_name TEXT;
  v_in_gender TEXT;
  v_out_gender TEXT;
  v_live JSONB;
  v_pos_key TEXT;
  v_log_entry JSONB;
  v_new_version INTEGER;
BEGIN
  IF p_side NOT IN ('a', 'b') THEN
    RAISE EXCEPTION 'INVALID_SIDE';
  END IF;
  IF p_player_out_id IS NULL OR p_player_in_id IS NULL OR p_player_out_id = p_player_in_id THEN
    RAISE EXCEPTION 'INVALID_SUBSTITUTION_PLAYERS';
  END IF;

  SELECT * INTO v_sub
  FROM public.team_sub_matches
  WHERE id = p_sub_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUB_MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_parent FROM public.matches WHERE id = v_sub.parent_match_id;
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_sub.tournament_id;

  IF auth.uid() IS NOT NULL AND (
    public.is_tournament_scorer_or_manager(v_sub.tournament_id)
    OR (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
    v_confirmed_by_label := COALESCE(auth.uid()::text, 'BTC');
  ELSIF p_referee_token IS NOT NULL AND p_referee_pin IS NOT NULL THEN
    SELECT * INTO v_ref
    FROM public.referee_tokens rt
    WHERE rt.tournament_id = v_sub.tournament_id
      AND rt.token = p_referee_token
      AND rt.pin = p_referee_pin
      AND COALESCE(rt.is_active, true) = true
      AND (rt.expires_at IS NULL OR rt.expires_at > now());

    IF FOUND THEN
      v_authorized := true;
      v_confirmed_by_label := COALESCE(v_ref.label, 'Trọng tài');
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_sub.status IN ('confirmed', 'walkover', 'cancelled') THEN
    RAISE EXCEPTION 'SUB_MATCH_ALREADY_FINALIZED';
  END IF;

  v_team_id := CASE WHEN p_side = 'a' THEN v_parent.team1_id ELSE v_parent.team2_id END;
  v_current_ids := CASE WHEN p_side = 'a' THEN v_sub.team_a_player_ids ELSE v_sub.team_b_player_ids END;

  IF NOT (p_player_out_id = ANY(v_current_ids)) THEN
    RAISE EXCEPTION 'PLAYER_OUT_NOT_ON_COURT';
  END IF;

  IF p_player_in_id = ANY(v_current_ids) THEN
    RAISE EXCEPTION 'PLAYER_IN_ALREADY_ON_COURT';
  END IF;

  SELECT tr.player_name, tr.gender::text
  INTO v_out_name, v_out_gender
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id
    AND tr.is_active = true
    AND tr.player_id = p_player_out_id
  LIMIT 1;

  SELECT tr.player_name, tr.gender::text
  INTO v_in_name, v_in_gender
  FROM public.team_roster tr
  WHERE tr.team_id = v_team_id
    AND tr.is_active = true
    AND tr.player_id = p_player_in_id
  LIMIT 1;

  IF v_in_name IS NULL THEN
    RAISE EXCEPTION 'PLAYER_IN_NOT_IN_TEAM_ROSTER';
  END IF;

  -- Maintain category gender rule when substituting in gendered sub-matches
  IF v_sub.category_type IN ('mens_doubles', 'womens_doubles', 'mixed_doubles')
     AND v_out_gender IS NOT NULL
     AND v_in_gender IS NOT NULL
     AND v_out_gender <> v_in_gender THEN
    RAISE EXCEPTION 'SUBSTITUTION_GENDER_MISMATCH';
  END IF;

  FOREACH v_pid IN ARRAY v_current_ids
  LOOP
    IF v_pid = p_player_out_id THEN
      v_next_ids := array_append(v_next_ids, p_player_in_id);
    ELSE
      v_next_ids := array_append(v_next_ids, v_pid);
    END IF;
  END LOOP;

  -- Swap player ID inside live_state court positions if present so live court tokens stay in sync
  v_live := v_sub.live_state;
  IF v_live IS NOT NULL AND jsonb_typeof(v_live) = 'object' THEN
    v_pos_key := p_side;
    IF (v_live #>> ARRAY['positions', v_pos_key, 'right_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', v_pos_key, 'right_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
    IF (v_live #>> ARRAY['positions', v_pos_key, 'left_player_id']) = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['positions', v_pos_key, 'left_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
    IF (v_live ->> 'active_server_player_id') = p_player_out_id::text THEN
      v_live := jsonb_set(v_live, ARRAY['active_server_player_id'], to_jsonb(p_player_in_id::text));
    END IF;
  END IF;

  v_log_entry := jsonb_build_object(
    'timestamp', now(),
    'side', p_side,
    'player_out_id', p_player_out_id,
    'player_out_name', COALESCE(v_out_name, 'VĐV'),
    'player_in_id', p_player_in_id,
    'player_in_name', v_in_name,
    'confirmed_by', v_confirmed_by_label,
    'note', NULLIF(BTRIM(COALESCE(p_note, '')), '')
  );

  v_new_version := COALESCE(v_sub.version, 1) + 1;

  UPDATE public.team_sub_matches
  SET team_a_player_ids = CASE WHEN p_side = 'a' THEN v_next_ids ELSE team_a_player_ids END,
      team_b_player_ids = CASE WHEN p_side = 'b' THEN v_next_ids ELSE team_b_player_ids END,
      live_state = v_live,
      substitution_logs = COALESCE(substitution_logs, '[]'::jsonb) || jsonb_build_array(v_log_entry),
      version = v_new_version
  WHERE id = p_sub_match_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id,
    v_sub.tournament_id,
    auth.uid(),
    'team_sub_match_substitution',
    'match',
    v_sub.parent_match_id,
    v_log_entry || jsonb_build_object('sub_match_id', p_sub_match_id, 'sub_code', v_sub.sub_code)
  );

  RETURN jsonb_build_object(
    'substituted', true,
    'sub_match_id', p_sub_match_id,
    'new_version', v_new_version,
    'team_a_player_ids', CASE WHEN p_side = 'a' THEN v_next_ids ELSE v_sub.team_a_player_ids END,
    'team_b_player_ids', CASE WHEN p_side = 'b' THEN v_next_ids ELSE v_sub.team_b_player_ids END,
    'log_entry', v_log_entry
  );
END;
$$;

REVOKE ALL ON FUNCTION public.log_sub_match_substitution(UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_sub_match_substitution(UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Spawn Group Tiebreak Final Battle match when 2+ teams in a group have needsPlayoffOrDraw = true
CREATE OR REPLACE FUNCTION public.spawn_group_tiebreak_final_battle(
  p_event_id UUID,
  p_group_id UUID,
  p_team1_id UUID,
  p_team2_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_group RECORD;
  v_next_idx INTEGER;
  v_parent_id UUID;
BEGIN
  IF p_team1_id IS NULL OR p_team2_id IS NULL OR p_team1_id = p_team2_id THEN
    RAISE EXCEPTION 'INVALID_TEAMS';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF v_uid IS NULL OR NOT (
    public.is_tournament_manager(v_cat.tournament_id)
    OR (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_group
  FROM public.groups
  WHERE id = p_group_id AND category_id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GROUP_NOT_FOUND';
  END IF;

  SELECT COALESCE(MAX(match_index), 0) + 1
  INTO v_next_idx
  FROM public.matches
  WHERE category_id = p_event_id;

  INSERT INTO public.matches (
    category_id,
    tournament_id,
    group_id,
    round,
    match_index,
    team1_id,
    team2_id,
    status,
    bracket_meta
  )
  VALUES (
    p_event_id,
    v_cat.tournament_id,
    p_group_id,
    99,
    v_next_idx,
    p_team1_id,
    p_team2_id,
    'scheduled',
    jsonb_build_object(
      'stage', 'group',
      'is_group_tiebreaker', true,
      'group_name', v_group.name
    )
  )
  RETURNING id INTO v_parent_id;

  PERFORM public._spawn_team_battle_sub_matches_internal(v_parent_id);

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_cat.club_id,
    v_cat.tournament_id,
    v_uid,
    'spawn_group_tiebreak_final_battle',
    'match',
    v_parent_id,
    jsonb_build_object('group_id', p_group_id, 'team1_id', p_team1_id, 'team2_id', p_team2_id)
  );

  RETURN jsonb_build_object('parent_match_id', v_parent_id, 'created', true);
END;
$$;

REVOKE ALL ON FUNCTION public.spawn_group_tiebreak_final_battle(UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spawn_group_tiebreak_final_battle(UUID, UUID, UUID, UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 1.4. Upgrade Live Group Draw & Bracket RPCs for Team Battle 4 Compatibility
-- ---------------------------------------------------------------------------

-- Allow tournament managers (club or independent) in open_group_draw_lobby
CREATE OR REPLACE FUNCTION public.open_group_draw_lobby(
  p_event_id        UUID,
  p_draw_scope      TEXT,
  p_group_draw_rule TEXT,
  p_reveal_pace     TEXT,
  p_config          JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_club_id UUID;
  v_existing_lobby UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  v_club_id := v_cat.club_id;
  IF NOT (
    (v_club_id IS NOT NULL AND public.is_club_staff(v_club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ Ban Tổ Chức mới có quyền mở phòng quay';
  END IF;

  IF v_cat.format::text NOT IN ('rr_to_ko', 'round_robin_knockout', 'knockout') THEN
    RAISE EXCEPTION 'UNSUPPORTED_FORMAT: Chỉ hỗ trợ Vòng bảng -> Knockout hoặc Loại trực tiếp';
  END IF;

  SELECT id INTO v_existing_lobby
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_existing_lobby IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = COALESCE(p_reveal_pace, 'dramatic_9_5s'),
        config_snapshot = COALESCE(p_config, '{}'::jsonb)
    WHERE id = v_existing_lobby
    RETURNING id INTO v_draw_id;
  ELSE
    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND draw_scope = p_draw_scope AND is_active = true;

    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    INSERT INTO public.draws (
      club_id, tournament_id, category_id, version_number, version,
      rng_seed, draw_scope, group_draw_rule, reveal_status, reveal_pace,
      config_snapshot, is_active, created_by
    )
    VALUES (
      v_club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      'LOBBY-PENDING', p_draw_scope, p_group_draw_rule, 'lobby',
      COALESCE(p_reveal_pace, 'dramatic_9_5s'),
      COALESCE(p_config, '{}'::jsonb), true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id, v_cat.tournament_id, v_caller_id,
    'open_group_draw_lobby', 'draw', v_draw_id,
    jsonb_build_object('event_id', p_event_id, 'draw_scope', p_draw_scope, 'rule', p_group_draw_rule)
  );

  RETURN jsonb_build_object('draw_id', v_draw_id, 'reveal_status', 'lobby');
END;
$$;

-- Allow tournament managers in commit_group_draw_snapshot
CREATE OR REPLACE FUNCTION public.commit_group_draw_snapshot(
  p_event_id        UUID,
  p_draw_scope      TEXT,
  p_group_draw_rule TEXT,
  p_reveal_pace     TEXT,
  p_rng_seed        TEXT,
  p_locked_entries  JSONB,
  p_result_snapshot JSONB,
  p_reason          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_has_prior_revealed BOOLEAN := false;
  v_lobby_id UUID;
  v_next_version INTEGER;
  v_draw_id UUID;
  v_clean_reason TEXT := NULLIF(BTRIM(p_reason), '');
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.draws
    WHERE category_id = p_event_id
      AND draw_scope = p_draw_scope
      AND reveal_status IN ('revealing', 'published')
  ) INTO v_has_prior_revealed;

  IF v_has_prior_revealed AND (v_clean_reason IS NULL OR length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  SELECT id INTO v_lobby_id
  FROM public.draws
  WHERE category_id = p_event_id
    AND draw_scope = p_draw_scope
    AND is_active = true
    AND reveal_status = 'lobby'
  LIMIT 1;

  IF v_lobby_id IS NOT NULL THEN
    UPDATE public.draws
    SET group_draw_rule = p_group_draw_rule,
        reveal_pace = COALESCE(p_reveal_pace, 'dramatic_9_5s'),
        rng_seed = p_rng_seed,
        locked_entries_snapshot = COALESCE(p_locked_entries, '[]'::jsonb),
        result_snapshot = COALESCE(p_result_snapshot, '{}'::jsonb),
        reveal_status = 'revealing',
        reveal_started_at = now(),
        redraw_reason = v_clean_reason,
        reason = v_clean_reason
    WHERE id = v_lobby_id
    RETURNING id, version_number INTO v_draw_id, v_next_version;
  ELSE
    UPDATE public.draws
    SET is_active = false
    WHERE category_id = p_event_id AND draw_scope = p_draw_scope AND is_active = true;

    SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.draws
    WHERE category_id = p_event_id;

    INSERT INTO public.draws (
      club_id, tournament_id, category_id, version_number, version,
      rng_seed, draw_scope, group_draw_rule, reveal_status, reveal_pace,
      reveal_started_at, locked_entries_snapshot, result_snapshot,
      redraw_reason, reason, is_active, created_by
    )
    VALUES (
      v_cat.club_id, v_cat.tournament_id, p_event_id, v_next_version, v_next_version,
      p_rng_seed, p_draw_scope, p_group_draw_rule, 'revealing',
      COALESCE(p_reveal_pace, 'dramatic_9_5s'),
      now(), COALESCE(p_locked_entries, '[]'::jsonb), COALESCE(p_result_snapshot, '{}'::jsonb),
      v_clean_reason, v_clean_reason, true, v_caller_id
    )
    RETURNING id INTO v_draw_id;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'commit_group_draw_snapshot', 'draw', v_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'draw_scope', p_draw_scope,
      'version_number', v_next_version,
      'rng_seed', p_rng_seed,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'draw_id', v_draw_id,
    'version_number', v_next_version,
    'reveal_status', 'revealing',
    'reveal_started_at', now()
  );
END;
$$;

-- Upgrade publish_group_draw_and_bracket: auto-spawns 36 group sub-matches + KO sub-matches & assigns Courts 1-6 per turn for Team Battle
CREATE OR REPLACE FUNCTION public.publish_group_draw_and_bracket(
  p_event_id        UUID,
  p_draw_id         UUID,
  p_has_third_place BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_draw RECORD;
  v_has_played BOOLEAN := false;
  v_is_team_battle BOOLEAN := false;
  v_group JSONB;
  v_group_id UUID;
  v_team JSONB;
  v_gm JSONB;
  v_bm JSONB;
  v_match_id UUID;
  v_code_to_id JSONB := '{}'::jsonb;
  v_groups_created INTEGER := 0;
  v_matches_created INTEGER := 0;
  v_sub_matches_created INTEGER := 0;
  v_feeder1_id UUID;
  v_feeder2_id UUID;
  v_court_count INTEGER := 0;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_is_team_battle := COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false);

  SELECT * INTO v_draw
  FROM public.draws
  WHERE id = p_draw_id AND category_id = p_event_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAW_NOT_FOUND';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.matches
    WHERE category_id = p_event_id AND status IN ('in_progress', 'completed')
  ) OR EXISTS (
    SELECT 1 FROM public.team_sub_matches
    WHERE event_id = p_event_id AND status IN ('in_progress', 'confirmed', 'walkover')
  ) INTO v_has_played;

  IF v_has_played THEN
    RAISE EXCEPTION 'BRACKET_ALREADY_HAS_PLAYED_MATCHES';
  END IF;

  DELETE FROM public.matches WHERE category_id = p_event_id;
  DELETE FROM public.groups WHERE category_id = p_event_id;

  IF v_cat.format::text IN ('rr_to_ko', 'round_robin_knockout') THEN
    FOR v_group IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'groups', '[]'::jsonb))
    LOOP
      INSERT INTO public.groups (category_id, name, display_order)
      VALUES (
        p_event_id,
        v_group ->> 'name',
        COALESCE((v_group ->> 'displayOrder')::int, v_groups_created + 1)
      )
      RETURNING id INTO v_group_id;

      v_groups_created := v_groups_created + 1;

      FOR v_team IN SELECT * FROM jsonb_array_elements(COALESCE(v_group -> 'teams', '[]'::jsonb))
      LOOP
        INSERT INTO public.group_teams (group_id, team_id)
        VALUES (v_group_id, (v_team ->> 'id')::uuid)
        ON CONFLICT DO NOTHING;
      END LOOP;

      FOR v_gm IN SELECT * FROM jsonb_array_elements(COALESCE(v_group -> 'matches', '[]'::jsonb))
      LOOP
        INSERT INTO public.matches (
          category_id, tournament_id, group_id, round, match_index,
          team1_id, team2_id, status, bracket_meta
        )
        VALUES (
          p_event_id,
          v_cat.tournament_id,
          v_group_id,
          COALESCE((v_gm ->> 'round')::int, 1),
          COALESCE((v_gm ->> 'matchIndex')::int, v_matches_created + 1),
          (v_gm ->> 'team1Id')::uuid,
          (v_gm ->> 'team2Id')::uuid,
          'scheduled',
          jsonb_build_object(
            'stage', 'group',
            'group_code', v_group ->> 'code',
            'turn_number', COALESCE((v_gm ->> 'round')::int, 1),
            'slot_label', v_gm ->> 'slotLabel'
          )
        )
        RETURNING id INTO v_match_id;

        v_matches_created := v_matches_created + 1;

        IF v_is_team_battle THEN
          PERFORM public._spawn_team_battle_sub_matches_internal(v_match_id);
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  FOR v_bm IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'bracketMatches', '[]'::jsonb))
  LOOP
    IF COALESCE((v_bm ->> 'isThirdPlace')::boolean, false) AND NOT p_has_third_place THEN
      CONTINUE;
    END IF;

    INSERT INTO public.matches (
      category_id, tournament_id, group_id,
      bracket_round, bracket_position, round, match_index,
      team1_id, team2_id, winner_id, status, walkover, walkover_winner_id, bracket_meta
    )
    VALUES (
      p_event_id,
      v_cat.tournament_id,
      NULL,
      (v_bm ->> 'roundNumber')::int,
      (v_bm ->> 'bracketPosition')::int,
      (v_bm ->> 'roundNumber')::int,
      (v_bm ->> 'bracketPosition')::int,
      NULLIF(v_bm ->> 'team1Id', '')::uuid,
      NULLIF(v_bm ->> 'team2Id', '')::uuid,
      NULLIF(v_bm ->> 'autoAdvanceTeamId', '')::uuid,
      CASE WHEN COALESCE((v_bm ->> 'isBye')::boolean, false) THEN 'walkover'::public.match_status ELSE 'pending'::public.match_status END,
      COALESCE((v_bm ->> 'isBye')::boolean, false),
      NULLIF(v_bm ->> 'autoAdvanceTeamId', '')::uuid,
      jsonb_build_object(
        'stage', 'knockout',
        'match_code', v_bm ->> 'matchCode',
        'round_name', v_bm ->> 'roundName',
        'bracket_wing', v_bm ->> 'bracketWing',
        'is_bye', COALESCE((v_bm ->> 'isBye')::boolean, false),
        'is_third_place', COALESCE((v_bm ->> 'isThirdPlace')::boolean, false),
        'source_label_a', v_bm ->> 'sourceLabelA',
        'source_label_b', v_bm ->> 'sourceLabelB',
        'source_group_code_a', v_bm ->> 'sourceGroupCodeA',
        'source_rank_a', (v_bm -> 'sourceRankA'),
        'source_group_code_b', v_bm ->> 'sourceGroupCodeB',
        'source_rank_b', (v_bm -> 'sourceRankB'),
        'winner_next_match_code', v_bm ->> 'winnerNextMatchCode',
        'winner_next_slot', (v_bm -> 'winnerNextSlot'),
        'loser_next_match_code', v_bm ->> 'loserNextMatchCode',
        'loser_next_slot', (v_bm -> 'loserNextSlot')
      )
    )
    RETURNING id INTO v_match_id;

    v_code_to_id := jsonb_set(v_code_to_id, ARRAY[v_bm ->> 'matchCode'], to_jsonb(v_match_id::text));
    v_matches_created := v_matches_created + 1;

    IF v_is_team_battle AND NOT COALESCE((v_bm ->> 'isBye')::boolean, false) THEN
      PERFORM public._spawn_team_battle_sub_matches_internal(v_match_id);
    END IF;
  END LOOP;

  FOR v_bm IN SELECT * FROM jsonb_array_elements(COALESCE(v_draw.result_snapshot -> 'bracketMatches', '[]'::jsonb))
  LOOP
    v_match_id := NULLIF(v_code_to_id ->> (v_bm ->> 'matchCode'), '')::uuid;
    IF v_match_id IS NULL THEN CONTINUE; END IF;

    v_feeder1_id := NULLIF(v_code_to_id ->> (v_bm ->> 'feederMatchCodeA'), '')::uuid;
    v_feeder2_id := NULLIF(v_code_to_id ->> (v_bm ->> 'feederMatchCodeB'), '')::uuid;

    IF v_feeder1_id IS NOT NULL OR v_feeder2_id IS NOT NULL THEN
      UPDATE public.matches
      SET feeder_match1_id = v_feeder1_id,
          feeder_match1_slot = COALESCE((v_bm ->> 'feederSlotA')::public.feeder_slot, 'winner'),
          feeder_match2_id = v_feeder2_id,
          feeder_match2_slot = COALESCE((v_bm ->> 'feederSlotB')::public.feeder_slot, 'winner')
      WHERE id = v_match_id;
    END IF;
  END LOOP;

  IF v_is_team_battle THEN
    SELECT COUNT(*)::int INTO v_court_count
    FROM public.courts
    WHERE tournament_id = v_cat.tournament_id;

    IF v_court_count > 0 THEN
      PERFORM public.assign_team_battle_courts_by_turn(p_event_id, LEAST(6, v_court_count));
    END IF;

    SELECT COUNT(*)::int INTO v_sub_matches_created
    FROM public.team_sub_matches
    WHERE event_id = p_event_id;
  END IF;

  UPDATE public.draws
  SET reveal_status = 'published'
  WHERE id = p_draw_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'publish_group_draw_and_bracket', 'draw', p_draw_id,
    jsonb_build_object(
      'event_id', p_event_id,
      'groups_created', v_groups_created,
      'matches_created', v_matches_created,
      'sub_matches_created', v_sub_matches_created
    )
  );

  RETURN jsonb_build_object(
    'published', true,
    'groups_created', v_groups_created,
    'matches_created', v_matches_created,
    'sub_matches_created', v_sub_matches_created
  );
END;
$$;

-- Upgrade sync_group_standings_to_knockout with 4-criteria Team Battle standings + auto sub-match lineup fill
CREATE OR REPLACE FUNCTION public.sync_group_standings_to_knockout(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_cat RECORD;
  v_is_team_battle BOOLEAN := false;
  v_ranked JSONB := '{}'::jsonb;
  v_deadlocked_groups TEXT[] := '{}'::text[];
  v_group RECORD;
  v_match RECORD;
  v_team1 UUID;
  v_team2 UUID;
  v_code_a TEXT;
  v_rank_a INTEGER;
  v_code_b TEXT;
  v_rank_b INTEGER;
  v_updated INTEGER := 0;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT c.*, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_NOT_FOUND';
  END IF;

  IF NOT (
    (v_cat.club_id IS NOT NULL AND public.is_club_staff(v_cat.club_id))
    OR public.is_tournament_manager(v_cat.tournament_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  v_is_team_battle := COALESCE((v_cat.team_battle_config ->> 'enabled')::boolean, false);

  IF v_is_team_battle THEN
    FOR v_group IN
      SELECT
        g.id,
        g.name,
        g.display_order,
        COALESCE(
          (SELECT m.bracket_meta ->> 'group_code' FROM public.matches m WHERE m.group_id = g.id AND COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false LIMIT 1),
          chr(64 + GREATEST(1, g.display_order))
        ) AS group_code
      FROM public.groups g
      WHERE g.category_id = p_event_id
      ORDER BY g.display_order ASC
    LOOP
      WITH base_stats AS (
        SELECT
          gt.team_id,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'a' THEN 1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'b' THEN 1
              ELSE 0
            END
          ) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND sm.is_tiebreaker = false
              AND sm.status IN ('confirmed', 'walkover')
          ), 0)::int AS team_points,
          COALESCE(SUM(
            CASE
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'a' THEN 1
              WHEN m.team1_id = gt.team_id AND sm.winner_side = 'b' THEN -1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'b' THEN 1
              WHEN m.team2_id = gt.team_id AND sm.winner_side = 'a' THEN -1
              ELSE 0
            END
          ) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND sm.is_tiebreaker = false
              AND sm.status IN ('confirmed', 'walkover')
          ), 0)::int AS sub_match_diff,
          COUNT(DISTINCT m.id) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND m.status IN ('completed', 'walkover')
              AND m.winner_id = gt.team_id
          )::int AS team_wins,
          COUNT(DISTINCT m.id) FILTER (
            WHERE COALESCE((m.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = true
              AND m.status IN ('completed', 'walkover')
              AND m.winner_id = gt.team_id
          )::int AS playoff_wins
        FROM public.group_teams gt
        LEFT JOIN public.matches m
          ON m.group_id = v_group.id
          AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
        LEFT JOIN public.team_sub_matches sm
          ON sm.parent_match_id = m.id
        WHERE gt.group_id = v_group.id
        GROUP BY gt.team_id
      ),
      with_ties AS (
        SELECT
          bs.*,
          COUNT(*) OVER (PARTITION BY bs.team_points, bs.sub_match_diff, bs.team_wins) AS bucket_size,
          (
            SELECT COUNT(*)::int
            FROM public.matches hm
            JOIN base_stats opp
              ON opp.team_id = CASE WHEN hm.team1_id = bs.team_id THEN hm.team2_id ELSE hm.team1_id END
            WHERE hm.group_id = v_group.id
              AND COALESCE((hm.bracket_meta ->> 'is_group_tiebreaker')::boolean, false) = false
              AND hm.status IN ('completed', 'walkover')
              AND hm.winner_id = bs.team_id
              AND opp.team_points = bs.team_points
              AND opp.sub_match_diff = bs.sub_match_diff
              AND opp.team_wins = bs.team_wins
          ) AS h2h_wins_in_bucket
        FROM base_stats bs
      ),
      ordered AS (
        SELECT
          wt.*,
          ROW_NUMBER() OVER (
            ORDER BY
              wt.team_points DESC,
              wt.sub_match_diff DESC,
              wt.team_wins DESC,
              wt.h2h_wins_in_bucket DESC,
              wt.playoff_wins DESC,
              wt.team_id ASC
          ) AS rn,
          COUNT(*) OVER (
            PARTITION BY wt.team_points, wt.sub_match_diff, wt.team_wins, wt.h2h_wins_in_bucket, wt.playoff_wins
          ) AS unresolved_tie_size
        FROM with_ties wt
      )
      SELECT
        v_ranked || COALESCE(jsonb_object_agg(v_group.group_code || ':' || o.rn::text, o.team_id::text), '{}'::jsonb),
        CASE
          WHEN EXISTS (SELECT 1 FROM ordered o2 WHERE o2.rn <= COALESCE(v_cat.advancing_per_group, 2) AND o2.unresolved_tie_size > 1)
            THEN array_append(v_deadlocked_groups, v_group.name)
          ELSE v_deadlocked_groups
        END
      INTO v_ranked, v_deadlocked_groups
      FROM ordered o;
    END LOOP;

    IF COALESCE(array_length(v_deadlocked_groups, 1), 0) > 0 THEN
      RAISE EXCEPTION 'GROUP_TIEBREAK_FINAL_BATTLE_REQUIRED:%', array_to_string(v_deadlocked_groups, ', ');
    END IF;
  ELSE
    SELECT COALESCE(jsonb_object_agg(grp_rank_key, team_id::text), '{}'::jsonb)
    INTO v_ranked
    FROM (
      SELECT
        COALESCE(
          (SELECT m2.bracket_meta ->> 'group_code' FROM public.matches m2 WHERE m2.group_id = g.id LIMIT 1),
          chr(64 + GREATEST(1, g.display_order))
        ) || ':' || ROW_NUMBER() OVER (
          PARTITION BY g.id
          ORDER BY
            COUNT(DISTINCT m.id) FILTER (WHERE m.winner_id = gt.team_id) DESC,
            COALESCE(SUM(
              CASE
                WHEN m.team1_id = gt.team_id THEN COALESCE(gs.team1_score, 0) - COALESCE(gs.team2_score, 0)
                WHEN m.team2_id = gt.team_id THEN COALESCE(gs.team2_score, 0) - COALESCE(gs.team1_score, 0)
                ELSE 0
              END
            ), 0) DESC,
            gt.team_id ASC
        )::text AS grp_rank_key,
        gt.team_id
      FROM public.groups g
      JOIN public.group_teams gt ON gt.group_id = g.id
      LEFT JOIN public.matches m
        ON m.group_id = g.id
        AND m.status IN ('completed', 'walkover')
        AND (m.team1_id = gt.team_id OR m.team2_id = gt.team_id)
      LEFT JOIN public.game_scores gs ON gs.match_id = m.id
      WHERE g.category_id = p_event_id
      GROUP BY g.id, g.display_order, gt.team_id
    ) sub;
  END IF;

  FOR v_match IN
    SELECT * FROM public.matches
    WHERE category_id = p_event_id
      AND group_id IS NULL
      AND COALESCE((bracket_meta ->> 'is_third_place')::boolean, false) = false
      AND (bracket_meta ->> 'source_group_code_a' IS NOT NULL OR bracket_meta ->> 'source_group_code_b' IS NOT NULL)
  LOOP
    v_code_a := v_match.bracket_meta ->> 'source_group_code_a';
    v_rank_a := NULLIF(v_match.bracket_meta ->> 'source_rank_a', '')::int;
    v_code_b := v_match.bracket_meta ->> 'source_group_code_b';
    v_rank_b := NULLIF(v_match.bracket_meta ->> 'source_rank_b', '')::int;

    v_team1 := COALESCE(
      CASE WHEN v_code_a IS NOT NULL AND v_rank_a IS NOT NULL THEN NULLIF(v_ranked ->> (v_code_a || ':' || v_rank_a::text), '')::uuid END,
      v_match.team1_id
    );
    v_team2 := COALESCE(
      CASE WHEN v_code_b IS NOT NULL AND v_rank_b IS NOT NULL THEN NULLIF(v_ranked ->> (v_code_b || ':' || v_rank_b::text), '')::uuid END,
      v_match.team2_id
    );

    UPDATE public.matches
    SET team1_id = v_team1,
        team2_id = v_team2,
        status = CASE
          WHEN status = 'pending' AND v_team1 IS NOT NULL AND v_team2 IS NOT NULL THEN 'scheduled'::public.match_status
          ELSE status
        END
    WHERE id = v_match.id;

    IF v_is_team_battle THEN
      PERFORM public._spawn_team_battle_sub_matches_internal(v_match.id);
    END IF;

    v_updated := v_updated + 1;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_cat.club_id, v_cat.tournament_id, v_caller_id,
    'sync_group_standings_to_knockout', 'category', p_event_id,
    jsonb_build_object('updated_matches', v_updated, 'is_team_battle', v_is_team_battle)
  );

  RETURN jsonb_build_object('updated_matches', v_updated);
END;
$$;

-- Upgrade get_public_bracket_and_draw_state so team_roster (including Ghost Players & 4-player squads) and team_battle_config are returned cleanly
CREATE OR REPLACE FUNCTION public.get_public_bracket_and_draw_state(
  p_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event RECORD;
  v_draw JSONB := NULL;
  v_teams JSONB := '[]'::jsonb;
  v_groups JSONB := '[]'::jsonb;
  v_standings JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
BEGIN
  SELECT
    c.id, c.name AS event_name, c.format, c.type AS category_type,
    c.group_count, c.advancing_per_group, c.team_size, c.team_battle_config,
    t.id AS tournament_id, t.name AS tournament_name, t.slug AS tournament_slug,
    t.start_date, cl.id AS club_id, cl.name AS club_name, cl.logo_url AS club_logo_url
  INTO v_event
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  LEFT JOIN public.clubs cl ON cl.id = t.club_id
  WHERE c.id = p_event_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT row_to_json(d)::jsonb INTO v_draw
  FROM (
    SELECT
      id, category_id AS event_id, draw_scope, group_draw_rule,
      reveal_status, reveal_pace, reveal_started_at, rng_seed,
      version_number, redraw_reason, reason, config_snapshot, result_snapshot, created_at
    FROM public.draws
    WHERE category_id = p_event_id
      AND is_active = true
      AND draw_scope IN ('group_draw', 'bracket_draw')
    ORDER BY version_number DESC, created_at DESC
    LIMIT 1
  ) d;

  SELECT COALESCE(jsonb_agg(row_to_json(tm) ORDER BY tm.seed NULLS LAST, tm.created_at ASC), '[]'::jsonb)
  INTO v_teams
  FROM (
    SELECT
      t.id, t.name, t.seed, t.withdrawn, t.dress_code_note, t.created_at,
      COALESCE(
        NULLIF((
          SELECT jsonb_agg(jsonb_build_object(
            'player_id', COALESCE(tr.player_id, tr.profile_id, tr.id),
            'name', tr.player_name,
            'gender', tr.gender,
            'role', tr.role,
            'avatar_url', pr.avatar_url
          ) ORDER BY CASE WHEN tr.role = 'captain' THEN 0 ELSE 1 END, tr.created_at ASC)
          FROM public.team_roster tr
          LEFT JOIN public.profiles pr ON pr.id = tr.profile_id
          WHERE tr.team_id = t.id AND tr.is_active = true
        ), '[]'::jsonb),
        (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'player_id', tp.player_id,
            'name', COALESCE(pr.display_name, pr.full_name, pr.name, t.name),
            'avatar_url', pr.avatar_url
          )), '[]'::jsonb)
          FROM public.team_players tp
          LEFT JOIN public.profiles pr ON pr.id = tp.player_id
          WHERE tp.team_id = t.id
        ),
        '[]'::jsonb
      ) AS members
    FROM public.teams t
    WHERE t.category_id = p_event_id AND t.withdrawn = false
  ) tm;

  SELECT COALESCE(jsonb_agg(row_to_json(g) ORDER BY g.display_order ASC), '[]'::jsonb)
  INTO v_groups
  FROM (
    SELECT
      gr.id, gr.name, gr.display_order,
      COALESCE((
        SELECT jsonb_agg(gt.team_id)
        FROM public.group_teams gt
        WHERE gt.group_id = gr.id
      ), '[]'::jsonb) AS team_ids
    FROM public.groups gr
    WHERE gr.category_id = p_event_id
  ) g;

  v_standings := '[]'::jsonb;

  SELECT COALESCE(jsonb_agg(row_to_json(m) ORDER BY m.round ASC, m.match_index ASC), '[]'::jsonb)
  INTO v_matches
  FROM (
    SELECT
      mt.id, mt.group_id, mt.bracket_round, mt.bracket_position,
      mt.round, mt.match_index, mt.team1_id, mt.team2_id,
      mt.winner_id, mt.loser_id, mt.status, mt.walkover, mt.court_id,
      c.name AS court_name,
      mt.feeder_match1_id, mt.feeder_match2_id,
      mt.feeder_match1_slot, mt.feeder_match2_slot,
      mt.bracket_meta, mt.resolution_note, mt.version,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'game_number', gs.game_number,
          'team1_score', gs.team1_score,
          'team2_score', gs.team2_score
        ) ORDER BY gs.game_number ASC)
        FROM public.game_scores gs
        WHERE gs.match_id = mt.id
      ), '[]'::jsonb) AS game_scores
    FROM public.matches mt
    LEFT JOIN public.courts c ON c.id = mt.court_id
    WHERE mt.category_id = p_event_id
  ) m;

  RETURN jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.event_name,
      'format', v_event.format,
      'category_type', v_event.category_type,
      'group_count', v_event.group_count,
      'advancing_per_group', v_event.advancing_per_group,
      'team_size', v_event.team_size,
      'team_battle_config', v_event.team_battle_config,
      'tournament_id', v_event.tournament_id,
      'tournament_name', v_event.tournament_name,
      'tournament_slug', v_event.tournament_slug,
      'start_date', v_event.start_date,
      'club_id', v_event.club_id,
      'club_name', v_event.club_name,
      'club_logo_url', v_event.club_logo_url
    ),
    'active_draw', v_draw,
    'teams', v_teams,
    'groups', v_groups,
    'standings_snapshots', v_standings,
    'matches', v_matches
  );
END;
$$;

-- Include court_id in verify_referee_token response so court-scoped referee tablets know their court
CREATE OR REPLACE FUNCTION public.verify_referee_token(p_token TEXT, p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref RECORD;
BEGIN
  SELECT * INTO v_ref
  FROM public.referee_tokens
  WHERE token = p_token
    AND pin = p_pin
    AND is_active = true
    AND (expires_at IS NULL OR expires_at > now());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false);
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'tournament_id', v_ref.tournament_id,
    'label', v_ref.label,
    'court_id', v_ref.court_id
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
