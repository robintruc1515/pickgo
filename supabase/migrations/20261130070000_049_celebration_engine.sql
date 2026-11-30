-- Migration 049: PickGo Celebration Engine (AAA Gaming Edition)
-- 100% additive-only. Reuses trophy_awards, title_awards, player_asset_ownership, external_achievements.

-- 1. Global Celebration Admin Configuration
CREATE TABLE IF NOT EXISTS public.celebration_config (
  id               TEXT PRIMARY KEY DEFAULT 'default',
  enabled          BOOLEAN NOT NULL DEFAULT true,
  rarity_durations JSONB NOT NULL DEFAULT '{"COMMON":2000,"RARE":3000,"EPIC":4000,"LEGENDARY":5000,"MYTHIC":8000}'::jsonb,
  event_priorities JSONB NOT NULL DEFAULT '{"CHAMPION_MOMENT":1,"TROPHY_AWARDED":2,"TITLE_UNLOCKED":3,"FRAME_UNLOCKED":4,"ACHIEVEMENT_APPROVED":5}'::jsonb,
  updated_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.celebration_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.celebration_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "celebration_config_select" ON public.celebration_config;
CREATE POLICY "celebration_config_select" ON public.celebration_config FOR SELECT TO authenticated USING (true);

-- 2. User Celebration Preferences (Mute, Volume, Reduced Motion)
CREATE TABLE IF NOT EXISTS public.user_celebration_preferences (
  user_id        UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  muted          BOOLEAN NOT NULL DEFAULT false,
  volume         NUMERIC(3,2) NOT NULL DEFAULT 0.70 CHECK (volume >= 0 AND volume <= 1),
  reduced_motion BOOLEAN NOT NULL DEFAULT false,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_celebration_preferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_celebration_prefs_own" ON public.user_celebration_preferences;
CREATE POLICY "user_celebration_prefs_own"
  ON public.user_celebration_preferences FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 3. Celebration Events Queue & History
CREATE TABLE IF NOT EXISTS public.celebration_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id       UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  user_id         UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type      TEXT NOT NULL CHECK (event_type IN ('CHAMPION_MOMENT', 'TROPHY_AWARDED', 'TITLE_UNLOCKED', 'FRAME_UNLOCKED', 'ACHIEVEMENT_APPROVED')),
  reward_id       UUID,
  source_type     TEXT NOT NULL,
  source_id       UUID NOT NULL,
  rarity          TEXT NOT NULL DEFAULT 'COMMON' CHECK (rarity IN ('COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC')),
  tournament_tier TEXT CHECK (tournament_tier IN ('INTERNAL', 'CLUB', 'CITY', 'NATIONAL', 'INTERNATIONAL')),
  title_level     TEXT CHECK (title_level IN ('BRONZE', 'SILVER', 'GOLD', 'DIAMOND')),
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'acknowledged', 'skipped', 'failed')),
  retry_count     INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at    TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_celebration_events_user_status
  ON public.celebration_events (user_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_celebration_events_player_status
  ON public.celebration_events (player_id, status, created_at ASC);

ALTER TABLE public.celebration_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "celebration_events_select" ON public.celebration_events;
CREATE POLICY "celebration_events_select"
  ON public.celebration_events FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = celebration_events.player_id AND p.profile_id = auth.uid()
    )
  );

-- 4. Helper to enqueue celebration event idempotently
CREATE OR REPLACE FUNCTION public.enqueue_celebration_event(
  p_player_id UUID,
  p_event_type TEXT,
  p_reward_id UUID,
  p_source_type TEXT,
  p_source_id UUID,
  p_rarity TEXT,
  p_tournament_tier TEXT DEFAULT NULL,
  p_title_level TEXT DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::jsonb,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_key TEXT := COALESCE(p_idempotency_key, format('celeb:%s:%s:%s', p_event_type, p_player_id, p_source_id));
  v_id UUID;
  v_rarity TEXT := UPPER(COALESCE(p_rarity, 'COMMON'));
BEGIN
  IF v_rarity = 'UNCOMMON' THEN v_rarity := 'RARE'; END IF;
  IF v_rarity NOT IN ('COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC') THEN
    v_rarity := 'COMMON';
  END IF;

  SELECT profile_id INTO v_user_id FROM public.players WHERE id = p_player_id;

  INSERT INTO public.celebration_events (
    player_id, user_id, event_type, reward_id, source_type, source_id,
    rarity, tournament_tier, title_level, payload, idempotency_key, status
  ) VALUES (
    p_player_id, v_user_id, p_event_type, p_reward_id, p_source_type, p_source_id,
    v_rarity, p_tournament_tier, p_title_level, COALESCE(p_payload, '{}'::jsonb), v_key, 'pending'
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- 5. Triggers for Automatic Enqueueing from Authoritative Backend Tables
CREATE OR REPLACE FUNCTION public.trg_fn_celeb_on_trophy_award()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour_name TEXT;
  v_asset RECORD;
  v_mapped_tier TEXT;
  v_event_type TEXT;
BEGIN
  IF NEW.status <> 'granted' THEN RETURN NEW; END IF;

  SELECT name INTO v_tour_name FROM public.tournaments WHERE id = NEW.tournament_id;
  SELECT name, asset_url, rarity INTO v_asset FROM public.prestige_asset_definitions WHERE asset_key = NEW.asset_key;

  v_mapped_tier := CASE NEW.tier_key
    WHEN 'L1' THEN 'INTERNAL'
    WHEN 'L2' THEN 'CLUB'
    WHEN 'L3' THEN 'CLUB'
    WHEN 'L4' THEN 'CITY'
    WHEN 'L5' THEN 'CITY'
    WHEN 'L6' THEN 'NATIONAL'
    WHEN 'L7' THEN 'NATIONAL'
    WHEN 'L8' THEN 'INTERNATIONAL'
    ELSE 'CLUB'
  END;

  v_event_type := CASE WHEN NEW.placement = 1 THEN 'CHAMPION_MOMENT' ELSE 'TROPHY_AWARDED' END;

  PERFORM public.enqueue_celebration_event(
    NEW.player_id,
    v_event_type,
    NEW.id,
    'trophy_award',
    NEW.tournament_id,
    COALESCE(v_asset.rarity, CASE WHEN NEW.placement = 1 THEN 'LEGENDARY' ELSE 'RARE' END),
    v_mapped_tier,
    NULL,
    jsonb_build_object(
      'title', COALESCE(v_asset.name, 'Cúp Giải Đấu'),
      'tournament_name', v_tour_name,
      'placement', NEW.placement,
      'tier_key', NEW.tier_key,
      'asset_key', NEW.asset_key,
      'asset_url', v_asset.asset_url
    ),
    format('celeb:trophy:%s:%s:%s', NEW.tournament_id, NEW.player_id, NEW.placement)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_celeb_on_trophy_award ON public.trophy_awards;
CREATE TRIGGER trg_celeb_on_trophy_award
  AFTER INSERT ON public.trophy_awards
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_celeb_on_trophy_award();

CREATE OR REPLACE FUNCTION public.trg_fn_celeb_on_title_award()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_def RECORD;
  v_club_name TEXT;
BEGIN
  IF NEW.status <> 'approved' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN RETURN NEW; END IF;

  SELECT name, rarity, icon_asset INTO v_def FROM public.title_definitions WHERE id = NEW.title_definition_id;
  IF NEW.club_id IS NOT NULL THEN
    SELECT name INTO v_club_name FROM public.clubs WHERE id = NEW.club_id;
  END IF;

  PERFORM public.enqueue_celebration_event(
    NEW.player_id,
    'TITLE_UNLOCKED',
    NEW.id,
    'title_award',
    NEW.id,
    COALESCE(v_def.rarity, 'COMMON'),
    NULL,
    NULL,
    jsonb_build_object(
      'title', COALESCE(v_def.name, 'Danh hiệu PickGo'),
      'icon_asset', v_def.icon_asset,
      'scope_type', NEW.scope_type,
      'club_name', v_club_name,
      'reason', NEW.reason
    ),
    format('celeb:title:%s', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_celeb_on_title_award ON public.title_awards;
CREATE TRIGGER trg_celeb_on_title_award
  AFTER INSERT OR UPDATE ON public.title_awards
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_celeb_on_title_award();

CREATE OR REPLACE FUNCTION public.trg_fn_celeb_on_frame_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset RECORD;
BEGIN
  IF NEW.status <> 'active' THEN RETURN NEW; END IF;
  SELECT name, rarity, asset_url INTO v_asset FROM public.prestige_asset_definitions WHERE asset_key = NEW.asset_key;

  PERFORM public.enqueue_celebration_event(
    NEW.player_id,
    'FRAME_UNLOCKED',
    NEW.id,
    'player_asset_ownership',
    NEW.id,
    COALESCE(v_asset.rarity, 'RARE'),
    NULL,
    NULL,
    jsonb_build_object(
      'title', COALESCE(v_asset.name, 'Khung Avatar Mới'),
      'asset_key', NEW.asset_key,
      'asset_url', v_asset.asset_url
    ),
    format('celeb:frame:%s:%s', NEW.player_id, NEW.asset_key)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_celeb_on_frame_ownership ON public.player_asset_ownership;
CREATE TRIGGER trg_celeb_on_frame_ownership
  AFTER INSERT ON public.player_asset_ownership
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_celeb_on_frame_ownership();

CREATE OR REPLACE FUNCTION public.trg_fn_celeb_on_achievement_approved()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.verification_status <> 'verified' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.verification_status = 'verified' THEN RETURN NEW; END IF;

  PERFORM public.enqueue_celebration_event(
    NEW.player_id,
    'ACHIEVEMENT_APPROVED',
    NEW.id,
    'external_achievement',
    NEW.id,
    'RARE',
    NULL,
    NULL,
    jsonb_build_object(
      'title', NEW.event_name,
      'result', NEW.result,
      'event_date', NEW.event_date
    ),
    format('celeb:ach:%s', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_celeb_on_achievement_approved ON public.external_achievements;
CREATE TRIGGER trg_celeb_on_achievement_approved
  AFTER INSERT OR UPDATE ON public.external_achievements
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_celeb_on_achievement_approved();

-- 6. Client & Admin RPCs for Celebration Lifecycle
CREATE OR REPLACE FUNCTION public.acknowledge_celebration_event(
  p_event_id UUID,
  p_status TEXT DEFAULT 'acknowledged'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_status NOT IN ('delivered', 'acknowledged', 'skipped') THEN
    RAISE EXCEPTION 'INVALID_CELEBRATION_STATUS';
  END IF;

  UPDATE public.celebration_events ce
  SET status = p_status,
      delivered_at = COALESCE(ce.delivered_at, now()),
      acknowledged_at = CASE WHEN p_status IN ('acknowledged', 'skipped') THEN COALESCE(ce.acknowledged_at, now()) ELSE ce.acknowledged_at END
  WHERE ce.id = p_event_id
    AND (
      ce.user_id = v_me
      OR EXISTS (SELECT 1 FROM public.players p WHERE p.id = ce.player_id AND p.profile_id = v_me)
    );

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_user_celebration_preferences(
  p_muted BOOLEAN DEFAULT NULL,
  p_volume NUMERIC DEFAULT NULL,
  p_reduced_motion BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  INSERT INTO public.user_celebration_preferences (user_id, muted, volume, reduced_motion, updated_at)
  VALUES (
    v_me,
    COALESCE(p_muted, false),
    COALESCE(p_volume, 0.70),
    COALESCE(p_reduced_motion, false),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET muted = COALESCE(p_muted, user_celebration_preferences.muted),
      volume = COALESCE(p_volume, user_celebration_preferences.volume),
      reduced_motion = COALESCE(p_reduced_motion, user_celebration_preferences.reduced_motion),
      updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_celebration_config(
  p_enabled BOOLEAN DEFAULT NULL,
  p_rarity_durations JSONB DEFAULT NULL,
  p_event_priorities JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  UPDATE public.celebration_config
  SET enabled = COALESCE(p_enabled, enabled),
      rarity_durations = COALESCE(p_rarity_durations, rarity_durations),
      event_priorities = COALESCE(p_event_priorities, event_priorities),
      updated_by = v_me,
      updated_at = now()
  WHERE id = 'default';

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.retry_failed_celebration_event(
  p_event_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_SUPER_ADMIN_ONLY';
  END IF;

  UPDATE public.celebration_events
  SET status = 'pending',
      retry_count = retry_count + 1,
      last_error = NULL
  WHERE id = p_event_id AND status = 'failed';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_celebration_event(UUID, TEXT, UUID, TEXT, UUID, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.acknowledge_celebration_event(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_celebration_event(UUID, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.update_user_celebration_preferences(BOOLEAN, NUMERIC, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_user_celebration_preferences(BOOLEAN, NUMERIC, BOOLEAN) TO authenticated;
REVOKE ALL ON FUNCTION public.update_celebration_config(BOOLEAN, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_celebration_config(BOOLEAN, JSONB, JSONB) TO authenticated;
REVOKE ALL ON FUNCTION public.retry_failed_celebration_event(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retry_failed_celebration_event(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
