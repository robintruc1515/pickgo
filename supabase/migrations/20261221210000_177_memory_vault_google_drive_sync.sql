-- Migration 177: Google Drive Photo Import & Chunked R2 WebP Sync for Club Memory Vault
-- 100% Additive-Only: zero DROP TABLE, zero changes to existing migrations or private-financials.

-- 1. Extend public.memory_albums
ALTER TABLE public.memory_albums
  ADD COLUMN IF NOT EXISTS drive_folder_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS photographer_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS photographer_contact_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_subfolders_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS drive_sync_status TEXT NOT NULL DEFAULT 'idle'
    CHECK (drive_sync_status IN ('idle', 'scanning', 'syncing_thumbs', 'synced', 'partial_error', 'manual_only')),
  ADD COLUMN IF NOT EXISTS drive_sync_error TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_total_discovered INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS drive_synced_thumbs INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS drive_last_synced_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Extend public.memory_photos
ALTER TABLE public.memory_photos
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'upload'
    CHECK (source_type IN ('upload', 'google_drive')),
  ADD COLUMN IF NOT EXISTS drive_file_id TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_subfolder_id TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_subfolder_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS original_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS download_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_thumbnail_hint TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS drive_sync_status TEXT NOT NULL DEFAULT 'synced'
    CHECK (drive_sync_status IN ('pending_thumb', 'synced', 'failed')),
  ADD COLUMN IF NOT EXISTS drive_sync_error TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS taken_at TIMESTAMPTZ DEFAULT NULL;

-- 3. Deduplication & query performance indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_photos_album_drive_file_unique
  ON public.memory_photos (album_id, drive_file_id)
  WHERE drive_file_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_memory_photos_drive_pending
  ON public.memory_photos (album_id, drive_sync_status)
  WHERE source_type = 'google_drive';

CREATE INDEX IF NOT EXISTS idx_memory_photos_album_visible_grid
  ON public.memory_photos (album_id, moderation_status, drive_sync_status, created_at DESC)
  WHERE moderation_status = 'approved' AND drive_sync_status = 'synced';

-- 4. Tightened RLS preserving all existing manual upload/view flows
--    and adding Super Admin bypass + staff UPDATE + hiding unsynced Drive rows from regular members.

DROP POLICY IF EXISTS memory_albums_write ON public.memory_albums;
CREATE POLICY memory_albums_write ON public.memory_albums
  FOR ALL
  TO public
  USING (public.is_club_staff(club_id) OR public.is_platform_admin())
  WITH CHECK (public.is_club_staff(club_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS memory_photos_select ON public.memory_photos;
CREATE POLICY memory_photos_select ON public.memory_photos
  FOR SELECT
  TO public
  USING (
    (
      drive_sync_status = 'synced'
      AND EXISTS (
        SELECT 1
        FROM public.memory_albums a
        WHERE a.id = memory_photos.album_id
          AND (a.is_public = true OR public.is_club_member(a.club_id))
      )
    )
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS memory_photos_insert ON public.memory_photos;
CREATE POLICY memory_photos_insert ON public.memory_photos
  FOR INSERT
  TO public
  WITH CHECK (
    ((uploaded_by = (SELECT auth.uid())) AND public.is_club_member(club_id))
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS memory_photos_staff_update ON public.memory_photos;
CREATE POLICY memory_photos_staff_update ON public.memory_photos
  FOR UPDATE
  TO authenticated
  USING (public.is_club_staff(club_id) OR public.is_platform_admin())
  WITH CHECK (public.is_club_staff(club_id) OR public.is_platform_admin());

DROP POLICY IF EXISTS memory_photos_delete ON public.memory_photos;
CREATE POLICY memory_photos_delete ON public.memory_photos
  FOR DELETE
  TO public
  USING (
    uploaded_by = (SELECT auth.uid())
    OR public.is_club_staff(club_id)
    OR public.is_platform_admin()
  );

NOTIFY pgrst, 'reload schema';
