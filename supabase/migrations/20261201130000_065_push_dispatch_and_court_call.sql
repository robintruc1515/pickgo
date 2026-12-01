-- Migration 065: Lock-screen Web Push dispatch tracking, push_subscriptions hardening, and match court_call trigger
-- 100% additive migration (no db reset, no edits to prior migrations).

-- 1) Track push dispatch timestamp on user_notifications
ALTER TABLE public.user_notifications
  ADD COLUMN IF NOT EXISTS push_dispatched_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_user_notifications_push_pending
  ON public.user_notifications (created_at DESC)
  WHERE push_dispatched_at IS NULL AND is_read = false;

-- 2) Ensure push_subscriptions has is_active, last_used_at, and upsert_push_subscription RPC
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
  ON public.push_subscriptions (user_id)
  WHERE is_active = true;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_own_all ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_all
  ON public.push_subscriptions
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.upsert_push_subscription(
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_user_agent TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.push_subscriptions (
    user_id, endpoint, p256dh, auth, user_agent, is_active, updated_at
  ) VALUES (
    v_uid, p_endpoint, p_p256dh, p_auth, p_user_agent, true, now()
  )
  ON CONFLICT (endpoint) DO UPDATE
  SET user_id = EXCLUDED.user_id,
      p256dh = EXCLUDED.p256dh,
      auth = EXCLUDED.auth,
      user_agent = COALESCE(EXCLUDED.user_agent, public.push_subscriptions.user_agent),
      is_active = true,
      updated_at = now()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_push_subscription(TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 3) Support per-club mute flag for club_announcement push filtering
ALTER TABLE public.club_members
  ADD COLUMN IF NOT EXISTS is_muted BOOLEAN NOT NULL DEFAULT false;

-- 4) Trigger court_call notifications when BTC calls a match to a court
ALTER TYPE public.match_status ADD VALUE IF NOT EXISTS 'calling';

CREATE OR REPLACE FUNCTION public.trg_fn_notify_match_court_call()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_status_text TEXT := NEW.status::text;
  v_old_status_text TEXT := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status::text ELSE NULL END;
  v_is_calling BOOLEAN;
  v_court_label TEXT := 'Sân thi đấu';
  v_tour RECORD;
  v_player RECORD;
  v_court_key TEXT := COALESCE(NEW.court_id::text, '');
BEGIN
  v_is_calling := (
    v_status_text = 'calling'
    OR (v_status_text = 'in_progress' AND NEW.court_id IS NOT NULL)
  );

  IF NOT v_is_calling THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND v_old_status_text IS NOT DISTINCT FROM v_status_text
     AND OLD.court_id IS NOT DISTINCT FROM NEW.court_id THEN
    RETURN NEW;
  END IF;

  IF NEW.court_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(name), ''), 'Sân thi đấu')
    INTO v_court_label
    FROM public.courts
    WHERE id = NEW.court_id;
  END IF;

  SELECT id, club_id, name, slug
  INTO v_tour
  FROM public.tournaments
  WHERE id = NEW.tournament_id;

  FOR v_player IN
    SELECT DISTINCT p.profile_id AS user_id
    FROM public.team_players tp
    JOIN public.players p ON p.id = tp.player_id
    WHERE tp.team_id IN (NEW.team1_id, NEW.team2_id)
      AND p.profile_id IS NOT NULL
  LOOP
    -- Anti-spam: skip duplicate court_call within 2 minutes for same match & court
    IF NOT EXISTS (
      SELECT 1
      FROM public.user_notifications un
      WHERE un.recipient_user_id = v_player.user_id
        AND un.type = 'court_call'
        AND un.entity_id = NEW.id
        AND COALESCE(un.metadata->>'court_id', '') = v_court_key
        AND un.created_at >= now() - interval '2 minutes'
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
        v_player.user_id,
        NULL,
        1,
        v_tour.club_id,
        'court_call',
        'tournament',
        'match',
        NEW.id,
        'court_call:' || NEW.id::text || ':' || v_court_key,
        format('📢 Gọi vào %s — Trận của bạn sắp bắt đầu', v_court_label),
        format('Mời bạn di chuyển ra sân ngay để thi đấu tại %s.', COALESCE(NULLIF(TRIM(v_tour.name), ''), 'giải đấu')),
        '/live/' || COALESCE(NULLIF(TRIM(v_tour.slug), ''), NEW.tournament_id::text),
        jsonb_build_object(
          'court_id', NEW.court_id,
          'court_name', v_court_label,
          'tournament_id', NEW.tournament_id
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_match_court_call ON public.matches;
CREATE TRIGGER trg_notify_match_court_call
  AFTER INSERT OR UPDATE OF status, court_id ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_match_court_call();

NOTIFY pgrst, 'reload schema';
