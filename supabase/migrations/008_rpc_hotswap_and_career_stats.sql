-- ============================================================================
-- Migration 008: RPC Hot-Swap, Director Override & Career Stats View
-- ============================================================================

-- 1. Update submit_match_score to also mark is_confirmed = true on completion
create or replace function public.submit_match_score(
  p_idempotency_key text,
  p_match_id        uuid,
  p_scores          jsonb,
  p_winner_id       uuid default null,
  p_status          public.match_status default 'in_progress'
)
returns jsonb as $$
declare
  v_existing    text;
  v_loser_id    uuid;
  v_match       record;
  v_score       jsonb;
begin
  select key into v_existing
  from public.idempotency_keys
  where key = p_idempotency_key;

  if found then
    return jsonb_build_object(
      'success', true,
      'already_processed', true,
      'match_id', p_match_id
    );
  end if;

  select * into v_match from public.matches where id = p_match_id;
  if not found then
    raise exception 'Match % không tồn tại', p_match_id;
  end if;

  if v_match.status = 'completed' then
    raise exception 'Match % đã hoàn thành, không thể cập nhật', p_match_id;
  end if;

  for v_score in select * from jsonb_array_elements(p_scores)
  loop
    insert into public.game_scores (match_id, game_number, team1_score, team2_score)
    values (
      p_match_id,
      (v_score ->> 'game_number')::int,
      (v_score ->> 'team1_score')::int,
      (v_score ->> 'team2_score')::int
    )
    on conflict (match_id, game_number)
    do update set
      team1_score = excluded.team1_score,
      team2_score = excluded.team2_score;
  end loop;

  if p_winner_id is not null then
    if p_winner_id = v_match.team1_id then
      v_loser_id := v_match.team2_id;
    else
      v_loser_id := v_match.team1_id;
    end if;
  end if;

  update public.matches set
    status       = p_status,
    winner_id    = coalesce(p_winner_id, winner_id),
    loser_id     = coalesce(v_loser_id, loser_id),
    started_at   = coalesce(started_at, now()),
    completed_at = case when p_status = 'completed' then now() else completed_at end,
    is_confirmed = case when p_status = 'completed' then true else is_confirmed end,
    confirmed_at = case when p_status = 'completed' then now() else confirmed_at end
  where id = p_match_id;

  if p_winner_id is not null and p_status = 'completed' then
    update public.matches set team1_id = p_winner_id
    where feeder_match1_id = p_match_id
      and feeder_match1_slot = 'winner';

    update public.matches set team2_id = p_winner_id
    where feeder_match2_id = p_match_id
      and feeder_match2_slot = 'winner';

    if v_loser_id is not null then
      update public.matches set team1_id = v_loser_id
      where feeder_match1_id = p_match_id
        and feeder_match1_slot = 'loser';

      update public.matches set team2_id = v_loser_id
      where feeder_match2_id = p_match_id
        and feeder_match2_slot = 'loser';
    end if;
  end if;

  insert into public.idempotency_keys (key, match_id)
  values (p_idempotency_key, p_match_id);

  return jsonb_build_object(
    'success', true,
    'already_processed', false,
    'match_id', p_match_id
  );
end;
$$ language plpgsql security definer set search_path = public;

-- 2. RPC: hot_swap_team_player (2-tap player substitution at court)
create or replace function public.hot_swap_team_player(
  p_tournament_id   uuid,
  p_team_id         uuid,
  p_out_player_name text,
  p_in_player_name  text,
  p_scope           text default 'single_match',
  p_match_id        uuid default null,
  p_out_player_id   uuid default null,
  p_in_player_id    uuid default null,
  p_reason          text default null
)
returns jsonb as $$
declare
  v_club_id uuid;
  v_sub_id  uuid;
begin
  select club_id into v_club_id from public.tournaments where id = p_tournament_id;
  if not found then
    raise exception 'Tournament % không tồn tại', p_tournament_id;
  end if;

  if not public.is_club_admin(v_club_id) then
    raise exception 'Chỉ quản trị viên CLB mới có quyền thay VĐV';
  end if;

  if p_scope not in ('single_match', 'remaining_tournament') then
    raise exception 'Scope không hợp lệ: %', p_scope;
  end if;

  -- Record substitution
  insert into public.match_substitutions (
    tournament_id, match_id, team_id,
    out_player_id, in_player_id,
    out_player_name, in_player_name,
    scope, reason, substituted_by
  )
  values (
    p_tournament_id, p_match_id, p_team_id,
    p_out_player_id, p_in_player_id,
    p_out_player_name, p_in_player_name,
    p_scope, p_reason, auth.uid()
  )
  returning id into v_sub_id;

  -- If remaining_tournament, update team_roster & team display name if matched
  if p_scope = 'remaining_tournament' then
    update public.team_roster
    set is_active = false
    where team_id = p_team_id
      and (
        (p_out_player_id is not null and player_id = p_out_player_id)
        or lower(trim(player_name)) = lower(trim(p_out_player_name))
      );

    insert into public.team_roster (team_id, player_id, player_name, is_active)
    values (p_team_id, p_in_player_id, trim(p_in_player_name), true);

    -- Update team name if it contains the outgoing player's name
    update public.teams
    set name = replace(name, p_out_player_name, trim(p_in_player_name))
    where id = p_team_id
      and position(p_out_player_name in name) > 0;
  end if;

  -- Write audit log
  insert into public.audit_logs (
    club_id, tournament_id, actor_id,
    action, entity_type, entity_id, details
  )
  values (
    v_club_id, p_tournament_id, auth.uid(),
    'hot_swap_player', 'team', p_team_id,
    jsonb_build_object(
      'substitution_id', v_sub_id,
      'match_id', p_match_id,
      'out_player', p_out_player_name,
      'in_player', p_in_player_name,
      'scope', p_scope,
      'reason', p_reason
    )
  );

  return jsonb_build_object(
    'success', true,
    'substitution_id', v_sub_id,
    'scope', p_scope
  );
end;
$$ language plpgsql security definer set search_path = public;

-- 3. RPC: override_match_rules (Director Override with mandatory note + audit log)
create or replace function public.override_match_rules(
  p_match_id uuid,
  p_note     text
)
returns jsonb as $$
declare
  v_match   record;
  v_club_id uuid;
begin
  if p_note is null or length(trim(p_note)) = 0 then
    raise exception 'Bắt buộc phải nhập lý do vượt kiểm tra luật (rule_override_note)';
  end if;

  select m.*, t.club_id into v_match
  from public.matches m
  join public.tournaments t on t.id = m.tournament_id
  where m.id = p_match_id;

  if not found then
    raise exception 'Match % không tồn tại', p_match_id;
  end if;

  if not public.is_club_admin(v_match.club_id) then
    raise exception 'Chỉ Trưởng BTC / Admin CLB mới được vượt kiểm tra luật';
  end if;

  update public.matches
  set rule_override = true,
      rule_override_note = trim(p_note)
  where id = p_match_id;

  insert into public.audit_logs (
    club_id, tournament_id, actor_id,
    action, entity_type, entity_id, details
  )
  values (
    v_match.club_id, v_match.tournament_id, auth.uid(),
    'rule_override', 'match', p_match_id,
    jsonb_build_object('rule_override_note', trim(p_note))
  );

  return jsonb_build_object('success', true, 'match_id', p_match_id);
end;
$$ language plpgsql security definer set search_path = public;

grant execute on function public.hot_swap_team_player to authenticated;
grant execute on function public.override_match_rules to authenticated;

-- 4. View: v_player_career_stats (100% from confirmed matches)
create or replace view public.v_player_career_stats
with (security_invoker = true) as
with player_matches as (
  select
    tr.player_id,
    p.club_id,
    p.name as player_name,
    p.gender,
    m.tournament_id,
    m.id as match_id,
    m.team1_id,
    m.team2_id,
    m.winner_id,
    tr.team_id,
    coalesce(sum(case when tr.team_id = m.team1_id then gs.team1_score else gs.team2_score end), 0) as points_for,
    coalesce(sum(case when tr.team_id = m.team1_id then gs.team2_score else gs.team1_score end), 0) as points_against
  from public.team_roster tr
  join public.players p on p.id = tr.player_id
  join public.matches m on (m.team1_id = tr.team_id or m.team2_id = tr.team_id)
  left join public.game_scores gs on gs.match_id = m.id
  where tr.player_id is not null
    and m.status in ('completed', 'walkover')
    and m.is_confirmed = true
  group by tr.player_id, p.club_id, p.name, p.gender, m.tournament_id, m.id, m.team1_id, m.team2_id, m.winner_id, tr.team_id
)
select
  pm.player_id,
  pm.club_id,
  pm.player_name,
  pm.gender,
  count(distinct pm.tournament_id)::int as tournaments_played,
  count(pm.match_id)::int as matches_played,
  count(pm.match_id) filter (where pm.winner_id = pm.team_id)::int as matches_won,
  case
    when count(pm.match_id) > 0
    then round((count(pm.match_id) filter (where pm.winner_id = pm.team_id)::numeric / count(pm.match_id)::numeric) * 100, 1)
    else 0
  end as win_rate,
  coalesce(sum(pm.points_for), 0)::int as total_points_for,
  coalesce(sum(pm.points_against), 0)::int as total_points_against,
  coalesce(sum(pm.points_for) - sum(pm.points_against), 0)::int as point_diff
from player_matches pm
group by pm.player_id, pm.club_id, pm.player_name, pm.gender;
