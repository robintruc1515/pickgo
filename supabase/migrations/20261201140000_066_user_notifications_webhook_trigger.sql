-- Migration 066: Automatic pg_net Webhook Trigger from public.user_notifications to /api/push/dispatch
-- 100% additive migration (no secrets stored in migration SQL).

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.internal_webhook_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lock down table completely from client roles (only SECURITY DEFINER functions / postgres can read)
ALTER TABLE public.internal_webhook_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.internal_webhook_config FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_dispatch_user_notification_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
  v_payload JSONB;
BEGIN
  IF NEW.type NOT IN ('court_call', 'tournament_invite', 'mention', 'club_announcement') THEN
    RETURN NEW;
  END IF;

  IF NEW.is_read = true OR NEW.push_dispatched_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT value INTO v_url FROM public.internal_webhook_config WHERE key = 'push_dispatch_url';
  SELECT value INTO v_secret FROM public.internal_webhook_config WHERE key = 'push_webhook_secret';

  IF v_url IS NULL OR v_secret IS NULL OR v_url = '' OR v_secret = '' THEN
    RETURN NEW;
  END IF;

  v_payload := jsonb_build_object(
    'type', 'INSERT',
    'table', 'user_notifications',
    'record', jsonb_build_object(
      'id', NEW.id,
      'recipient_user_id', NEW.recipient_user_id,
      'club_id', NEW.club_id,
      'type', NEW.type,
      'title', NEW.title,
      'body', NEW.body,
      'target_url', NEW.target_url,
      'is_read', NEW.is_read,
      'push_dispatched_at', NEW.push_dispatched_at,
      'entity_id', NEW.entity_id
    )
  );

  PERFORM net.http_post(
    url := v_url,
    body := v_payload,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    timeout_milliseconds := 5000
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_user_notification_push ON public.user_notifications;
CREATE TRIGGER trg_dispatch_user_notification_push
  AFTER INSERT ON public.user_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_dispatch_user_notification_push();

NOTIFY pgrst, 'reload schema';
