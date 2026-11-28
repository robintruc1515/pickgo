-- ============================================================================
-- Migration 001: Profiles, Clubs, Club Members
-- ============================================================================
-- Foundation tables: user profiles (extends auth.users), clubs, membership.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Utility: auto-set updated_at on UPDATE
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ---------------------------------------------------------------------------
-- ENUM types
-- ---------------------------------------------------------------------------
create type public.gender_type as enum ('male', 'female');
create type public.club_role  as enum ('owner', 'admin', 'member');

-- ---------------------------------------------------------------------------
-- profiles  (1-to-1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  name        text        not null default '',
  gender      public.gender_type,
  phone       text,
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.profiles is 'Hồ sơ người dùng, mở rộng từ auth.users';

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Auto-create profile when a new user signs up via Supabase Auth
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, name, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      ''
    ),
    coalesce(
      new.raw_user_meta_data ->> 'avatar_url',
      new.raw_user_meta_data ->> 'picture',
      ''
    )
  );
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- clubs
-- ---------------------------------------------------------------------------
create table public.clubs (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null,
  slug        text        not null unique,
  logo_url    text,
  created_by  uuid        not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint chk_clubs_slug_format
    check (slug ~ '^[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]$')
);

comment on table public.clubs is 'Câu lạc bộ Pickleball';

create trigger trg_clubs_updated_at
  before update on public.clubs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- club_members  (many-to-many: users ↔ clubs)
-- ---------------------------------------------------------------------------
create table public.club_members (
  id        uuid        primary key default gen_random_uuid(),
  club_id   uuid        not null references public.clubs(id) on delete cascade,
  user_id   uuid        not null references public.profiles(id) on delete cascade,
  role      public.club_role not null default 'member',
  joined_at timestamptz not null default now(),

  constraint uq_club_members unique (club_id, user_id)
);

comment on table public.club_members is 'Thành viên CLB (1 user thuộc nhiều CLB)';

create index idx_club_members_club on public.club_members(club_id);
create index idx_club_members_user on public.club_members(user_id);

-- Auto-add creator as 'owner' when a club is created
create or replace function public.handle_new_club()
returns trigger as $$
begin
  insert into public.club_members (club_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end;
$$ language plpgsql security definer;

create trigger on_club_created
  after insert on public.clubs
  for each row execute function public.handle_new_club();
