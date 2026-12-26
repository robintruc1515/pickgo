export type TeamLineupMode = 'team_sub_match' | 'dreambreaker' | 'team_battle';

export interface TeamBattleLineupSegment {
  segment_order: number;
  label: string;
  category_type?: string | null;
  milestone_start?: number | null;
  milestone_end?: number | null;
  team_a_player_ids: string[];
  team_b_player_ids: string[];
}

export interface TeamSubMatchLineupMetadata {
  order_a?: string[];
  order_b?: string[];
  rotate_every_points?: number;
  segments?: TeamBattleLineupSegment[];
  [key: string]: unknown;
}

export function detectLineupMode(
  subCode?: string | null,
  categoryType?: string | null,
): TeamLineupMode {
  const cat = (categoryType ?? '').toLowerCase();
  const code = (subCode ?? '').toUpperCase();
  if (cat === 'dreambreaker' || code.includes('DREAM')) return 'dreambreaker';
  if (
    cat === 'team_battle_rally' ||
    code.startsWith('TEAM_BATTLE') ||
    code === 'FINAL_BATTLE'
  ) {
    return 'team_battle';
  }
  return 'team_sub_match';
}

export function parseLineupMetadata(raw: unknown): TeamSubMatchLineupMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as TeamSubMatchLineupMetadata;
}

export function parseLineupSegments(raw: unknown): TeamBattleLineupSegment[] {
  const meta = parseLineupMetadata(raw);
  if (!Array.isArray(meta.segments)) return [];
  const parsed: TeamBattleLineupSegment[] = [];
  meta.segments.forEach((s, idx) => {
    if (!s || typeof s !== 'object') return;
    const obj = s as unknown as Record<string, unknown>;
    const aIds = Array.isArray(obj.team_a_player_ids)
      ? obj.team_a_player_ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
    const bIds = Array.isArray(obj.team_b_player_ids)
      ? obj.team_b_player_ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
    parsed.push({
      segment_order:
        typeof obj.segment_order === 'number' && Number.isFinite(obj.segment_order)
          ? obj.segment_order
          : idx + 1,
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : `Chặng ${idx + 1}`,
      category_type:
        typeof obj.category_type === 'string' ? obj.category_type : null,
      milestone_start:
        typeof obj.milestone_start === 'number' ? obj.milestone_start : null,
      milestone_end:
        typeof obj.milestone_end === 'number' ? obj.milestone_end : null,
      team_a_player_ids: aIds,
      team_b_player_ids: bIds,
    });
  });
  return parsed.sort((a, b) => a.segment_order - b.segment_order);
}

export function getDreambreakerOrderIds(
  lineupMetadata: unknown,
  fallbackIds: string[],
  side: 'a' | 'b',
): string[] {
  const meta = parseLineupMetadata(lineupMetadata);
  const key = side === 'a' ? 'order_a' : 'order_b';
  const arr = meta[key];
  if (Array.isArray(arr)) {
    const valid = arr.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (valid.length > 0) return valid;
  }
  return fallbackIds;
}

export function getExpectedPlayersPerSide(
  subCode?: string | null,
  categoryType?: string | null,
): number {
  const mode = detectLineupMode(subCode, categoryType);
  if (mode === 'dreambreaker') return 4;
  if (mode === 'team_battle') return 2;
  const cat = (categoryType ?? '').toLowerCase();
  const code = (subCode ?? '').toUpperCase();
  if (
    cat === 'mens_singles' ||
    cat === 'womens_singles' ||
    cat === 'singles' ||
    code === 'MS' ||
    code === 'WS' ||
    code.startsWith('MS_') ||
    code.startsWith('WS_')
  ) {
    return 1;
  }
  return 2;
}

export function isSubMatchLineupIncomplete(params: {
  subCode?: string | null;
  categoryType?: string | null;
  teamAIds?: string[] | null;
  teamBIds?: string[] | null;
  lineupMetadata?: unknown;
}): boolean {
  const mode = detectLineupMode(params.subCode, params.categoryType);
  if (mode === 'team_battle') {
    const segs = parseLineupSegments(params.lineupMetadata);
    if (segs.length > 0) {
      return segs.every(
        (s) => s.team_a_player_ids.length === 0 || s.team_b_player_ids.length === 0,
      );
    }
    return (
      (params.teamAIds?.length ?? 0) === 0 || (params.teamBIds?.length ?? 0) === 0
    );
  }
  const expected = getExpectedPlayersPerSide(params.subCode, params.categoryType);
  const aLen =
    mode === 'dreambreaker'
      ? getDreambreakerOrderIds(params.lineupMetadata, params.teamAIds ?? [], 'a').length
      : (params.teamAIds?.length ?? 0);
  const bLen =
    mode === 'dreambreaker'
      ? getDreambreakerOrderIds(params.lineupMetadata, params.teamBIds ?? [], 'b').length
      : (params.teamBIds?.length ?? 0);
  return aLen < expected || bLen < expected;
}
