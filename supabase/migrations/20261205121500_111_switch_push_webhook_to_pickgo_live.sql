-- Migration 111: Switch push notification dispatch webhook URL to https://pickgo.live
-- Preserves push_webhook_secret (x-webhook-secret header) and all other webhook parameters untouched.

UPDATE public.internal_webhook_config
SET value = 'https://pickgo.live/api/push/dispatch',
    updated_at = NOW()
WHERE key = 'push_dispatch_url'
  AND value = 'https://pickgo-eight.vercel.app/api/push/dispatch';

NOTIFY pgrst, 'reload schema';
