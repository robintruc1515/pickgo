-- Migration 179: Replace partial unique indexes with full UNIQUE constraints for Supabase JS ON CONFLICT upsert
-- Default PostgreSQL UNIQUE semantics are NULLS DISTINCT, so multiple manual uploads with drive_file_id IS NULL remain valid.

-- 1. memory_photos
DROP INDEX IF EXISTS public.idx_memory_photos_album_drive_file_unique;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_memory_photos_album_drive_file'
      AND conrelid = 'public.memory_photos'::regclass
  ) THEN
    ALTER TABLE public.memory_photos
      ADD CONSTRAINT uq_memory_photos_album_drive_file
      UNIQUE (album_id, drive_file_id);
  END IF;
END $$;

-- 2. tournament_photos
DROP INDEX IF EXISTS public.idx_tournament_photos_album_drive_id;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_tournament_photos_album_drive_file'
      AND conrelid = 'public.tournament_photos'::regclass
  ) THEN
    ALTER TABLE public.tournament_photos
      ADD CONSTRAINT uq_tournament_photos_album_drive_file
      UNIQUE (album_id, drive_file_id);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
