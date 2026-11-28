-- ============================================================================
-- Migration 002: Tournaments, Categories, Courts
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ENUM types
-- ---------------------------------------------------------------------------
create type public.tournament_status as enum (
  'draft', 'registration', 'in_progress', 'completed', 'cancelled'
);
create type public.category_type as enum (
  'mens_singles', 'womens_singles', 'mens_doubles',
  'womens_doubles', 'mixed_doubles'
);
create type public.tournament_format as enum (
  'round_robin', 'knockout', 'round_robin_knockout'
);

-- ---------------------------------------------------------------------------
-- tournaments
-- ---------------------------------------------------------------------------
create table public.tournaments (
  id          uuid        primary key default gen_random_uuid(),
  club_id     uuid        not null references public.clubs(id) on delete cascade,
  name        text        not null,
  slug        text        not null,
  status      public.tournament_status not null default 'draft',
  start_date  date        not null,
  end_date    date,
  location    text        not null default '',
  court_count int         not null default 1,
  created_by  uuid        not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint uq_tournaments_club_slug unique (club_id, slug),
  constraint chk_tournaments_court_count check (court_count > 0),
  constraint chk_tournaments_dates check (end_date is null or end_date >= start_date),
  constraint chk_tournaments_slug_format
    check (slug ~ '^[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]$')
);

comment on table public.tournaments is 'Giải đấu Pickleball – thuộc 1 CLB duy nhất';

create trigger trg_tournaments_updated_at
  before update on public.tournaments
  for each row execute function public.set_updated_at();

create index idx_tournaments_club    on public.tournaments(club_id);
create index idx_tournaments_status  on public.tournaments(status);

-- ---------------------------------------------------------------------------
-- categories  (nội dung thi đấu trong giải)
-- ---------------------------------------------------------------------------
create table public.categories (
  id                  uuid primary key default gen_random_uuid(),
  tournament_id       uuid not null references public.tournaments(id) on delete cascade,
  name                text not null,                       -- "Nam Đơn A", "Đôi Nam Nữ"
  type                public.category_type not null,
  format              public.tournament_format not null default 'round_robin',
  scoring_rules       jsonb not null default '{
    "pointsToWin": 11,
    "mustWinByTwo": true,
    "maxPoints": null,
    "gamesPerMatch": 3,
    "winPoints": 2,
    "lossPoints": 0,
    "walkoverPolicy": "default_score",
    "walkoverScore": [11, 0]
  }'::jsonb,
  group_count         int not null default 1,
  advancing_per_group int not null default 2,
  created_at          timestamptz not null default now(),

  constraint chk_categories_group_count check (group_count >= 1),
  constraint chk_categories_advancing  check (advancing_per_group >= 1)
);

comment on table public.categories is 'Nội dung thi đấu (VD: Nam Đơn, Đôi Nam Nữ)';

create index idx_categories_tournament on public.categories(tournament_id);

-- ---------------------------------------------------------------------------
-- courts  (sân thi đấu)
-- ---------------------------------------------------------------------------
create table public.courts (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  name          text not null,                             -- "Sân 1", "Sân 2"
  display_order int  not null default 0,
  created_at    timestamptz not null default now()
);

comment on table public.courts is 'Sân thi đấu trong giải';

create index idx_courts_tournament on public.courts(tournament_id);
