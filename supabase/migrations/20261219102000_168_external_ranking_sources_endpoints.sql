-- Migration 168: Update official external ranking endpoints (PVNA, DUPR World, DUPR VN manual_only, PPA Asia)
-- 100% additive metadata update; preserves all existing published snapshots and pro player avatars.

UPDATE public.external_ranking_sources
SET source_url = 'https://pvna.vn/players',
    metric_type = 'rating',
    metric_label = 'Điểm PVNA',
    last_error = NULL,
    updated_at = now()
WHERE source_key = 'pvna_vietnam';

UPDATE public.external_ranking_sources
SET source_url = 'https://www.dupr.com/rankings',
    last_error = NULL,
    updated_at = now()
WHERE source_key = 'dupr_world';

UPDATE public.external_ranking_sources
SET sync_mode = 'manual_only',
    last_status = 'success',
    last_error = NULL,
    updated_at = now()
WHERE source_key = 'dupr_vietnam';

UPDATE public.external_ranking_sources
SET source_url = 'https://www.ppatour-asia.com/rankings/',
    last_error = NULL,
    updated_at = now()
WHERE source_key = 'ppa_asia';

NOTIFY pgrst, 'reload schema';
