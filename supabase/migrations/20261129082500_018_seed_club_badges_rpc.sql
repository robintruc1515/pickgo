-- ============================================================================
-- Migration 018: Seed Default 6-Group / 4-Rarity Club Badges RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.seed_default_club_badges(p_club_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INT := 0;
BEGIN
  IF NOT public.is_club_member(p_club_id) THEN
    RAISE EXCEPTION 'Không có quyền truy cập CLB';
  END IF;

  WITH inserted AS (
    INSERT INTO public.club_badges (club_id, code, name, icon, description, badge_group, rarity, points_reward, is_system)
    VALUES
      (p_club_id, 'champion_gold', 'Nhà Vô Địch', '🏆', 'Vô địch một nội dung giải đấu CLB', 'champion', 'legendary', 100, true),
      (p_club_id, 'runner_up_silver', 'Á Quân', '🥈', 'Giành vị trí Á quân giải đấu CLB', 'champion', 'epic', 60, true),
      (p_club_id, 'podium_bronze', 'Hạng Ba Podium', '🥉', 'Đạt Top 3 Podium giải đấu CLB', 'champion', 'rare', 40, true),
      (p_club_id, 'win_streak_5', 'Chuỗi 5 Trận Thắng', '🔥', 'Thắng liên tiếp 5 trận xác nhận trong CLB', 'performance', 'epic', 50, true),
      (p_club_id, 'iron_wall', 'Bức Tường Thép', '🛡️', 'Thắng một set đấu với cách biệt từ 7 điểm trở lên', 'performance', 'rare', 30, true),
      (p_club_id, 'early_bird_10', 'Chiến Binh Chuyên Cần', '📅', 'Điểm danh tham gia từ 10 buổi sinh hoạt CLB', 'participation', 'rare', 40, true),
      (p_club_id, 'first_step', 'Lần Đầu Lên Sân', '🎾', 'Hoàn thành buổi giao lưu hoặc giải đấu đầu tiên', 'participation', 'common', 15, true),
      (p_club_id, 'story_teller', 'Người Giữ Kỷ Niệm', '📸', 'Chia sẻ ảnh hoặc khoảnh khắc lên Tường nhà CLB', 'community', 'common', 15, true),
      (p_club_id, 'team_connector', 'Đầu Tàu Kết Nối', '🤝', 'Mời đồng đội mới gia nhập và hoạt động cùng CLB', 'community', 'rare', 35, true),
      (p_club_id, 'referee_fair', 'Trọng Tài Công Tâm', '⚖️', 'Điều hành và xác nhận tỷ số trận đấu minh bạch', 'leadership', 'epic', 50, true),
      (p_club_id, 'club_organizer', 'Kiến Trúc Sư Giải Đấu', '📋', 'Tổ chức thành công một giải đấu cho CLB', 'leadership', 'legendary', 80, true),
      (p_club_id, 'mvp_season', 'MVP Mùa Giải', '🌟', 'Danh hiệu VĐV truyền cảm hứng do CLB bình chọn', 'special', 'legendary', 120, true)
    ON CONFLICT (club_id, code) DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_inserted FROM inserted;

  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.seed_default_club_badges(UUID) TO authenticated;
