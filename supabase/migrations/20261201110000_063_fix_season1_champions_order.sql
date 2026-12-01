-- Migration 063: Fix Season 1 (gay-som-round-robin-season-1) Champions order
-- Rule: ranking_points -> point_diff -> head_to_head_mini_table -> points_for -> playoff_or_draw
-- Rank 1 (Vô địch): Quyết–Lan (5W-1L, 64-29, +35)
-- Rank 2 (Á quân): Chiến–Thương (5W-1L, 63-46, +17)
-- Rank 3 (Hạng Ba): Hưng–Thảo (4W-2L, 61-44, +17)

-- 1) Ensure all 6 seasons share identical tie_breakers & win_points = 1
UPDATE public.categories c
SET scoring_rules = COALESCE(c.scoring_rules, '{}'::jsonb) || jsonb_build_object(
  'winPoints', 1,
  'lossPoints', 0,
  'win_points', 1,
  'loss_points', 0,
  'tie_breakers', jsonb_build_array('ranking_points', 'point_diff', 'head_to_head_mini_table', 'points_for', 'playoff_or_draw')
)
FROM public.tournaments t
WHERE c.tournament_id = t.id
  AND t.slug LIKE 'gay-som-round-robin-season-%';

-- 2) Swap Season 1 club_trophies placements: Quyết–Lan -> 1, Chiến–Thương -> 2
UPDATE public.club_trophies
SET placement = 1
WHERE id = 'b91ccf05-bc6b-4c92-879c-f9843abebb70'
  AND tournament_id = '85f73b57-c8ae-4902-91a8-c23d778f01dd'
  AND team_name = 'Quyết–Lan';

UPDATE public.club_trophies
SET placement = 2
WHERE id = 'a5d6aaf5-c961-43fc-a036-bb191c618468'
  AND tournament_id = '85f73b57-c8ae-4902-91a8-c23d778f01dd'
  AND team_name = 'Chiến–Thương';

-- 3) Reassign Season 1 L1 Gold Trophy Award (cup_club_gold) from Thuong Khuong to Quyết Hoàng
UPDATE public.trophy_awards
SET
  player_id = '073c7ca0-f9f2-46c8-9965-23e4d549f28d',
  idempotency_key = 'backfill:gaysom:trophy:l1:s1:073c7ca0-f9f2-46c8-9965-23e4d549f28d'
WHERE id = '6923c32a-00f8-44f4-ac08-6d10ed23c076'
  AND tournament_id = '85f73b57-c8ae-4902-91a8-c23d778f01dd'
  AND tier_key = 'L1'
  AND placement = 1;

NOTIFY pgrst, 'reload schema';
