-- Migration 043: Awards & Recognition v1.2 (Phụ lục D — ADR-11 → ADR-14)
-- 100% additive-only. Reuses public.audit_logs (entity_id UUID) & public.club_event_outbox.

-- 1. Granular 5-Permission Table (ADR-14)
CREATE TABLE IF NOT EXISTS public.club_membership_permissions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id  UUID NOT NULL REFERENCES public.club_members(id) ON DELETE CASCADE,
  club_id        UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL CHECK (permission_key IN (
    'create_achievement_on_behalf',
    'verify_achievement',
    'configure_award_catalog',
    'approve_recognition',
    'confirm_award_grant'
  )),
  granted_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at     TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_club_membership_perm_active
  ON public.club_membership_permissions (membership_id, permission_key)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_club_membership_perm_club
  ON public.club_membership_permissions (club_id, permission_key)
  WHERE revoked_at IS NULL;

ALTER TABLE public.club_membership_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_membership_permissions_select" ON public.club_membership_permissions;
CREATE POLICY "club_membership_permissions_select"
  ON public.club_membership_permissions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = club_membership_permissions.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

-- Helper: Check active club membership + owner/admin OR explicit permission (treasurer does NOT auto-inherit)
CREATE OR REPLACE FUNCTION public.has_club_permission(
  p_club_id UUID,
  p_permission TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_members cm
    WHERE cm.club_id = p_club_id
      AND cm.user_id = auth.uid()
      AND cm.status = 'active'
      AND (
        cm.role IN ('owner', 'admin')
        OR EXISTS (
          SELECT 1
          FROM public.club_membership_permissions cmp
          WHERE cmp.membership_id = cm.id
            AND cmp.club_id = p_club_id
            AND cmp.permission_key = p_permission
            AND cmp.revoked_at IS NULL
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.has_club_permission(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_club_permission(UUID, TEXT) TO authenticated;

-- 2. External Achievements (anchored on player_id for Ghost Player inheritance — ADR-12)
CREATE TABLE IF NOT EXISTS public.external_achievements (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id           UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  event_name          TEXT NOT NULL,
  organizer           TEXT,
  event_date          DATE NOT NULL,
  discipline          TEXT,
  result              TEXT NOT NULL,
  placement           SMALLINT,
  source_url          TEXT,
  submitted_by        UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_via         TEXT NOT NULL DEFAULT 'self' CHECK (created_via IN ('self', 'admin')),
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'needs_info', 'verified', 'rejected')),
  verified_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at         TIMESTAMPTZ,
  verification_note   TEXT,
  policy_version      TEXT NOT NULL DEFAULT 'v1.2',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_external_achievements_player ON public.external_achievements (player_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_external_achievements_submitter ON public.external_achievements (submitted_by);

ALTER TABLE public.external_achievements ENABLE ROW LEVEL SECURITY;

-- Policy external_achievements_select is created after public.club_recognitions below.

-- 3. Achievement Evidence (Private Storage + visibility — ADR-13)
CREATE TABLE IF NOT EXISTS public.achievement_evidence (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  achievement_id UUID NOT NULL REFERENCES public.external_achievements(id) ON DELETE CASCADE,
  storage_bucket TEXT NOT NULL DEFAULT 'achievement-evidence',
  storage_path   TEXT NOT NULL,
  evidence_type  TEXT NOT NULL DEFAULT 'trophy_photo' CHECK (evidence_type IN ('trophy_photo', 'certificate', 'result_sheet', 'external_link')),
  visibility     TEXT NOT NULL DEFAULT 'club_only' CHECK (visibility IN ('private', 'club_only', 'public')),
  uploaded_by    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  metadata       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_achievement_evidence_ach ON public.achievement_evidence (achievement_id);

ALTER TABLE public.achievement_evidence ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "achievement_evidence_select" ON public.achievement_evidence;
CREATE POLICY "achievement_evidence_select"
  ON public.achievement_evidence FOR SELECT TO authenticated
  USING (
    uploaded_by = auth.uid()
    OR visibility = 'public'
    OR EXISTS (
      SELECT 1
      FROM public.external_achievements ea
      JOIN public.players p ON p.id = ea.player_id
      WHERE ea.id = achievement_evidence.achievement_id
        AND (
          p.profile_id = auth.uid()
          OR (
            achievement_evidence.visibility = 'club_only'
            AND EXISTS (
              SELECT 1 FROM public.club_members cm
              WHERE cm.club_id = p.club_id
                AND cm.user_id = auth.uid()
                AND cm.status = 'active'
            )
          )
          OR public.has_club_permission(p.club_id, 'verify_achievement')
        )
    )
  );

DROP POLICY IF EXISTS "achievement_evidence_insert_own" ON public.achievement_evidence;
CREATE POLICY "achievement_evidence_insert_own"
  ON public.achievement_evidence FOR INSERT TO authenticated
  WITH CHECK (uploaded_by = auth.uid());

-- 4. Club Award Catalog
CREATE TABLE IF NOT EXISTS public.club_award_catalog (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id     UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  award_type  TEXT NOT NULL CHECK (award_type IN ('trophy', 'medal', 'special_title')),
  name        TEXT NOT NULL,
  description TEXT,
  image_asset TEXT,
  criteria    TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  visibility  TEXT NOT NULL DEFAULT 'club_only' CHECK (visibility IN ('club_only', 'public')),
  created_by  UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_award_catalog_club ON public.club_award_catalog (club_id, active);

ALTER TABLE public.club_award_catalog ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_award_catalog_select" ON public.club_award_catalog;
CREATE POLICY "club_award_catalog_select"
  ON public.club_award_catalog FOR SELECT TO authenticated
  USING (
    visibility = 'public'
    OR EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = club_award_catalog.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "club_award_catalog_write" ON public.club_award_catalog;
CREATE POLICY "club_award_catalog_write"
  ON public.club_award_catalog FOR ALL TO authenticated
  USING (public.has_club_permission(club_id, 'configure_award_catalog'))
  WITH CHECK (public.has_club_permission(club_id, 'configure_award_catalog'));

-- 5. Club Recognitions (Multi-Club independent recognition of 1 External Achievement)
CREATE TABLE IF NOT EXISTS public.club_recognitions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id            UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  achievement_id     UUID NOT NULL REFERENCES public.external_achievements(id) ON DELETE CASCADE,
  player_id          UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  recognition_reason TEXT,
  status             TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'revoked')),
  approved_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at        TIMESTAMPTZ,
  awarded_at         TIMESTAMPTZ,
  created_by         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, achievement_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_club_recognitions_club ON public.club_recognitions (club_id, status);
CREATE INDEX IF NOT EXISTS idx_club_recognitions_player ON public.club_recognitions (player_id);

ALTER TABLE public.club_recognitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_recognitions_select" ON public.club_recognitions;
CREATE POLICY "club_recognitions_select"
  ON public.club_recognitions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = club_recognitions.player_id AND p.profile_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = club_recognitions.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

DROP POLICY IF EXISTS "external_achievements_select" ON public.external_achievements;
CREATE POLICY "external_achievements_select"
  ON public.external_achievements FOR SELECT TO authenticated
  USING (
    submitted_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = external_achievements.player_id
        AND (
          p.profile_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.club_members cm
            WHERE cm.club_id = p.club_id
              AND cm.user_id = auth.uid()
              AND cm.status = 'active'
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.club_recognitions cr
      JOIN public.club_members cm ON cm.club_id = cr.club_id
      WHERE cr.achievement_id = external_achievements.id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

-- 6. Club Award Grants
CREATE TABLE IF NOT EXISTS public.club_award_grants (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recognition_id   UUID NOT NULL REFERENCES public.club_recognitions(id) ON DELETE CASCADE,
  catalog_award_id UUID NOT NULL REFERENCES public.club_award_catalog(id) ON DELETE RESTRICT,
  club_id          UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id        UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  granted_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_at       TIMESTAMPTZ,
  grant_status     TEXT NOT NULL DEFAULT 'planned' CHECK (grant_status IN ('planned', 'granted', 'revoked')),
  note             TEXT,
  evidence_ref     TEXT,
  revoked_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at       TIMESTAMPTZ,
  revoke_reason    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_award_grants_club ON public.club_award_grants (club_id, grant_status);
CREATE INDEX IF NOT EXISTS idx_club_award_grants_player ON public.club_award_grants (player_id, grant_status);

ALTER TABLE public.club_award_grants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_award_grants_select" ON public.club_award_grants;
CREATE POLICY "club_award_grants_select"
  ON public.club_award_grants FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.players p
      WHERE p.id = club_award_grants.player_id AND p.profile_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.club_id = club_award_grants.club_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
    OR EXISTS (
      SELECT 1 FROM public.club_award_catalog cac
      WHERE cac.id = club_award_grants.catalog_award_id
        AND cac.visibility = 'public'
        AND club_award_grants.grant_status = 'granted'
    )
  );

-- 7. Private Storage Bucket for Achievement Evidence (ADR-13)
INSERT INTO storage.buckets (id, name, public)
VALUES ('achievement-evidence', 'achievement-evidence', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "achievement_evidence_storage_insert" ON storage.objects;
CREATE POLICY "achievement_evidence_storage_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'achievement-evidence'
    AND auth.uid() IS NOT NULL
  );

DROP POLICY IF EXISTS "achievement_evidence_storage_select" ON storage.objects;
CREATE POLICY "achievement_evidence_storage_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'achievement-evidence'
    AND (
      owner = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.achievement_evidence ae
        WHERE ae.storage_path = name
          AND ae.visibility IN ('public', 'club_only')
      )
    )
  );

-- 8. RPCs for Awards & Recognition v1.2 (all writing to public.audit_logs with UUID entity_id)
CREATE OR REPLACE FUNCTION public.submit_external_achievement(
  p_player_id UUID,
  p_event_name TEXT,
  p_event_date DATE,
  p_result TEXT,
  p_organizer TEXT DEFAULT NULL,
  p_discipline TEXT DEFAULT NULL,
  p_placement SMALLINT DEFAULT NULL,
  p_source_url TEXT DEFAULT NULL,
  p_club_id UUID DEFAULT NULL,
  p_created_via TEXT DEFAULT 'self'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_player RECORD;
  v_ach_id UUID;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_player FROM public.players WHERE id = p_player_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF p_created_via = 'admin' THEN
    IF p_club_id IS NULL OR NOT public.has_club_permission(p_club_id, 'create_achievement_on_behalf') THEN
      RAISE EXCEPTION 'FORBIDDEN_CREATE_ACHIEVEMENT_ON_BEHALF';
    END IF;
  ELSE
    IF v_player.profile_id IS DISTINCT FROM v_caller_id THEN
      RAISE EXCEPTION 'FORBIDDEN_NOT_PLAYER_OWNER';
    END IF;
  END IF;

  INSERT INTO public.external_achievements (
    player_id, event_name, organizer, event_date, discipline,
    result, placement, source_url, submitted_by, created_via, verification_status
  ) VALUES (
    p_player_id, TRIM(p_event_name), NULLIF(TRIM(p_organizer), ''), p_event_date, NULLIF(TRIM(p_discipline), ''),
    TRIM(p_result), p_placement, NULLIF(TRIM(p_source_url), ''), v_caller_id,
    CASE WHEN p_created_via = 'admin' THEN 'admin' ELSE 'self' END,
    'pending'
  )
  RETURNING id INTO v_ach_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    COALESCE(p_club_id, v_player.club_id),
    v_caller_id,
    'external_achievement_submitted',
    'external_achievement',
    v_ach_id,
    jsonb_build_object('player_id', p_player_id, 'created_via', p_created_via, 'event_name', p_event_name)
  );

  RETURN v_ach_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_external_achievement(
  p_achievement_id UUID,
  p_club_id UUID,
  p_status TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_ach RECORD;
BEGIN
  IF v_caller_id IS NULL OR NOT public.has_club_permission(p_club_id, 'verify_achievement') THEN
    RAISE EXCEPTION 'FORBIDDEN_VERIFY_ACHIEVEMENT';
  END IF;

  IF p_status NOT IN ('verified', 'needs_info', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_VERIFICATION_STATUS';
  END IF;

  SELECT * INTO v_ach FROM public.external_achievements WHERE id = p_achievement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACHIEVEMENT_NOT_FOUND';
  END IF;

  -- Prevent self-verification of self-submitted achievement
  IF v_ach.created_via = 'self' AND v_ach.submitted_by = v_caller_id THEN
    RAISE EXCEPTION 'FORBIDDEN_SELF_VERIFICATION';
  END IF;

  UPDATE public.external_achievements
  SET verification_status = p_status,
      verified_by = v_caller_id,
      verified_at = now(),
      verification_note = NULLIF(TRIM(p_note), ''),
      updated_at = now()
  WHERE id = p_achievement_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_caller_id,
    'external_achievement_verified',
    'external_achievement',
    p_achievement_id,
    jsonb_build_object('before_status', v_ach.verification_status, 'after_status', p_status, 'note', p_note)
  );

  RETURN jsonb_build_object('achievement_id', p_achievement_id, 'verification_status', p_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_club_recognition(
  p_club_id UUID,
  p_achievement_id UUID,
  p_catalog_award_id UUID,
  p_reason TEXT DEFAULT NULL,
  p_grant_immediately BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_ach RECORD;
  v_cat RECORD;
  v_rec_id UUID;
  v_grant_id UUID;
  v_grant_status TEXT := 'planned';
BEGIN
  IF v_caller_id IS NULL OR NOT public.has_club_permission(p_club_id, 'approve_recognition') THEN
    RAISE EXCEPTION 'FORBIDDEN_APPROVE_RECOGNITION';
  END IF;

  IF p_grant_immediately AND NOT public.has_club_permission(p_club_id, 'confirm_award_grant') THEN
    RAISE EXCEPTION 'FORBIDDEN_CONFIRM_AWARD_GRANT';
  END IF;

  SELECT * INTO v_ach FROM public.external_achievements WHERE id = p_achievement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACHIEVEMENT_NOT_FOUND';
  END IF;

  IF v_ach.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'ACHIEVEMENT_NOT_VERIFIED';
  END IF;

  SELECT * INTO v_cat FROM public.club_award_catalog WHERE id = p_catalog_award_id AND club_id = p_club_id AND active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AWARD_CATALOG_ITEM_NOT_FOUND';
  END IF;

  INSERT INTO public.club_recognitions (
    club_id, achievement_id, player_id, recognition_reason,
    status, approved_by, approved_at, awarded_at, created_by
  ) VALUES (
    p_club_id, p_achievement_id, v_ach.player_id, NULLIF(TRIM(p_reason), ''),
    'approved', v_caller_id, now(), CASE WHEN p_grant_immediately THEN now() ELSE NULL END, v_caller_id
  )
  ON CONFLICT (club_id, achievement_id, player_id) DO UPDATE
  SET recognition_reason = COALESCE(EXCLUDED.recognition_reason, club_recognitions.recognition_reason),
      status = 'approved',
      approved_by = v_caller_id,
      approved_at = now()
  RETURNING id INTO v_rec_id;

  IF p_grant_immediately THEN
    v_grant_status := 'granted';
  END IF;

  INSERT INTO public.club_award_grants (
    recognition_id, catalog_award_id, club_id, player_id,
    granted_by, granted_at, grant_status, note
  ) VALUES (
    v_rec_id, p_catalog_award_id, p_club_id, v_ach.player_id,
    CASE WHEN p_grant_immediately THEN v_caller_id ELSE NULL END,
    CASE WHEN p_grant_immediately THEN now() ELSE NULL END,
    v_grant_status,
    NULLIF(TRIM(p_reason), '')
  )
  RETURNING id INTO v_grant_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id,
    v_caller_id,
    'club_recognition_created',
    'club_recognition',
    v_rec_id,
    jsonb_build_object('achievement_id', p_achievement_id, 'grant_id', v_grant_id, 'grant_status', v_grant_status)
  );

  RETURN jsonb_build_object('recognition_id', v_rec_id, 'grant_id', v_grant_id, 'grant_status', v_grant_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_award_grant(
  p_grant_id UUID,
  p_note TEXT DEFAULT NULL,
  p_evidence_ref TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_grant RECORD;
BEGIN
  SELECT * INTO v_grant FROM public.club_award_grants WHERE id = p_grant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AWARD_GRANT_NOT_FOUND';
  END IF;

  IF v_caller_id IS NULL OR NOT public.has_club_permission(v_grant.club_id, 'confirm_award_grant') THEN
    RAISE EXCEPTION 'FORBIDDEN_CONFIRM_AWARD_GRANT';
  END IF;

  UPDATE public.club_award_grants
  SET grant_status = 'granted',
      granted_by = v_caller_id,
      granted_at = now(),
      note = COALESCE(NULLIF(TRIM(p_note), ''), note),
      evidence_ref = COALESCE(NULLIF(TRIM(p_evidence_ref), ''), evidence_ref)
  WHERE id = p_grant_id;

  UPDATE public.club_recognitions
  SET awarded_at = COALESCE(awarded_at, now())
  WHERE id = v_grant.recognition_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_grant.club_id,
    v_caller_id,
    'club_award_granted',
    'club_award_grant',
    p_grant_id,
    jsonb_build_object('player_id', v_grant.player_id, 'note', p_note)
  );

  RETURN jsonb_build_object('grant_id', p_grant_id, 'grant_status', 'granted');
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_award_grant(
  p_grant_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_grant RECORD;
BEGIN
  IF NULLIF(TRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'REVOKE_REASON_REQUIRED';
  END IF;

  SELECT * INTO v_grant FROM public.club_award_grants WHERE id = p_grant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'AWARD_GRANT_NOT_FOUND';
  END IF;

  IF v_caller_id IS NULL OR NOT public.has_club_permission(v_grant.club_id, 'confirm_award_grant') THEN
    RAISE EXCEPTION 'FORBIDDEN_REVOKE_AWARD_GRANT';
  END IF;

  UPDATE public.club_award_grants
  SET grant_status = 'revoked',
      revoked_by = v_caller_id,
      revoked_at = now(),
      revoke_reason = TRIM(p_reason)
  WHERE id = p_grant_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_grant.club_id,
    v_caller_id,
    'club_award_revoked',
    'club_award_grant',
    p_grant_id,
    jsonb_build_object('reason', TRIM(p_reason))
  );

  RETURN jsonb_build_object('grant_id', p_grant_id, 'grant_status', 'revoked');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_external_achievement(UUID, TEXT, DATE, TEXT, TEXT, TEXT, SMALLINT, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_external_achievement(UUID, TEXT, DATE, TEXT, TEXT, TEXT, SMALLINT, TEXT, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.verify_external_achievement(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_external_achievement(UUID, UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.create_club_recognition(UUID, UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club_recognition(UUID, UUID, UUID, TEXT, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.confirm_award_grant(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_award_grant(UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_award_grant(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_award_grant(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
