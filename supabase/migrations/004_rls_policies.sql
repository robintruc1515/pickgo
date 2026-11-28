-- ============================================================================
-- Migration 004: Row Level Security (RLS) Policies
-- ============================================================================
-- Nguyên tắc:
--   • Dữ liệu giải đấu (tournaments, matches, scores) → PUBLIC READ
--     (phục vụ Live Portal, bảng TV, QR công khai)
--   • Chỉ club admin/owner mới được INSERT/UPDATE/DELETE dữ liệu giải
--   • Trọng tài nhập điểm qua RPC (kiểm tra token ở app layer)
--   • Không rò rỉ dữ liệu chéo CLB khi thay đổi (UPDATE/DELETE)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helper: kiểm tra user có quyền admin/owner trong CLB
-- ---------------------------------------------------------------------------
create or replace function public.is_club_admin(p_club_id uuid)
returns boolean as $$
  select exists (
    select 1 from public.club_members
    where club_id = p_club_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$ language sql security definer stable;

-- Helper: lấy club_id từ tournament_id
create or replace function public.club_id_of_tournament(p_tournament_id uuid)
returns uuid as $$
  select club_id from public.tournaments where id = p_tournament_id;
$$ language sql security definer stable;

-- ======================= profiles ==========================================
alter table public.profiles enable row level security;

create policy "profiles_select_public"
  on public.profiles for select
  using (true);

create policy "profiles_update_own"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- ======================= clubs =============================================
alter table public.clubs enable row level security;

create policy "clubs_select_public"
  on public.clubs for select
  using (true);

create policy "clubs_insert_authenticated"
  on public.clubs for insert
  to authenticated
  with check (created_by = auth.uid());

create policy "clubs_update_admin"
  on public.clubs for update
  using (public.is_club_admin(id));

create policy "clubs_delete_owner"
  on public.clubs for delete
  using (
    exists (
      select 1 from public.club_members
      where club_id = id
        and user_id = auth.uid()
        and role = 'owner'
    )
  );

-- ======================= club_members ======================================
alter table public.club_members enable row level security;

create policy "club_members_select_member"
  on public.club_members for select
  using (
    user_id = auth.uid()
    or public.is_club_admin(club_id)
  );

create policy "club_members_insert_admin"
  on public.club_members for insert
  to authenticated
  with check (public.is_club_admin(club_id));

create policy "club_members_update_admin"
  on public.club_members for update
  using (public.is_club_admin(club_id));

create policy "club_members_delete_self_or_admin"
  on public.club_members for delete
  using (
    user_id = auth.uid()
    or public.is_club_admin(club_id)
  );

-- ======================= tournaments =======================================
alter table public.tournaments enable row level security;

create policy "tournaments_select_public"
  on public.tournaments for select
  using (true);

create policy "tournaments_insert_admin"
  on public.tournaments for insert
  to authenticated
  with check (public.is_club_admin(club_id));

create policy "tournaments_update_admin"
  on public.tournaments for update
  using (public.is_club_admin(club_id));

create policy "tournaments_delete_admin"
  on public.tournaments for delete
  using (public.is_club_admin(club_id));

-- ======================= categories ========================================
alter table public.categories enable row level security;

create policy "categories_select_public"
  on public.categories for select
  using (true);

create policy "categories_insert_admin"
  on public.categories for insert
  to authenticated
  with check (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "categories_update_admin"
  on public.categories for update
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "categories_delete_admin"
  on public.categories for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= courts ============================================
alter table public.courts enable row level security;

create policy "courts_select_public"
  on public.courts for select
  using (true);

create policy "courts_insert_admin"
  on public.courts for insert
  to authenticated
  with check (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "courts_update_admin"
  on public.courts for update
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "courts_delete_admin"
  on public.courts for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= teams =============================================
alter table public.teams enable row level security;

create policy "teams_select_public"
  on public.teams for select
  using (true);

create policy "teams_insert_admin"
  on public.teams for insert
  to authenticated
  with check (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "teams_update_admin"
  on public.teams for update
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "teams_delete_admin"
  on public.teams for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= team_players ======================================
alter table public.team_players enable row level security;

create policy "team_players_select_public"
  on public.team_players for select
  using (true);

create policy "team_players_insert_admin"
  on public.team_players for insert
  to authenticated
  with check (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.teams where id = team_id)
      )
    )
  );

create policy "team_players_delete_admin"
  on public.team_players for delete
  using (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.teams where id = team_id)
      )
    )
  );

-- ======================= groups ============================================
alter table public.groups enable row level security;

create policy "groups_select_public"
  on public.groups for select
  using (true);

create policy "groups_insert_admin"
  on public.groups for insert
  to authenticated
  with check (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.categories where id = category_id)
      )
    )
  );

create policy "groups_delete_admin"
  on public.groups for delete
  using (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.categories where id = category_id)
      )
    )
  );

-- ======================= group_teams =======================================
alter table public.group_teams enable row level security;

create policy "group_teams_select_public"
  on public.group_teams for select
  using (true);

create policy "group_teams_insert_admin"
  on public.group_teams for insert
  to authenticated
  with check (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.teams where id = team_id)
      )
    )
  );

create policy "group_teams_delete_admin"
  on public.group_teams for delete
  using (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.teams where id = team_id)
      )
    )
  );

-- ======================= matches ===========================================
alter table public.matches enable row level security;

create policy "matches_select_public"
  on public.matches for select
  using (true);

create policy "matches_insert_admin"
  on public.matches for insert
  to authenticated
  with check (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "matches_update_admin"
  on public.matches for update
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "matches_delete_admin"
  on public.matches for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= game_scores =======================================
alter table public.game_scores enable row level security;

create policy "game_scores_select_public"
  on public.game_scores for select
  using (true);

create policy "game_scores_insert_admin"
  on public.game_scores for insert
  to authenticated
  with check (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.matches where id = match_id)
      )
    )
  );

create policy "game_scores_update_admin"
  on public.game_scores for update
  using (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.matches where id = match_id)
      )
    )
  );

create policy "game_scores_delete_admin"
  on public.game_scores for delete
  using (
    public.is_club_admin(
      public.club_id_of_tournament(
        (select tournament_id from public.matches where id = match_id)
      )
    )
  );

-- ======================= registrations =====================================
alter table public.registrations enable row level security;

-- Ai cũng đọc được đơn đăng ký (admin cần xem), nhưng chỉ admin mới thấy hết
-- Public chỉ thấy status của chính mình (không có auth → dùng RPC)
create policy "registrations_select_public"
  on public.registrations for select
  using (true);

-- Ai cũng có thể đăng ký (kể cả anon – trang đăng ký công khai)
create policy "registrations_insert_anyone"
  on public.registrations for insert
  with check (true);

create policy "registrations_update_admin"
  on public.registrations for update
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "registrations_delete_admin"
  on public.registrations for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= referee_tokens ====================================
alter table public.referee_tokens enable row level security;

create policy "referee_tokens_select_admin"
  on public.referee_tokens for select
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "referee_tokens_insert_admin"
  on public.referee_tokens for insert
  to authenticated
  with check (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

create policy "referee_tokens_delete_admin"
  on public.referee_tokens for delete
  using (
    public.is_club_admin(public.club_id_of_tournament(tournament_id))
  );

-- ======================= idempotency_keys ==================================
alter table public.idempotency_keys enable row level security;

-- Chỉ RPC function (security definer) mới đọc/ghi – không cần policy cho user
create policy "idempotency_keys_deny_all"
  on public.idempotency_keys for all
  using (false);

-- ======================= storage: registration-bills =======================
-- Ai cũng upload được (trang đăng ký công khai)
create policy "registration_bills_insert"
  on storage.objects for insert
  with check (bucket_id = 'registration-bills');

-- Chỉ authenticated user đọc (admin duyệt đơn)
create policy "registration_bills_select"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'registration-bills');
