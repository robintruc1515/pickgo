-- ============================================================================
-- Migration 005: RPC Functions (PL/pgSQL)
-- ============================================================================
-- Business logic functions gọi từ app/trọng tài.
-- Tất cả dùng SECURITY DEFINER để bypass RLS khi cần.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. submit_match_score
-- ---------------------------------------------------------------------------
-- Atomic, idempotent score submission.
-- Trọng tài gọi từ offline queue → cần idempotency_key chống duplicate.
--
-- Params:
--   p_idempotency_key : client-generated UUID (từ offline queue)
--   p_match_id        : trận cần cập nhật
--   p_scores          : JSONB array [{game_number, team1_score, team2_score}, ...]
--   p_winner_id       : đội thắng (null nếu chưa kết thúc)
--   p_status          : 'in_progress' | 'completed'
--
-- Returns: JSON {success, already_processed, match_id}
-- ---------------------------------------------------------------------------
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
  -- 1. Check idempotency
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

  -- 2. Validate match exists
  select * into v_match from public.matches where id = p_match_id;
  if not found then
    raise exception 'Match % không tồn tại', p_match_id;
  end if;

  -- 3. Prevent overwriting completed matches
  if v_match.status = 'completed' then
    raise exception 'Match % đã hoàn thành, không thể cập nhật', p_match_id;
  end if;

  -- 4. Upsert game scores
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

  -- 5. Determine loser
  if p_winner_id is not null then
    if p_winner_id = v_match.team1_id then
      v_loser_id := v_match.team2_id;
    else
      v_loser_id := v_match.team1_id;
    end if;
  end if;

  -- 6. Update match
  update public.matches set
    status       = p_status,
    winner_id    = coalesce(p_winner_id, winner_id),
    loser_id     = coalesce(v_loser_id, loser_id),
    started_at   = coalesce(started_at, now()),
    completed_at = case when p_status = 'completed' then now() else completed_at end
  where id = p_match_id;

  -- 7. Advance winner in knockout bracket (if applicable)
  if p_winner_id is not null and p_status = 'completed' then
    -- Feed winner into next match
    update public.matches set team1_id = p_winner_id
    where feeder_match1_id = p_match_id
      and feeder_match1_slot = 'winner';

    update public.matches set team2_id = p_winner_id
    where feeder_match2_id = p_match_id
      and feeder_match2_slot = 'winner';

    -- Feed loser (for consolation bracket support)
    if v_loser_id is not null then
      update public.matches set team1_id = v_loser_id
      where feeder_match1_id = p_match_id
        and feeder_match1_slot = 'loser';

      update public.matches set team2_id = v_loser_id
      where feeder_match2_id = p_match_id
        and feeder_match2_slot = 'loser';
    end if;
  end if;

  -- 8. Record idempotency key
  insert into public.idempotency_keys (key, match_id)
  values (p_idempotency_key, p_match_id);

  return jsonb_build_object(
    'success', true,
    'already_processed', false,
    'match_id', p_match_id
  );
end;
$$ language plpgsql security definer;

-- ---------------------------------------------------------------------------
-- 2. verify_referee_token
-- ---------------------------------------------------------------------------
-- Kiểm tra token + PIN cho trọng tài.
-- Không cần login → gọi từ anon key.
-- Returns: JSON {valid, tournament_id, label} hoặc {valid: false}
-- ---------------------------------------------------------------------------
create or replace function public.verify_referee_token(
  p_token text,
  p_pin   text
)
returns jsonb as $$
declare
  v_ref record;
begin
  select * into v_ref
  from public.referee_tokens
  where token = p_token
    and pin = p_pin
    and is_active = true
    and (expires_at is null or expires_at > now());

  if not found then
    return jsonb_build_object('valid', false);
  end if;

  return jsonb_build_object(
    'valid', true,
    'tournament_id', v_ref.tournament_id,
    'label', v_ref.label
  );
end;
$$ language plpgsql security definer;

-- ---------------------------------------------------------------------------
-- 3. apply_walkover
-- ---------------------------------------------------------------------------
-- Đánh dấu đội bỏ cuộc, xử lý tất cả trận liên quan.
-- Chỉ dùng cho round-robin. Knockout: trận pending → cancel.
--
-- Params:
--   p_team_id      : đội bỏ cuộc
--   p_default_score: tỷ số mặc định [winner_score, loser_score] (vd: [11, 0])
-- ---------------------------------------------------------------------------
create or replace function public.apply_walkover(
  p_team_id       uuid,
  p_default_score jsonb default '[11, 0]'::jsonb
)
returns jsonb as $$
declare
  v_team           record;
  v_match          record;
  v_winner_score   int;
  v_loser_score    int;
  v_winner_id      uuid;
  v_games_per_match int;
  v_affected       int := 0;
begin
  -- Get team info
  select * into v_team from public.teams where id = p_team_id;
  if not found then
    raise exception 'Team % không tồn tại', p_team_id;
  end if;

  -- Mark team as withdrawn
  update public.teams set withdrawn = true where id = p_team_id;

  v_winner_score := (p_default_score ->> 0)::int;
  v_loser_score  := (p_default_score ->> 1)::int;

  -- Get games_per_match from category scoring rules
  select (c.scoring_rules ->> 'gamesPerMatch')::int
  into v_games_per_match
  from public.categories c
  where c.id = v_team.category_id;

  v_games_per_match := coalesce(v_games_per_match, 3);

  -- Process all pending/scheduled matches involving this team
  for v_match in
    select * from public.matches
    where (team1_id = p_team_id or team2_id = p_team_id)
      and status in ('pending', 'scheduled')
  loop
    -- Determine opponent (winner of walkover)
    if v_match.team1_id = p_team_id then
      v_winner_id := v_match.team2_id;
    else
      v_winner_id := v_match.team1_id;
    end if;

    -- Skip if opponent is also null (both TBD)
    if v_winner_id is null then
      update public.matches set status = 'cancelled'
      where id = v_match.id;
      continue;
    end if;

    -- Update match as walkover
    update public.matches set
      status             = 'walkover',
      walkover           = true,
      walkover_winner_id = v_winner_id,
      winner_id          = v_winner_id,
      loser_id           = p_team_id,
      completed_at       = now()
    where id = v_match.id;

    -- Insert default game scores (best-of format)
    declare
      v_games_needed int := ceil(v_games_per_match::numeric / 2);
    begin
      for i in 1..v_games_needed loop
        insert into public.game_scores (match_id, game_number, team1_score, team2_score)
        values (
          v_match.id,
          i,
          case when v_match.team1_id = v_winner_id then v_winner_score else v_loser_score end,
          case when v_match.team2_id = v_winner_id then v_winner_score else v_loser_score end
        )
        on conflict (match_id, game_number) do nothing;
      end loop;
    end;

    -- Advance winner in knockout
    update public.matches set team1_id = v_winner_id
    where feeder_match1_id = v_match.id and feeder_match1_slot = 'winner';
    update public.matches set team2_id = v_winner_id
    where feeder_match2_id = v_match.id and feeder_match2_slot = 'winner';

    v_affected := v_affected + 1;
  end loop;

  return jsonb_build_object(
    'success', true,
    'team_id', p_team_id,
    'matches_affected', v_affected
  );
end;
$$ language plpgsql security definer;

-- ---------------------------------------------------------------------------
-- 4. get_tournament_summary
-- ---------------------------------------------------------------------------
-- Thống kê nhanh 1 giải: số nội dung, số đội, số trận, tiến độ.
-- ---------------------------------------------------------------------------
create or replace function public.get_tournament_summary(p_tournament_id uuid)
returns jsonb as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'tournament_id', p_tournament_id,
    'categories',    (select count(*) from public.categories where tournament_id = p_tournament_id),
    'teams',         (select count(*) from public.teams      where tournament_id = p_tournament_id and not withdrawn),
    'total_matches', (select count(*) from public.matches    where tournament_id = p_tournament_id),
    'completed',     (select count(*) from public.matches    where tournament_id = p_tournament_id
                                                               and status in ('completed', 'walkover')),
    'in_progress',   (select count(*) from public.matches    where tournament_id = p_tournament_id
                                                               and status = 'in_progress'),
    'pending',       (select count(*) from public.matches    where tournament_id = p_tournament_id
                                                               and status in ('pending', 'scheduled'))
  ) into v_result;

  return v_result;
end;
$$ language plpgsql security definer;

-- ---------------------------------------------------------------------------
-- Grant execute permissions
-- ---------------------------------------------------------------------------
grant execute on function public.submit_match_score   to authenticated, anon;
grant execute on function public.verify_referee_token to anon;
grant execute on function public.apply_walkover       to authenticated;
grant execute on function public.get_tournament_summary to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Enable Realtime for live scoreboard
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.matches;
alter publication supabase_realtime add table public.game_scores;
