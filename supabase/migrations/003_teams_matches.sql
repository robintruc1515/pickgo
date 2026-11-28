-- ============================================================================
-- Migration 003: Teams, Groups, Matches, Scores, Registrations, Referee Tokens
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ENUM types
-- ---------------------------------------------------------------------------
create type public.match_status as enum (
  'pending', 'scheduled', 'in_progress', 'completed', 'walkover', 'cancelled'
);
create type public.registration_status as enum ('pending', 'approved', 'rejected');
create type public.feeder_slot as enum ('winner', 'loser');

-- ---------------------------------------------------------------------------
-- teams
-- ---------------------------------------------------------------------------
create table public.teams (
  id            uuid    primary key default gen_random_uuid(),
  category_id   uuid    not null references public.categories(id) on delete cascade,
  tournament_id uuid    not null references public.tournaments(id) on delete cascade,
  seed          int,
  name          text    not null default '',
  withdrawn     boolean not null default false,
  created_at    timestamptz not null default now(),

  constraint chk_teams_seed check (seed is null or seed > 0)
);

comment on table public.teams is 'Đội/VĐV đăng ký thi đấu trong 1 nội dung';

create index idx_teams_category   on public.teams(category_id);
create index idx_teams_tournament on public.teams(tournament_id);

-- ---------------------------------------------------------------------------
-- team_players  (junction: teams ↔ profiles)
-- ---------------------------------------------------------------------------
create table public.team_players (
  team_id   uuid not null references public.teams(id) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  primary key (team_id, player_id)
);

comment on table public.team_players is 'VĐV trong đội (1 cho đơn, 2 cho đôi)';

create index idx_team_players_player on public.team_players(player_id);

-- ---------------------------------------------------------------------------
-- groups  (bảng đấu round-robin)
-- ---------------------------------------------------------------------------
create table public.groups (
  id            uuid primary key default gen_random_uuid(),
  category_id   uuid not null references public.categories(id) on delete cascade,
  name          text not null,                             -- "Bảng A"
  display_order int  not null default 0,
  created_at    timestamptz not null default now()
);

comment on table public.groups is 'Bảng đấu vòng tròn';

create index idx_groups_category on public.groups(category_id);

-- ---------------------------------------------------------------------------
-- group_teams  (junction: groups ↔ teams)
-- ---------------------------------------------------------------------------
create table public.group_teams (
  group_id uuid not null references public.groups(id) on delete cascade,
  team_id  uuid not null references public.teams(id)  on delete cascade,
  primary key (group_id, team_id)
);

create index idx_group_teams_team on public.group_teams(team_id);

-- ---------------------------------------------------------------------------
-- matches
-- ---------------------------------------------------------------------------
create table public.matches (
  id                uuid primary key default gen_random_uuid(),
  category_id       uuid not null references public.categories(id)  on delete cascade,
  tournament_id     uuid not null references public.tournaments(id) on delete cascade,

  -- Context: round-robin group OR knockout bracket (mutually exclusive)
  group_id          uuid references public.groups(id) on delete set null,

  -- Knockout bracket position (null for round-robin)
  bracket_round     int,
  bracket_position  int,

  round             int  not null default 1,
  match_index       int  not null default 0,

  -- Teams (null = TBD, waiting for feeder match)
  team1_id          uuid references public.teams(id) on delete set null,
  team2_id          uuid references public.teams(id) on delete set null,

  winner_id         uuid references public.teams(id) on delete set null,
  loser_id          uuid references public.teams(id) on delete set null,

  status            public.match_status not null default 'pending',

  court_id          uuid references public.courts(id) on delete set null,
  scheduled_time    timestamptz,
  started_at        timestamptz,
  completed_at      timestamptz,

  -- Walkover
  walkover          boolean not null default false,
  walkover_winner_id uuid references public.teams(id) on delete set null,

  -- DAG: knockout bracket progression
  feeder_match1_id   uuid references public.matches(id) on delete set null,
  feeder_match2_id   uuid references public.matches(id) on delete set null,
  feeder_match1_slot public.feeder_slot not null default 'winner',
  feeder_match2_slot public.feeder_slot not null default 'winner',

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.matches is 'Trận đấu (round-robin hoặc knockout)';

create trigger trg_matches_updated_at
  before update on public.matches
  for each row execute function public.set_updated_at();

create index idx_matches_category    on public.matches(category_id);
create index idx_matches_tournament  on public.matches(tournament_id);
create index idx_matches_group       on public.matches(group_id);
create index idx_matches_court       on public.matches(court_id);
create index idx_matches_status      on public.matches(status);
create index idx_matches_scheduled   on public.matches(scheduled_time)
  where scheduled_time is not null;
create index idx_matches_feeder1     on public.matches(feeder_match1_id)
  where feeder_match1_id is not null;
create index idx_matches_feeder2     on public.matches(feeder_match2_id)
  where feeder_match2_id is not null;

-- ---------------------------------------------------------------------------
-- game_scores  (tỷ số từng game trong 1 trận)
-- ---------------------------------------------------------------------------
create table public.game_scores (
  id          uuid primary key default gen_random_uuid(),
  match_id    uuid not null references public.matches(id) on delete cascade,
  game_number int  not null,
  team1_score int  not null default 0,
  team2_score int  not null default 0,
  created_at  timestamptz not null default now(),

  constraint uq_game_scores unique (match_id, game_number),
  constraint chk_game_number   check (game_number > 0),
  constraint chk_team1_score   check (team1_score >= 0),
  constraint chk_team2_score   check (team2_score >= 0)
);

comment on table public.game_scores is 'Tỷ số từng game (VD: game 1: 11-5, game 2: 9-11)';

create index idx_game_scores_match on public.game_scores(match_id);

-- ---------------------------------------------------------------------------
-- registrations  (đăng ký thi đấu công khai)
-- ---------------------------------------------------------------------------
create table public.registrations (
  id              uuid primary key default gen_random_uuid(),
  tournament_id   uuid not null references public.tournaments(id) on delete cascade,
  category_id     uuid references public.categories(id) on delete set null,
  player_name     text not null,
  phone           text,
  gender          public.gender_type,
  partner_name    text,                                    -- for doubles
  partner_phone   text,
  bill_image_url  text,                                    -- payment proof
  status          public.registration_status not null default 'pending',
  notes           text,
  created_at      timestamptz not null default now()
);

comment on table public.registrations is 'Đơn đăng ký thi đấu (công khai, không cần login)';

create index idx_registrations_tournament on public.registrations(tournament_id);
create index idx_registrations_status     on public.registrations(status);

-- ---------------------------------------------------------------------------
-- referee_tokens  (truy cập trọng tài bằng PIN/QR, không cần login)
-- ---------------------------------------------------------------------------
create table public.referee_tokens (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  token         text not null unique default encode(gen_random_bytes(24), 'hex'),
  pin           text not null default lpad(floor(random() * 1000000)::text, 6, '0'),
  label         text not null default 'Trọng tài',
  is_active     boolean     not null default true,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);

comment on table public.referee_tokens is 'Token truy cập cho trọng tài (PIN + QR)';

create index idx_referee_tokens_tournament on public.referee_tokens(tournament_id);
create index idx_referee_tokens_token      on public.referee_tokens(token);

-- ---------------------------------------------------------------------------
-- idempotency_keys  (đảm bảo không ghi đè tỷ số từ offline queue)
-- ---------------------------------------------------------------------------
create table public.idempotency_keys (
  key         text        primary key,
  match_id    uuid        not null references public.matches(id) on delete cascade,
  created_at  timestamptz not null default now()
);

comment on table public.idempotency_keys is 'Chống duplicate khi trọng tài đồng bộ điểm offline';

-- ---------------------------------------------------------------------------
-- Storage bucket for registration bill images
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('registration-bills', 'registration-bills', false)
on conflict (id) do nothing;
