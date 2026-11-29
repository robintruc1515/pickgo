-- Migration 042: Club Logo Upload (Storage RLS for club-logos/<club_id>/...) & RPC update_club_logo
-- 100% additive-only.

-- 1. Ensure clubs.logo_url and public-assets bucket (public read) exist
ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

INSERT INTO storage.buckets (id, name, public)
VALUES ('public-assets', 'public-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- 2. Scoped Storage RLS Policies for club-logos/<club_id>/...
DROP POLICY IF EXISTS "public_assets_select" ON storage.objects;
CREATE POLICY "public_assets_select"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'public-assets');

DROP POLICY IF EXISTS "club_logos_admin_insert" ON storage.objects;
CREATE POLICY "club_logos_admin_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'club-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = ((storage.foldername(name))[2])::uuid
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "club_logos_admin_update" ON storage.objects;
CREATE POLICY "club_logos_admin_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'club-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = ((storage.foldername(name))[2])::uuid
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS "club_logos_admin_delete" ON storage.objects;
CREATE POLICY "club_logos_admin_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'club-logos'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.club_members cm
      WHERE cm.club_id = ((storage.foldername(name))[2])::uuid
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
        AND cm.role IN ('owner', 'admin')
    )
  );

-- 3. Authoritative RPC public.update_club_logo (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.update_club_logo(
  p_club_id UUID,
  p_logo_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_is_admin BOOLEAN := FALSE;
  v_old_logo TEXT;
  v_new_logo TEXT := NULLIF(TRIM(p_logo_url), '');
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_ADMIN_ONLY';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = v_caller_id
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'FORBIDDEN_CLUB_ADMIN_ONLY';
  END IF;

  SELECT logo_url INTO v_old_logo
  FROM public.clubs
  WHERE id = p_club_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CLUB_NOT_FOUND';
  END IF;

  UPDATE public.clubs
  SET logo_url = v_new_logo,
      updated_at = now()
  WHERE id = p_club_id;

  INSERT INTO public.audit_logs (
    club_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  ) VALUES (
    p_club_id,
    v_caller_id,
    'club_logo_updated',
    'club',
    p_club_id,
    jsonb_build_object(
      'before_logo_url', v_old_logo,
      'after_logo_url', v_new_logo
    )
  );

  RETURN jsonb_build_object(
    'club_id', p_club_id,
    'logo_url', v_new_logo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_club_logo(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club_logo(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
