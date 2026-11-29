-- Migration 040: Profile Gender & Private Contacts (Hard RLS + Club Admin Isolated Access)
-- 100% additive-only.

-- 1. Ensure gender_type supports 'other' and profiles.gender exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'gender_type') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'gender_type' AND e.enumlabel = 'other'
    ) THEN
      ALTER TYPE public.gender_type ADD VALUE 'other';
    END IF;
  END IF;
END $$;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS gender public.gender_type;

-- 2. Dedicated table for private phone contacts (isolated from profiles.select('*'))
CREATE TABLE IF NOT EXISTS public.profile_private_contacts (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  phone_number TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.profile_private_contacts ENABLE ROW LEVEL SECURITY;

-- Backfill any legacy profiles.phone if present
INSERT INTO public.profile_private_contacts (user_id, phone_number, updated_at)
SELECT id, NULLIF(TRIM(phone), ''), now()
FROM public.profiles
WHERE phone IS NOT NULL AND NULLIF(TRIM(phone), '') IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- 3. Strict RLS Policies on public.profile_private_contacts
DROP POLICY IF EXISTS "profile_private_contacts_own_select" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_own_select"
  ON public.profile_private_contacts
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "profile_private_contacts_own_insert" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_own_insert"
  ON public.profile_private_contacts
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "profile_private_contacts_own_update" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_own_update"
  ON public.profile_private_contacts
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "profile_private_contacts_own_delete" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_own_delete"
  ON public.profile_private_contacts
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "profile_private_contacts_club_admin_select" ON public.profile_private_contacts;
CREATE POLICY "profile_private_contacts_club_admin_select"
  ON public.profile_private_contacts
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.club_members admin_cm
      JOIN public.club_members target_cm
        ON target_cm.club_id = admin_cm.club_id
      WHERE admin_cm.user_id = auth.uid()
        AND admin_cm.status = 'active'
        AND admin_cm.role IN ('owner', 'admin')
        AND target_cm.user_id = profile_private_contacts.user_id
        AND target_cm.status IN ('active', 'pending')
    )
  );

-- 4. Scoped RPC for Club Owner / Admin to read phone numbers ONLY for their club's active/pending members
CREATE OR REPLACE FUNCTION public.get_club_member_private_contacts(p_club_id UUID)
RETURNS TABLE (
  user_id UUID,
  phone_number TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_is_authorized BOOLEAN := FALSE;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = v_caller_id
      AND cm.status = 'active'
      AND cm.role IN ('owner', 'admin')
  ) INTO v_is_authorized;

  IF NOT v_is_authorized THEN
    RAISE EXCEPTION 'Permission denied: Only active club owner or admin can view member private contacts';
  END IF;

  RETURN QUERY
  SELECT
    ppc.user_id,
    ppc.phone_number
  FROM public.club_members cm
  JOIN public.profile_private_contacts ppc
    ON ppc.user_id = cm.user_id
  WHERE cm.club_id = p_club_id
    AND cm.status IN ('active', 'pending')
    AND ppc.phone_number IS NOT NULL
    AND NULLIF(TRIM(ppc.phone_number), '') IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.get_club_member_private_contacts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_club_member_private_contacts(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
