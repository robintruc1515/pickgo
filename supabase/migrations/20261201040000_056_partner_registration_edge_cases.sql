-- ============================================================================
-- Migration 056: Partner Registration Edge Cases (Additive-Only, Idempotent)
-- ============================================================================
-- 1. Additive columns on public.registrations:
--    pair_mode, fee_payment_scope, partner_disputed_at, partner_dispute_reason,
--    merged_into_registration_id
-- 2. Race-safe advisory lock + 2-way uniqueness (PARTNER_ALREADY_TAKEN) +
--    automatic merge of solo_looking partner in same transaction
-- 3. partner_dispute_registration RPC (unlocks both players + audit_logs)
-- 4. Update get_event_blacklist_public to include zero-PII active_registrations
-- 5. Enforce Blacklist check in hot_swap_team_player
-- ============================================================================

-- 1. Additive columns on public.registrations
ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS pair_mode TEXT NOT NULL DEFAULT 'pair';

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS fee_payment_scope TEXT NOT NULL DEFAULT 'pair_combined';

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS partner_disputed_at TIMESTAMPTZ;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS partner_dispute_reason TEXT;

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS merged_into_registration_id UUID REFERENCES public.registrations(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_pair_mode') THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_pair_mode
      CHECK (pair_mode IN ('pair', 'solo_looking'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_fee_payment_scope') THEN
    ALTER TABLE public.registrations
      ADD CONSTRAINT chk_registrations_fee_payment_scope
      CHECK (fee_payment_scope IN ('pair_combined', 'individual'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_registrations_active_players
  ON public.registrations(category_id, player_id, partner_player_id)
  WHERE status IN ('pending', 'approved')
    AND merged_into_registration_id IS NULL
    AND partner_disputed_at IS NULL;

-- 2. Upgrade BEFORE INSERT/UPDATE guard trigger with race-safe lock + 2-way uniqueness + solo_looking support
CREATE OR REPLACE FUNCTION public.enforce_registration_blacklist_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_raw_variant TEXT;
  v_mode TEXT;
  v_enforce BOOLEAN;
  v_variant TEXT;
  v_g1 TEXT;
  v_g2 TEXT;
  v_check JSONB;
  v_conflict RECORD;
  v_solo_partner RECORD;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip checks when rejecting, merging, or disputing a registration
  IF NEW.status = 'rejected'
     OR NEW.merged_into_registration_id IS NOT NULL
     OR NEW.partner_disputed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent writes within the same category to prevent double-booking race conditions
  PERFORM pg_advisory_xact_lock(hashtext(NEW.category_id::text));

  SELECT id, type, format, draw_rules
  INTO v_cat
  FROM public.categories
  WHERE id = NEW.category_id;

  IF NOT FOUND OR v_cat.draw_rules IS NULL THEN
    RETURN NEW;
  END IF;

  v_raw_variant := v_cat.draw_rules->>'rr_variant';
  v_mode := COALESCE(v_cat.draw_rules->>'team_formation_mode', 'random_draw');
  v_enforce := COALESCE((v_cat.draw_rules->>'enforce_blacklist')::boolean, false);

  IF v_raw_variant IN ('random_partner', 'choose_partner', 'choose_partner_blacklist') THEN
    v_variant := v_raw_variant;
  ELSIF v_mode = 'self_register' THEN
    v_variant := CASE WHEN v_enforce THEN 'choose_partner_blacklist' ELSE 'choose_partner' END;
  ELSIF v_mode = 'random_draw' AND v_enforce THEN
    v_variant := 'random_partner';
  ELSE
    v_variant := 'legacy';
  END IF;

  -- Mode 1: random_partner -> always clear partner fields
  IF v_variant = 'random_partner' THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.blacklist_review_flag := 'clear';
    RETURN NEW;
  END IF;

  -- Solo looking mode: clear partner fields, ensure player isn't already registered
  IF COALESCE(NEW.pair_mode, 'pair') = 'solo_looking' THEN
    NEW.partner_player_id := NULL;
    NEW.partner_name := NULL;
    NEW.partner_phone := NULL;
    NEW.blacklist_review_flag := 'clear';

    IF NEW.player_id IS NOT NULL THEN
      SELECT id, player_name, partner_name
      INTO v_conflict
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

  -- Mode 2 & 3 (pair_mode = 'pair'): enforce 2-way uniqueness for player_id
  IF NEW.player_id IS NOT NULL THEN
    SELECT id, player_name, partner_name, pair_mode
    INTO v_conflict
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

  -- Partner checks
  IF NEW.partner_player_id IS NOT NULL THEN
    IF NEW.player_id IS NOT NULL AND NEW.player_id = NEW.partner_player_id THEN
      RAISE EXCEPTION 'SELF_PARTNER_NOT_ALLOWED';
    END IF;

    -- Mixed doubles gender check
    IF v_cat.type = 'mixed_doubles' AND NEW.player_id IS NOT NULL THEN
      SELECT gender::text INTO v_g1 FROM public.players WHERE id = NEW.player_id;
      SELECT gender::text INTO v_g2 FROM public.players WHERE id = NEW.partner_player_id;
      IF v_g1 IN ('male', 'female') AND v_g2 IN ('male', 'female') AND v_g1 = v_g2 THEN
        RAISE EXCEPTION 'MIXED_DOUBLES_GENDER_MISMATCH';
      END IF;
    END IF;

    -- Blacklist Top 3 check
    IF (v_variant = 'choose_partner_blacklist' OR v_enforce) AND NEW.player_id IS NOT NULL THEN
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

    -- 2-way check on partner_player_id:
    -- Block if partner is already in an active PAIRED registration
    SELECT
      r.id,
      r.player_id,
      r.player_name,
      r.partner_player_id,
      r.partner_name,
      r.pair_mode
    INTO v_conflict
    FROM public.registrations r
    WHERE r.category_id = NEW.category_id
      AND r.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND r.status IN ('pending', 'approved')
      AND r.merged_into_registration_id IS NULL
      AND r.partner_disputed_at IS NULL
      AND (r.player_id = NEW.partner_player_id OR r.partner_player_id = NEW.partner_player_id)
      AND COALESCE(r.pair_mode, 'pair') <> 'solo_looking'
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

    -- If partner has an active solo_looking registration, carry over bill_image_url if needed
    SELECT id, bill_image_url
    INTO v_solo_partner
    FROM public.registrations
    WHERE category_id = NEW.category_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND status IN ('pending', 'approved')
      AND merged_into_registration_id IS NULL
      AND partner_disputed_at IS NULL
      AND player_id = NEW.partner_player_id
      AND pair_mode = 'solo_looking'
    LIMIT 1;

    IF FOUND AND NEW.bill_image_url IS NULL AND v_solo_partner.bill_image_url IS NOT NULL THEN
      NEW.bill_image_url := v_solo_partner.bill_image_url;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. AFTER INSERT trigger: automatically merge partner's solo_looking registration in same transaction
CREATE OR REPLACE FUNCTION public.merge_solo_partner_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.category_id IS NULL
     OR NEW.partner_player_id IS NULL
     OR COALESCE(NEW.pair_mode, 'pair') <> 'pair'
     OR NEW.status NOT IN ('pending', 'approved') THEN
    RETURN NEW;
  END IF;

  UPDATE public.registrations
  SET
    status = 'rejected',
    merged_into_registration_id = NEW.id,
    notes = COALESCE(NULLIF(notes, '') || ' | ', '') || 'Đã gộp tự động vào cặp cùng ' || NEW.player_name
  WHERE category_id = NEW.category_id
    AND id <> NEW.id
    AND player_id = NEW.partner_player_id
    AND pair_mode = 'solo_looking'
    AND status IN ('pending', 'approved')
    AND merged_into_registration_id IS NULL
    AND partner_disputed_at IS NULL;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_merge_solo ON public.registrations;
CREATE TRIGGER trg_registrations_merge_solo
  AFTER INSERT ON public.registrations
  FOR EACH ROW EXECUTE FUNCTION public.merge_solo_partner_registration();

-- 4. RPC: partner_dispute_registration (unlocks both players while registration is open)
CREATE OR REPLACE FUNCTION public.partner_dispute_registration(
  p_registration_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg RECORD;
  v_tour RECORD;
  v_uid UUID := auth.uid();
  v_is_allowed BOOLEAN := false;
  v_reason TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'Partner báo không đúng / Tách cặp');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations
  WHERE id = p_registration_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REGISTRATION_NOT_FOUND';
  END IF;

  SELECT id, club_id, status INTO v_tour
  FROM public.tournaments
  WHERE id = v_reg.tournament_id;

  IF v_tour.status NOT IN ('registration', 'draft') THEN
    RAISE EXCEPTION 'REGISTRATION_CLOSED';
  END IF;

  -- Check if caller is registrant, player_id's owner, partner_player_id's owner, or tournament manager
  IF v_reg.user_id = v_uid OR public.is_tournament_manager(v_reg.tournament_id) THEN
    v_is_allowed := true;
  ELSIF v_reg.player_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.players WHERE id = v_reg.player_id AND profile_id = v_uid
  ) THEN
    v_is_allowed := true;
  ELSIF v_reg.partner_player_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.players WHERE id = v_reg.partner_player_id AND profile_id = v_uid
  ) THEN
    v_is_allowed := true;
  END IF;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_PAIR_MEMBER';
  END IF;

  UPDATE public.registrations
  SET
    status = 'rejected',
    partner_disputed_at = now(),
    partner_dispute_reason = v_reason
  WHERE id = p_registration_id;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  )
  VALUES (
    v_tour.club_id,
    v_reg.tournament_id,
    v_uid,
    'partner_dispute_registration',
    'registrations',
    p_registration_id,
    jsonb_build_object(
      'category_id', v_reg.category_id,
      'player_id', v_reg.player_id,
      'player_name', v_reg.player_name,
      'partner_player_id', v_reg.partner_player_id,
      'partner_name', v_reg.partner_name,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'registration_id', p_registration_id,
    'unlocked', true,
    'reason', v_reason
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.partner_dispute_registration(UUID, TEXT) TO authenticated;

-- 5. Update get_event_blacklist_public to also return zero-PII active_registrations
CREATE OR REPLACE FUNCTION public.get_event_blacklist_public(
  p_category_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat RECORD;
  v_series_key TEXT;
  v_blacklist JSONB := '[]'::jsonb;
  v_players JSONB := '[]'::jsonb;
  v_active_regs JSONB := '[]'::jsonb;
BEGIN
  SELECT c.id, c.tournament_id, c.draw_rules, t.club_id
  INTO v_cat
  FROM public.categories c
  JOIN public.tournaments t ON t.id = c.tournament_id
  WHERE c.id = p_category_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'category_id', p_category_id,
      'club_id', NULL,
      'draw_rules', '{}'::jsonb,
      'blacklist', '[]'::jsonb,
      'players', '[]'::jsonb,
      'active_registrations', '[]'::jsonb
    );
  END IF;

  v_series_key := NULLIF(TRIM(COALESCE(v_cat.draw_rules->>'blacklist_series_key', '')), '');

  IF v_cat.club_id IS NOT NULL AND v_series_key IS NOT NULL THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'player_a_id', b.player_a_id,
          'player_a_name', COALESCE(pa.name, 'VĐV'),
          'player_b_id', b.player_b_id,
          'player_b_name', COALESCE(pb.name, 'VĐV'),
          'source_season_label', b.source_season_label,
          'source_season_order', b.source_season_order,
          'source_rank', b.source_rank,
          'status', b.status
        )
        ORDER BY b.source_season_order DESC, b.source_rank ASC, b.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_blacklist
    FROM public.club_pair_blacklists b
    LEFT JOIN public.players pa ON pa.id = b.player_a_id
    LEFT JOIN public.players pb ON pb.id = b.player_b_id
    WHERE b.club_id = v_cat.club_id
      AND b.series_key = v_series_key
      AND b.status IN ('active', 'waived');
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
        'id', r.id,
        'player_id', r.player_id,
        'player_name', r.player_name,
        'partner_player_id', r.partner_player_id,
        'partner_name', r.partner_name,
        'pair_mode', COALESCE(r.pair_mode, 'pair'),
        'fee_payment_scope', COALESCE(r.fee_payment_scope, 'pair_combined'),
        'status', r.status
      )
      ORDER BY r.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_active_regs
  FROM public.registrations r
  WHERE r.category_id = p_category_id
    AND r.status IN ('pending', 'approved')
    AND r.merged_into_registration_id IS NULL
    AND r.partner_disputed_at IS NULL;

  RETURN jsonb_build_object(
    'category_id', v_cat.id,
    'club_id', v_cat.club_id,
    'draw_rules', COALESCE(v_cat.draw_rules, '{}'::jsonb),
    'blacklist', v_blacklist,
    'players', v_players,
    'active_registrations', v_active_regs
  );
END;
$$;

-- 6. Enforce Blacklist check inside hot_swap_team_player
CREATE OR REPLACE FUNCTION public.hot_swap_team_player(
  p_tournament_id   uuid,
  p_team_id         uuid,
  p_out_player_name text,
  p_in_player_name  text,
  p_scope           text default 'single_match',
  p_match_id        uuid default null,
  p_out_player_id   uuid default null,
  p_in_player_id    uuid default null,
  p_reason          text default null
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_club_id uuid;
  v_category_id uuid;
  v_sub_id uuid;
  v_teammate_id uuid;
  v_check jsonb;
BEGIN
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament % không tồn tại', p_tournament_id;
  END IF;

  IF NOT public.is_club_admin(v_club_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên CLB mới có quyền thay VĐV';
  END IF;

  IF p_scope NOT IN ('single_match', 'remaining_tournament') THEN
    RAISE EXCEPTION 'Scope không hợp lệ: %', p_scope;
  END IF;

  SELECT category_id INTO v_category_id FROM public.teams WHERE id = p_team_id;

  -- Check Blacklist against remaining active teammate when p_in_player_id is provided
  IF p_in_player_id IS NOT NULL AND v_category_id IS NOT NULL THEN
    SELECT tr.player_id INTO v_teammate_id
    FROM public.team_roster tr
    WHERE tr.team_id = p_team_id
      AND COALESCE(tr.is_active, true) = true
      AND tr.player_id IS NOT NULL
      AND (p_out_player_id IS NULL OR tr.player_id <> p_out_player_id)
      AND lower(trim(COALESCE(tr.player_name, ''))) <> lower(trim(COALESCE(p_out_player_name, '')))
    LIMIT 1;

    IF v_teammate_id IS NOT NULL THEN
      v_check := public.check_pair_blacklist_for_event(
        v_category_id,
        p_in_player_id,
        v_teammate_id
      );
      IF COALESCE((v_check->>'blocked')::boolean, false) THEN
        RAISE EXCEPTION 'PAIR_BLACKLISTED:%:%',
          COALESCE(v_check->>'source_season_label', 'Mùa trước'),
          COALESCE(v_check->>'source_rank', '3');
      END IF;
    END IF;
  END IF;

  INSERT INTO public.match_substitutions (
    tournament_id, match_id, team_id,
    out_player_id, in_player_id,
    out_player_name, in_player_name,
    scope, reason, substituted_by
  )
  VALUES (
    p_tournament_id, p_match_id, p_team_id,
    p_out_player_id, p_in_player_id,
    p_out_player_name, p_in_player_name,
    p_scope, p_reason, auth.uid()
  )
  RETURNING id INTO v_sub_id;

  IF p_scope = 'remaining_tournament' THEN
    UPDATE public.team_roster
    SET is_active = false
    WHERE team_id = p_team_id
      AND (
        (p_out_player_id IS NOT NULL AND player_id = p_out_player_id)
        OR lower(trim(player_name)) = lower(trim(p_out_player_name))
      );

    INSERT INTO public.team_roster (team_id, player_id, player_name, is_active)
    VALUES (p_team_id, p_in_player_id, trim(p_in_player_name), true);

    UPDATE public.teams
    SET name = replace(name, p_out_player_name, trim(p_in_player_name))
    WHERE id = p_team_id
      AND position(p_out_player_name IN name) > 0;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id,
    action, entity_type, entity_id, details
  )
  VALUES (
    v_club_id, p_tournament_id, auth.uid(),
    'hot_swap_player', 'team', p_team_id,
    jsonb_build_object(
      'substitution_id', v_sub_id,
      'match_id', p_match_id,
      'out_player', p_out_player_name,
      'in_player', p_in_player_name,
      'scope', p_scope,
      'reason', p_reason
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'substitution_id', v_sub_id,
    'team_id', p_team_id
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
