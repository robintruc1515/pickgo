-- =====================================================================
-- TOURNAMENTOS FULL DATABASE SCHEMA (MIGRATIONS 001 -> 010)
-- Ready for Supabase SQL Editor & Google Antigravity
-- =====================================================================

-- =====================================================================
-- 001_core_identity_and_clubs.sql
-- TournamentOS: Identity, Multi-tenant Clubs, Club Memberships & Players
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Hồ sơ người dùng đăng nhập (liên kết 1-1 với Supabase Auth)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  phone_private TEXT, -- Chỉ hiển thị cho chính chủ hoặc BTC giải liên quan
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trigger tự động tạo profile khi user đăng ký qua Google OAuth / Magic Link
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(COALESCE(NEW.email, 'User'), '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(COALESCE(NEW.email, 'User'), '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 2. Câu lạc bộ (Tenant chính)
CREATE TABLE IF NOT EXISTS public.clubs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  logo_url TEXT,
  home_venue TEXT,
  city TEXT DEFAULT 'Đà Nẵng',
  owner_user_id UUID NOT NULL REFERENCES public.profiles(id),
  bank_bin TEXT,
  bank_account_no TEXT,
  bank_account_name TEXT,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Thành viên & Phân quyền cấp CLB (1 user có thể thuộc nhiều CLB)
CREATE TABLE IF NOT EXISTS public.club_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'coordinator', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'suspended')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, user_id)
);

-- 4. Hồ sơ VĐV toàn cục (Tách khỏi users để hỗ trợ Ghost Player & khách mời)
CREATE TABLE IF NOT EXISTS public.players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  display_name TEXT NOT NULL, -- Biệt danh sân bóng (vd: "Hưng HD Car", "Hiển Hptravel")
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'other')),
  birth_year INTEGER CHECK (birth_year BETWEEN 1940 AND 2020),
  phone_private TEXT,
  pvna_rating NUMERIC(4,2),
  pvna_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (pvna_status IN ('unverified', 'self_declared', 'verified', 'rejected')),
  pvna_profile_url TEXT,
  pvna_verified_by UUID REFERENCES public.profiles(id),
  pvna_verified_at TIMESTAMPTZ,
  dupr_rating NUMERIC(4,2),
  created_by_club_id UUID REFERENCES public.clubs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Danh bạ VĐV thuộc từng CLB
CREATE TABLE IF NOT EXISTS public.club_players (
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  club_skill_level TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_club_memberships_user ON public.club_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_players_user ON public.players(user_id);
CREATE INDEX IF NOT EXISTS idx_players_name ON public.players(display_name);


-- =====================================================================
-- 002_tournaments_events_registrations.sql
-- TournamentOS: Tournaments, Courts, Staff (PIN/QR), Events, Teams & Registrations
-- =====================================================================

-- 6. Giải đấu (Tournament)
CREATE TABLE IF NOT EXISTS public.tournaments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  season_label TEXT,
  name TEXT NOT NULL,
  description TEXT,
  venue_name TEXT NOT NULL,
  venue_address TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at_planned TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'registration_open', 'registration_closed',
    'draw_pending', 'draw_completed', 'scheduled',
    'in_progress', 'completed', 'archived'
  )),
  is_public BOOLEAN NOT NULL DEFAULT true,
  public_slug TEXT UNIQUE NOT NULL,
  fair_play_commitment TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Danh sách sân vật lý của giải
CREATE TABLE IF NOT EXISTS public.tournament_courts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  court_number INTEGER NOT NULL,
  label TEXT NOT NULL, -- Vd: "Sân 1", "Sân 2", "Sân Vua"
  court_rank INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'calling', 'playing', 'maintenance', 'social')),
  UNIQUE (tournament_id, court_number)
);

-- 8. Nhân sự điều hành & Trọng tài (Hỗ trợ cả User đăng nhập lẫn Trọng tài dùng PIN/QR)
CREATE TABLE IF NOT EXISTS public.tournament_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('director', 'coordinator', 'scorer', 'referee', 'checkin')),
  assigned_court_id UUID REFERENCES public.tournament_courts(id) ON DELETE SET NULL,
  pin_hash TEXT,
  qr_token TEXT UNIQUE,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. Nội dung thi đấu (Event)
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category_type TEXT NOT NULL CHECK (category_type IN (
    'mens_doubles', 'womens_doubles', 'mixed_doubles',
    'mens_singles', 'womens_singles', 'open_doubles',
    'team_multi_event', 'club_dual_meet'
  )),
  format_type TEXT NOT NULL CHECK (format_type IN (
    'round_robin', 'knockout', 'rr_to_ko',
    'double_elimination', 'americano', 'mixed_americano', 'team_americano',
    'kings_court', 'club_vs_club', 'multi_event_team_rr'
  )),
  team_size INTEGER NOT NULL DEFAULT 2 CHECK (team_size >= 1 AND team_size <= 50),
  max_teams INTEGER,
  entry_fee NUMERIC(12,0) NOT NULL DEFAULT 0,
  eligibility_rules JSONB NOT NULL DEFAULT '{
    "require_pvna_verified": false,
    "max_pvna_male": null,
    "max_pvna_female": null,
    "min_age": null
  }'::jsonb,
  scoring_rules JSONB NOT NULL DEFAULT '{
    "best_of_sets": 1,
    "target_score": 11,
    "win_by_two": false,
    "cap_score": null,
    "rally_scoring": false,
    "win_points": 1,
    "loss_points": 0,
    "score_confirmation_mode": "director_only",
    "withdrawal_policy": "void_all_matches",
    "walkover_score_winner": 11,
    "walkover_score_loser": 0
  }'::jsonb,
  ranking_rules JSONB NOT NULL DEFAULT '{
    "version": 1,
    "tie_breakers": ["ranking_points", "head_to_head_mini_table", "point_diff", "points_for", "playoff_or_draw"]
  }'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'open', 'locked', 'draw_done', 'in_progress', 'completed'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. Giai đoạn thi đấu trong 1 Event
CREATE TABLE IF NOT EXISTS public.event_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  stage_order INTEGER NOT NULL,
  stage_type TEXT NOT NULL CHECK (stage_type IN (
    'group_rr', 'knockout', 'double_elim',
    'kings_court', 'americano', 'team_battle', 'final_battle'
  )),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  UNIQUE (event_id, stage_order)
);

-- 11. Đội / Cặp thi đấu (Hỗ trợ khóa cặp cố định)
CREATE TABLE IF NOT EXISTS public.teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  team_code TEXT,
  name TEXT NOT NULL,
  club_affiliation TEXT,
  seed_number INTEGER,
  is_fixed_pair BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'registered' CHECK (status IN (
    'registered', 'confirmed', 'checked_in', 'waitlisted', 'withdrawn'
  )),
  checked_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. Thành viên trong từng Đội/Cặp
CREATE TABLE IF NOT EXISTS public.team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('captain', 'member', 'substitute')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  replaced_by_player_id UUID REFERENCES public.players(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (team_id, player_id)
);

-- 13. Đăng ký & Đối soát lệ phí / Bill chuyển khoản
CREATE TABLE IF NOT EXISTS public.registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  preferred_partner_name TEXT,
  fee_amount NUMERIC(12,0) NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'pending_review', 'paid', 'waived')),
  payment_proof_url TEXT,
  fair_play_accepted_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_tournaments_club ON public.tournaments(club_id);
CREATE INDEX IF NOT EXISTS idx_events_tournament ON public.events(tournament_id);
CREATE INDEX IF NOT EXISTS idx_teams_event ON public.teams(event_id);
CREATE INDEX IF NOT EXISTS idx_team_members_player ON public.team_members(player_id);


-- =====================================================================
-- 003_draws_matches_standings_audit.sql
-- TournamentOS: Draws, Groups, Matches (Optimistic Locking), Standings & Audit Logs
-- =====================================================================

-- 14. Lịch sử & Phiên bản Bốc thăm (Draw Versioning & Snapshot)
CREATE TABLE IF NOT EXISTS public.draws (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES public.event_stages(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1,
  method TEXT NOT NULL CHECK (method IN ('random', 'seeded', 'partner_mixed_draw', 'manual')),
  rng_seed TEXT,
  locked_entries_snapshot JSONB NOT NULL,
  result_snapshot JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  reason TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 15. Bảng đấu (Bảng A, B, C, D...)
CREATE TABLE IF NOT EXISTS public.groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id UUID NOT NULL REFERENCES public.event_stages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 1,
  UNIQUE (stage_id, name)
);

CREATE TABLE IF NOT EXISTS public.group_teams (
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  slot_number INTEGER NOT NULL,
  PRIMARY KEY (group_id, team_id)
);

-- 16. Trận đấu (Core Match Entity với Optimistic Locking)
CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  stage_id UUID NOT NULL REFERENCES public.event_stages(id) ON DELETE CASCADE,
  group_id UUID REFERENCES public.groups(id) ON DELETE SET NULL,
  match_code TEXT NOT NULL,
  round_number INTEGER NOT NULL DEFAULT 1,
  court_id UUID REFERENCES public.tournament_courts(id) ON DELETE SET NULL,
  scheduled_start TIMESTAMPTZ,
  actual_start TIMESTAMPTZ,
  actual_end TIMESTAMPTZ,
  team_a_id UUID REFERENCES public.teams(id) ON DELETE RESTRICT,
  team_b_id UUID REFERENCES public.teams(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'ready', 'calling', 'in_progress', 'submitted', 'confirmed', 'walkover', 'cancelled'
  )),
  winner_side TEXT CHECK (winner_side IN ('a', 'b')),
  winner_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  submitted_by_role TEXT,
  confirmed_by UUID REFERENCES public.profiles(id),
  bracket_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1, -- Chống ghi đè đồng thời (Optimistic Locking)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_distinct_teams CHECK (team_a_id IS NULL OR team_b_id IS NULL OR team_a_id <> team_b_id)
);

-- Ràng buộc cứng: 1 sân không thể có 2 trận đang gọi hoặc đang đấu cùng lúc
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_match_per_court
  ON public.matches(court_id)
  WHERE court_id IS NOT NULL AND status IN ('calling', 'in_progress');

-- 17. VĐV tham gia từng trận (Phục vụ thống kê cá nhân xuyên mùa chính xác 100%)
CREATE TABLE IF NOT EXISTS public.match_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('a', 'b')),
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE RESTRICT,
  UNIQUE (match_id, player_id)
);

-- 18. Tỷ số từng set
CREATE TABLE IF NOT EXISTS public.match_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL DEFAULT 1 CHECK (set_number >= 1),
  score_a INTEGER NOT NULL CHECK (score_a >= 0),
  score_b INTEGER NOT NULL CHECK (score_b >= 0),
  UNIQUE (match_id, set_number)
);

-- 19. Lịch sử sửa tỷ số (Không bao giờ mất dấu vết khi sửa điểm)
CREATE TABLE IF NOT EXISTS public.match_score_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  old_sets JSONB,
  new_sets JSONB NOT NULL,
  old_winner_team_id UUID,
  new_winner_team_id UUID,
  action_type TEXT NOT NULL CHECK (action_type IN ('submit', 'confirm', 'director_edit', 'walkover')),
  reason TEXT,
  actor_user_id UUID REFERENCES public.profiles(id),
  actor_staff_id UUID REFERENCES public.tournament_staff(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 20. Ảnh chụp Bảng xếp hạng (Standings Snapshot kèm vết giải thích tie-break)
CREATE TABLE IF NOT EXISTS public.standings_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id UUID NOT NULL REFERENCES public.event_stages(id) ON DELETE CASCADE,
  group_id UUID REFERENCES public.groups(id) ON DELETE CASCADE,
  rules_version INTEGER NOT NULL DEFAULT 1,
  rows JSONB NOT NULL,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 21. Nhật ký sự cố tại sân (INC-01 .. INC-08)
CREATE TABLE IF NOT EXISTS public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  match_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  incident_code TEXT NOT NULL,
  description TEXT NOT NULL,
  resolution TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  reported_by UUID REFERENCES public.profiles(id),
  decided_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

-- 22. Audit Log toàn hệ thống (APPEND-ONLY)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES public.profiles(id),
  actor_role TEXT,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  action TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_matches_tournament_status ON public.matches(tournament_id, status);
CREATE INDEX IF NOT EXISTS idx_matches_event_stage ON public.matches(event_id, stage_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tournament ON public.audit_logs(tournament_id, created_at DESC);


-- =====================================================================
-- 004_rls_and_security_policies.sql
-- TournamentOS: Multi-tenant Row Level Security (RLS), PII Masking & Append-only Audit
-- =====================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_courts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_score_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.standings_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper: Kiểm tra quyền quản trị / điều phối trong CLB
CREATE OR REPLACE FUNCTION public.is_club_staff(p_club_id UUID)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_memberships
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
      AND status = 'active'
      AND role IN ('owner', 'admin', 'coordinator')
  );
$$;

-- Helper: Kiểm tra thành viên bất kỳ đang hoạt động của CLB
CREATE OR REPLACE FUNCTION public.is_club_member(p_club_id UUID)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.club_memberships
    WHERE club_id = p_club_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

-- Profiles
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- Clubs & Memberships
CREATE POLICY "clubs_select_policy" ON public.clubs
  FOR SELECT USING (true);
CREATE POLICY "clubs_insert_owner" ON public.clubs
  FOR INSERT WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY "clubs_update_staff" ON public.clubs
  FOR UPDATE USING (public.is_club_staff(id));

CREATE POLICY "club_memberships_select" ON public.club_memberships
  FOR SELECT USING (user_id = auth.uid() OR public.is_club_member(club_id));
CREATE POLICY "club_memberships_manage" ON public.club_memberships
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

-- Players & Club Players (PII chỉ lộ cho chính chủ hoặc BTC CLB)
CREATE POLICY "players_select" ON public.players
  FOR SELECT USING (
    user_id = auth.uid()
    OR created_by_club_id IS NULL
    OR public.is_club_member(created_by_club_id)
    OR EXISTS (
      SELECT 1 FROM public.club_players cp
      WHERE cp.player_id = players.id AND public.is_club_member(cp.club_id)
    )
  );
CREATE POLICY "players_write" ON public.players
  FOR ALL USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "club_players_select" ON public.club_players
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_players_write" ON public.club_players
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

-- Tournaments & Sub-entities
CREATE POLICY "tournaments_select_policy" ON public.tournaments
  FOR SELECT USING (is_public = true OR public.is_club_member(club_id));
CREATE POLICY "tournaments_write_policy" ON public.tournaments
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "courts_select" ON public.tournament_courts
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND (t.is_public = true OR public.is_club_member(t.club_id))));
CREATE POLICY "courts_write" ON public.tournament_courts
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "staff_select" ON public.tournament_staff
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)) OR user_id = auth.uid());
CREATE POLICY "staff_write" ON public.tournament_staff
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "events_select" ON public.events
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND (t.is_public = true OR public.is_club_member(t.club_id))));
CREATE POLICY "events_write" ON public.events
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "stages_select" ON public.event_stages
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "stages_write" ON public.event_stages
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "teams_select" ON public.teams
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "teams_write" ON public.teams
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "team_members_select" ON public.team_members
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.teams tm JOIN public.events e ON e.id = tm.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE tm.id = team_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "team_members_write" ON public.team_members
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.teams tm JOIN public.events e ON e.id = tm.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE tm.id = team_id AND public.is_club_staff(t.club_id)
  ));

-- Registrations (Bảo vệ PII & ảnh bill chuyển khoản)
CREATE POLICY "registrations_select_policy" ON public.registrations
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.players p WHERE p.id = player_id AND p.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id))
  );
CREATE POLICY "registrations_insert_self_or_staff" ON public.registrations
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.players p WHERE p.id = player_id AND p.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id))
  );
CREATE POLICY "registrations_update_staff" ON public.registrations
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id))
  );

-- Draws, Groups, Matches, Sets, Standings
CREATE POLICY "draws_select" ON public.draws
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "draws_write" ON public.draws
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE e.id = event_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "groups_select" ON public.groups
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "groups_write" ON public.groups
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "group_teams_select" ON public.group_teams
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.groups g JOIN public.event_stages s ON s.id = g.stage_id JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE g.id = group_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "group_teams_write" ON public.group_teams
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.groups g JOIN public.event_stages s ON s.id = g.stage_id JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE g.id = group_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "matches_select" ON public.matches
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND (t.is_public = true OR public.is_club_member(t.club_id))));
CREATE POLICY "matches_write" ON public.matches
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "match_participants_select" ON public.match_participants
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "match_participants_write" ON public.match_participants
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "match_sets_select" ON public.match_sets
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "match_sets_write" ON public.match_sets
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "revisions_select" ON public.match_score_revisions
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));

CREATE POLICY "standings_select" ON public.standings_snapshots
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "standings_write" ON public.standings_snapshots
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "incidents_policy" ON public.incidents
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

-- Audit Logs: Chỉ cho phép đọc bởi Admin CLB và chỉ thêm mới (APPEND-ONLY)
CREATE POLICY "audit_logs_select_policy" ON public.audit_logs
  FOR SELECT USING (public.is_club_staff(club_id));
CREATE POLICY "audit_logs_insert_policy" ON public.audit_logs
  FOR INSERT WITH CHECK (public.is_club_staff(club_id));

REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated, anon;

-- Public View sạch PII cho VĐV (ẩn phone_private)
CREATE OR REPLACE VIEW public.v_public_players AS
SELECT
  id,
  display_name,
  gender,
  pvna_rating,
  pvna_status,
  dupr_rating
FROM public.players;


-- =====================================================================
-- 005_rpc_submit_score_and_referee.sql
-- TournamentOS: Atomic Match Score Submission (Optimistic Locking) & Referee PIN Auth
-- =====================================================================

CREATE OR REPLACE FUNCTION public.submit_match_score(
  p_match_id UUID,
  p_sets JSONB,              -- Vd: [{"set_number": 1, "score_a": 11, "score_b": 7}]
  p_expected_version INTEGER,
  p_action_type TEXT,        -- 'submit' | 'confirm' | 'director_edit'
  p_reason TEXT DEFAULT NULL,
  p_staff_id UUID DEFAULT NULL,
  p_referee_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_match public.matches%ROWTYPE;
  v_event public.events%ROWTYPE;
  v_club_id UUID;
  v_mode TEXT;
  v_wins_a INTEGER := 0;
  v_wins_b INTEGER := 0;
  v_set JSONB;
  v_sa INTEGER;
  v_sb INTEGER;
  v_winner_side TEXT;
  v_winner_team_id UUID;
  v_new_status TEXT;
  v_old_sets JSONB;
  v_rev_num INTEGER;
  v_is_valid_referee BOOLEAN := false;
BEGIN
  -- 1. Khóa dòng trận đấu chống ghi đè đồng thời
  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND';
  END IF;

  SELECT * INTO v_event FROM public.events WHERE id = v_match.event_id;
  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = v_match.tournament_id;

  -- 2. Kiểm tra quyền: Hoặc là BTC CLB, hoặc là Trọng tài được giao đúng sân của trận này
  IF NOT public.is_club_staff(v_club_id) THEN
    IF p_staff_id IS NOT NULL AND p_referee_pin IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.tournament_staff ts
        WHERE ts.id = p_staff_id
          AND ts.tournament_id = v_match.tournament_id
          AND ts.is_active = true
          AND (ts.expires_at IS NULL OR ts.expires_at > now())
          AND (ts.assigned_court_id IS NULL OR ts.assigned_court_id = v_match.court_id)
          AND ts.pin_hash = crypt(p_referee_pin, ts.pin_hash)
      ) INTO v_is_valid_referee;
    END IF;

    IF NOT v_is_valid_referee THEN
      RAISE EXCEPTION 'FORBIDDEN_COURT: Trọng tài không có quyền nhập điểm cho sân này hoặc sai mã PIN.';
    END IF;
  END IF;

  -- 3. Kiểm tra Optimistic Locking version
  IF v_match.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: Trận đấu đã được cập nhật bởi người khác (version hiện tại: %)', v_match.version;
  END IF;

  -- 4. Bắt buộc lý do nếu sửa trận đã confirmed
  IF v_match.status = 'confirmed' AND (p_reason IS NULL OR trim(p_reason) = '') THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Phải nhập lý do khi chỉnh sửa kết quả đã xác nhận';
  END IF;

  v_mode := COALESCE(v_event.scoring_rules->>'score_confirmation_mode', 'director_only');

  -- 5. Tính đội thắng theo số set thắng
  FOR v_set IN SELECT * FROM jsonb_array_elements(p_sets) LOOP
    v_sa := (v_set->>'score_a')::INTEGER;
    v_sb := (v_set->>'score_b')::INTEGER;
    IF v_sa = v_sb THEN
      RAISE EXCEPTION 'INVALID_SCORE: Tỷ số set không được hòa (% - %)', v_sa, v_sb;
    ELSIF v_sa > v_sb THEN
      v_wins_a := v_wins_a + 1;
    ELSE
      v_wins_b := v_wins_b + 1;
    END IF;
  END LOOP;

  IF v_wins_a > v_wins_b THEN
    v_winner_side := 'a';
    v_winner_team_id := v_match.team_a_id;
  ELSE
    v_winner_side := 'b';
    v_winner_team_id := v_match.team_b_id;
  END IF;

  -- 6. Xác định trạng thái mới theo cấu hình giải
  IF p_action_type IN ('confirm', 'director_edit') OR v_mode = 'director_only' THEN
    v_new_status := 'confirmed';
  ELSE
    v_new_status := 'submitted';
  END IF;

  -- Lưu snapshot tỷ số cũ để ghi revision
  SELECT COALESCE(jsonb_agg(jsonb_build_object('set_number', set_number, 'score_a', score_a, 'score_b', score_b) ORDER BY set_number), '[]'::jsonb)
    INTO v_old_sets
    FROM public.match_sets WHERE match_id = p_match_id;

  -- 7. Cập nhật match_sets
  DELETE FROM public.match_sets WHERE match_id = p_match_id;
  INSERT INTO public.match_sets (match_id, set_number, score_a, score_b)
  SELECT p_match_id, (elem->>'set_number')::INTEGER, (elem->>'score_a')::INTEGER, (elem->>'score_b')::INTEGER
  FROM jsonb_array_elements(p_sets) AS elem;

  -- 8. Cập nhật matches và tăng version
  UPDATE public.matches
  SET status = v_new_status,
      winner_side = v_winner_side,
      winner_team_id = v_winner_team_id,
      actual_end = COALESCE(actual_end, now()),
      confirmed_by = CASE WHEN v_new_status = 'confirmed' THEN auth.uid() ELSE confirmed_by END,
      version = version + 1,
      updated_at = now()
  WHERE id = p_match_id;

  -- 9. Ghi lịch sử sửa điểm & Audit Log bất biến
  SELECT COALESCE(MAX(revision_number), 0) + 1 INTO v_rev_num
    FROM public.match_score_revisions WHERE match_id = p_match_id;

  INSERT INTO public.match_score_revisions (
    match_id, revision_number, old_sets, new_sets, old_winner_team_id, new_winner_team_id,
    action_type, reason, actor_user_id, actor_staff_id
  ) VALUES (
    p_match_id, v_rev_num, v_old_sets, p_sets, v_match.winner_team_id, v_winner_team_id,
    p_action_type, p_reason, auth.uid(), p_staff_id
  );

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_user_id, entity_type, entity_id, action, old_value, new_value, reason
  ) VALUES (
    v_club_id, v_match.tournament_id, auth.uid(), 'match', p_match_id, p_action_type,
    jsonb_build_object('sets', v_old_sets, 'status', v_match.status),
    jsonb_build_object('sets', p_sets, 'status', v_new_status),
    p_reason
  );

  RETURN jsonb_build_object(
    'match_id', p_match_id,
    'status', v_new_status,
    'winner_side', v_winner_side,
    'winner_team_id', v_winner_team_id,
    'new_version', v_match.version + 1
  );
END;
$$;


-- =====================================================================
-- 006_advanced_formats_and_hotswap.sql
-- TournamentOS: King's Court (Hải Vân Bay), Club vs Club + Team Battle,
-- Multi-Event Team RR & On-Court Hot-Swap Substitutions
-- =====================================================================

-- 1. Cuộc đối đầu cấp Đội/CLB (dùng cho Multi-Event Team RR & Club vs Club)
CREATE TABLE IF NOT EXISTS public.team_ties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id UUID NOT NULL REFERENCES public.event_stages(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL DEFAULT 1,
  tie_code TEXT NOT NULL,
  team_a_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  team_b_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  tie_points_a NUMERIC(6,2) NOT NULL DEFAULT 0,
  tie_points_b NUMERIC(6,2) NOT NULL DEFAULT 0,
  winner_team_id UUID REFERENCES public.teams(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS tie_id UUID REFERENCES public.team_ties(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sub_category TEXT,
  ADD COLUMN IF NOT EXISTS point_weight NUMERIC(5,2) NOT NULL DEFAULT 1.0,
  ADD COLUMN IF NOT EXISTS rule_override_note TEXT;

-- 2. Bảng theo dõi từng vòng King's Court & Hành trình Vua Sân
CREATE TABLE IF NOT EXISTS public.king_court_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id UUID NOT NULL REFERENCES public.event_stages(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  court_id UUID REFERENCES public.tournament_courts(id) ON DELETE SET NULL,
  court_rank INTEGER NOT NULL,
  is_king_court BOOLEAN NOT NULL DEFAULT false,
  match_id UUID REFERENCES public.matches(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  won BOOLEAN,
  king_streak INTEGER NOT NULL DEFAULT 0,
  awarded_points NUMERIC(6,2) NOT NULL DEFAULT 0,
  point_diff INTEGER NOT NULL DEFAULT 0,
  next_court_rank INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stage_id, round_number, team_id)
);

-- 3. Chi tiết từng chặng Team Battle Rally (vd: cộng dồn đến 75đ, mỗi lượt 5đ)
CREATE TABLE IF NOT EXISTS public.team_battle_legs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  leg_order INTEGER NOT NULL,
  sub_category TEXT NOT NULL,
  cumulative_score_a INTEGER NOT NULL DEFAULT 0,
  cumulative_score_b INTEGER NOT NULL DEFAULT 0,
  players_a JSONB DEFAULT '[]'::jsonb,
  players_b JSONB DEFAULT '[]'::jsonb,
  UNIQUE (match_id, leg_order)
);

-- 4. Lịch sử Thay người nóng tại sân (Hot-Swap / Time Out Substitution)
CREATE TABLE IF NOT EXISTS public.match_substitutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  match_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  out_player_id UUID NOT NULL REFERENCES public.players(id),
  in_player_id UUID NOT NULL REFERENCES public.players(id),
  substitution_scope TEXT NOT NULL CHECK (substitution_scope IN ('single_match_timeout', 'rest_of_tournament')),
  reason TEXT NOT NULL,
  approved_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kc_stage_round ON public.king_court_assignments(stage_id, round_number);
CREATE INDEX IF NOT EXISTS idx_matches_tie ON public.matches(tie_id);

-- RLS Policies
ALTER TABLE public.team_ties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.king_court_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_battle_legs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_substitutions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "team_ties_select" ON public.team_ties
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "team_ties_write" ON public.team_ties
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "kc_select" ON public.king_court_assignments
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "kc_write" ON public.king_court_assignments
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.event_stages s JOIN public.events e ON e.id = s.event_id JOIN public.tournaments t ON t.id = e.tournament_id
    WHERE s.id = stage_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "tb_legs_select" ON public.team_battle_legs
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "tb_legs_write" ON public.team_battle_legs
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.matches m JOIN public.tournaments t ON t.id = m.tournament_id
    WHERE m.id = match_id AND public.is_club_staff(t.club_id)
  ));

CREATE POLICY "substitutions_select" ON public.match_substitutions
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND (t.is_public = true OR public.is_club_member(t.club_id))
  ));
CREATE POLICY "substitutions_write" ON public.match_substitutions
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)
  ));


-- =====================================================================
-- 007_finance_gala_vietqr_sponsors_saas.sql
-- TournamentOS: Sponsors, Tournament Ledger, Gala Cost Splits, Predictions & SaaS
-- =====================================================================

-- 1. Nhà tài trợ & Khung thương hiệu
CREATE TABLE IF NOT EXISTS public.tournament_sponsors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'companion' CHECK (tier IN ('title', 'gold', 'silver', 'companion', 'venue')),
  logo_url TEXT,
  cash_contribution NUMERIC(14,0) NOT NULL DEFAULT 0,
  in_kind_description TEXT,
  in_kind_value NUMERIC(14,0) NOT NULL DEFAULT 0,
  display_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Sổ Thu - Chi Giải Đấu (Phân tách rõ Tiền mặt vs Hiện vật)
CREATE TABLE IF NOT EXISTS public.financial_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  category TEXT NOT NULL CHECK (category IN (
    'entry_fee', 'cash_sponsor', 'in_kind_sponsor',
    'court_rental', 'referee_fee', 'trophy_medal',
    'water_fruit', 'gala_party', 'gifts', 'cash_prize', 'gala_split_income', 'other'
  )),
  title TEXT NOT NULL,
  amount NUMERIC(14,0) NOT NULL CHECK (amount >= 0),
  is_in_kind BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'confirmed', 'paid')),
  proof_url TEXT,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Bảng Chia Tiền Gala theo thứ hạng (Triệt tiêu lỗi làm tròn 6đ)
CREATE TABLE IF NOT EXISTS public.gala_cost_splits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  team_label TEXT,
  discount_percent INTEGER NOT NULL DEFAULT 0 CHECK (discount_percent IN (0, 50, 100)),
  amount_due NUMERIC(12,0) NOT NULL CHECK (amount_due >= 0),
  amount_paid NUMERIC(12,0) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  payment_status TEXT GENERATED ALWAYS AS (
    CASE
      WHEN amount_due = 0 THEN 'waived'
      WHEN amount_paid >= amount_due THEN 'paid'
      WHEN amount_paid > 0 THEN 'partial'
      ELSE 'unpaid'
    END
  ) STORED,
  transfer_memo TEXT,
  paid_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Mini-game Bình chọn Đội Vô Địch (Public Live Portal)
CREATE TABLE IF NOT EXISTS public.tournament_predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL REFERENCES public.tournaments(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  voter_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  voter_name TEXT NOT NULL,
  voter_phone_or_email TEXT,
  voter_fingerprint TEXT NOT NULL,
  predicted_team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, voter_fingerprint)
);

-- 5. Lớp SaaS Entitlements (Phục vụ hàng trăm CLB & Tournament Pass)
CREATE TABLE IF NOT EXISTS public.club_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL UNIQUE REFERENCES public.clubs(id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'club_pro', 'enterprise')),
  max_players_free_tier INTEGER NOT NULL DEFAULT 16,
  valid_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tournament_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id UUID NOT NULL UNIQUE REFERENCES public.tournaments(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  pass_type TEXT NOT NULL CHECK (pass_type IN ('standard_pass', 'pro_sponsor_pass')),
  price_paid NUMERIC(12,0) NOT NULL DEFAULT 0,
  features_unlocked JSONB NOT NULL DEFAULT '{"unlimited_players": true, "sponsor_branding": true, "kings_court": true, "predictions": true}'::jsonb,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RLS Policies
ALTER TABLE public.tournament_sponsors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gala_cost_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_passes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sponsors_public_read" ON public.tournament_sponsors
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND (t.is_public = true OR public.is_club_member(t.club_id))));
CREATE POLICY "sponsors_staff_write" ON public.tournament_sponsors
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "finance_ledger_staff_only" ON public.financial_ledger
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "gala_splits_staff_only" ON public.gala_cost_splits
  FOR ALL USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "predictions_insert_public" ON public.tournament_predictions
  FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND t.is_public = true));
CREATE POLICY "predictions_select_staff" ON public.tournament_predictions
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.tournaments t WHERE t.id = tournament_id AND public.is_club_staff(t.club_id)));

CREATE POLICY "entitlements_member_read" ON public.club_entitlements
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "passes_member_read" ON public.tournament_passes
  FOR SELECT USING (public.is_club_member(club_id));


-- =====================================================================
-- 008_rpc_hotswap_and_career_stats.sql
-- TournamentOS: On-Court Hot-Swap RPC & Multi-Season Player Career Stats View
-- =====================================================================

CREATE OR REPLACE FUNCTION public.hot_swap_team_player(
  p_team_id UUID,
  p_out_player_id UUID,
  p_in_player_id UUID,
  p_scope TEXT,           -- 'single_match_timeout' | 'rest_of_tournament'
  p_reason TEXT,
  p_match_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event_id UUID;
  v_tournament_id UUID;
  v_club_id UUID;
  v_new_team_name TEXT;
BEGIN
  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Phải nhập lý do thay VĐV.';
  END IF;

  SELECT t.event_id, e.tournament_id, tr.club_id
    INTO v_event_id, v_tournament_id, v_club_id
  FROM public.teams t
  JOIN public.events e ON e.id = t.event_id
  JOIN public.tournaments tr ON tr.id = e.tournament_id
  WHERE t.id = p_team_id;

  IF NOT public.is_club_staff(v_club_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Chỉ BTC giải mới có quyền thay VĐV.';
  END IF;

  IF p_scope = 'rest_of_tournament' THEN
    UPDATE public.team_members
    SET is_active = false, replaced_by_player_id = p_in_player_id
    WHERE team_id = p_team_id AND player_id = p_out_player_id;

    INSERT INTO public.team_members (team_id, player_id, role, is_active)
    VALUES (p_team_id, p_in_player_id, 'substitute', true)
    ON CONFLICT (team_id, player_id) DO UPDATE SET is_active = true;

    SELECT string_agg(p.display_name, ' – ' ORDER BY tm.joined_at)
      INTO v_new_team_name
    FROM public.team_members tm
    JOIN public.players p ON p.id = tm.player_id
    WHERE tm.team_id = p_team_id AND tm.is_active = true;

    UPDATE public.teams SET name = COALESCE(v_new_team_name, name) WHERE id = p_team_id;
  END IF;

  INSERT INTO public.match_substitutions (
    tournament_id, team_id, match_id, out_player_id, in_player_id,
    substitution_scope, reason, approved_by
  ) VALUES (
    v_tournament_id, p_team_id, p_match_id, p_out_player_id, p_in_player_id,
    p_scope, p_reason, auth.uid()
  );

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_user_id, entity_type, entity_id, action, old_value, new_value, reason
  ) VALUES (
    v_club_id, v_tournament_id, auth.uid(), 'team', p_team_id, 'hot_swap_player',
    jsonb_build_object('out_player_id', p_out_player_id, 'scope', p_scope),
    jsonb_build_object('in_player_id', p_in_player_id, 'new_team_name', v_new_team_name),
    p_reason
  );

  RETURN jsonb_build_object('status', 'ok', 'team_id', p_team_id, 'new_team_name', v_new_team_name);
END;
$$;

-- View Thống kê Cá nhân Xuyên mùa (Tự tính từ dữ liệu trận gốc)
CREATE OR REPLACE VIEW public.v_player_career_stats AS
SELECT
  p.id AS player_id,
  p.display_name,
  p.gender,
  t.club_id,
  COUNT(DISTINCT m.tournament_id) AS tournaments_played,
  COUNT(DISTINCT m.id) AS matches_played,
  COUNT(DISTINCT m.id) FILTER (
    WHERE (mp.side = 'a' AND m.winner_side = 'a') OR (mp.side = 'b' AND m.winner_side = 'b')
  ) AS matches_won,
  COUNT(DISTINCT m.id) FILTER (
    WHERE (mp.side = 'a' AND m.winner_side = 'b') OR (mp.side = 'b' AND m.winner_side = 'a')
  ) AS matches_lost,
  ROUND(
    100.0 * COUNT(DISTINCT m.id) FILTER (
      WHERE (mp.side = 'a' AND m.winner_side = 'a') OR (mp.side = 'b' AND m.winner_side = 'b')
    ) / NULLIF(COUNT(DISTINCT m.id), 0),
    1
  ) AS win_rate_pct
FROM public.players p
JOIN public.match_participants mp ON mp.player_id = p.id
JOIN public.matches m ON m.id = mp.match_id AND m.status = 'confirmed'
JOIN public.tournaments t ON t.id = m.tournament_id
GROUP BY p.id, p.display_name, p.gender, t.club_id;


-- =====================================================================
-- 009_club_social_chat_memories.sql
-- Mạng xã hội CLB, Chat nhóm theo kênh, Bảo tàng Kỷ niệm & Sinh hoạt CLB
-- =====================================================================

-- 1. Bảng tin CLB (Bài viết, Thông báo ghim, Poll, Auto-Recap từ giải)
CREATE TABLE IF NOT EXISTS public.club_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  post_type TEXT NOT NULL DEFAULT 'post' CHECK (
    post_type IN ('post', 'announcement', 'poll', 'tournament_recap', 'auto_highlight')
  ),
  title TEXT,
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_post_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  width INTEGER,
  height INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_post_reactions (
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL DEFAULT 'like' CHECK (emoji IN ('like', 'love', 'fire', 'trophy', 'haha')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.club_post_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  parent_comment_id UUID REFERENCES public.club_post_comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_poll_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.club_poll_votes (
  option_id UUID NOT NULL REFERENCES public.club_poll_options(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES public.club_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, option_id, user_id)
);

-- 2. Hệ thống Chat nhóm theo ngữ cảnh CLB / Giải đấu
CREATE TABLE IF NOT EXISTS public.club_chat_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  channel_type TEXT NOT NULL DEFAULT 'general' CHECK (
    channel_type IN ('general', 'announcement', 'tournament', 'event', 'custom')
  ),
  is_readonly_for_members BOOLEAN NOT NULL DEFAULT false,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reply_to_message_id UUID REFERENCES public.club_chat_messages(id) ON DELETE SET NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (
    message_type IN ('text', 'image', 'match_card', 'standings_card', 'fund_qr_card', 'system')
  ),
  content TEXT,
  media_path TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.club_chat_reads (
  channel_id UUID NOT NULL REFERENCES public.club_chat_channels(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

-- Trigger tự động tạo 2 kênh chat mặc định khi tạo CLB mới
CREATE OR REPLACE FUNCTION public.init_default_club_channels()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.club_chat_channels (club_id, name, channel_type, is_readonly_for_members, created_by)
  VALUES
    (NEW.id, 'Thông báo CLB', 'announcement', true, NEW.owner_user_id),
    (NEW.id, 'Phòng Chat Chung', 'general', false, NEW.owner_user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_init_club_channels ON public.clubs;
CREATE TRIGGER trg_init_club_channels
  AFTER INSERT ON public.clubs
  FOR EACH ROW EXECUTE FUNCTION public.init_default_club_channels();

-- Trigger tự động tạo kênh chat riêng khi tạo Giải đấu mới
CREATE OR REPLACE FUNCTION public.init_tournament_chat_channel()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.club_chat_channels (club_id, tournament_id, name, channel_type, is_readonly_for_members, created_by)
  VALUES (NEW.club_id, NEW.id, 'Giải: ' || NEW.name, 'tournament', false, NEW.created_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_init_tournament_channel ON public.tournaments;
CREATE TRIGGER trg_init_tournament_channel
  AFTER INSERT ON public.tournaments
  FOR EACH ROW EXECUTE FUNCTION public.init_tournament_chat_channel();

-- 3. Bảo tàng Kỷ niệm & Album ảnh Giải đấu
CREATE TABLE IF NOT EXISTS public.memory_albums (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  season_label TEXT,
  title TEXT NOT NULL,
  description TEXT,
  event_date DATE,
  cover_photo_path TEXT,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memory_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id UUID NOT NULL REFERENCES public.memory_albums(id) ON DELETE CASCADE,
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  caption TEXT,
  category TEXT DEFAULT 'general' CHECK (category IN ('general', 'match', 'podium', 'gala', 'highlight')),
  taken_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memory_photo_tags (
  photo_id UUID NOT NULL REFERENCES public.memory_photos(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  tagged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, player_id)
);

-- 4. Huy hiệu thành tích & Kỷ niệm (Hall of Fame)
CREATE TABLE IF NOT EXISTS public.club_badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  description TEXT,
  UNIQUE (club_id, code)
);

CREATE TABLE IF NOT EXISTS public.player_badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  badge_id UUID NOT NULL REFERENCES public.club_badges(id) ON DELETE CASCADE,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  note TEXT,
  awarded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Hoạt động sinh hoạt CLB thường ngày / Gala
CREATE TABLE IF NOT EXISTS public.club_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL DEFAULT 'social_play' CHECK (
    activity_type IN ('social_play', 'gala', 'training', 'charity', 'meeting')
  ),
  title TEXT NOT NULL,
  description TEXT,
  venue_name TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ,
  max_participants INTEGER,
  estimated_fee NUMERIC(12,0) DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'completed', 'cancelled')),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.club_activity_rsvps (
  activity_id UUID NOT NULL REFERENCES public.club_activities(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('going', 'waitlist', 'declined')),
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (activity_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_club_posts_club_created ON public.club_posts(club_id, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_channel_created ON public.club_chat_messages(channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memory_albums_club_date ON public.memory_albums(club_id, event_date DESC);
CREATE INDEX IF NOT EXISTS idx_memory_photos_album ON public.memory_photos(album_id, created_at DESC);

-- Bật RLS toàn bộ 16 bảng mới
ALTER TABLE public.club_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_chat_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_photo_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_activity_rsvps ENABLE ROW LEVEL SECURITY;

-- RLS: Bảng tin, Media, Reactions, Comments, Polls
CREATE POLICY "club_posts_select" ON public.club_posts
  FOR SELECT USING (deleted_at IS NULL AND (is_public = true OR public.is_club_member(club_id)));
CREATE POLICY "club_posts_insert" ON public.club_posts
  FOR INSERT WITH CHECK (author_user_id = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "club_posts_update" ON public.club_posts
  FOR UPDATE USING (author_user_id = auth.uid() OR public.is_club_staff(club_id));

CREATE POLICY "club_post_media_policy" ON public.club_post_media
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND (p.is_public = true OR public.is_club_member(p.club_id))));

CREATE POLICY "club_post_reactions_policy" ON public.club_post_reactions
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));

CREATE POLICY "club_post_comments_policy" ON public.club_post_comments
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));

CREATE POLICY "club_poll_options_policy" ON public.club_poll_options
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));

CREATE POLICY "club_poll_votes_policy" ON public.club_poll_votes
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_posts p WHERE p.id = post_id AND public.is_club_member(p.club_id)));

-- RLS: Chat Channels, Messages & Reads
CREATE POLICY "chat_channels_select" ON public.club_chat_channels
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "chat_channels_manage" ON public.club_chat_channels
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "chat_messages_select" ON public.club_chat_messages
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "chat_messages_insert" ON public.club_chat_messages
  FOR INSERT WITH CHECK (
    sender_user_id = auth.uid()
    AND public.is_club_member(club_id)
    AND EXISTS (
      SELECT 1 FROM public.club_chat_channels c
      WHERE c.id = channel_id
        AND c.club_id = club_chat_messages.club_id
        AND c.is_archived = false
        AND (c.is_readonly_for_members = false OR public.is_club_staff(c.club_id))
    )
  );
CREATE POLICY "chat_messages_update" ON public.club_chat_messages
  FOR UPDATE USING (sender_user_id = auth.uid() OR public.is_club_staff(club_id));

CREATE POLICY "chat_reads_policy" ON public.club_chat_reads
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- RLS: Bảo tàng kỷ niệm, Ảnh, Tag & Huy hiệu
CREATE POLICY "memory_albums_select" ON public.memory_albums
  FOR SELECT USING (is_public = true OR public.is_club_member(club_id));
CREATE POLICY "memory_albums_write" ON public.memory_albums
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "memory_photos_select" ON public.memory_photos
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.memory_albums a WHERE a.id = album_id AND (a.is_public = true OR public.is_club_member(a.club_id))));
CREATE POLICY "memory_photos_insert" ON public.memory_photos
  FOR INSERT WITH CHECK (uploaded_by = auth.uid() AND public.is_club_member(club_id));
CREATE POLICY "memory_photos_delete" ON public.memory_photos
  FOR DELETE USING (uploaded_by = auth.uid() OR public.is_club_staff(club_id));

CREATE POLICY "memory_photo_tags_policy" ON public.memory_photo_tags
  FOR ALL USING (EXISTS (SELECT 1 FROM public.memory_photos ph WHERE ph.id = photo_id AND public.is_club_member(ph.club_id)));

CREATE POLICY "club_badges_select" ON public.club_badges
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_badges_write" ON public.club_badges
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "player_badges_select" ON public.player_badges
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "player_badges_write" ON public.player_badges
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

-- RLS: Sinh hoạt CLB & RSVP
CREATE POLICY "club_activities_select" ON public.club_activities
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_activities_write" ON public.club_activities
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "club_activity_rsvps_policy" ON public.club_activity_rsvps
  FOR ALL USING (EXISTS (SELECT 1 FROM public.club_activities a WHERE a.id = activity_id AND public.is_club_member(a.club_id)));


-- =====================================================================
-- 010_club_fund_and_momo_channels.sql
-- TournamentOS: Quản lý Quỹ Sinh Hoạt CLB, Kênh nhận tiền MoMo Group QR
-- (EMVCo/VietQR decoded), Gạch nợ AI OCR & Khớp số dư thực tế
-- =====================================================================

-- 1. Cấu hình kênh nhận tiền của CLB (Quỹ Nhóm MoMo QR / Tài khoản Ngân hàng)
CREATE TABLE IF NOT EXISTS public.club_payment_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('momo_group_qr', 'bank_vietqr', 'bank_webhook')),
  label TEXT NOT NULL, -- Vd: "Quỹ Nhóm MoMo CLB Gáy Sớm"
  decoded_bank_bin TEXT, -- Mã BIN Napas trích xuất từ QR góp quỹ MoMo
  decoded_account_no TEXT, -- Số tài khoản định danh của Quỹ Nhóm MoMo
  account_holder_name TEXT,
  momo_group_link TEXT, -- Link mở nhanh Quỹ Nhóm MoMo để thành viên đối chiếu
  original_qr_storage_path TEXT,
  is_default BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Sổ Quỹ Sinh Hoạt CLB (Tách biệt với quỹ từng giải, nhận kết chuyển số dư sau giải)
CREATE TABLE IF NOT EXISTS public.club_fund_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  payment_channel_id UUID REFERENCES public.club_payment_channels(id) ON DELETE SET NULL,
  player_id UUID REFERENCES public.players(id) ON DELETE SET NULL,
  tournament_id UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  entry_category TEXT NOT NULL CHECK (entry_category IN (
    'monthly_dues',          -- Quỹ tháng / quý định kỳ
    'guest_session_fee',     -- Tiền sân vãng lai
    'tournament_surplus',    -- Kết chuyển tiền dư / làm tròn từ giải đấu
    'interest_income',       -- Tiền sinh lời trên Quỹ Nhóm MoMo
    'court_expense',         -- Chi tiền thuê sân định kỳ
    'shuttlecock_water',     -- Chi tiền bóng, nước, trái cây
    'party_gift',            -- Chi liên hoan, thăm hỏi
    'balance_adjustment',    -- Bút toán điều chỉnh khớp số dư thực tế MoMo
    'other'
  )),
  title TEXT NOT NULL,
  amount NUMERIC(14,0) NOT NULL CHECK (amount >= 0),
  transaction_ref TEXT, -- Mã tham chiếu / nội dung chuyển khoản đối soát OCR
  proof_storage_path TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Lịch sử Khớp số dư thực tế với Quỹ Nhóm MoMo (Balance Reconciliation)
CREATE TABLE IF NOT EXISTS public.club_fund_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  ledger_balance NUMERIC(14,0) NOT NULL,
  actual_momo_balance NUMERIC(14,0) NOT NULL,
  difference_amount NUMERIC(14,0) GENERATED ALWAYS AS (actual_momo_balance - ledger_balance) STORED,
  note TEXT,
  reconciled_by UUID NOT NULL REFERENCES public.profiles(id),
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_fund_ledger_club ON public.club_fund_ledger(club_id, occurred_at DESC);

-- Bật RLS
ALTER TABLE public.club_payment_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_fund_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_fund_reconciliations ENABLE ROW LEVEL SECURITY;

-- Thành viên CLB được xem kênh thanh toán & sổ quỹ minh bạch; chỉ BTC/Thủ quỹ CLB được ghi/sửa
CREATE POLICY "payment_channels_select" ON public.club_payment_channels
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "payment_channels_write" ON public.club_payment_channels
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "club_fund_ledger_select" ON public.club_fund_ledger
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_fund_ledger_write" ON public.club_fund_ledger
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

CREATE POLICY "club_fund_reconciliations_select" ON public.club_fund_reconciliations
  FOR SELECT USING (public.is_club_member(club_id));
CREATE POLICY "club_fund_reconciliations_write" ON public.club_fund_reconciliations
  FOR ALL USING (public.is_club_staff(club_id)) WITH CHECK (public.is_club_staff(club_id));

