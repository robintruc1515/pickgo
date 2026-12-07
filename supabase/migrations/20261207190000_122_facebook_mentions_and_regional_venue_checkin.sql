-- ============================================================================
-- Migration 122: Facebook-Style Mentions (Super Admin Global Tagging)
--                & Regional Pickleball Venue Check-in Directory
-- 100% Additive-Only — No destructive DDL, zero PII leaked in search RPCs
-- ============================================================================

-- 0. Helper: Immutable Vietnamese accent-stripping for natural @name & venue search
CREATE OR REPLACE FUNCTION public.vn_unaccent(p_input TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT translate(
    lower(COALESCE(p_input, '')),
    'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
    'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
  );
$$;

-- ============================================================================
-- 1.1. Regional Pickleball Venue Directory: public.pickleball_venues
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.pickleball_venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 160),
  address TEXT,
  district TEXT,
  city TEXT NOT NULL DEFAULT 'Đà Nẵng',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  courts_count INTEGER CHECK (courts_count IS NULL OR courts_count >= 1),
  is_verified BOOLEAN NOT NULL DEFAULT false,
  usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pickleball_venues_unique_name_city
  ON public.pickleball_venues (lower(trim(name)), lower(trim(city)));

CREATE INDEX IF NOT EXISTS idx_pickleball_venues_city_district
  ON public.pickleball_venues (city, district);

CREATE INDEX IF NOT EXISTS idx_pickleball_venues_usage_desc
  ON public.pickleball_venues (usage_count DESC);

CREATE INDEX IF NOT EXISTS idx_pickleball_venues_lower_name
  ON public.pickleball_venues (lower(name));

CREATE INDEX IF NOT EXISTS idx_pickleball_venues_created_by
  ON public.pickleball_venues (created_by)
  WHERE created_by IS NOT NULL;

ALTER TABLE public.pickleball_venues ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.pickleball_venues TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.pickleball_venues TO authenticated;

DROP POLICY IF EXISTS pickleball_venues_select_all ON public.pickleball_venues;
CREATE POLICY pickleball_venues_select_all
  ON public.pickleball_venues
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS pickleball_venues_insert_authenticated ON public.pickleball_venues;
CREATE POLICY pickleball_venues_insert_authenticated
  ON public.pickleball_venues
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS pickleball_venues_update_owner_or_admin ON public.pickleball_venues;
CREATE POLICY pickleball_venues_update_owner_or_admin
  ON public.pickleball_venues
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.is_platform_admin())
    OR (created_by = (SELECT auth.uid()) AND is_verified = false)
  )
  WITH CHECK (
    (SELECT public.is_platform_admin())
    OR (created_by = (SELECT auth.uid()) AND is_verified = false)
  );

DROP POLICY IF EXISTS pickleball_venues_delete_owner_or_admin ON public.pickleball_venues;
CREATE POLICY pickleball_venues_delete_owner_or_admin
  ON public.pickleball_venues
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.is_platform_admin())
    OR (created_by = (SELECT auth.uid()) AND is_verified = false)
  );

-- Seed popular real Pickleball courts in Da Nang (+ key TP.HCM & Ha Noi hubs)
INSERT INTO public.pickleball_venues (
  name, address, district, city, lat, lng, courts_count, is_verified, usage_count
)
VALUES
  (
    'Cụm sân Pickleball Tuyên Sơn',
    'Làng Thể thao Tuyên Sơn, đường Nại Nam 2, Hải Châu, Đà Nẵng',
    'Hải Châu',
    'Đà Nẵng',
    16.0366,
    108.2254,
    12,
    true,
    48
  ),
  (
    'Sân Pickleball 365 Đà Nẵng',
    'Khu vực đường 2 Tháng 9, Hải Châu, Đà Nẵng',
    'Hải Châu',
    'Đà Nẵng',
    16.0438,
    108.2239,
    8,
    true,
    42
  ),
  (
    'Cụm sân Pickleball Sông Hàn',
    'Đường Trần Hưng Đạo, Sơn Trà, Đà Nẵng',
    'Sơn Trà',
    'Đà Nẵng',
    16.0695,
    108.2312,
    6,
    true,
    35
  ),
  (
    'Sân Pickleball Biển Mỹ Khê',
    'Khu vực Phạm Văn Đồng – Võ Nguyên Giáp, Sơn Trà, Đà Nẵng',
    'Sơn Trà',
    'Đà Nẵng',
    16.0652,
    108.2451,
    8,
    true,
    31
  ),
  (
    'Cụm sân Pickleball Liên Chiểu Center',
    'Đường Nguyễn Sinh Sắc, Hòa Minh, Liên Chiểu, Đà Nẵng',
    'Liên Chiểu',
    'Đà Nẵng',
    16.0758,
    108.1695,
    6,
    true,
    29
  ),
  (
    'Sân Pickleball Hòa Khánh Sport',
    'Đường Tôn Đức Thắng, Hòa Khánh Bắc, Liên Chiểu, Đà Nẵng',
    'Liên Chiểu',
    'Đà Nẵng',
    16.0684,
    108.1539,
    6,
    true,
    22
  ),
  (
    'Cụm sân Pickleball Ngũ Hành Sơn Arena',
    'Đường Lê Văn Hiến, Khuê Mỹ, Ngũ Hành Sơn, Đà Nẵng',
    'Ngũ Hành Sơn',
    'Đà Nẵng',
    16.0281,
    108.2486,
    8,
    true,
    27
  ),
  (
    'Sân Pickleball An Thượng Beach',
    'Khu phố An Thượng, Mỹ An, Ngũ Hành Sơn, Đà Nẵng',
    'Ngũ Hành Sơn',
    'Đà Nẵng',
    16.0489,
    108.2468,
    4,
    true,
    24
  ),
  (
    'Sân Pickleball Hòa Xuân Stadium',
    'Khu đô thị Sinh thái Hòa Xuân, Cẩm Lệ, Đà Nẵng',
    'Cẩm Lệ',
    'Đà Nẵng',
    16.0054,
    108.2218,
    8,
    true,
    26
  ),
  (
    'Cụm sân Pickleball Cẩm Lệ Riverside',
    'Đường Thăng Long, Khuê Trung, Cẩm Lệ, Đà Nẵng',
    'Cẩm Lệ',
    'Đà Nẵng',
    16.0195,
    108.2134,
    6,
    true,
    19
  ),
  (
    'Sân Pickleball Thanh Khê Bay',
    'Đường Nguyễn Tất Thành, Xuân Hà, Thanh Khê, Đà Nẵng',
    'Thanh Khê',
    'Đà Nẵng',
    16.0742,
    108.1945,
    6,
    true,
    21
  ),
  (
    'Sân Pickleball Hòa Vang Sport',
    'Trung tâm hành chính Hòa Phong, Hòa Vang, Đà Nẵng',
    'Hòa Vang',
    'Đà Nẵng',
    15.9896,
    108.1412,
    4,
    true,
    11
  ),
  (
    'Cụm sân Pickleball Thảo Điền D2',
    'Đường Nguyễn Văn Hưởng, Thảo Điền, TP. Thủ Đức, TP.HCM',
    'TP. Thủ Đức',
    'TP.HCM',
    10.8089,
    106.7351,
    10,
    true,
    33
  ),
  (
    'Sân Pickleball Phú Mỹ Hưng Q7',
    'Khu đô thị Phú Mỹ Hưng, Quận 7, TP.HCM',
    'Quận 7',
    'TP.HCM',
    10.7294,
    106.7218,
    8,
    true,
    25
  ),
  (
    'Cụm sân Pickleball Cầu Giấy Arena',
    'Đường Trần Thái Tông, Cầu Giấy, Hà Nội',
    'Cầu Giấy',
    'Hà Nội',
    21.0319,
    105.7889,
    8,
    true,
    28
  ),
  (
    'Sân Pickleball Tây Hồ Lakeside',
    'Đường Quảng An, Tây Hồ, Hà Nội',
    'Tây Hồ',
    'Hà Nội',
    21.0642,
    105.8235,
    6,
    true,
    20
  )
ON CONFLICT ((lower(trim(name))), (lower(trim(city)))) DO NOTHING;

-- ============================================================================
-- 1.2. Extend public.club_posts & Create public.club_post_user_tags
-- ============================================================================
ALTER TABLE public.club_posts
  ADD COLUMN IF NOT EXISTS venue_id UUID REFERENCES public.pickleball_venues(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS checkin_venue_name TEXT,
  ADD COLUMN IF NOT EXISTS checkin_area TEXT;

CREATE INDEX IF NOT EXISTS idx_club_posts_venue_id
  ON public.club_posts (venue_id)
  WHERE venue_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.club_post_user_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  tagged_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tagged_by_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, tagged_user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_post_user_tags_post
  ON public.club_post_user_tags (post_id);

CREATE INDEX IF NOT EXISTS idx_club_post_user_tags_tagged_user
  ON public.club_post_user_tags (tagged_user_id, created_at DESC);

ALTER TABLE public.club_post_user_tags ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON TABLE public.club_post_user_tags TO authenticated;

DROP POLICY IF EXISTS club_post_user_tags_select ON public.club_post_user_tags;
CREATE POLICY club_post_user_tags_select
  ON public.club_post_user_tags
  FOR SELECT
  TO authenticated
  USING (
    tagged_user_id = (SELECT auth.uid())
    OR tagged_by_user_id = (SELECT auth.uid())
    OR (SELECT public.is_platform_admin())
    OR EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_user_tags.post_id
        AND p.deleted_at IS NULL
        AND (
          p.visibility = 'public_community'
          OR public.is_club_member(p.club_id)
        )
    )
  );

DROP POLICY IF EXISTS club_post_user_tags_insert ON public.club_post_user_tags;
CREATE POLICY club_post_user_tags_insert
  ON public.club_post_user_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (
    tagged_by_user_id = (SELECT auth.uid())
    AND (
      (SELECT public.is_platform_admin())
      OR EXISTS (
        SELECT 1
        FROM public.club_posts p
        WHERE p.id = club_post_user_tags.post_id
          AND p.deleted_at IS NULL
          AND p.author_user_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS club_post_user_tags_delete ON public.club_post_user_tags;
CREATE POLICY club_post_user_tags_delete
  ON public.club_post_user_tags
  FOR DELETE
  TO authenticated
  USING (
    tagged_user_id = (SELECT auth.uid())
    OR tagged_by_user_id = (SELECT auth.uid())
    OR (SELECT public.is_platform_admin())
    OR EXISTS (
      SELECT 1
      FROM public.club_posts p
      WHERE p.id = club_post_user_tags.post_id
        AND p.author_user_id = (SELECT auth.uid())
    )
  );

-- Widen club_mentions INSERT policy so Super Admin can @mention any valid user system-wide,
-- and any user commenting on a public_community post can @mention their teammates/friends
DROP POLICY IF EXISTS "club_mentions_insert_strict_all" ON public.club_mentions;
CREATE POLICY "club_mentions_insert_strict_all"
  ON public.club_mentions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (
      (SELECT public.is_platform_admin())
      OR (
        public.is_club_member(club_id)
        AND (is_mention_all = false OR public.is_club_staff(club_id))
      )
      OR (
        is_mention_all = false
        AND source_type = 'comment'
        AND EXISTS (
          SELECT 1
          FROM public.club_post_comments c
          JOIN public.club_posts p ON p.id = c.post_id
          WHERE c.id = club_mentions.source_id
            AND c.user_id = (SELECT auth.uid())
            AND p.deleted_at IS NULL
            AND p.visibility = 'public_community'
        )
      )
    )
  );

-- Also ensure club_mentions SELECT allows Super Admin inspection when needed
DROP POLICY IF EXISTS "club_mentions_select" ON public.club_mentions;
CREATE POLICY "club_mentions_select"
  ON public.club_mentions
  FOR SELECT
  TO authenticated
  USING (
    mentioned_user_id = (SELECT auth.uid())
    OR created_by = (SELECT auth.uid())
    OR (SELECT public.is_platform_admin())
    OR (is_mention_all = true AND public.is_club_member(club_id))
  );

-- Upgrade trg_fn_notify_club_mention so post/comment @mentions point to /feed?post=<post_id>
-- (accessible across PickGo even when Super Admin tags an external member)
CREATE OR REPLACE FUNCTION public.trg_fn_notify_club_mention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Thành viên';
  v_target_url TEXT;
  v_comment_post_id UUID;
  v_member RECORD;
BEGIN
  IF NEW.created_by IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
    INTO v_actor_name
    FROM public.profiles
    WHERE id = NEW.created_by;
  END IF;

  IF NEW.source_type IN ('chat', 'chat_message') THEN
    v_target_url := '/clubs/' || NEW.club_id::text || '/chat';
  ELSIF NEW.source_type = 'post' THEN
    v_target_url := '/feed?post=' || NEW.source_id::text;
  ELSIF NEW.source_type = 'comment' THEN
    SELECT c.post_id INTO v_comment_post_id
    FROM public.club_post_comments c
    WHERE c.id = NEW.source_id;

    IF v_comment_post_id IS NOT NULL THEN
      v_target_url := '/feed?post=' || v_comment_post_id::text;
    ELSE
      v_target_url := '/feed';
    END IF;
  ELSE
    v_target_url := '/clubs/' || NEW.club_id::text || '/feed';
  END IF;

  IF COALESCE(NEW.is_mention_all, false) THEN
    FOR v_member IN
      SELECT user_id
      FROM public.club_members
      WHERE club_id = NEW.club_id
        AND status = 'active'
        AND user_id IS DISTINCT FROM NEW.created_by
    LOOP
      PERFORM public.upsert_grouped_notification(
        v_member.user_id,
        NEW.created_by,
        NEW.club_id,
        'mention',
        'social',
        COALESCE(NEW.source_type, 'chat'),
        NEW.source_id,
        'mention_all:' || COALESCE(NEW.source_id::text, NEW.id::text),
        format('%s đã nhắc @all mọi người', v_actor_name),
        NULL,
        v_target_url,
        jsonb_build_object('is_mention_all', true)
      );
    END LOOP;
  ELSIF NEW.mentioned_user_id IS NOT NULL AND NEW.mentioned_user_id IS DISTINCT FROM NEW.created_by THEN
    PERFORM public.upsert_grouped_notification(
      NEW.mentioned_user_id,
      NEW.created_by,
      NEW.club_id,
      'mention',
      'social',
      COALESCE(NEW.source_type, 'post'),
      NEW.source_id,
      'mention:' || COALESCE(NEW.source_id::text, NEW.id::text),
      format(
        '%s đã nhắc đến bạn trong một %s',
        v_actor_name,
        CASE
          WHEN NEW.source_type = 'comment' THEN 'bình luận'
          WHEN NEW.source_type IN ('chat', 'chat_message') THEN 'tin nhắn CLB'
          ELSE 'bài viết'
        END
      ),
      NULL,
      v_target_url,
      '{}'::jsonb
    );
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 1.3. Triggers: Notify on club_post_user_tags & Increment venue usage_count
-- ============================================================================
CREATE OR REPLACE FUNCTION public.trg_fn_notify_post_user_tag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_actor_name TEXT := 'Thành viên';
  v_club_id UUID;
  v_excerpt TEXT;
BEGIN
  IF NEW.tagged_user_id IS NULL OR NEW.tagged_user_id = NEW.tagged_by_user_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(TRIM(display_name), ''), NULLIF(TRIM(full_name), ''), NULLIF(TRIM(name), ''), 'Thành viên')
  INTO v_actor_name
  FROM public.profiles
  WHERE id = NEW.tagged_by_user_id;

  SELECT p.club_id, LEFT(COALESCE(p.content, ''), 120)
  INTO v_club_id, v_excerpt
  FROM public.club_posts p
  WHERE p.id = NEW.post_id;

  PERFORM public.upsert_grouped_notification(
    NEW.tagged_user_id,
    NEW.tagged_by_user_id,
    v_club_id,
    'mention',
    'social',
    'post_user_tag',
    NEW.post_id,
    'post_user_tag:' || NEW.post_id::text,
    format('%s đã gắn thẻ bạn trong một bài viết', v_actor_name),
    NULLIF(TRIM(COALESCE(v_excerpt, '')), ''),
    '/feed?post=' || NEW.post_id::text,
    jsonb_build_object(
      'post_id', NEW.post_id,
      'group_action', 'đã gắn thẻ bạn trong một bài viết'
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_post_user_tag ON public.club_post_user_tags;
CREATE TRIGGER trg_notify_post_user_tag
  AFTER INSERT ON public.club_post_user_tags
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_post_user_tag();

CREATE OR REPLACE FUNCTION public.trg_fn_increment_venue_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.venue_id IS NOT NULL THEN
    UPDATE public.pickleball_venues
    SET usage_count = usage_count + 1
    WHERE id = NEW.venue_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_increment_venue_usage ON public.club_posts;
CREATE TRIGGER trg_increment_venue_usage
  AFTER INSERT ON public.club_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_increment_venue_usage();

-- ============================================================================
-- 1.4. Three (3) Core RPCs (SECURITY DEFINER, SET search_path = public, Zero PII)
-- ============================================================================

-- RPC 1: search_mentionable_users
CREATE OR REPLACE FUNCTION public.search_mentionable_users(
  p_query TEXT DEFAULT '',
  p_club_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 15
)
RETURNS TABLE (
  user_id UUID,
  display_name TEXT,
  avatar_url TEXT,
  club_label TEXT,
  is_same_club BOOLEAN,
  is_global_result BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_is_super_admin BOOLEAN;
  v_q TEXT;
  v_q_ascii TEXT;
  v_limit INTEGER;
  v_target_club_name TEXT;
  v_can_use_target_club BOOLEAN := false;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_is_super_admin := COALESCE(public.is_platform_admin(), false);
  v_q := trim(COALESCE(p_query, ''));
  v_q_ascii := public.vn_unaccent(v_q);
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 50);

  IF p_club_id IS NOT NULL THEN
    IF v_is_super_admin OR public.is_club_member(p_club_id) THEN
      v_can_use_target_club := true;
      SELECT c.name INTO v_target_club_name
      FROM public.clubs c
      WHERE c.id = p_club_id;
    END IF;
  END IF;

  IF v_is_super_admin THEN
    RETURN QUERY
    WITH matched AS (
      SELECT
        pr.id AS uid,
        COALESCE(
          NULLIF(TRIM(pr.display_name), ''),
          NULLIF(TRIM(pr.full_name), ''),
          NULLIF(TRIM(pr.name), ''),
          'Thành viên PickGo'
        ) AS dname,
        pr.avatar_url AS avatar,
        (
          v_can_use_target_club
          AND EXISTS (
            SELECT 1
            FROM public.club_members cm_target
            WHERE cm_target.club_id = p_club_id
              AND cm_target.user_id = pr.id
              AND cm_target.status = 'active'
          )
        ) AS same_club,
        (
          SELECT c2.name
          FROM public.club_members cm2
          JOIN public.clubs c2 ON c2.id = cm2.club_id
          WHERE cm2.user_id = pr.id
            AND cm2.status = 'active'
          ORDER BY cm2.joined_at DESC
          LIMIT 1
        ) AS latest_club_name
      FROM public.profiles pr
      WHERE pr.id <> v_uid
        AND pr.is_suspended = false
        AND pr.merged_into_user_id IS NULL
        AND (
          v_q = ''
          OR lower(COALESCE(pr.display_name, '')) LIKE '%' || lower(v_q) || '%'
          OR lower(COALESCE(pr.full_name, '')) LIKE '%' || lower(v_q) || '%'
          OR lower(COALESCE(pr.name, '')) LIKE '%' || lower(v_q) || '%'
          OR public.vn_unaccent(
               COALESCE(pr.display_name, '') || ' ' ||
               COALESCE(pr.full_name, '') || ' ' ||
               COALESCE(pr.name, '')
             ) LIKE '%' || v_q_ascii || '%'
        )
    )
    SELECT
      m.uid AS user_id,
      m.dname AS display_name,
      m.avatar AS avatar_url,
      CASE
        WHEN m.same_club AND v_target_club_name IS NOT NULL THEN v_target_club_name
        WHEN m.latest_club_name IS NOT NULL THEN m.latest_club_name
        ELSE 'Thành viên PickGo'
      END AS club_label,
      m.same_club AS is_same_club,
      (NOT m.same_club) AS is_global_result
    FROM matched m
    ORDER BY
      m.same_club DESC,
      CASE
        WHEN v_q_ascii <> '' AND public.vn_unaccent(m.dname) LIKE v_q_ascii || '%' THEN 0
        ELSE 1
      END ASC,
      m.dname ASC
    LIMIT v_limit;
  ELSE
    RETURN QUERY
    WITH my_active_clubs AS (
      SELECT cm.club_id
      FROM public.club_members cm
      WHERE cm.user_id = v_uid
        AND cm.status = 'active'
    ),
    candidate_pool AS (
      -- 1) Active members of p_club_id (only if caller is an active member of p_club_id)
      SELECT
        cm.user_id AS uid,
        true AS in_target_club,
        v_target_club_name AS preferred_label
      FROM public.club_members cm
      WHERE v_can_use_target_club
        AND cm.club_id = p_club_id
        AND cm.status = 'active'
        AND cm.user_id <> v_uid

      UNION ALL

      -- 2) Fellow active members across any club the caller belongs to
      SELECT
        cm.user_id AS uid,
        (v_can_use_target_club AND cm.club_id = p_club_id) AS in_target_club,
        c.name AS preferred_label
      FROM public.club_members cm
      JOIN my_active_clubs mac ON mac.club_id = cm.club_id
      JOIN public.clubs c ON c.id = cm.club_id
      WHERE cm.status = 'active'
        AND cm.user_id <> v_uid

      UNION ALL

      -- 3) Accepted friends in public.user_friendships
      SELECT
        CASE WHEN uf.user_a_id = v_uid THEN uf.user_b_id ELSE uf.user_a_id END AS uid,
        false AS in_target_club,
        'Bạn bè PickGo'::text AS preferred_label
      FROM public.user_friendships uf
      WHERE uf.status = 'accepted'
        AND uf.blocked_by IS NULL
        AND (uf.user_a_id = v_uid OR uf.user_b_id = v_uid)
    ),
    deduped AS (
      SELECT
        cp.uid,
        bool_or(cp.in_target_club) AS same_club,
        COALESCE(
          max(cp.preferred_label) FILTER (WHERE cp.in_target_club),
          max(cp.preferred_label) FILTER (WHERE cp.preferred_label <> 'Bạn bè PickGo'),
          max(cp.preferred_label),
          'Đồng đội CLB'
        ) AS resolved_label
      FROM candidate_pool cp
      WHERE cp.uid IS NOT NULL AND cp.uid <> v_uid
      GROUP BY cp.uid
    ),
    matched AS (
      SELECT
        d.uid,
        COALESCE(
          NULLIF(TRIM(pr.display_name), ''),
          NULLIF(TRIM(pr.full_name), ''),
          NULLIF(TRIM(pr.name), ''),
          'Thành viên CLB'
        ) AS dname,
        pr.avatar_url AS avatar,
        d.resolved_label AS clabel,
        d.same_club
      FROM deduped d
      JOIN public.profiles pr ON pr.id = d.uid
      WHERE pr.is_suspended = false
        AND pr.merged_into_user_id IS NULL
        AND (
          v_q = ''
          OR lower(COALESCE(pr.display_name, '')) LIKE '%' || lower(v_q) || '%'
          OR lower(COALESCE(pr.full_name, '')) LIKE '%' || lower(v_q) || '%'
          OR lower(COALESCE(pr.name, '')) LIKE '%' || lower(v_q) || '%'
          OR public.vn_unaccent(
               COALESCE(pr.display_name, '') || ' ' ||
               COALESCE(pr.full_name, '') || ' ' ||
               COALESCE(pr.name, '')
             ) LIKE '%' || v_q_ascii || '%'
        )
    )
    SELECT
      m.uid AS user_id,
      m.dname AS display_name,
      m.avatar AS avatar_url,
      m.clabel AS club_label,
      m.same_club AS is_same_club,
      false AS is_global_result
    FROM matched m
    ORDER BY
      m.same_club DESC,
      CASE
        WHEN v_q_ascii <> '' AND public.vn_unaccent(m.dname) LIKE v_q_ascii || '%' THEN 0
        ELSE 1
      END ASC,
      m.dname ASC
    LIMIT v_limit;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.search_mentionable_users(TEXT, UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_mentionable_users(TEXT, UUID, INTEGER) TO authenticated;

-- RPC 2: search_pickleball_venues (Regional + Haversine GPS distance)
CREATE OR REPLACE FUNCTION public.search_pickleball_venues(
  p_query TEXT DEFAULT '',
  p_city TEXT DEFAULT NULL,
  p_district TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_limit INTEGER DEFAULT 30
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  address TEXT,
  district TEXT,
  city TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  courts_count INTEGER,
  is_verified BOOLEAN,
  usage_count INTEGER,
  distance_km DOUBLE PRECISION
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_q TEXT;
  v_q_ascii TEXT;
  v_city TEXT;
  v_district TEXT;
  v_limit INTEGER;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_q := trim(COALESCE(p_query, ''));
  v_q_ascii := public.vn_unaccent(v_q);
  v_city := NULLIF(trim(COALESCE(p_city, '')), '');
  v_district := NULLIF(trim(COALESCE(p_district, '')), '');
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);

  RETURN QUERY
  WITH scored AS (
    SELECT
      v.id,
      v.name,
      v.address,
      v.district,
      v.city,
      v.lat,
      v.lng,
      v.courts_count,
      v.is_verified,
      v.usage_count,
      CASE
        WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL AND v.lat IS NOT NULL AND v.lng IS NOT NULL THEN
          ROUND(
            (
              6371.0 * 2.0 * asin(
                sqrt(
                  LEAST(
                    1.0,
                    GREATEST(
                      0.0,
                      power(sin(radians(v.lat - p_lat) / 2.0), 2)
                      + cos(radians(p_lat)) * cos(radians(v.lat))
                      * power(sin(radians(v.lng - p_lng) / 2.0), 2)
                    )
                  )
                )
              )
            )::numeric,
            2
          )::double precision
        ELSE NULL::double precision
      END AS dist_km
    FROM public.pickleball_venues v
    WHERE (
      v_city IS NULL
      OR lower(v_city) = 'all'
      OR public.vn_unaccent(v.city) = public.vn_unaccent(v_city)
    )
    AND (
      v_district IS NULL
      OR lower(v_district) = 'all'
      OR public.vn_unaccent(COALESCE(v.district, '')) = public.vn_unaccent(v_district)
    )
    AND (
      v_q = ''
      OR lower(v.name) LIKE '%' || lower(v_q) || '%'
      OR lower(COALESCE(v.address, '')) LIKE '%' || lower(v_q) || '%'
      OR public.vn_unaccent(
           v.name || ' ' || COALESCE(v.address, '') || ' ' || COALESCE(v.district, '') || ' ' || v.city
         ) LIKE '%' || v_q_ascii || '%'
    )
  )
  SELECT
    s.id,
    s.name,
    s.address,
    s.district,
    s.city,
    s.lat,
    s.lng,
    s.courts_count,
    s.is_verified,
    s.usage_count,
    s.dist_km AS distance_km
  FROM scored s
  ORDER BY
    CASE
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
        CASE WHEN s.dist_km IS NULL THEN 1 ELSE 0 END
      ELSE 0
    END ASC,
    CASE
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN s.dist_km
      ELSE NULL
    END ASC NULLS LAST,
    s.is_verified DESC,
    s.usage_count DESC,
    s.name ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_pickleball_venues(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_pickleball_venues(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) TO authenticated;

-- RPC 3: create_pickleball_venue (Deduplicated by (lower(trim(name)), lower(trim(city))))
CREATE OR REPLACE FUNCTION public.create_pickleball_venue(
  p_name TEXT,
  p_city TEXT,
  p_district TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  address TEXT,
  district TEXT,
  city TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  courts_count INTEGER,
  is_verified BOOLEAN,
  usage_count INTEGER,
  is_existing BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_is_admin BOOLEAN;
  v_clean_name TEXT;
  v_clean_city TEXT;
  v_clean_district TEXT;
  v_clean_address TEXT;
  v_existing public.pickleball_venues%ROWTYPE;
  v_created public.pickleball_venues%ROWTYPE;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_clean_name := regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 160 THEN
    RAISE EXCEPTION 'Tên sân phải từ 2 đến 160 ký tự.';
  END IF;

  v_clean_city := COALESCE(
    NULLIF(regexp_replace(trim(COALESCE(p_city, '')), '\s+', ' ', 'g'), ''),
    'Đà Nẵng'
  );
  IF lower(v_clean_city) = 'all' THEN
    v_clean_city := 'Đà Nẵng';
  END IF;

  v_clean_district := NULLIF(regexp_replace(trim(COALESCE(p_district, '')), '\s+', ' ', 'g'), '');
  v_clean_address := NULLIF(regexp_replace(trim(COALESCE(p_address, '')), '\s+', ' ', 'g'), '');

  SELECT v.* INTO v_existing
  FROM public.pickleball_venues v
  WHERE lower(trim(v.name)) = lower(v_clean_name)
    AND lower(trim(v.city)) = lower(v_clean_city)
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY
    SELECT
      v_existing.id,
      v_existing.name,
      v_existing.address,
      v_existing.district,
      v_existing.city,
      v_existing.lat,
      v_existing.lng,
      v_existing.courts_count,
      v_existing.is_verified,
      v_existing.usage_count,
      true AS is_existing;
    RETURN;
  END IF;

  v_is_admin := COALESCE(public.is_platform_admin(), false);

  INSERT INTO public.pickleball_venues (
    name,
    address,
    district,
    city,
    lat,
    lng,
    is_verified,
    usage_count,
    created_by
  )
  VALUES (
    v_clean_name,
    v_clean_address,
    v_clean_district,
    v_clean_city,
    p_lat,
    p_lng,
    v_is_admin,
    0,
    v_uid
  )
  RETURNING * INTO v_created;

  RETURN QUERY
  SELECT
    v_created.id,
    v_created.name,
    v_created.address,
    v_created.district,
    v_created.city,
    v_created.lat,
    v_created.lng,
    v_created.courts_count,
    v_created.is_verified,
    v_created.usage_count,
    false AS is_existing;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pickleball_venue(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pickleball_venue(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;

NOTIFY pgrst, 'reload schema';
