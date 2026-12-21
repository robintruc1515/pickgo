-- Migration 180: Support Google Photos shared album links alongside Google Drive in Memory Vault
-- 100% Additive-Only: zero DROP TABLE, zero data deletion.

-- 1. Expand memory_photos.source_type CHECK constraint
ALTER TABLE public.memory_photos
  DROP CONSTRAINT IF EXISTS memory_photos_source_type_check;

ALTER TABLE public.memory_photos
  ADD CONSTRAINT memory_photos_source_type_check
  CHECK (source_type IN ('upload', 'google_drive', 'google_photos'));

-- 2. Add source_provider to memory_albums
ALTER TABLE public.memory_albums
  ADD COLUMN IF NOT EXISTS source_provider TEXT NOT NULL DEFAULT 'google_drive'
    CHECK (source_provider IN ('google_drive', 'google_photos', 'manual'));

UPDATE public.memory_albums
SET source_provider = 'manual'
WHERE source_provider = 'google_drive'
  AND drive_folder_id IS NULL
  AND drive_folder_url IS NULL
  AND source_tournament_album_id IS NULL;

-- 3. Index for chunked thumbnail worker covering both external providers
CREATE INDEX IF NOT EXISTS idx_memory_photos_external_pending
  ON public.memory_photos (album_id, drive_sync_status)
  WHERE source_type IN ('google_drive', 'google_photos');

NOTIFY pgrst, 'reload schema';
