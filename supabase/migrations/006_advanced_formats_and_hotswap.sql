-- ============================================================================
-- Migration 006: Advanced Formats, Players Directory, Hot-Swap & Audit Logs
-- ============================================================================

-- 1. Extend tournament_format enum with Vietnamese community & pro formats
alter type public.tournament_format add value if not exists 'kings_court';
alter type public.tournament_format add value if not exists 'club_dual_meet';
alter type public.tournament_format add value if not exists 'team_round_robin';

-- 2. Extend tournaments with template_type & flexible meta config
alter table public.tournaments
  add column if not exists template_type text,
  add column if not exists meta jsonb not null default '{}'::jsonb;

-- 3. Extend matches with Director Rule Override & confirmation tracking
alter table public.matches
  add column if not exists rule_override boolean not null default false,
  add column if not exists rule_override_note text,
  add column if not exists is_confirmed boolean not null default false,
  add column if not exists confirmed_at timestamptz;

-- 4. Club Players Directory (supports Zalo paste deduplication & career stats)
create table if not exists public.players (
  id          uuid primary key default gen_random_uuid(),
  club_id     uuid not null references public.clubs(id) on delete cascade,
  profile_id  uuid references public.profiles(id) on delete set null,
  name        text not null,
  gender      public.gender_type,
  phone       text,
  dupr_rating numeric(4,2),
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.players is 'Danh bạ VĐV của CLB (hỗ trợ chống trùng Zalo & thống kê xuyên mùa)';
create index if not exists idx_players_club on public.players(club_id);
create index if not exists idx_players_phone on public.players(club_id, phone) where phone is not null;

create trigger trg_players_updated_at
  before update on public.players
  for each row execute function public.set_updated_at();

-- 5. Team Roster (links teams to club players directory, supports hot-swap)
create table if not exists public.team_roster (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references public.teams(id) on delete cascade,
  player_id   uuid references public.players(id) on delete set null,
  profile_id  uuid references public.profiles(id) on delete set null,
  player_name text not null,
  gender      public.gender_type,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

comment on table public.team_roster is 'Danh sách VĐV thực tế trong đội (hỗ trợ thay người nóng)';
create index if not exists idx_team_roster_team on public.team_roster(team_id);
create index if not exists idx_team_roster_player on public.team_roster(player_id) where player_id is not null;

-- 6. Team Battle Legs (Club vs. Club 75-point cumulative rally)
create table if not exists public.team_battle_legs (
  id                 uuid primary key default gen_random_uuid(),
  tournament_id      uuid not null references public.tournaments(id) on delete cascade,
  category_id        uuid references public.categories(id) on delete cascade,
  leg_number         int  not null,
  leg_label          text not null,
  target_cumulative  int  not null,
  team1_score        int  not null default 0,
  team2_score        int  not null default 0,
  team1_players      text not null default '',
  team2_players      text not null default '',
  status             text not null default 'pending' check (status in ('pending', 'in_progress', 'completed')),
  completed_at       timestamptz,
  created_at         timestamptz not null default now(),
  constraint uq_team_battle_leg unique (tournament_id, leg_number)
);

comment on table public.team_battle_legs is 'Các chặng Team Battle cộng dồn điểm (vd: 15 -> 30 -> 45 -> 60 -> 75)';
create index if not exists idx_team_battle_tournament on public.team_battle_legs(tournament_id);

-- 7. King's Court Rounds & History
create table if not exists public.kings_court_rounds (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  category_id   uuid references public.categories(id) on delete cascade,
  round_number  int  not null,
  court_number  int  not null,
  is_king_court boolean not null default false,
  team1_id      uuid references public.teams(id) on delete set null,
  team2_id      uuid references public.teams(id) on delete set null,
  team1_score   int  not null default 0,
  team2_score   int  not null default 0,
  winner_id     uuid references public.teams(id) on delete set null,
  streak_count  int  not null default 0,
  bonus_points  int  not null default 0,
  status        text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'cancelled')),
  created_at    timestamptz not null default now(),
  constraint uq_kc_round_court unique (tournament_id, round_number, court_number)
);

comment on table public.kings_court_rounds is 'Lịch sử từng vòng đấu Vua Sân (King''s Court)';
create index if not exists idx_kc_rounds_tournament on public.kings_court_rounds(tournament_id, round_number);

-- 8. Match Substitutions (Hot-Swap history)
create table if not exists public.match_substitutions (
  id              uuid primary key default gen_random_uuid(),
  tournament_id   uuid not null references public.tournaments(id) on delete cascade,
  match_id        uuid references public.matches(id) on delete set null,
  team_id         uuid not null references public.teams(id) on delete cascade,
  out_player_id   uuid references public.players(id) on delete set null,
  in_player_id    uuid references public.players(id) on delete set null,
  out_player_name text not null,
  in_player_name  text not null,
  scope           text not null default 'single_match' check (scope in ('single_match', 'remaining_tournament')),
  reason          text,
  substituted_by  uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);

comment on table public.match_substitutions is 'Lịch sử thay VĐV nóng tại sân (Time Out / phần còn lại của giải)';
create index if not exists idx_substitutions_tournament on public.match_substitutions(tournament_id);

-- 9. Audit Logs
create table if not exists public.audit_logs (
  id            uuid primary key default gen_random_uuid(),
  club_id       uuid references public.clubs(id) on delete cascade,
  tournament_id uuid references public.tournaments(id) on delete cascade,
  actor_id      uuid references public.profiles(id) on delete set null,
  action        text not null,
  entity_type   text not null,
  entity_id     uuid,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

comment on table public.audit_logs is 'Nhật ký thao tác BTC (Hot-swap, Vượt luật, Tài chính...)';
create index if not exists idx_audit_logs_tournament on public.audit_logs(tournament_id, created_at desc);

-- ============================================================================
-- RLS Policies for M6 Tables
-- ============================================================================

-- players
alter table public.players enable row level security;
create policy "players_select_public" on public.players for select using (true);
create policy "players_insert_admin" on public.players for insert to authenticated
  with check (public.is_club_admin(club_id));
create policy "players_update_admin" on public.players for update
  using (public.is_club_admin(club_id));
create policy "players_delete_admin" on public.players for delete
  using (public.is_club_admin(club_id));

-- team_roster
alter table public.team_roster enable row level security;
create policy "team_roster_select_public" on public.team_roster for select using (true);
create policy "team_roster_insert_admin" on public.team_roster for insert to authenticated
  with check (public.is_club_admin(public.club_id_of_tournament((select tournament_id from public.teams where id = team_id))));
create policy "team_roster_update_admin" on public.team_roster for update
  using (public.is_club_admin(public.club_id_of_tournament((select tournament_id from public.teams where id = team_id))));
create policy "team_roster_delete_admin" on public.team_roster for delete
  using (public.is_club_admin(public.club_id_of_tournament((select tournament_id from public.teams where id = team_id))));

-- team_battle_legs
alter table public.team_battle_legs enable row level security;
create policy "team_battle_select_public" on public.team_battle_legs for select using (true);
create policy "team_battle_insert_admin" on public.team_battle_legs for insert to authenticated
  with check (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "team_battle_update_admin" on public.team_battle_legs for update
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "team_battle_delete_admin" on public.team_battle_legs for delete
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));

-- kings_court_rounds
alter table public.kings_court_rounds enable row level security;
create policy "kc_rounds_select_public" on public.kings_court_rounds for select using (true);
create policy "kc_rounds_insert_admin" on public.kings_court_rounds for insert to authenticated
  with check (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "kc_rounds_update_admin" on public.kings_court_rounds for update
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "kc_rounds_delete_admin" on public.kings_court_rounds for delete
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));

-- match_substitutions
alter table public.match_substitutions enable row level security;
create policy "substitutions_select_public" on public.match_substitutions for select using (true);
create policy "substitutions_insert_admin" on public.match_substitutions for insert to authenticated
  with check (public.is_club_admin(public.club_id_of_tournament(tournament_id)));

-- audit_logs
alter table public.audit_logs enable row level security;
create policy "audit_logs_select_admin" on public.audit_logs for select to authenticated
  using (
    (club_id is not null and public.is_club_admin(club_id))
    or (tournament_id is not null and public.is_club_admin(public.club_id_of_tournament(tournament_id)))
  );
create policy "audit_logs_insert_admin" on public.audit_logs for insert to authenticated
  with check (
    (club_id is not null and public.is_club_admin(club_id))
    or (tournament_id is not null and public.is_club_admin(public.club_id_of_tournament(tournament_id)))
  );
