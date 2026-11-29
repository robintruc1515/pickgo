-- ============================================================================
-- Migration 026: Profiles INSERT RLS for Onboarding Upsert & Chained Safety
-- 100% Additive & Idempotent (No DROP TABLE, No TRUNCATE)
-- ============================================================================

-- 1. Ensure authenticated users can INSERT and UPDATE their own profiles row (required by upsert)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 2. Backfill missing profiles rows for any existing auth.users (safe idempotent insert)
INSERT INTO public.profiles (id, name)
SELECT
  u.id,
  COALESCE(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'name',
    ''
  )
FROM auth.users u
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.id = u.id
)
ON CONFLICT (id) DO NOTHING;

-- 3. Allow authenticated users to update their own linked players row (e.g. skill_tier on onboarding)
DROP POLICY IF EXISTS "players_update_own_linked" ON public.players;
CREATE POLICY "players_update_own_linked"
  ON public.players FOR UPDATE TO authenticated
  USING (profile_id = auth.uid())
  WITH CHECK (profile_id = auth.uid());

-- 4. Allow authenticated users to update/overwrite their own files in public-assets (upsert: true)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'public_assets_update_own'
  ) THEN
    CREATE POLICY "public_assets_update_own"
      ON storage.objects FOR UPDATE TO authenticated
      USING (bucket_id = 'public-assets' AND owner = auth.uid())
      WITH CHECK (bucket_id = 'public-assets' AND owner = auth.uid());
  END IF;
END $$;
