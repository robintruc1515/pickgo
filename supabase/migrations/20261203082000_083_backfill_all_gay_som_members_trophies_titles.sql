-- ============================================================================
-- Migration 083: Full Retroactive Audit & Backfill for Gáy Sớm Team (Mùa 1..7 + Random Partner)
-- - 100% additive & idempotent (checks existing (tournament_id, player_id, placement) + idempotency_key)
-- - Historical backfill: no celebration_events / Honor Reveal spam
-- ============================================================================

DO $$
DECLARE
  v_club_id UUID := 'ba1cde19-5112-40bb-ac65-c9d1338f069e';
  v_actor_id UUID := 'a5183a71-93c3-4880-b393-19b104fc9b91';

  -- Tournament IDs
  t_m1 UUID := '85f73b57-c8ae-4902-91a8-c23d778f01dd';
  t_m2 UUID := '7dd82509-51ec-4bb4-b040-d671f04801d6';
  t_m3 UUID := '33c6b7e1-5a0e-4396-820e-732fd6de880d';
  t_m4 UUID := 'd1036f5f-52ae-4ad4-806e-fd6bcd838714';
  t_m5 UUID := '9f298cfc-d9bf-4e11-bef4-5c05cbebfa3a';
  t_m6 UUID := 'bd816672-516e-4fdd-9258-408dc54a4afc';
  t_m7 UUID := '52770f06-3c74-42da-b389-008f6ddb0692';
  t_rp UUID := '2c859e4c-e32b-4bf0-97b2-4ddd7c22137a';

  -- Title Definition IDs
  td_t1 UUID := '14655923-f1ba-4628-9651-5169146db718';
  td_fw UUID := 'b99e7938-56b0-4936-89b2-43133f6701eb';
  td_m10 UUID := '24b0221e-13f7-4e86-917d-353c4ae2ebf1';
  td_champ UUID := '7394c5a6-ebbf-4546-9269-4eb2a508a098';

  v_rec RECORD;
  v_champ_target INT;
  v_champ_have INT;
  v_i INT;
BEGIN
  -- 1. Backfill all official L1 podium trophies across Mùa 1..7 + Random Partner
  FOR v_rec IN
    SELECT * FROM (VALUES
      -- Mùa 1: Gold Quyết Hoàng – Lan | Silver Chiến – Thuong Khuong | Bronze Hưng HD – Thảo
      (t_m1, '073c7ca0-f9f2-46c8-9965-23e4d549f28d'::uuid, 1, 'cup_club_gold', 's1:p1', '2026-06-01T11:00:00+00:00'::timestamptz),
      (t_m1, '7ac8ee00-0ba1-490d-aa2d-f4c3c67290cc'::uuid, 2, 'cup_club_silver', 's1:p2', '2026-06-01T11:00:00+00:00'::timestamptz),
      (t_m1, '5f1a5b70-4e59-40e3-8713-3e96c34ae66f'::uuid, 3, 'cup_club_bronze', 's1:p3', '2026-06-01T11:00:00+00:00'::timestamptz),
      -- Mùa 2: Gold Hưng HD – Huê Phạm | Silver Mr Đức – Xinh Mini | Bronze Chiến – Thảo
      (t_m2, '5f1a5b70-4e59-40e3-8713-3e96c34ae66f'::uuid, 1, 'cup_club_gold', 's2:p1', '2026-07-01T11:00:00+00:00'::timestamptz),
      (t_m2, '9cb61d01-e469-4f5d-a245-d39b26422061'::uuid, 1, 'cup_club_gold', 's2:p1', '2026-07-01T11:00:00+00:00'::timestamptz),
      (t_m2, 'b38f5bcf-4c43-4ba9-acbd-ee1aca2015ed'::uuid, 2, 'cup_club_silver', 's2:p2', '2026-07-01T11:00:00+00:00'::timestamptz),
      (t_m2, 'd8bb6656-c77a-46ca-b485-afa8542c432e'::uuid, 2, 'cup_club_silver', 's2:p2', '2026-07-01T11:00:00+00:00'::timestamptz),
      -- Mùa 3: Gold Chiến – Lan | Silver Trúc Lê – Thuong Khuong | Bronze Mr Đức – Mận
      (t_m3, '4024c5c8-2d70-4322-a903-e8be74242f90'::uuid, 2, 'cup_club_silver', 's3:p2', '2026-08-01T11:00:00+00:00'::timestamptz),
      (t_m3, '7ac8ee00-0ba1-490d-aa2d-f4c3c67290cc'::uuid, 2, 'cup_club_silver', 's3:p2', '2026-08-01T11:00:00+00:00'::timestamptz),
      (t_m3, 'b38f5bcf-4c43-4ba9-acbd-ee1aca2015ed'::uuid, 3, 'cup_club_bronze', 's3:p3', '2026-08-01T11:00:00+00:00'::timestamptz),
      -- Mùa 4: Gold Huy Đoàn – Lan | Silver Quyết Hoàng – Xinh Mini | Bronze Chiến – Hiền ANC
      (t_m4, 'd2baa1db-425f-4490-af30-1c47575c80c5'::uuid, 1, 'cup_club_gold', 's4:p1', '2026-09-01T11:00:00+00:00'::timestamptz),
      (t_m4, '073c7ca0-f9f2-46c8-9965-23e4d549f28d'::uuid, 2, 'cup_club_silver', 's4:p2', '2026-09-01T11:00:00+00:00'::timestamptz),
      (t_m4, 'd8bb6656-c77a-46ca-b485-afa8542c432e'::uuid, 2, 'cup_club_silver', 's4:p2', '2026-09-01T11:00:00+00:00'::timestamptz),
      (t_m4, 'faa2693b-bf11-4c7a-ab39-ad882dd22896'::uuid, 3, 'cup_club_bronze', 's4:p3', '2026-09-01T11:00:00+00:00'::timestamptz),
      -- Mùa 5: Gold Khánh – Thuong Khuong | Silver Hưng HD – Dieu Phuong | Bronze Lan – Hiền ANC
      (t_m5, '7ac8ee00-0ba1-490d-aa2d-f4c3c67290cc'::uuid, 1, 'cup_club_gold', 's5:p1', '2026-10-01T11:00:00+00:00'::timestamptz),
      (t_m5, '5f1a5b70-4e59-40e3-8713-3e96c34ae66f'::uuid, 2, 'cup_club_silver', 's5:p2', '2026-10-01T11:00:00+00:00'::timestamptz),
      (t_m5, '795888ed-e221-4ac2-a2c1-ae5bda118e29'::uuid, 2, 'cup_club_silver', 's5:p2', '2026-10-01T11:00:00+00:00'::timestamptz),
      (t_m5, 'faa2693b-bf11-4c7a-ab39-ad882dd22896'::uuid, 3, 'cup_club_bronze', 's5:p3', '2026-10-01T11:00:00+00:00'::timestamptz),
      -- Mùa 6: Gold Quyết Hoàng – Hiền ANC | Silver Chiến – Dieu Phuong | Bronze Hưng HD – Xinh Mini
      (t_m6, '073c7ca0-f9f2-46c8-9965-23e4d549f28d'::uuid, 1, 'cup_club_gold', 's6:p1', '2026-11-01T11:00:00+00:00'::timestamptz),
      (t_m6, 'faa2693b-bf11-4c7a-ab39-ad882dd22896'::uuid, 1, 'cup_club_gold', 's6:p1', '2026-11-01T11:00:00+00:00'::timestamptz),
      (t_m6, '795888ed-e221-4ac2-a2c1-ae5bda118e29'::uuid, 2, 'cup_club_silver', 's6:p2', '2026-11-01T11:00:00+00:00'::timestamptz),
      (t_m6, '5f1a5b70-4e59-40e3-8713-3e96c34ae66f'::uuid, 3, 'cup_club_bronze', 's6:p3', '2026-11-01T11:00:00+00:00'::timestamptz),
      (t_m6, 'd8bb6656-c77a-46ca-b485-afa8542c432e'::uuid, 3, 'cup_club_bronze', 's6:p3', '2026-11-01T11:00:00+00:00'::timestamptz),
      -- Mùa 7: Gold Mr Đức – Lan | Silver Quyết Hoàng – Cục Tạ | Bronze Chiến – Huê Phạm
      (t_m7, 'b38f5bcf-4c43-4ba9-acbd-ee1aca2015ed'::uuid, 1, 'cup_club_gold', 's7:p1', '2026-12-01T11:00:00+00:00'::timestamptz),
      (t_m7, '073c7ca0-f9f2-46c8-9965-23e4d549f28d'::uuid, 2, 'cup_club_silver', 's7:p2', '2026-12-01T11:00:00+00:00'::timestamptz),
      (t_m7, '9cb61d01-e469-4f5d-a245-d39b26422061'::uuid, 3, 'cup_club_bronze', 's7:p3', '2026-12-01T11:00:00+00:00'::timestamptz),
      -- Random Partner: Gold Hưng HD – Hiền ANC | Silver Dũng – Lan | Bronze Mr Đức – Dieu Phuong
      (t_rp, '5f1a5b70-4e59-40e3-8713-3e96c34ae66f'::uuid, 1, 'cup_club_gold', 'rp:p1', '2026-12-02T11:00:00+00:00'::timestamptz),
      (t_rp, 'faa2693b-bf11-4c7a-ab39-ad882dd22896'::uuid, 1, 'cup_club_gold', 'rp:p1', '2026-12-02T11:00:00+00:00'::timestamptz),
      (t_rp, 'b38f5bcf-4c43-4ba9-acbd-ee1aca2015ed'::uuid, 3, 'cup_club_bronze', 'rp:p3', '2026-12-02T11:00:00+00:00'::timestamptz),
      (t_rp, '795888ed-e221-4ac2-a2c1-ae5bda118e29'::uuid, 3, 'cup_club_bronze', 'rp:p3', '2026-12-02T11:00:00+00:00'::timestamptz)
    ) AS x(tournament_id, player_id, placement, asset_key, tag, awarded_at)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.trophy_awards ta
      WHERE ta.tournament_id = v_rec.tournament_id
        AND ta.player_id = v_rec.player_id
        AND ta.placement = v_rec.placement
    ) THEN
      INSERT INTO public.trophy_awards (
        tournament_id, club_id, player_id, tier_key, placement, asset_key,
        visibility, status, idempotency_key, awarded_by, awarded_at
      )
      VALUES (
        v_rec.tournament_id, v_club_id, v_rec.player_id, 'L1', v_rec.placement, v_rec.asset_key,
        'inherit', 'granted',
        'backfill:gaysom:trophy:l1:' || v_rec.tag || ':' || v_rec.player_id::text,
        v_actor_id, v_rec.awarded_at
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;

  -- 2. Backfill milestone title_awards & champion counts + avatar frames for all 13 active members
  FOR v_rec IN
    SELECT
      pl.id AS player_id,
      COALESCE(v.tournaments_played, 0) AS tournaments_played,
      COALESCE(v.matches_played, 0) AS matches_played,
      COALESCE(v.matches_won, 0) AS matches_won
    FROM public.club_members cm
    JOIN public.players pl ON pl.club_id = cm.club_id AND pl.profile_id = cm.user_id
    LEFT JOIN public.v_player_career_stats v ON v.player_id = pl.id
    WHERE cm.club_id = v_club_id AND cm.status = 'active'
  LOOP
    -- tournament_1
    IF v_rec.tournaments_played >= 1 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_rec.player_id AND title_definition_id = td_t1 AND status = 'approved'
    ) THEN
      INSERT INTO public.title_awards (
        player_id, title_definition_id, scope_type, club_id, status, visibility,
        reason, awarded_at, idempotency_key, awarded_by, approved_by
      )
      VALUES (
        v_rec.player_id, td_t1, 'global', v_club_id, 'approved', 'club_only',
        'Tham gia giải đấu đầu tiên tại CLB Gáy Sớm', now(),
        'backfill:gaysom:tournament_1:' || v_rec.player_id::text,
        v_actor_id, v_actor_id
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    -- first_win
    IF v_rec.matches_won >= 1 AND NOT EXISTS (
      SELECT 1 FROM public.title_awards WHERE player_id = v_rec.player_id AND title_definition_id = td_fw AND status = 'approved'
    ) THEN
      INSERT INTO public.title_awards (
        player_id, title_definition_id, scope_type, club_id, status, visibility,
        reason, awarded_at, idempotency_key, awarded_by, approved_by
      )
      VALUES (
        v_rec.player_id, td_fw, 'global', v_club_id, 'approved', 'club_only',
        'Chiến thắng trận giải đấu đầu tiên tại CLB Gáy Sớm', now(),
        'backfill:gaysom:first_win:' || v_rec.player_id::text,
        v_actor_id, v_actor_id
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    -- matches_10 + frame_uncommon_rising + frame_rare_elite
    IF v_rec.matches_played >= 10 THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.title_awards WHERE player_id = v_rec.player_id AND title_definition_id = td_m10 AND status = 'approved'
      ) THEN
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility,
          reason, awarded_at, idempotency_key, awarded_by, approved_by
        )
        VALUES (
          v_rec.player_id, td_m10, 'global', v_club_id, 'approved', 'club_only',
          'Đạt mốc 10 trận thi đấu giải CLB Gáy Sớm', now(),
          'backfill:gaysom:matches_10:' || v_rec.player_id::text,
          v_actor_id, v_actor_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.player_asset_ownership WHERE player_id = v_rec.player_id AND asset_key = 'frame_uncommon_rising' AND status = 'active'
      ) THEN
        INSERT INTO public.player_asset_ownership (player_id, asset_key, status, idempotency_key, granted_at)
        VALUES (v_rec.player_id, 'frame_uncommon_rising', 'active', 'backfill:gaysom:frame:uncommon:' || v_rec.player_id::text, now())
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.player_asset_ownership WHERE player_id = v_rec.player_id AND asset_key = 'frame_rare_elite' AND status = 'active'
      ) THEN
        INSERT INTO public.player_asset_ownership (player_id, asset_key, status, idempotency_key, granted_at)
        VALUES (v_rec.player_id, 'frame_rare_elite', 'active', 'backfill:gaysom:frame:rare:' || v_rec.player_id::text, now())
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
    END IF;

    -- champion count matching Gold trophies + frame_legendary_champion
    SELECT count(*)::int INTO v_champ_target
    FROM public.trophy_awards
    WHERE player_id = v_rec.player_id AND placement = 1 AND status = 'granted';

    SELECT count(*)::int INTO v_champ_have
    FROM public.title_awards
    WHERE player_id = v_rec.player_id AND title_definition_id = td_champ AND status = 'approved';

    IF v_champ_target > v_champ_have THEN
      FOR v_i IN (v_champ_have + 1)..v_champ_target LOOP
        INSERT INTO public.title_awards (
          player_id, title_definition_id, scope_type, club_id, status, visibility,
          reason, awarded_at, idempotency_key, awarded_by, approved_by
        )
        VALUES (
          v_rec.player_id, td_champ, 'global', v_club_id, 'approved', 'club_only',
          'Vô địch giải đấu CLB Gáy Sớm (lần ' || v_i || ')', now(),
          'backfill:gaysom:champion:sync:' || v_i || ':' || v_rec.player_id::text,
          v_actor_id, v_actor_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END LOOP;
    END IF;

    IF v_champ_target >= 1 AND NOT EXISTS (
      SELECT 1 FROM public.player_asset_ownership WHERE player_id = v_rec.player_id AND asset_key = 'frame_legendary_champion' AND status = 'active'
    ) THEN
      INSERT INTO public.player_asset_ownership (player_id, asset_key, status, idempotency_key, granted_at)
      VALUES (v_rec.player_id, 'frame_legendary_champion', 'active', 'backfill:gaysom:frame:legendary:' || v_rec.player_id::text, now())
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
