-- Migration 071: Localize 14 MVP prestige titles & descriptions to pure Vietnamese Pickleball style
-- Safe additive UPDATE only (preserves all technical keys, rarities, asset_keys, ownerships, and rules).

UPDATE public.title_definitions AS td
SET
  name = v.vi_name,
  description = v.vi_desc
FROM (
  VALUES
    ('tournament_1',  'Chào Sân Giải Đấu',     'Tham gia giải đấu Pickleball đầu tiên trên hệ thống PickGo.'),
    ('first_win',     'Chiến Thắng Mở Màn',    'Giành chiến thắng đầu tiên trong một trận đấu chính thức.'),
    ('matches_10',    'Tân Binh Sân Bóng',     'Hoàn thành 10 trận đấu chính thức trên sân Pickleball.'),
    ('matches_50',    'Tay Vợt Bền Bỉ',        'Hoàn thành 50 trận đấu chính thức với phong độ ổn định.'),
    ('matches_100',   'Chiến Binh Trăm Trận',  'Cán mốc 100 trận đấu chính thức đầy bản lĩnh trên sân.'),
    ('tournament_10', 'Lão Làng Giải Đấu',     'Góp mặt tại 10 giải đấu Pickleball chính thức.'),
    ('finalist_5',    'Gương Mặt Chung Kết',   '5 lần góp mặt ở trận Chung kết các giải đấu.'),
    ('champion',      'Nhà Vô Địch',           'Đăng quang ngôi Vô địch giải đấu Pickleball.'),
    ('wins_100',      'Bách Chiến Bách Thắng', 'Cán mốc 100 chiến thắng chính thức trên hệ thống.'),
    ('mvp',           'VĐV Xuất Sắc Nhất',     'Được vinh danh VĐV Xuất Sắc Nhất giải đấu.'),
    ('fair_play',     'Tinh Thần Thượng Võ',   'Lan tỏa văn hóa thi đấu đẹp, tôn trọng đối thủ và trọng tài.'),
    ('back_to_back',  'Bảo Vệ Ngôi Vương',     'Vô địch liên tiếp 2 mùa giải — bản lĩnh giữ cúp đỉnh cao.'),
    ('club_legend',   'Công Thần CLB',         'Đóng góp bền bỉ và tạo dấu ấn biểu tượng tại Câu lạc bộ.'),
    ('hall_of_fame',  'Đại Sảnh Danh Vọng',    'Vinh danh huyền thoại tại Đại Sảnh Danh Vọng PickGo.')
) AS v(key, vi_name, vi_desc)
WHERE td.key = v.key;

-- Also localize any English tier names if present in tournament_tiers
UPDATE public.tournament_tiers AS tt
SET name = v.vi_name
FROM (
  VALUES
    ('club',       'Cấp CLB'),
    ('internal',   'Nội bộ CLB'),
    ('inter_club', 'Liên CLB'),
    ('city',       'Cấp Thành phố'),
    ('national',   'Toàn quốc')
) AS v(tier_key, vi_name)
WHERE tt.tier_key = v.tier_key;

NOTIFY pgrst, 'reload schema';
