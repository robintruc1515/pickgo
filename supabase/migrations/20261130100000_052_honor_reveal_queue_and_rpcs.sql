-- Migration 052: Honor Reveal Queue, Triggers & Server-Authoritative RPCs (Additive-Only)
-- Enhances public.title_notifications to support both approved title_awards and
-- granted/awarded club_award_grants with idempotency_key & metadata, and adds
-- get_uncelebrated_honors() + mark_honor_celebrated(p_notification_id).

-- 1. Extend public.title_notifications safely (additive-only)
ALTER TABLE public.title_notifications
  ALTER COLUMN title_award_id DROP NOT NULL;

ALTER TABLE public.title_notifications
  ADD COLUMN IF NOT EXISTS club_award_grant_id UUID REFERENCES public.club_award_grants(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS celebrated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_title_notifications_idempotency
  ON public.title_notifications (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_title_notifications_uncelebrated
  ON public.title_notifications (player_id, delivered_at DESC)
  WHERE celebrated_at IS NULL;

-- 2. Trigger: enqueue uncelebrated honor when title_awards becomes approved
CREATE OR REPLACE FUNCTION public.trg_fn_enqueue_honor_on_title_award()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    INSERT INTO public.title_notifications (
      player_id,
      title_award_id,
      channel,
      celebrated_at,
      idempotency_key,
      metadata
    )
    VALUES (
      NEW.player_id,
      NEW.id,
      'in_app',
      NULL,
      'title_award:' || NEW.id::text,
      jsonb_build_object('source', 'title_award', 'scope_type', NEW.scope_type)
    )
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enqueue_honor_on_title_award ON public.title_awards;
CREATE TRIGGER trg_enqueue_honor_on_title_award
  AFTER INSERT OR UPDATE OF status ON public.title_awards
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_enqueue_honor_on_title_award();

-- 3. Trigger: enqueue uncelebrated honor when club_award_grants becomes granted/awarded
CREATE OR REPLACE FUNCTION public.trg_fn_enqueue_honor_on_club_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.grant_status IN ('granted', 'awarded')
     AND (TG_OP = 'INSERT' OR OLD.grant_status IS DISTINCT FROM NEW.grant_status) THEN
    INSERT INTO public.title_notifications (
      player_id,
      club_award_grant_id,
      channel,
      celebrated_at,
      idempotency_key,
      metadata
    )
    VALUES (
      NEW.player_id,
      NEW.id,
      'in_app',
      NULL,
      'club_award_grant:' || NEW.id::text,
      jsonb_build_object('source', 'club_award_grant', 'club_id', NEW.club_id)
    )
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enqueue_honor_on_club_grant ON public.club_award_grants;
CREATE TRIGGER trg_enqueue_honor_on_club_grant
  AFTER INSERT OR UPDATE OF grant_status ON public.club_award_grants
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_enqueue_honor_on_club_grant();

-- 4. RPC: get_uncelebrated_honors() — returns up to 5 newest uncelebrated honors for auth.uid()
CREATE OR REPLACE FUNCTION public.get_uncelebrated_honors()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_active_frame_key TEXT;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT paf.asset_key INTO v_active_frame_key
  FROM public.player_active_frame paf
  WHERE paf.user_id = v_uid
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(item ORDER BY delivered_at ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      tn.delivered_at,
      jsonb_build_object(
        'notification_id', tn.id,
        'kind', CASE WHEN tn.club_award_grant_id IS NOT NULL THEN 'club_award_grant' ELSE 'title_award' END,
        'award_id', COALESCE(tn.title_award_id, tn.club_award_grant_id),
        'title_name', COALESCE(td.name, cac.name, 'Danh hiệu PickGo'),
        'rarity', COALESCE(td.rarity, CASE WHEN cac.award_type = 'trophy' THEN 'legendary' WHEN cac.award_type = 'medal' THEN 'rare' ELSE 'epic' END, 'common'),
        'award_type', COALESCE(cac.award_type, 'title'),
        'club_id', COALESCE(ta.club_id, cag.club_id),
        'club_name', COALESCE(c_ta.name, c_cag.name, 'PickGo Pickleball'),
        'reason', COALESCE(ta.reason, cag.note),
        'awarded_at', COALESCE(ta.awarded_at, cag.granted_at, tn.delivered_at),
        'active_frame_key', v_active_frame_key,
        'unlocked_frame', CASE
          WHEN pad.asset_key IS NOT NULL THEN jsonb_build_object(
            'asset_key', pad.asset_key,
            'name', pad.name,
            'rarity', pad.rarity,
            'asset_url', pad.asset_url
          )
          ELSE NULL
        END
      ) AS item
    FROM public.title_notifications tn
    JOIN public.players pl ON pl.id = tn.player_id AND pl.profile_id = v_uid
    LEFT JOIN public.title_awards ta ON ta.id = tn.title_award_id
    LEFT JOIN public.title_definitions td ON td.id = ta.title_definition_id
    LEFT JOIN public.clubs c_ta ON c_ta.id = ta.club_id
    LEFT JOIN public.club_award_grants cag ON cag.id = tn.club_award_grant_id
    LEFT JOIN public.club_award_catalog cac ON cac.id = cag.catalog_award_id
    LEFT JOIN public.clubs c_cag ON c_cag.id = cag.club_id
    LEFT JOIN public.player_asset_ownership pao
      ON pao.source_title_award_id = ta.id AND pao.status = 'active'
    LEFT JOIN public.prestige_asset_definitions pad
      ON pad.asset_key = pao.asset_key AND pad.asset_kind = 'avatar_frame'
    WHERE tn.celebrated_at IS NULL
      AND (
        (tn.title_award_id IS NOT NULL AND ta.status = 'approved')
        OR (tn.club_award_grant_id IS NOT NULL AND cag.grant_status IN ('granted', 'awarded'))
      )
    ORDER BY tn.delivered_at DESC
    LIMIT 5
  ) sub;

  RETURN v_items;
END;
$$;

REVOKE ALL ON FUNCTION public.get_uncelebrated_honors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_uncelebrated_honors() TO authenticated;

-- 5. RPC: mark_honor_celebrated(p_notification_id UUID)
CREATE OR REPLACE FUNCTION public.mark_honor_celebrated(
  p_notification_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_updated INT := 0;
BEGIN
  IF v_uid IS NULL OR p_notification_id IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.title_notifications tn
  SET celebrated_at = now()
  FROM public.players p
  WHERE tn.id = p_notification_id
    AND tn.player_id = p.id
    AND p.profile_id = v_uid
    AND tn.celebrated_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_honor_celebrated(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_honor_celebrated(UUID) TO authenticated;

-- Enable realtime on title_notifications if publication exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.title_notifications;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
