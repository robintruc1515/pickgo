import type { PartnerDrawTeam } from '@tournament-os/engine';
import type {
  GroupDrawGroupWithMatches,
  GroupDrawResultSnapshot,
} from '@/lib/draw/group-draw-types';

/**
 * Normalizes an unknown value to an array while preserving typed element inference
 * when called with a typed optional/nullable array.
 */
export function safeArray<T>(raw: readonly T[] | null | undefined): T[];
export function safeArray<T = unknown>(raw: unknown): T[];
export function safeArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
}

/**
 * Safely parses JSON strings while returning non-string values as-is.
 */
export function safeParseJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/**
 * Runtime type guard for partner draw pair entries (`{ playerA: { id }, playerB: { id } }`).
 */
export function isPartnerDrawTeam(item: unknown): item is PartnerDrawTeam {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const rec = item as Record<string, unknown>;
  const playerA = rec.playerA as Record<string, unknown> | null | undefined;
  const playerB = rec.playerB as Record<string, unknown> | null | undefined;
  return Boolean(
    playerA &&
      typeof playerA === 'object' &&
      !Array.isArray(playerA) &&
      typeof playerA.id === 'string' &&
      playerA.id.length > 0 &&
      playerB &&
      typeof playerB === 'object' &&
      !Array.isArray(playerB) &&
      typeof playerB.id === 'string' &&
      playerB.id.length > 0,
  );
}

function isGroupSnapshotShape(val: unknown): boolean {
  const parsed = safeParseJsonValue(val);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  return (
    Array.isArray(obj.groups) ||
    Array.isArray(obj.bracketSlots) ||
    Array.isArray(obj.bracketMatches) ||
    obj.format === 'rr_to_ko' ||
    obj.format === 'round_robin_knockout' ||
    obj.format === 'knockout'
  );
}

/**
 * Returns true if a draw record belongs to group/bracket/ceremony draws
 * rather than partner_draw (`{ playerA, playerB }` pairs).
 */
export function isGroupOrCeremonyDrawRecord(draw: unknown): boolean {
  if (!draw || typeof draw !== 'object' || Array.isArray(draw)) return false;
  const rec = draw as Record<string, unknown>;
  if (rec.draw_scope === 'group_draw' || rec.draw_scope === 'bracket_draw') {
    return true;
  }
  if (rec.reveal_pace === 'ceremony_10m') {
    return true;
  }

  const snap = safeParseJsonValue(rec.snapshot);
  const resSnap = safeParseJsonValue(rec.result_snapshot);

  if (isGroupSnapshotShape(snap) || isGroupSnapshotShape(resSnap)) {
    return true;
  }

  if (snap && typeof snap === 'object' && !Array.isArray(snap)) {
    const innerTeams = (snap as Record<string, unknown>).teams;
    if (isGroupSnapshotShape(innerTeams)) {
      return true;
    }
  }

  return false;
}

/**
 * Safely extracts valid PartnerDrawTeam entries from raw draw snapshot/pairs payloads.
 * Handles JSON strings, `{ teams: [...] }`, `{ pairs: [...] }`, `{ teams: { pairs: [...] } }`,
 * direct arrays, or non-array objects (such as group draw snapshots) without throwing.
 */
export function extractSafePartnerTeams(rawSnapshotOrPairs: unknown): PartnerDrawTeam[] {
  const parsed = safeParseJsonValue(rawSnapshotOrPairs);
  if (!parsed) return [];

  let candidate: unknown = null;
  if (Array.isArray(parsed)) {
    candidate = parsed;
  } else if (typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (isGroupSnapshotShape(obj)) {
      return [];
    }
    const rawTeams = safeParseJsonValue(obj.teams);
    if (Array.isArray(rawTeams)) {
      candidate = rawTeams;
    } else if (rawTeams && typeof rawTeams === 'object' && !Array.isArray(rawTeams)) {
      if (isGroupSnapshotShape(rawTeams)) {
        return [];
      }
      const nestedPairs = (rawTeams as Record<string, unknown>).pairs;
      if (Array.isArray(nestedPairs)) {
        candidate = nestedPairs;
      }
    } else if (Array.isArray(obj.pairs)) {
      candidate = obj.pairs;
    }
  }

  if (!Array.isArray(candidate)) return [];
  return candidate.filter(isPartnerDrawTeam);
}

/**
 * Safely parses and normalizes a GroupDrawResultSnapshot payload.
 * Guarantees every array field (`groups`, `g.teams`, `g.matches`, `bracketSlots`, etc.) is an array.
 */
export function extractSafeGroupDrawSnapshot(
  rawSnapshot: unknown,
): GroupDrawResultSnapshot | null {
  const parsed = safeParseJsonValue(rawSnapshot);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.groups) && !Array.isArray(obj.bracketSlots)) {
    return null;
  }

  const rawGroups = safeArray<Record<string, unknown>>(obj.groups);
  const normalizedGroups: GroupDrawGroupWithMatches[] = rawGroups
    .filter((g) => Boolean(g && typeof g === 'object' && !Array.isArray(g)))
    .map((g, idx) => ({
      code: typeof g.code === 'string' && g.code.length > 0 ? g.code : String.fromCharCode(65 + idx),
      name:
        typeof g.name === 'string' && g.name.length > 0
          ? g.name
          : `Bảng ${typeof g.code === 'string' && g.code.length > 0 ? g.code : String.fromCharCode(65 + idx)}`,
      displayOrder: typeof g.displayOrder === 'number' ? g.displayOrder : idx + 1,
      capacity: typeof g.capacity === 'number' ? g.capacity : undefined,
      teams: safeArray<GroupDrawGroupWithMatches['teams'][number]>(g.teams).filter((t) =>
        Boolean(t && typeof t === 'object' && typeof t.id === 'string'),
      ),
      matches: safeArray<GroupDrawGroupWithMatches['matches'][number]>(g.matches),
    }));

  const rawDecoys = safeParseJsonValue(obj.decoyGroupCodes);
  const decoyGroupCodes: Record<string, string> =
    rawDecoys && typeof rawDecoys === 'object' && !Array.isArray(rawDecoys)
      ? (rawDecoys as Record<string, string>)
      : {};

  return {
    format: obj.format === 'knockout' ? 'knockout' : 'rr_to_ko',
    ruleUsed: (obj.ruleUsed as GroupDrawResultSnapshot['ruleUsed']) ?? 'open_random',
    rngSeed: typeof obj.rngSeed === 'string' ? obj.rngSeed : '',
    groupCount: typeof obj.groupCount === 'number' ? obj.groupCount : normalizedGroups.length,
    advancePerGroup: typeof obj.advancePerGroup === 'number' ? obj.advancePerGroup : 2,
    hasThirdPlace: Boolean(obj.hasThirdPlace),
    groups: normalizedGroups,
    bracketSlots: safeArray<GroupDrawResultSnapshot['bracketSlots'][number]>(obj.bracketSlots),
    potBreakdown: safeArray<GroupDrawResultSnapshot['potBreakdown'][number]>(obj.potBreakdown),
    decoyGroupCodes,
    bracketMatches: safeArray<GroupDrawResultSnapshot['bracketMatches'][number]>(obj.bracketMatches),
  };
}
