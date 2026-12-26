-- =============================================================================
-- Migration 194: Zalo Poll ↔ Social Open-Play Sync & Player Self-Claim
-- 100% Additive-Only — Idempotent re-sync, UUID audit logs, anti-hijack claim
-- =============================================================================

-- 1. Extend public.social_session_entries
ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS source_channel TEXT NOT NULL DEFAULT 'app';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.social_session_entries'::regclass
      AND conname = 'social_session_entries_source_channel_check'
  ) THEN
    ALTER TABLE public.social_session_entries
      ADD CONSTRAINT social_session_entries_source_channel_check
      CHECK (source_channel IN ('app', 'public_link', 'staff_counter', 'zalo_poll'));
  END IF;
END $$;

ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS zalo_display_name TEXT;

ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS voted_option_labels TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.social_session_entries
  ADD COLUMN IF NOT EXISTS is_flexible_tier BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_social_entries_session_zalo_name
  ON public.social_session_entries (session_id, lower(trim(display_name)));

-- 2. RPC 1: bulk_sync_social_entries_from_zalo
CREATE OR REPLACE FUNCTION public.bulk_sync_social_entries_from_zalo(
  p_session_id UUID,
  p_entries JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.social_sessions%ROWTYPE;
  v_active_count INTEGER := 0;
  v_inserted INTEGER := 0;
  v_updated_existing INTEGER := 0;
  v_waitlist INTEGER := 0;
  v_skipped INTEGER := 0;
  v_elem JSONB;
  v_display_name TEXT;
  v_zalo_name TEXT;
  v_player_id UUID;
  v_user_id UUID;
  v_gender TEXT;
  v_tier INTEGER;
  v_voted_labels TEXT[];
  v_flexible BOOLEAN;
  v_is_member BOOLEAN;
  v_fee NUMERIC(12,0);
  v_checkin_status TEXT;
  v_existing public.social_session_entries%ROWTYPE;
  v_latest_entries JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_session
  FROM public.social_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_club_staff(v_session.club_id)
    OR public.is_club_venue_host(v_session.club_id)
    OR public.is_platform_admin()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_STAFF_ONLY';
  END IF;

  IF v_session.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF jsonb_typeof(p_entries) <> 'array'
     OR jsonb_array_length(p_entries) < 1
     OR jsonb_array_length(p_entries) > 120 THEN
    RAISE EXCEPTION 'INVALID_ENTRIES_PAYLOAD';
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.social_session_entries
  WHERE session_id = p_session_id
    AND checkin_status NOT IN ('cancelled', 'left', 'waitlist');

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_entries)
  LOOP
    v_display_name := btrim(COALESCE(v_elem->>'display_name', ''));
    IF v_display_name = '' THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_zalo_name := COALESCE(
      NULLIF(btrim(COALESCE(v_elem->>'zalo_display_name', '')), ''),
      v_display_name
    );

    v_player_id := CASE
      WHEN NULLIF(btrim(COALESCE(v_elem->>'player_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_elem->>'player_id')::uuid
      ELSE NULL
    END;

    v_user_id := CASE
      WHEN NULLIF(btrim(COALESCE(v_elem->>'user_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_elem->>'user_id')::uuid
      ELSE NULL
    END;

    v_gender := lower(NULLIF(btrim(COALESCE(v_elem->>'gender', '')), ''));
    IF v_gender NOT IN ('male', 'female', 'other') THEN
      v_gender := NULL;
    END IF;

    v_tier := COALESCE((v_elem->>'skill_tier')::integer, 2);
    IF v_tier < 1 THEN v_tier := 1; END IF;
    IF v_tier > 4 THEN v_tier := 4; END IF;

    IF jsonb_typeof(v_elem->'voted_option_labels') = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT btrim(val)), ARRAY[]::text[])
      INTO v_voted_labels
      FROM jsonb_array_elements_text(v_elem->'voted_option_labels') AS val
      WHERE btrim(val) <> '';
    ELSE
      v_voted_labels := ARRAY[]::text[];
    END IF;

    v_flexible := COALESCE((v_elem->>'is_flexible_tier')::boolean, false)
      OR (array_length(v_voted_labels, 1) >= 2);

    -- Check for existing active row in this session (idempotent re-sync)
    SELECT * INTO v_existing
    FROM public.social_session_entries e
    WHERE e.session_id = p_session_id
      AND e.checkin_status <> 'cancelled'
      AND (
        (v_user_id IS NOT NULL AND e.user_id = v_user_id)
        OR (v_player_id IS NOT NULL AND e.player_id = v_player_id)
        OR lower(trim(COALESCE(e.zalo_display_name, ''))) = lower(trim(v_zalo_name))
        OR lower(trim(e.display_name)) = lower(trim(v_display_name))
      )
    ORDER BY (e.user_id IS NOT NULL) DESC, e.created_at ASC
    LIMIT 1;

    IF FOUND THEN
      -- Re-sync safely: NEVER reset checkin_status, payment_status, games_played, queue_joined_at, fee_amount
      UPDATE public.social_session_entries
      SET
        voted_option_labels = ARRAY(
          SELECT DISTINCT x
          FROM unnest(COALESCE(voted_option_labels, '{}'::text[]) || COALESCE(v_voted_labels, '{}'::text[])) AS x
          WHERE btrim(x) <> ''
        ),
        is_flexible_tier = (COALESCE(is_flexible_tier, false) OR v_flexible),
        zalo_display_name = COALESCE(zalo_display_name, v_zalo_name)
      WHERE id = v_existing.id;

      v_updated_existing := v_updated_existing + 1;
    ELSE
      v_is_member := (
        v_user_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.club_members cm
          WHERE cm.club_id = v_session.club_id
            AND cm.user_id = v_user_id
            AND cm.status = 'active'
        )
      ) OR (COALESCE((v_elem->>'is_guest')::boolean, true) = false);

      v_fee := CASE WHEN v_is_member THEN v_session.member_fee ELSE v_session.guest_fee END;
      v_checkin_status := CASE
        WHEN v_active_count >= v_session.max_players THEN 'waitlist'
        ELSE 'registered'
      END;

      INSERT INTO public.social_session_entries (
        session_id,
        club_id,
        player_id,
        user_id,
        display_name,
        zalo_display_name,
        gender,
        is_guest,
        skill_tier,
        source_channel,
        voted_option_labels,
        is_flexible_tier,
        checkin_status,
        payment_status,
        fee_amount
      )
      VALUES (
        p_session_id,
        v_session.club_id,
        v_player_id,
        v_user_id,
        v_display_name,
        v_zalo_name,
        v_gender,
        NOT v_is_member,
        v_tier,
        'zalo_poll',
        COALESCE(v_voted_labels, '{}'::text[]),
        v_flexible,
        v_checkin_status,
        'unpaid',
        v_fee
      );

      v_inserted := v_inserted + 1;
      IF v_checkin_status = 'waitlist' THEN
        v_waitlist := v_waitlist + 1;
      ELSE
        v_active_count := v_active_count + 1;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_session.club_id,
    v_uid,
    'sync_social_entries_from_zalo',
    'social_session',
    p_session_id,
    jsonb_build_object(
      'inserted_count', v_inserted,
      'updated_existing_count', v_updated_existing,
      'waitlist_count', v_waitlist,
      'skipped_count', v_skipped
    )
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.games_played ASC, e.queue_joined_at ASC), '[]'::jsonb)
  INTO v_latest_entries
  FROM public.social_session_entries e
  WHERE e.session_id = p_session_id
    AND e.checkin_status <> 'cancelled';

  RETURN jsonb_build_object(
    'inserted_count', v_inserted,
    'updated_existing_count', v_updated_existing,
    'waitlist_count', v_waitlist,
    'skipped_count', v_skipped,
    'entries', v_latest_entries
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_sync_social_entries_from_zalo(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_sync_social_entries_from_zalo(UUID, JSONB) TO authenticated;

-- 3. RPC 2: claim_social_session_zalo_entry
CREATE OR REPLACE FUNCTION public.claim_social_session_zalo_entry(
  p_entry_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_entry public.social_session_entries%ROWTYPE;
  v_session public.social_sessions%ROWTYPE;
  v_updated public.social_session_entries%ROWTYPE;
  v_profile_name TEXT := NULL;
  v_profile_gender TEXT := NULL;
  v_player_id UUID := NULL;
  v_verified_tier INTEGER := NULL;
  v_is_member BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_entry
  FROM public.social_session_entries
  WHERE id = p_entry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTRY_NOT_FOUND';
  END IF;

  SELECT * INTO v_session
  FROM public.social_sessions
  WHERE id = v_entry.session_id;

  IF NOT FOUND OR v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  IF v_entry.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'ENTRY_ALREADY_CLAIMED: Suất này đã có người xác nhận';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.social_session_entries e
    WHERE e.session_id = v_entry.session_id
      AND e.user_id = v_uid
      AND e.checkin_status <> 'cancelled'
      AND e.id <> p_entry_id
  ) THEN
    RAISE EXCEPTION 'ALREADY_IN_SESSION: Tài khoản của bạn đã có tên trong ca này';
  END IF;

  SELECT
    COALESCE(NULLIF(btrim(pr.display_name), ''), NULLIF(btrim(pr.name), ''), NULLIF(btrim(pr.full_name), '')),
    CASE WHEN pr.gender::text IN ('male', 'female', 'other') THEN pr.gender::text ELSE NULL END
  INTO v_profile_name, v_profile_gender
  FROM public.profiles pr
  WHERE pr.id = v_uid;

  SELECT pl.id INTO v_player_id
  FROM public.players pl
  WHERE pl.profile_id = v_uid
    AND (pl.club_id = v_entry.club_id)
  ORDER BY pl.created_at ASC
  LIMIT 1;

  IF v_player_id IS NULL THEN
    SELECT pl.id INTO v_player_id
    FROM public.players pl
    WHERE pl.profile_id = v_uid
    ORDER BY pl.created_at ASC
    LIMIT 1;
  END IF;

  SELECT b.tier_order INTO v_verified_tier
  FROM public.player_skill_badges b
  WHERE b.club_id = v_entry.club_id
    AND b.profile_id = v_uid
    AND b.tier_order BETWEEN 1 AND 4
  LIMIT 1;

  v_is_member := public.is_club_member(v_entry.club_id);

  UPDATE public.social_session_entries
  SET
    user_id = v_uid,
    player_id = COALESCE(v_player_id, player_id),
    zalo_display_name = COALESCE(zalo_display_name, v_entry.display_name),
    display_name = COALESCE(NULLIF(v_profile_name, ''), display_name),
    gender = COALESCE(v_profile_gender, gender),
    is_guest = NOT v_is_member,
    fee_amount = CASE
      WHEN payment_status = 'unpaid' AND v_is_member THEN v_session.member_fee
      ELSE fee_amount
    END,
    skill_tier = COALESCE(v_verified_tier, skill_tier)
  WHERE id = p_entry_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_entry.club_id,
    v_uid,
    'claim_social_zalo_entry',
    'social_session_entry',
    p_entry_id,
    jsonb_build_object(
      'session_id', v_entry.session_id,
      'zalo_display_name', v_updated.zalo_display_name,
      'claimed_display_name', v_updated.display_name,
      'is_member', v_is_member,
      'verified_tier', v_verified_tier
    )
  );

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_social_session_zalo_entry(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_social_session_zalo_entry(UUID) TO authenticated;

-- 4. Update get_public_social_session_board to expose non-PII Zalo sync fields
CREATE OR REPLACE FUNCTION public.get_public_social_session_board(
  p_public_slug TEXT DEFAULT NULL,
  p_session_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.social_sessions%ROWTYPE;
  v_club RECORD;
  v_courts JSONB := '[]'::jsonb;
  v_entries JSONB := '[]'::jsonb;
  v_matches JSONB := '[]'::jsonb;
  v_payment_channel JSONB := NULL;
  v_canteen_items JSONB := '[]'::jsonb;
  v_recent_orders JSONB := '[]'::jsonb;
BEGIN
  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE id = p_session_id;
  ELSIF p_public_slug IS NOT NULL THEN
    SELECT * INTO v_session FROM public.social_sessions WHERE public_slug = p_public_slug;
  END IF;

  IF v_session.id IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF NOT v_session.allow_public_dropin AND NOT (public.is_club_member(v_session.club_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object('found', false, 'reason', 'PRIVATE_SESSION');
  END IF;

  SELECT id, name, slug, logo_url, location_label, home_venue_name, is_venue_owner
  INTO v_club
  FROM public.clubs
  WHERE id = v_session.club_id;

  SELECT jsonb_build_object(
    'channel_type', c.channel_type,
    'bank_name', c.label,
    'decoded_bank_bin', c.decoded_bank_bin,
    'decoded_account_no', c.decoded_account_no,
    'account_name', c.account_holder_name,
    'qr_image_url', c.original_qr_storage_path
  )
  INTO v_payment_channel
  FROM public.club_payment_channels c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
  ORDER BY c.is_default DESC, c.created_at ASC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'court_number', c.court_number,
      'name', c.name,
      'surface_type', c.surface_type,
      'status', c.status,
      'min_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'min_tier')::int, c.min_skill_tier),
      'max_skill_tier', COALESCE((v_session.court_tier_overrides->(c.id::text)->>'max_tier')::int, c.max_skill_tier),
      'override_label', v_session.court_tier_overrides->(c.id::text)->>'label',
      'is_active', c.is_active,
      'sort_order', c.sort_order
    ) ORDER BY c.sort_order, c.court_number
  ), '[]'::jsonb)
  INTO v_courts
  FROM public.club_courts c
  WHERE c.club_id = v_session.club_id
    AND c.is_active = true
    AND (
      array_length(v_session.active_court_ids, 1) IS NULL
      OR c.id = ANY(v_session.active_court_ids)
    );

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'user_id', e.user_id,
      'display_name', e.display_name,
      'zalo_display_name', e.zalo_display_name,
      'source_channel', e.source_channel,
      'voted_option_labels', COALESCE(e.voted_option_labels, '{}'::text[]),
      'is_flexible_tier', COALESCE(e.is_flexible_tier, false),
      'gender', e.gender,
      'is_guest', e.is_guest,
      'skill_tier', e.skill_tier,
      'checkin_status', e.checkin_status,
      'games_played', e.games_played,
      'consecutive_wins', e.consecutive_wins,
      'queue_joined_at', e.queue_joined_at,
      'last_match_ended_at', e.last_match_ended_at
    ) ORDER BY e.games_played ASC, e.queue_joined_at ASC
  ), '[]'::jsonb)
  INTO v_entries
  FROM public.social_session_entries e
  WHERE e.session_id = v_session.id
    AND e.checkin_status NOT IN ('cancelled', 'left');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'court_id', m.court_id,
      'round_number', m.round_number,
      'team_a_entry_ids', m.team_a_entry_ids,
      'team_b_entry_ids', m.team_b_entry_ids,
      'score_a', m.score_a,
      'score_b', m.score_b,
      'winner_side', m.winner_side,
      'status', m.status,
      'started_at', m.started_at,
      'ended_at', m.ended_at
    ) ORDER BY m.started_at DESC
  ), '[]'::jsonb)
  INTO v_matches
  FROM public.social_court_matches m
  WHERE m.session_id = v_session.id
    AND m.status IN ('calling', 'playing', 'completed');

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'name', i.name,
      'category', i.category,
      'price_vnd', i.price_vnd,
      'unit_label', i.unit_label,
      'image_url', i.image_url,
      'is_available', i.is_available
    ) ORDER BY i.sort_order, i.created_at
  ), '[]'::jsonb)
  INTO v_canteen_items
  FROM public.club_canteen_items i
  WHERE i.club_id = v_session.club_id
    AND i.is_active = true
    AND i.is_available = true;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'entry_id', o.entry_id,
      'ordered_by_user_id', o.ordered_by_user_id,
      'customer_name', o.customer_name,
      'delivery_location_label', o.delivery_location_label,
      'total_amount_vnd', o.total_amount_vnd,
      'status', o.status,
      'payment_status', o.payment_status,
      'created_at', o.created_at,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name_snapshot', oi.item_name_snapshot,
          'unit_price_vnd', oi.unit_price_vnd,
          'quantity', oi.quantity,
          'line_total_vnd', oi.line_total_vnd
        ))
        FROM public.social_drink_order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    ) ORDER BY o.created_at DESC
  ), '[]'::jsonb)
  INTO v_recent_orders
  FROM public.social_drink_orders o
  WHERE o.session_id = v_session.id;

  RETURN jsonb_build_object(
    'found', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'name', v_club.name,
      'slug', v_club.slug,
      'logo_url', v_club.logo_url,
      'location_label', COALESCE(v_club.home_venue_name, v_club.location_label),
      'is_venue_owner', COALESCE(v_club.is_venue_owner, false)
    ),
    'payment_channel', v_payment_channel,
    'session', jsonb_build_object(
      'id', v_session.id,
      'club_id', v_session.club_id,
      'title', v_session.title,
      'session_date', v_session.session_date,
      'start_time', v_session.start_time,
      'end_time', v_session.end_time,
      'max_players', v_session.max_players,
      'member_fee', v_session.member_fee,
      'guest_fee', v_session.guest_fee,
      'allow_public_dropin', v_session.allow_public_dropin,
      'public_slug', v_session.public_slug,
      'matching_mode', v_session.matching_mode,
      'rotation_rule', v_session.rotation_rule,
      'target_score', v_session.target_score,
      'status', v_session.status
    ),
    'courts', v_courts,
    'entries', v_entries,
    'matches', v_matches,
    'canteen_items', v_canteen_items,
    'recent_orders', v_recent_orders
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_social_session_board(TEXT, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
