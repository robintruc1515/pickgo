-- Migration 162: Additive composite performance indexes for live scoreboards,
-- referee court queues, tournament detail pages, and team roster lookups.

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_event_court_status_sched
  ON public.team_sub_matches (event_id, court_id, status, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_team_sub_matches_tourn_court_status_sched
  ON public.team_sub_matches (tournament_id, court_id, status, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_matches_court_status
  ON public.matches (court_id, status);

CREATE INDEX IF NOT EXISTS idx_matches_category_group_status_sched
  ON public.matches (category_id, group_id, status, scheduled_time);

CREATE INDEX IF NOT EXISTS idx_team_roster_team_player_active
  ON public.team_roster (team_id, player_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_team_roster_profile_active
  ON public.team_roster (profile_id, team_id)
  WHERE profile_id IS NOT NULL AND is_active = true;

NOTIFY pgrst, 'reload schema';
