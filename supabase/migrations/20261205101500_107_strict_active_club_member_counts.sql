-- 107_strict_active_club_member_counts.sql
-- Guarantee strictly accurate club member counts based solely on active rows
-- in public.club_members (never inflating counts with created_by / Super Admin).

CREATE OR REPLACE FUNCTION public.list_recruiting_clubs(p_search text DEFAULT NULL::text)
 RETURNS TABLE(
   id uuid,
   name text,
   slug text,
   logo_url text,
   description text,
   location_label text,
   recruiting_note text,
   require_member_approval boolean,
   member_count bigint,
   my_status text,
   my_role text
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    c.id,
    c.name,
    c.slug,
    c.logo_url,
    c.description,
    c.location_label,
    c.recruiting_note,
    c.require_member_approval,
    (
      SELECT count(*)::bigint
      FROM public.club_members cm_cnt
      WHERE cm_cnt.club_id = c.id
        AND cm_cnt.status = 'active'
    ) AS member_count,
    cm_me.status AS my_status,
    cm_me.role::text AS my_role
  FROM public.clubs c
  LEFT JOIN public.club_members cm_me
    ON cm_me.club_id = c.id
   AND cm_me.user_id = auth.uid()
  WHERE c.deleted_at IS NULL
    AND COALESCE(c.status, 'active') <> 'archived'
    AND (c.is_recruiting = true OR public.is_platform_admin())
    AND (cm_me.status IS NULL OR cm_me.status <> 'blocked')
    AND (
      p_search IS NULL
      OR trim(p_search) = ''
      OR c.name ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.location_label, '') ILIKE '%' || trim(p_search) || '%'
      OR coalesce(c.recruiting_note, '') ILIKE '%' || trim(p_search) || '%'
    )
  ORDER BY
    CASE WHEN cm_me.status = 'pending' THEN 0 ELSE 1 END,
    member_count DESC,
    c.created_at DESC
  LIMIT 50;
$function$;

GRANT EXECUTE ON FUNCTION public.list_recruiting_clubs(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
