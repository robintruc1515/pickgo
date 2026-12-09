-- ============================================================================
-- Migration 124: Guest Partner Registration (Without PickGo App) & Ghost Approval
-- 100% Additive-Only — No destructive table drops/resets, zero public PII exposure
-- ============================================================================
-- 1. Additive columns on public.registrations:
--    partner_is_guest, preferred_partner_name, preferred_partner_gender,
--    preferred_partner_phone (RLS-restricted to BTC/staff & registrant),
--    preferred_partner_skill_level ('beginner' | 'intermediate' | 'advanced')
-- 2. Immutable Vietnamese name normalization & fuzzy match helpers for
--    Blacklist Top 3 ('fuzzy_warning') detection on guest partners
-- 3. Upgrade enforce_registration_blacklist_guard + register_event_entry_with_blacklist_check
--    to accept full pairs via EITHER club directory partner_player_id OR guest partner
-- 4. Upgrade approve_registration to auto-create Ghost Player (players.profile_id = NULL)
--    or link an existing club player, populate team_roster + team_players, and record audit_logs
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Additive columns & constraints on public.registrations
-- ---------------------------------------------------------------------------
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS partner_is_guest BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preferred_partner_name TEXT,
  ADD COLUMN IF NOT EXISTS preferred_partner_gender TEXT,
  ADD COLUMN IF NOT EXISTS preferred_partner_phone TEXT,
  ADD COLUMN IF NOT EXISTS preferred_partner_skill_level TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_preferred_partner_gender'
  ) THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_preferred_partner_gender
      CHECK (preferred_partner_gender IS NULL OR preferred_partner_gender IN ('male', 'female'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_preferred_partner_skill_level'
  ) THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_preferred_partner_skill_level
      CHECK (
        preferred_partner_skill_level IS NULL
        OR preferred_partner_skill_level IN ('beginner', 'intermediate', 'advanced')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_registrations_guest_pending
  ON public.registrations (tournament_id, status)
  WHERE partner_is_guest = true;

-- ---------------------------------------------------------------------------
-- 2. Pure SQL Vietnamese Name Normalization & Fuzzy Matcher
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_vn_name_match(p_input TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT BTRIM(
    regexp_replace(
      regexp_replace(public.vn_unaccent(COALESCE(p_input, '')), '[^a-z0-9\s]+', ' ', 'g'),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_fuzzy_vn_name_match(p_name_a TEXT, p_name_b TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
DECLARE
  v_a TEXT := public.normalize_vn_name_match(p_name_a);
  v_b TEXT := public.normalize_vn_name_match(p_name_b);
  v_toks_a TEXT[];
  v_toks_b TEXT[];
  v_len_a INT;
  v_len_b INT;
BEGIN
  IF v_a = '' OR v_b = '' THEN
    RETURN false;
  END IF;

  IF v_a = v_b THEN
    RETURN true;
  END IF;

  v_toks_a := string_to_array(v_a, ' ');
  v_toks_b := string_to_array(v_b, ' ');
  v_len_a := COALESCE(array_length(v_toks_a, 1), 0);
  v_len_b := COALESCE(array_length(v_toks_b, 1), 0);

  IF v_len_a = 0 OR v_len_b = 0 THEN
    RETURN false;
  END IF;

  -- Exact same token set in different word order (e.g. "Minh Tran" vs "Tran Minh")
  IF v_len_a >= 2 AND v_len_b >= 2 AND v_toks_a <@ v_toks_b AND v_toks_b <@ v_toks_a THEN
    RETURN true;
  END IF;

  -- Multi-word subset sharing the Vietnamese given name (last token), e.g. "Hoang Nam" vs "Le Hoang Nam"
  IF v_len_a >= 2 AND v_len_b >= 2 AND v_toks_a[v_len_a] = v_toks_b[v_len_b] THEN
    IF v_toks_a <@ v_toks_b OR v_toks_b <@ v_toks_a THEN
      RETURN true;
    END IF;
  END IF;

  -- Single-word Zalo/nickname matched against given name (last token), min 2 chars
  IF v_len_a = 1 AND char_length(v_a) >= 2 AND v_a = v_toks_b[v_len_b] THEN
    RETURN true;
  END IF;

  IF v_len_b = 1 AND char_length(v_b) >= 2 AND v_b = v_toks_a[v_len_a] THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Trigger Guard: enforce_registration_blacklist_guard
--    Supports both Club Directory Partner AND Guest Partner (without PickGo app)
--    while strictly forbidding solo_looking and enforcing gender + Blacklist Top 3.
-- ---------------------------------------------------------------------------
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

  SELECT c.id, c.type, c.format, c.draw_rules, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = NEW.category_id;

  IF NOT FOUND THEN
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

  -- Singles categories: never keep partner fields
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

  -- Doubles Mode 1: random_partner -> personal registration only, clear all partner fields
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

  -- Allow BTC direct individual seeding via bulk_add_club_members_to_event (already approved with team_id)
  IF NEW.status = 'approved'
     AND NEW.team_id IS NOT NULL
     AND NEW.partner_player_id IS NULL
     AND NULLIF(BTRIM(COALESCE(NEW.partner_name, '')), '') IS NULL
     AND NOT COALESCE(NEW.partner_is_guest, false) THEN
    RETURN NEW;
  END IF;

  -- Doubles Fixed-Pair / Choose-Partner Modes: NEVER allow solo_looking
  IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking' THEN
    RAISE EXCEPTION 'PARTNER_REQUIRED';
  END IF;
  NEW.pair_mode := 'pair';

  -- 2-way uniqueness for primary registrant player_id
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

  -- Branch A: Partner selected from Club Directory (or Ghost Player already linked on approval)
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

    -- Gender rules for directory partner (unless BTC override)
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

    -- Exact Blacklist Top 3 check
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

    -- 2-way uniqueness for partner_player_id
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

  -- Branch B: Guest Partner (not yet on PickGo / not in Club Directory)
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
        IF v_g1 IS DISTINCT FROM 'male' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
        END IF;
        IF v_g2 IS DISTINCT FROM 'male' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_MENS';
        END IF;
      ELSIF v_cat.type = 'womens_doubles' THEN
        IF v_g1 IS DISTINCT FROM 'female' THEN
          RAISE EXCEPTION 'GENDER_MISMATCH_WOMENS';
        END IF;
        IF v_g2 IS DISTINCT FROM 'female' THEN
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

    -- Fuzzy Blacklist Top 3 warning check on unaccented guest partner name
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

  -- Branch C: Missing both directory partner_player_id and valid guest partner
  RAISE EXCEPTION 'PARTNER_REQUIRED';
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_registration_blacklist_guard() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC: register_event_entry_with_blacklist_check
--    Drop old 16-arg overload first to prevent PostgREST PGRST203 ambiguity.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.register_event_entry_with_blacklist_check(
  UUID, UUID, TEXT, UUID, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT
);

CREATE OR REPLACE FUNCTION public.register_event_entry_with_blacklist_check(
  p_tournament_id                 UUID,
  p_category_id                   UUID,
  p_player_name                   TEXT,
  p_player_id                     UUID DEFAULT NULL,
  p_self_gender                   TEXT DEFAULT NULL,
  p_phone                         TEXT DEFAULT NULL,
  p_partner_player_id             UUID DEFAULT NULL,
  p_partner_name                  TEXT DEFAULT NULL,
  p_partner_phone                 TEXT DEFAULT NULL,
  p_pair_mode                     TEXT DEFAULT 'pair',
  p_fee_payment_scope             TEXT DEFAULT 'pair_combined',
  p_blacklist_review_flag         TEXT DEFAULT 'clear',
  p_bill_image_url                TEXT DEFAULT NULL,
  p_notes                         TEXT DEFAULT NULL,
  p_allow_gender_override         BOOLEAN DEFAULT false,
  p_gender_override_reason        TEXT DEFAULT NULL,
  p_partner_is_guest              BOOLEAN DEFAULT false,
  p_preferred_partner_name        TEXT DEFAULT NULL,
  p_preferred_partner_gender      TEXT DEFAULT NULL,
  p_preferred_partner_phone       TEXT DEFAULT NULL,
  p_preferred_partner_skill_level TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_club_id UUID;
  v_reg_id UUID;
  v_is_guest BOOLEAN := COALESCE(p_partner_is_guest, false) AND p_partner_player_id IS NULL;
  v_pref_name TEXT := NULLIF(BTRIM(COALESCE(p_preferred_partner_name, p_partner_name, '')), '');
  v_pref_phone TEXT := NULLIF(BTRIM(COALESCE(p_preferred_partner_phone, p_partner_phone, '')), '');
  v_pref_gender TEXT := NULLIF(LOWER(BTRIM(COALESCE(p_preferred_partner_gender, ''))), '');
  v_pref_skill TEXT := NULLIF(LOWER(BTRIM(COALESCE(p_preferred_partner_skill_level, ''))), '');
  v_saved_flag TEXT;
  v_saved_gender TEXT;
  v_override_reason TEXT := NULL;
BEGIN
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = p_tournament_id;

  -- Sync self gender into profiles & players if missing and user is authenticated
  IF v_uid IS NOT NULL AND p_self_gender IN ('male', 'female') THEN
    UPDATE public.profiles
    SET gender = p_self_gender::public.gender_type
    WHERE id = v_uid
      AND gender IS NULL;

    IF p_player_id IS NOT NULL THEN
      UPDATE public.players
      SET gender = p_self_gender::public.gender_type
      WHERE id = p_player_id
        AND profile_id = v_uid
        AND gender IS NULL;
    END IF;
  END IF;

  IF p_allow_gender_override THEN
    IF NOT public.is_tournament_manager(p_tournament_id) THEN
      RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
    END IF;
    v_override_reason := NULLIF(BTRIM(COALESCE(p_gender_override_reason, '')), '');
    IF v_override_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED';
    END IF;
  END IF;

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
    partner_player_id,
    partner_name,
    partner_phone,
    partner_is_guest,
    preferred_partner_name,
    preferred_partner_gender,
    preferred_partner_phone,
    preferred_partner_skill_level,
    blacklist_review_flag,
    bill_image_url,
    notes,
    gender_override_reason,
    status
  )
  VALUES (
    p_tournament_id,
    p_category_id,
    v_uid,
    p_player_id,
    BTRIM(p_player_name),
    NULLIF(BTRIM(COALESCE(p_phone, '')), ''),
    CASE WHEN p_self_gender IN ('male', 'female', 'other') THEN p_self_gender::public.gender_type ELSE NULL END,
    COALESCE(p_pair_mode, 'pair'),
    COALESCE(p_fee_payment_scope, 'pair_combined'),
    p_partner_player_id,
    CASE WHEN v_is_guest THEN v_pref_name ELSE NULLIF(BTRIM(COALESCE(p_partner_name, '')), '') END,
    CASE WHEN v_is_guest THEN v_pref_phone ELSE NULLIF(BTRIM(COALESCE(p_partner_phone, '')), '') END,
    v_is_guest,
    CASE WHEN v_is_guest THEN v_pref_name ELSE NULL END,
    CASE WHEN v_is_guest AND v_pref_gender IN ('male', 'female') THEN v_pref_gender ELSE NULL END,
    CASE WHEN v_is_guest THEN v_pref_phone ELSE NULL END,
    CASE WHEN v_is_guest AND v_pref_skill IN ('beginner', 'intermediate', 'advanced') THEN v_pref_skill ELSE NULL END,
    COALESCE(p_blacklist_review_flag, 'clear'),
    p_bill_image_url,
    NULLIF(BTRIM(COALESCE(p_notes, '')), ''),
    v_override_reason,
    'pending'
  )
  RETURNING id, preferred_partner_gender, blacklist_review_flag
  INTO v_reg_id, v_saved_gender, v_saved_flag;

  IF v_override_reason IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      club_id, tournament_id, actor_id, action, entity_type, entity_id, details
    )
    VALUES (
      v_club_id,
      p_tournament_id,
      v_uid,
      'registration_gender_override',
      'registrations',
      v_reg_id,
      jsonb_build_object(
        'category_id', p_category_id,
        'player_id', p_player_id,
        'partner_player_id', p_partner_player_id,
        'partner_is_guest', v_is_guest,
        'reason', v_override_reason
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'registration_id', v_reg_id,
    'partner_is_guest', v_is_guest,
    'preferred_partner_gender', v_saved_gender,
    'blacklist_review_flag', v_saved_flag
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_event_entry_with_blacklist_check(
  UUID, UUID, TEXT, UUID, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_event_entry_with_blacklist_check(
  UUID, UUID, TEXT, UUID, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT
) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC: approve_registration
--    Auto-creates Ghost Player when partner_is_guest = true & partner_player_id IS NULL,
--    OR links to an existing club player when BTC passes p_existing_partner_player_id / user_id.
--    Populates BOTH team_roster and team_players for seamless draw & schedule generation.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.approve_registration(UUID);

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

  -- Idempotent guard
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

  -- Resolve Player 1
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

  -- Resolve Player 2 (Partner)
  IF p_existing_partner_player_id IS NOT NULL OR p_existing_partner_user_id IS NOT NULL THEN
    -- BTC chose "Gắn vào VĐV có sẵn trong CLB"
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
        INSERT INTO public.players (
          club_id,
          profile_id,
          name,
          gender
        )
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

    -- Backfill missing gender on existing club player if guest form specified valid gender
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

  -- Duplicate check BEFORE creating Ghost Player so we never leave orphan rows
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

  -- Auto-create Ghost Player in public.players (linked to club_id, profile_id = NULL)
  IF v_need_create_ghost THEN
    INSERT INTO public.players (
      club_id,
      profile_id,
      name,
      gender,
      skill_tier
    )
    VALUES (
      v_club_id,
      NULL,
      v_p2_name,
      v_p2_gender,
      v_p2_skill
    )
    RETURNING id INTO v_created_ghost_id;

    v_p2_player_id := v_created_ghost_id;
    v_p2_profile_id := NULL;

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

  -- Create Team + populate team_roster (SSOT for both linked & Ghost players) + team_players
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
    club_id,
    tournament_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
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

NOTIFY pgrst, 'reload schema';
