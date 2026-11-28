-- ============================================================================
-- Migration: Storage Buckets (public-assets, club-media, private-financials)
--            & Realtime for club_chat_messages
-- ============================================================================

-- 1. Create the 3 Storage Buckets (idempotent)
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('public-assets', 'public-assets', true),
  ('club-media', 'club-media', false),
  ('private-financials', 'private-financials', false)
ON CONFLICT (id) DO NOTHING;

-- 2. Storage RLS policies on storage.objects (idempotent via DO block)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'public_assets_select'
  ) THEN
    CREATE POLICY "public_assets_select" ON storage.objects
      FOR SELECT USING (bucket_id = 'public-assets');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'public_assets_insert_auth'
  ) THEN
    CREATE POLICY "public_assets_insert_auth" ON storage.objects
      FOR INSERT TO authenticated WITH CHECK (bucket_id = 'public-assets');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'club_media_auth_all'
  ) THEN
    CREATE POLICY "club_media_auth_all" ON storage.objects
      FOR ALL TO authenticated
      USING (bucket_id = 'club-media')
      WITH CHECK (bucket_id = 'club-media');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'private_financials_auth_all'
  ) THEN
    CREATE POLICY "private_financials_auth_all" ON storage.objects
      FOR ALL TO authenticated
      USING (bucket_id = 'private-financials')
      WITH CHECK (bucket_id = 'private-financials');
  END IF;
END $$;

-- 3. Enable Supabase Realtime for club_chat_messages (matches & game_scores already enabled)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'club_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.club_chat_messages;
  END IF;
END $$;
