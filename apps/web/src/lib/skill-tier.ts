import type { PublicSkillBadgeData } from '@/components/skill/skill-badges';

export interface SkillBadgeCandidateRow {
  player_id: string | null;
  tier_code: string;
  tier_name: string;
  tier_order: number;
  updated_at?: string | null;
}

/**
 * Picks the single authoritative public skill tier badge for a user/player.
 * Always prefers verified match-linked rows (player_id IS NOT NULL) over
 * orphan onboarding defaults (player_id IS NULL), then highest tier_order,
 * then most recently updated. Never touches or exposes hidden MMR.
 */
export function pickAuthoritativeSkillBadge(
  rows: SkillBadgeCandidateRow[] | null | undefined,
): PublicSkillBadgeData | null {
  if (!rows || rows.length === 0) return null;

  const sorted = [...rows].sort((a, b) => {
    const aLinked = a.player_id ? 1 : 0;
    const bLinked = b.player_id ? 1 : 0;
    if (aLinked !== bLinked) return bLinked - aLinked;

    const orderDiff = (b.tier_order ?? 0) - (a.tier_order ?? 0);
    if (orderDiff !== 0) return orderDiff;

    const aTime = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const bTime = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    return bTime - aTime;
  });

  const best = sorted[0];
  if (!best) return null;

  return {
    tier_code: best.tier_code as PublicSkillBadgeData['tier_code'],
    tier_name: best.tier_name,
    tier_order: best.tier_order,
  };
}
