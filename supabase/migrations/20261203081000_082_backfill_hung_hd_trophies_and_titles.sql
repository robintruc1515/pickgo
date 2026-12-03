-- ============================================================================
-- Migration 082: Backfill 4 missing L1 trophies, 4 title awards, and 2 avatar frames
-- for Hưng HD (player_id = 5f1a5b70-4e59-40e3-8713-3e96c34ae66f, Gáy Sớm Team)
-- ============================================================================

DO $$
DECLARE
  v_club_id UUID := 'ba1cde19-5112-40bb-ac65-c9d1338f069e';
  v_player_id UUID := '5f1a5b70-4e59-40e3-8713-3e96c34ae66f';
  v_actor_id UUID := 'a5183a71-93c3-4880-b393-19b104fc9b91';
BEGIN
  -- 1. Backfill 4 missing L1 trophies into trophy_awards (keep Random Partner gold intact)
  INSERT INTO public.trophy_awards (
    tournament_id, club_id, player_id, tier_key, placement, asset_key,
    visibility, status, idempotency_key, awarded_by, awarded_at
  )
  VALUES
    -- Mùa 2: Vô địch (đồng đội: Huê Phạm)
    (
      '7dd82509-51ec-4bb4-b040-d671f04801d6', v_club_id, v_player_id, 'L1', 1, 'cup_club_gold',
      'inherit', 'granted',
      'backfill:gaysom:trophy:l1:s2:p1:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, '2026-07-01T11:00:00+00:00'
    ),
    -- Mùa 5: Á quân (đồng đội: Dieu Phuong)
    (
      '9f298cfc-d9bf-4e11-bef4-5c05cbebfa3a', v_club_id, v_player_id, 'L1', 2, 'cup_club_silver',
      'inherit', 'granted',
      'backfill:gaysom:trophy:l1:s5:p2:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, '2026-10-01T11:00:00+00:00'
    ),
    -- Mùa 1: Hạng Ba (đồng đội: Thảo)
    (
      '85f73b57-c8ae-4902-91a8-c23d778f01dd', v_club_id, v_player_id, 'L1', 3, 'cup_club_bronze',
      'inherit', 'granted',
      'backfill:gaysom:trophy:l1:s1:p3:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, '2026-06-01T11:00:00+00:00'
    ),
    -- Mùa 6: Hạng Ba (đồng đội: Xinh Mini)
    (
      'bd816672-516e-4fdd-9258-408dc54a4afc', v_club_id, v_player_id, 'L1', 3, 'cup_club_bronze',
      'inherit', 'granted',
      'backfill:gaysom:trophy:l1:s6:p3:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, '2026-11-01T11:00:00+00:00'
    )
  ON CONFLICT (idempotency_key) DO NOTHING;

  -- 2. Backfill 4 missing title_awards (historical, no Honor Reveal spam)
  INSERT INTO public.title_awards (
    player_id, title_definition_id, scope_type, club_id, status, visibility,
    reason, awarded_at, idempotency_key, awarded_by, approved_by
  )
  VALUES
    (
      v_player_id, '14655923-f1ba-4628-9651-5169146db718', 'global', v_club_id, 'approved', 'club_only',
      'Tham gia giải đấu đầu tiên tại CLB Gáy Sớm (Mùa 1)',
      '2026-06-01T11:00:00+00:00',
      'backfill:gaysom:tournament_1:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, v_actor_id
    ),
    (
      v_player_id, 'b99e7938-56b0-4936-89b2-43133f6701eb', 'global', v_club_id, 'approved', 'club_only',
      'Chiến thắng trận giải đấu đầu tiên tại CLB Gáy Sớm (Mùa 1)',
      '2026-06-01T11:00:00+00:00',
      'backfill:gaysom:first_win:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, v_actor_id
    ),
    (
      v_player_id, '24b0221e-13f7-4e86-917d-353c4ae2ebf1', 'global', v_club_id, 'approved', 'club_only',
      'Đạt mốc 10 trận thi đấu giải CLB Gáy Sớm',
      '2026-07-01T11:00:00+00:00',
      'backfill:gaysom:matches_10:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, v_actor_id
    ),
    (
      v_player_id, '7394c5a6-ebbf-4546-9269-4eb2a508a098', 'global', v_club_id, 'approved', 'club_only',
      'Vô địch Gáy Sớm Round Robin — Mùa 2 (cùng Huê Phạm)',
      '2026-07-01T11:00:00+00:00',
      'backfill:gaysom:champion:s2:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      v_actor_id, v_actor_id
    )
  ON CONFLICT (idempotency_key) DO NOTHING;

  -- 3. Sync player_asset_ownership for avatar frames
  INSERT INTO public.player_asset_ownership (
    player_id, asset_key, status, idempotency_key, granted_at
  )
  VALUES
    (
      v_player_id, 'frame_uncommon_rising', 'active',
      'backfill:gaysom:frame:uncommon:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      now()
    ),
    (
      v_player_id, 'frame_rare_elite', 'active',
      'backfill:gaysom:frame:rare:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      now()
    ),
    (
      v_player_id, 'frame_legendary_champion', 'active',
      'backfill:gaysom:frame:legendary:5f1a5b70-4e59-40e3-8713-3e96c34ae66f',
      now()
    )
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$$;

NOTIFY pgrst, 'reload schema';
