-- ============================================================================
-- Migration 035: Decouple Independent Tournaments from Clubs
-- ============================================================================
-- Additive-only migration:
-- 1. Allow tournaments.club_id to be NULL (ON DELETE SET NULL), add
--    organizer_type, organizer_name, is_public.
-- 2. Allow audit_logs.club_id, financial_ledger.club_id, gala_cost_splits.club_id
--    to be NULL for independent tournaments.
-- 3. Ensure club_tournament_links exists & backfilled for club tournaments.
-- 4. Create independent RBAC helpers:
--    - public.is_tournament_manager(p_tournament_id UUID)
--    - public.can_view_tournament(p_tournament_id UUID)
-- 5. Update RLS policies across tournaments & child tables + RPCs.
-- ============================================================================

-- 1. Unlock tournaments for independent execution
ALTER TABLE public.tournaments
  ALTER COLUMN club_id DROP NOT NULL;

ALTER TABLE public.tournaments
  DROP CONSTRAINT IF EXISTS tournaments_club_id_fkey;

ALTER TABLE public.tournaments
  ADD CONSTRAINT tournaments_club_id_fkey
  FOREIGN KEY (club_id) REFERENCES public.clubs(id) ON DELETE SET NULL;

ALTER TABLE public.tournaments
  ADD COLUMN IF NOT EXISTS organizer_type TEXT NOT NULL DEFAULT 'club'
    CHECK (organizer_type IN ('independent', 'club')),
  ADD COLUMN IF NOT EXISTS organizer_name TEXT,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT true;

-- Ensure existing club tournaments have organizer_type = 'club' and independent ones 'independent'
UPDATE public.tournaments
SET organizer_type = CASE WHEN club_id IS NULL THEN 'independent' ELSE 'club' END
WHERE organizer_type IS DISTINCT FROM (CASE WHEN club_id IS NULL THEN 'independent' ELSE 'club' END);

ALTER TABLE public.audit_logs
  ALTER COLUMN club_id DROP NOT NULL;

ALTER TABLE public.financial_ledger
  ALTER COLUMN club_id DROP NOT NULL;

ALTER TABLE public.gala_cost_splits
  ALTER COLUMN club_id DROP NOT NULL;

-- 2. Ensure club_tournament_links exists & backfill
CREATE TABLE IF NOT EXISTS public.club_tournament_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id  UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  relation_type  TEXT NOT NULL DEFAULT 'organizer'
    CHECK (relation_type IN ('organizer', 'host', 'participant')),
  linked_by      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, tournament_id)
);

CREATE INDEX IF NOT EXISTS idx_club_tournament_links_tournament
  ON public.club_tournament_links (tournament_id);

ALTER TABLE public.club_tournament_links ENABLE ROW LEVEL SECURITY;

INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by, created_at)
SELECT t.club_id, t.id, 'organizer', t.created_by, t.created_at
FROM public.tournaments t
WHERE t.club_id IS NOT NULL
ON CONFLICT (club_id, tournament_id) DO NOTHING;

-- 3. Independent Tournament RBAC functions
CREATE OR REPLACE FUNCTION public.is_tournament_manager(p_tournament_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_tour    RECORD;
BEGIN
  IF v_uid IS NULL OR p_tournament_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, club_id, created_by
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- 1) Creator of the tournament
  IF v_tour.created_by = v_uid THEN
    RETURN true;
  END IF;

  -- 2) Assigned tournament_staff (director or coordinator)
  IF EXISTS (
    SELECT 1
    FROM public.tournament_staff ts
    WHERE ts.tournament_id = p_tournament_id
      AND ts.user_id = v_uid
      AND ts.role IN ('director', 'coordinator')
  ) THEN
    RETURN true;
  END IF;

  -- 3) Club staff/admin ONLY when the tournament is linked to a club
  IF v_tour.club_id IS NOT NULL AND (
    public.is_club_staff(v_tour.club_id) OR public.is_club_admin(v_tour.club_id)
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_view_tournament(p_tournament_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid  UUID := auth.uid();
  v_tour RECORD;
BEGIN
  IF p_tournament_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, club_id, is_public
  INTO v_tour
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_tour.is_public THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_tournament_manager(p_tournament_id) THEN
    RETURN true;
  END IF;

  IF v_tour.club_id IS NOT NULL AND public.is_club_member(v_tour.club_id) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.club_tournament_links ctl
    WHERE ctl.tournament_id = p_tournament_id
      AND public.is_club_member(ctl.club_id)
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tournament_invitations ti
    WHERE ti.tournament_id = p_tournament_id
      AND (ti.invitee_user_id = v_uid OR ti.inviter_user_id = v_uid)
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_tournament_manager(UUID) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.can_view_tournament(UUID) TO authenticated, anon;

-- 4. Update RLS policies to support independent tournaments

-- 4.1 tournaments
DROP POLICY IF EXISTS "tournaments_select_public" ON public.tournaments;
CREATE POLICY "tournaments_select_public"
  ON public.tournaments FOR SELECT
  USING (public.can_view_tournament(id));

DROP POLICY IF EXISTS "tournaments_insert_admin" ON public.tournaments;
CREATE POLICY "tournaments_insert_admin"
  ON public.tournaments FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND created_by = auth.uid()
    AND (
      (club_id IS NULL AND organizer_type = 'independent')
      OR (
        club_id IS NOT NULL
        AND (public.is_club_staff(club_id) OR public.is_club_admin(club_id))
      )
    )
  );

DROP POLICY IF EXISTS "tournaments_update_admin" ON public.tournaments;
CREATE POLICY "tournaments_update_admin"
  ON public.tournaments FOR UPDATE
  USING (public.is_tournament_manager(id))
  WITH CHECK (public.is_tournament_manager(id));

DROP POLICY IF EXISTS "tournaments_delete_admin" ON public.tournaments;
CREATE POLICY "tournaments_delete_admin"
  ON public.tournaments FOR DELETE
  USING (public.is_tournament_manager(id));

-- 4.2 categories
DROP POLICY IF EXISTS "categories_insert_admin" ON public.categories;
CREATE POLICY "categories_insert_admin"
  ON public.categories FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "categories_update_admin" ON public.categories;
CREATE POLICY "categories_update_admin"
  ON public.categories FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "categories_delete_admin" ON public.categories;
CREATE POLICY "categories_delete_admin"
  ON public.categories FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.3 courts
DROP POLICY IF EXISTS "courts_insert_admin" ON public.courts;
CREATE POLICY "courts_insert_admin"
  ON public.courts FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "courts_update_admin" ON public.courts;
CREATE POLICY "courts_update_admin"
  ON public.courts FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "courts_delete_admin" ON public.courts;
CREATE POLICY "courts_delete_admin"
  ON public.courts FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.4 tournament_staff
DROP POLICY IF EXISTS "tournament_staff_select" ON public.tournament_staff;
CREATE POLICY "tournament_staff_select"
  ON public.tournament_staff FOR SELECT
  USING (public.can_view_tournament(tournament_id));

DROP POLICY IF EXISTS "tournament_staff_write" ON public.tournament_staff;
CREATE POLICY "tournament_staff_write"
  ON public.tournament_staff FOR ALL
  USING (public.is_tournament_manager(tournament_id))
  WITH CHECK (public.is_tournament_manager(tournament_id));

-- 4.5 teams, team_players, team_roster, team_battle_legs
DROP POLICY IF EXISTS "teams_insert_admin" ON public.teams;
CREATE POLICY "teams_insert_admin"
  ON public.teams FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "teams_update_admin" ON public.teams;
CREATE POLICY "teams_update_admin"
  ON public.teams FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "teams_delete_admin" ON public.teams;
CREATE POLICY "teams_delete_admin"
  ON public.teams FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "team_players_insert_admin" ON public.team_players;
CREATE POLICY "team_players_insert_admin"
  ON public.team_players FOR INSERT
  WITH CHECK (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = team_players.team_id)));

DROP POLICY IF EXISTS "team_players_delete_admin" ON public.team_players;
CREATE POLICY "team_players_delete_admin"
  ON public.team_players FOR DELETE
  USING (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = team_players.team_id)));

DROP POLICY IF EXISTS "team_roster_insert_admin" ON public.team_roster;
CREATE POLICY "team_roster_insert_admin"
  ON public.team_roster FOR INSERT
  WITH CHECK (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = team_roster.team_id)));

DROP POLICY IF EXISTS "team_roster_update_admin" ON public.team_roster;
CREATE POLICY "team_roster_update_admin"
  ON public.team_roster FOR UPDATE
  USING (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = team_roster.team_id)));

DROP POLICY IF EXISTS "team_roster_delete_admin" ON public.team_roster;
CREATE POLICY "team_roster_delete_admin"
  ON public.team_roster FOR DELETE
  USING (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = team_roster.team_id)));

DROP POLICY IF EXISTS "team_battle_insert_admin" ON public.team_battle_legs;
CREATE POLICY "team_battle_insert_admin"
  ON public.team_battle_legs FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "team_battle_update_admin" ON public.team_battle_legs;
CREATE POLICY "team_battle_update_admin"
  ON public.team_battle_legs FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "team_battle_delete_admin" ON public.team_battle_legs;
CREATE POLICY "team_battle_delete_admin"
  ON public.team_battle_legs FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.6 registrations
DROP POLICY IF EXISTS "registrations_update_admin" ON public.registrations;
CREATE POLICY "registrations_update_admin"
  ON public.registrations FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "registrations_delete_admin" ON public.registrations;
CREATE POLICY "registrations_delete_admin"
  ON public.registrations FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.7 groups, group_teams
DROP POLICY IF EXISTS "groups_insert_admin" ON public.groups;
CREATE POLICY "groups_insert_admin"
  ON public.groups FOR INSERT
  WITH CHECK (public.is_tournament_manager((SELECT c.tournament_id FROM public.categories c WHERE c.id = groups.category_id)));

DROP POLICY IF EXISTS "groups_delete_admin" ON public.groups;
CREATE POLICY "groups_delete_admin"
  ON public.groups FOR DELETE
  USING (public.is_tournament_manager((SELECT c.tournament_id FROM public.categories c WHERE c.id = groups.category_id)));

DROP POLICY IF EXISTS "group_teams_insert_admin" ON public.group_teams;
CREATE POLICY "group_teams_insert_admin"
  ON public.group_teams FOR INSERT
  WITH CHECK (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = group_teams.team_id)));

DROP POLICY IF EXISTS "group_teams_delete_admin" ON public.group_teams;
CREATE POLICY "group_teams_delete_admin"
  ON public.group_teams FOR DELETE
  USING (public.is_tournament_manager((SELECT t.tournament_id FROM public.teams t WHERE t.id = group_teams.team_id)));

-- 4.8 matches, game_scores, match_score_revisions, match_substitutions, kings_court_rounds
DROP POLICY IF EXISTS "matches_insert_admin" ON public.matches;
CREATE POLICY "matches_insert_admin"
  ON public.matches FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "matches_update_admin" ON public.matches;
CREATE POLICY "matches_update_admin"
  ON public.matches FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "matches_delete_admin" ON public.matches;
CREATE POLICY "matches_delete_admin"
  ON public.matches FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "game_scores_insert_admin" ON public.game_scores;
CREATE POLICY "game_scores_insert_admin"
  ON public.game_scores FOR INSERT
  WITH CHECK (public.is_tournament_manager((SELECT m.tournament_id FROM public.matches m WHERE m.id = game_scores.match_id)));

DROP POLICY IF EXISTS "game_scores_update_admin" ON public.game_scores;
CREATE POLICY "game_scores_update_admin"
  ON public.game_scores FOR UPDATE
  USING (public.is_tournament_manager((SELECT m.tournament_id FROM public.matches m WHERE m.id = game_scores.match_id)));

DROP POLICY IF EXISTS "game_scores_delete_admin" ON public.game_scores;
CREATE POLICY "game_scores_delete_admin"
  ON public.game_scores FOR DELETE
  USING (public.is_tournament_manager((SELECT m.tournament_id FROM public.matches m WHERE m.id = game_scores.match_id)));

DROP POLICY IF EXISTS "match_score_revisions_select" ON public.match_score_revisions;
CREATE POLICY "match_score_revisions_select"
  ON public.match_score_revisions FOR SELECT
  USING (public.can_view_tournament(tournament_id));

DROP POLICY IF EXISTS "substitutions_insert_admin" ON public.match_substitutions;
CREATE POLICY "substitutions_insert_admin"
  ON public.match_substitutions FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "kc_rounds_insert_admin" ON public.kings_court_rounds;
CREATE POLICY "kc_rounds_insert_admin"
  ON public.kings_court_rounds FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "kc_rounds_update_admin" ON public.kings_court_rounds;
CREATE POLICY "kc_rounds_update_admin"
  ON public.kings_court_rounds FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "kc_rounds_delete_admin" ON public.kings_court_rounds;
CREATE POLICY "kc_rounds_delete_admin"
  ON public.kings_court_rounds FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.9 referee_tokens, tournament_sponsors, champion_votes
DROP POLICY IF EXISTS "referee_tokens_select_admin" ON public.referee_tokens;
CREATE POLICY "referee_tokens_select_admin"
  ON public.referee_tokens FOR SELECT
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "referee_tokens_insert_admin" ON public.referee_tokens;
CREATE POLICY "referee_tokens_insert_admin"
  ON public.referee_tokens FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "referee_tokens_delete_admin" ON public.referee_tokens;
CREATE POLICY "referee_tokens_delete_admin"
  ON public.referee_tokens FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "sponsors_insert_admin" ON public.tournament_sponsors;
CREATE POLICY "sponsors_insert_admin"
  ON public.tournament_sponsors FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "sponsors_update_admin" ON public.tournament_sponsors;
CREATE POLICY "sponsors_update_admin"
  ON public.tournament_sponsors FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "sponsors_delete_admin" ON public.tournament_sponsors;
CREATE POLICY "sponsors_delete_admin"
  ON public.tournament_sponsors FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "votes_delete_admin" ON public.champion_votes;
CREATE POLICY "votes_delete_admin"
  ON public.champion_votes FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 4.10 financial_ledger & gala_cost_splits (tournament finance works even when club_id IS NULL)
DROP POLICY IF EXISTS "financial_ledger_select_admin" ON public.financial_ledger;
CREATE POLICY "financial_ledger_select_admin"
  ON public.financial_ledger FOR SELECT
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "financial_ledger_insert_admin" ON public.financial_ledger;
CREATE POLICY "financial_ledger_insert_admin"
  ON public.financial_ledger FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "financial_ledger_update_admin" ON public.financial_ledger;
CREATE POLICY "financial_ledger_update_admin"
  ON public.financial_ledger FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "financial_ledger_delete_admin" ON public.financial_ledger;
CREATE POLICY "financial_ledger_delete_admin"
  ON public.financial_ledger FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "gala_splits_select_admin" ON public.gala_cost_splits;
CREATE POLICY "gala_splits_select_admin"
  ON public.gala_cost_splits FOR SELECT
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "gala_splits_insert_admin" ON public.gala_cost_splits;
CREATE POLICY "gala_splits_insert_admin"
  ON public.gala_cost_splits FOR INSERT
  WITH CHECK (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "gala_splits_update_admin" ON public.gala_cost_splits;
CREATE POLICY "gala_splits_update_admin"
  ON public.gala_cost_splits FOR UPDATE
  USING (public.is_tournament_manager(tournament_id));

DROP POLICY IF EXISTS "gala_splits_delete_admin" ON public.gala_cost_splits;
CREATE POLICY "gala_splits_delete_admin"
  ON public.gala_cost_splits FOR DELETE
  USING (public.is_tournament_manager(tournament_id));

-- 5. Update tournament RPCs to use is_tournament_manager and handle club_id IS NULL

CREATE OR REPLACE FUNCTION public.override_match_rules(p_match_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_match record;
BEGIN
  IF p_note IS NULL OR length(trim(p_note)) = 0 THEN
    RAISE EXCEPTION 'Bắt buộc phải nhập lý do vượt kiểm tra luật (rule_override_note)';
  END IF;

  SELECT m.*, t.club_id
  INTO v_match
  FROM public.matches m
  JOIN public.tournaments t ON t.id = m.tournament_id
  WHERE m.id = p_match_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match % không tồn tại', p_match_id;
  END IF;

  IF NOT public.is_tournament_manager(v_match.tournament_id) THEN
    RAISE EXCEPTION 'Chỉ Trưởng BTC / Điều hành giải mới được vượt kiểm tra luật';
  END IF;

  UPDATE public.matches
  SET rule_override = true,
      rule_override_note = trim(p_note)
  WHERE id = p_match_id;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_match.club_id,
    v_match.tournament_id,
    auth.uid(),
    'rule_override',
    'match',
    p_match_id,
    jsonb_build_object('rule_override_note', trim(p_note))
  );

  RETURN jsonb_build_object('success', true, 'match_id', p_match_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.hot_swap_team_player(
  p_tournament_id uuid,
  p_team_id uuid,
  p_out_player_name text,
  p_in_player_name text,
  p_scope text DEFAULT 'single_match'::text,
  p_match_id uuid DEFAULT NULL::uuid,
  p_out_player_id uuid DEFAULT NULL::uuid,
  p_in_player_id uuid DEFAULT NULL::uuid,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_club_id uuid;
  v_sub_id uuid;
BEGIN
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament % không tồn tại', p_tournament_id;
  END IF;

  IF NOT public.is_tournament_manager(p_tournament_id) THEN
    RAISE EXCEPTION 'Chỉ Ban Tổ Chức giải mới có quyền thay VĐV';
  END IF;

  IF p_scope NOT IN ('single_match', 'remaining_tournament') THEN
    RAISE EXCEPTION 'Scope không hợp lệ: %', p_scope;
  END IF;

  INSERT INTO public.match_substitutions (
    tournament_id, match_id, team_id, out_player_id, in_player_id,
    out_player_name, in_player_name, scope, reason, substituted_by
  )
  VALUES (
    p_tournament_id, p_match_id, p_team_id, p_out_player_id, p_in_player_id,
    p_out_player_name, p_in_player_name, p_scope, p_reason, auth.uid()
  )
  RETURNING id INTO v_sub_id;

  IF p_scope = 'remaining_tournament' THEN
    UPDATE public.team_roster
    SET is_active = false
    WHERE team_id = p_team_id
      AND ((p_out_player_id IS NOT NULL AND player_id = p_out_player_id) OR lower(trim(player_name)) = lower(trim(p_out_player_name)));

    INSERT INTO public.team_roster (team_id, player_id, player_name, is_active)
    VALUES (p_team_id, p_in_player_id, trim(p_in_player_name), true);

    UPDATE public.teams
    SET name = replace(name, p_out_player_name, trim(p_in_player_name))
    WHERE id = p_team_id AND position(p_out_player_name IN name) > 0;
  END IF;

  INSERT INTO public.audit_logs (club_id, tournament_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_club_id,
    p_tournament_id,
    auth.uid(),
    'hot_swap_player',
    'team',
    p_team_id,
    jsonb_build_object(
      'substitution_id', v_sub_id,
      'match_id', p_match_id,
      'out_player', p_out_player_name,
      'in_player', p_in_player_name,
      'scope', p_scope,
      'reason', p_reason
    )
  );

  RETURN jsonb_build_object('success', true, 'substitution_id', v_sub_id, 'scope', p_scope);
END;
$function$;

CREATE OR REPLACE FUNCTION public.init_tournament_chat_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.club_id IS NOT NULL THEN
    INSERT INTO public.club_chat_channels (club_id, tournament_id, name, channel_type, is_readonly_for_members, created_by)
    VALUES (NEW.club_id, NEW.id, 'Giải: ' || NEW.name, 'tournament', false, NEW.created_by);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_fn_tournaments_auto_link_club()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.club_id IS NOT NULL THEN
    INSERT INTO public.club_tournament_links (club_id, tournament_id, relation_type, linked_by)
    VALUES (NEW.club_id, NEW.id, 'organizer', NEW.created_by)
    ON CONFLICT (club_id, tournament_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';
