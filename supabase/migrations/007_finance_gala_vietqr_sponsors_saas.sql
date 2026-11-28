-- ============================================================================
-- Migration 007: Finance Ledger, Gala Split + VietQR, Sponsors, Voting & SaaS
-- ============================================================================

-- 1. Extend tournaments with voting_locks_at
alter table public.tournaments
  add column if not exists voting_locks_at timestamptz;

-- 2. Financial Ledger (Thu - Chi giải đấu, phân biệt Tiền mặt vs Hiện vật)
create table if not exists public.financial_ledger (
  id           uuid primary key default gen_random_uuid(),
  club_id      uuid not null references public.clubs(id) on delete cascade,
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  type         text not null check (type in ('income', 'expense')),
  category     text not null default 'other' check (
    category in ('entry_fee', 'cash_sponsorship', 'in_kind_sponsorship', 'court_fee', 'prize', 'gala', 'other')
  ),
  is_in_kind   boolean not null default false,
  amount       bigint not null check (amount >= 0),
  description  text not null,
  sponsor_name text,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

comment on table public.financial_ledger is 'Sổ thu chi giải đấu (tách biệt tài trợ tiền mặt và hiện vật)';
create index if not exists idx_financial_ledger_tournament on public.financial_ledger(tournament_id);

-- 3. Gala Cost Splits (Chia tiền Gala làm tròn lên 1.000đ + VietQR)
create table if not exists public.gala_cost_splits (
  id                   uuid primary key default gen_random_uuid(),
  club_id              uuid not null references public.clubs(id) on delete cascade,
  tournament_id        uuid not null references public.tournaments(id) on delete cascade,
  title                text not null default 'Tiệc Gala Giải đấu',
  total_bill           bigint not null check (total_bill >= 0),
  surplus_to_club_fund bigint not null default 0,
  bank_bin             text not null default '970415',
  bank_account         text not null default '',
  account_name         text not null default '',
  member_name          text not null,
  tier_percent         int  not null default 100 check (tier_percent in (0, 50, 100)),
  amount_due           bigint not null default 0 check (amount_due >= 0),
  amount_paid          bigint not null default 0 check (amount_paid >= 0),
  status               text generated always as (
    case when amount_paid >= amount_due then 'paid' else 'pending' end
  ) stored,
  created_at           timestamptz not null default now()
);

comment on table public.gala_cost_splits is 'Chia tiền Gala theo tỷ lệ 0/50/100%, làm tròn 1.000đ, phần dư vào Quỹ CLB';
create index if not exists idx_gala_splits_tournament on public.gala_cost_splits(tournament_id);

-- 4. Tournament Sponsors
create table if not exists public.tournament_sponsors (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  name          text not null,
  tier          text not null default 'gold' check (tier in ('diamond', 'gold', 'silver', 'companion')),
  logo_url      text,
  website_url   text,
  display_order int  not null default 0,
  created_at    timestamptz not null default now()
);

comment on table public.tournament_sponsors is 'Nhà tài trợ giải đấu hiển thị trên TV Mode & Live Portal';
create index if not exists idx_sponsors_tournament on public.tournament_sponsors(tournament_id);

-- 5. Champion Votes (Mini-game Bình chọn Đội Vô Địch)
create table if not exists public.champion_votes (
  id                uuid primary key default gen_random_uuid(),
  tournament_id     uuid not null references public.tournaments(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete cascade,
  voter_name        text not null,
  voter_phone       text,
  voter_fingerprint text not null,
  created_at        timestamptz not null default now(),
  constraint uq_champion_vote_fp unique (tournament_id, voter_fingerprint)
);

comment on table public.champion_votes is 'Mini-game bình chọn đội vô địch (chống trùng theo fingerprint)';
create index if not exists idx_champion_votes_tournament on public.champion_votes(tournament_id);

-- 6. SaaS Entitlements & Super Admins (M7/M8 foundation)
create table if not exists public.super_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.club_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  club_id      uuid not null references public.clubs(id) on delete cascade unique,
  plan         text not null default 'free' check (plan in ('free', 'club_pro')),
  status       text not null default 'active' check (status in ('active', 'expired')),
  expires_at   timestamptz,
  activated_by uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.tournament_passes (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade unique,
  club_id       uuid not null references public.clubs(id) on delete cascade,
  is_active     boolean not null default true,
  activated_by  uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create or replace function public.is_super_admin()
returns boolean as $$
  select exists (select 1 from public.super_admins where user_id = auth.uid());
$$ language sql security definer stable set search_path = public;

-- ============================================================================
-- Strict RLS Policies
-- ============================================================================

-- financial_ledger: STRICT ADMIN ONLY (no public read!)
alter table public.financial_ledger enable row level security;
create policy "financial_ledger_select_admin" on public.financial_ledger for select to authenticated
  using (public.is_club_admin(club_id));
create policy "financial_ledger_insert_admin" on public.financial_ledger for insert to authenticated
  with check (public.is_club_admin(club_id));
create policy "financial_ledger_update_admin" on public.financial_ledger for update to authenticated
  using (public.is_club_admin(club_id));
create policy "financial_ledger_delete_admin" on public.financial_ledger for delete to authenticated
  using (public.is_club_admin(club_id));

-- gala_cost_splits: STRICT ADMIN ONLY (no public read!)
alter table public.gala_cost_splits enable row level security;
create policy "gala_splits_select_admin" on public.gala_cost_splits for select to authenticated
  using (public.is_club_admin(club_id));
create policy "gala_splits_insert_admin" on public.gala_cost_splits for insert to authenticated
  with check (public.is_club_admin(club_id));
create policy "gala_splits_update_admin" on public.gala_cost_splits for update to authenticated
  using (public.is_club_admin(club_id));
create policy "gala_splits_delete_admin" on public.gala_cost_splits for delete to authenticated
  using (public.is_club_admin(club_id));

-- tournament_sponsors: Public read, Admin write
alter table public.tournament_sponsors enable row level security;
create policy "sponsors_select_public" on public.tournament_sponsors for select using (true);
create policy "sponsors_insert_admin" on public.tournament_sponsors for insert to authenticated
  with check (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "sponsors_update_admin" on public.tournament_sponsors for update to authenticated
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));
create policy "sponsors_delete_admin" on public.tournament_sponsors for delete to authenticated
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));

-- champion_votes: Public read, Public insert only before lock, Admin delete
alter table public.champion_votes enable row level security;
create policy "votes_select_public" on public.champion_votes for select using (true);
create policy "votes_insert_before_lock" on public.champion_votes for insert
  with check (
    exists (
      select 1 from public.tournaments t
      where t.id = tournament_id
        and t.status in ('draft', 'registration')
        and (t.voting_locks_at is null or t.voting_locks_at > now())
    )
  );
create policy "votes_delete_admin" on public.champion_votes for delete to authenticated
  using (public.is_club_admin(public.club_id_of_tournament(tournament_id)));

-- SaaS tables RLS
alter table public.super_admins enable row level security;
create policy "super_admins_select_self" on public.super_admins for select to authenticated
  using (user_id = auth.uid());

alter table public.club_subscriptions enable row level security;
create policy "club_subs_select_member_or_sa" on public.club_subscriptions for select to authenticated
  using (public.is_club_admin(club_id) or public.is_super_admin());
create policy "club_subs_write_sa" on public.club_subscriptions for all to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

alter table public.tournament_passes enable row level security;
create policy "tour_passes_select_public" on public.tournament_passes for select using (true);
create policy "tour_passes_write_sa" on public.tournament_passes for all to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());
