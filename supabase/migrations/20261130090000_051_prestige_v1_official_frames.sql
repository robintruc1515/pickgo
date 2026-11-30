-- Migration 051: Official PickGo Prestige v1.0 Avatar Frame Definitions (Additive-Only)
-- Standardizes the 6 official Prestige v1.0 frames + frame_default,
-- removes legacy Christmas pine icon/name ("Vòng Thông Bắc Âu" / 🌲),
-- and preserves all existing player_asset_ownership and player_active_frame rows.

-- 1. Upsert official Prestige v1.0 Avatar Frame definitions
INSERT INTO public.prestige_asset_definitions (
  asset_key,
  asset_kind,
  name,
  description,
  rarity,
  asset_url,
  css_fallback_ring,
  dimensions,
  alt_text,
  asset_version,
  active
)
VALUES
  (
    'frame_default',
    'avatar_frame',
    'Khung Mặc Định',
    'Viền tròn mảnh trung tính dành cho mọi thành viên PickGo.',
    'common',
    '',
    'ring-2 ring-slate-200',
    '1024x1024',
    'Khung Avatar mặc định PickGo',
    1,
    true
  ),
  (
    'frame_uncommon_rising',
    'avatar_frame',
    'Khung Bạc Xanh Khởi Hành',
    'Vòng kim loại bạc xước kết hợp men xanh ngọc lục bảo và quả bóng Pickleball bạc ở đáy khung.',
    'uncommon',
    '/prestige/v1/frames/frame_uncommon_rising.svg',
    'ring-[3px] ring-[#165B43] shadow-[0_0_10px_rgba(22,91,67,0.35)]',
    '1024x1024',
    'Khung Bạc Xanh Khởi Hành',
    2,
    true
  ),
  (
    'frame_rare_elite',
    'avatar_frame',
    'Khung Bạc Cobalt Chiến Binh',
    'Vòng kép bạc sáng ánh kim kết hợp tinh thể xanh cobalt và huy hiệu bóng Pickleball ở đáy khung.',
    'rare',
    '/prestige/v1/frames/frame_rare_elite.svg',
    'ring-[3px] ring-[#1D4ED8] shadow-[0_0_14px_rgba(56,189,248,0.4)]',
    '1024x1024',
    'Khung Bạc Cobalt Chiến Binh',
    2,
    true
  ),
  (
    'frame_epic_mvp',
    'avatar_frame',
    'Khung Tím Ánh Kim MVP',
    'Vòng men tím hoàng gia ôm hai dải lá nguyệt quế vàng Champagne và ngôi sao vàng 5 cánh ở đáy khung.',
    'epic',
    '/prestige/v1/frames/frame_epic_mvp.svg',
    'ring-[3px] ring-[#6D28D9] shadow-[0_0_16px_rgba(168,85,247,0.45)]',
    '1024x1024',
    'Khung Tím Ánh Kim MVP',
    2,
    true
  ),
  (
    'frame_legendary_champion',
    'avatar_frame',
    'Khung Vàng Kim Nhà Vô Địch',
    'Vòng nguyệt quế vàng kim Champagne điêu khắc nổi, vương miện vàng đính ruby đỏ ở đỉnh và cụm ngôi sao + bóng Pickleball vàng ở đáy.',
    'legendary',
    '/prestige/v1/frames/frame_legendary_champion.svg',
    'ring-4 ring-[#C9A227] shadow-[0_0_20px_rgba(201,162,39,0.65)]',
    '1024x1024',
    'Khung Vàng Kim Nhà Vô Địch',
    2,
    true
  ),
  (
    'frame_club_legend',
    'avatar_frame',
    'Khung Khiên Huyền Thoại CLB',
    'Vòng kiến trúc xanh thông đậm viền vàng kim kèm huy hiệu chiếc khiên danh dự ở đáy khung.',
    'legendary',
    '/prestige/v1/frames/frame_club_legend.svg',
    'ring-4 ring-[#0F3D2E] shadow-[0_0_18px_rgba(201,162,39,0.55)]',
    '1024x1024',
    'Khung Khiên Huyền Thoại CLB',
    2,
    true
  ),
  (
    'frame_mythic_prestige',
    'avatar_frame',
    'Khung Vàng Đỏ Thần Thoại',
    'Vòng vàng kim đa lớp tỏa cánh nguyệt quế hai bên, khảm đá quý đỏ ruby và vương miện sao đỉnh uy nghi.',
    'mythic',
    '/prestige/v1/frames/frame_mythic_prestige.svg',
    'ring-4 ring-[#C81E3A] shadow-[0_0_24px_rgba(200,30,58,0.65)]',
    '1024x1024',
    'Khung Vàng Đỏ Thần Thoại',
    2,
    true
  )
ON CONFLICT (asset_key) DO UPDATE SET
  asset_kind = EXCLUDED.asset_kind,
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  rarity = EXCLUDED.rarity,
  asset_url = EXCLUDED.asset_url,
  css_fallback_ring = EXCLUDED.css_fallback_ring,
  dimensions = EXCLUDED.dimensions,
  alt_text = EXCLUDED.alt_text,
  asset_version = EXCLUDED.asset_version,
  active = EXCLUDED.active;

-- 2. Clean up legacy Christmas pine icon/name in avatar_frame_definitions if present
UPDATE public.avatar_frame_definitions
SET
  name = 'Khung Mặc Định',
  description = 'Viền tròn mảnh trung tính dành cho mọi thành viên PickGo.',
  badge_icon = NULL
WHERE key = 'frame_common_pine' OR name ILIKE '%Thông Bắc Âu%' OR badge_icon = '🌲';

NOTIFY pgrst, 'reload schema';
