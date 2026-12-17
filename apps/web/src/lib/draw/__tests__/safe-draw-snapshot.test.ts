import { describe, expect, it } from 'vitest';
import {
  extractSafeGroupDrawSnapshot,
  extractSafePartnerTeams,
  isGroupOrCeremonyDrawRecord,
  isPartnerDrawTeam,
  safeArray,
  safeParseJsonValue,
} from '../safe-draw-snapshot';

describe('safe-draw-snapshot', () => {
  const validTeam = {
    teamNumber: 1,
    isFixedPair: false,
    tag: 'Cân bằng',
    playerA: { id: 'pa-1', displayName: 'Minh', skillTier: 'intermediate' },
    playerB: { id: 'pb-1', displayName: 'Hung', skillTier: 'intermediate' },
  };

  it('safeArray returns input array or empty array for non-arrays', () => {
    expect(safeArray([1, 2])).toEqual([1, 2]);
    expect(safeArray(null)).toEqual([]);
    expect(safeArray(undefined)).toEqual([]);
    expect(safeArray({ a: 1 })).toEqual([]);
    expect(safeArray('hello')).toEqual([]);
  });

  it('safeParseJsonValue parses valid JSON strings and handles malformed JSON safely', () => {
    expect(safeParseJsonValue('{"a":1}')).toEqual({ a: 1 });
    expect(safeParseJsonValue('{bad-json')).toBeNull();
    expect(safeParseJsonValue('   ')).toBeNull();
    expect(safeParseJsonValue({ a: 2 })).toEqual({ a: 2 });
  });

  it('detects production group_draw / ceremony_10m payload wrapped inside snapshot.teams', () => {
    const prodCrashDraw = {
      id: 'draw-1',
      reveal_pace: 'ceremony_10m',
      reveal_status: 'revealing',
      snapshot: {
        teams: {
          format: 'rr_to_ko',
          groups: [
            {
              code: 'A',
              name: 'Bảng A',
              teams: [{ id: 'team-1', name: 'Đội 1', slotCode: 'A1' }],
              matches: [],
            },
          ],
        },
      },
    };

    expect(isGroupOrCeremonyDrawRecord(prodCrashDraw)).toBe(true);
    expect(extractSafePartnerTeams(prodCrashDraw.snapshot)).toEqual([]);
  });

  it('flags draw_scope group_draw / bracket_draw and reveal_pace ceremony_10m as incompatible with partner_draw', () => {
    expect(isGroupOrCeremonyDrawRecord({ draw_scope: 'group_draw', snapshot: {} })).toBe(true);
    expect(isGroupOrCeremonyDrawRecord({ draw_scope: 'bracket_draw', snapshot: {} })).toBe(true);
    expect(isGroupOrCeremonyDrawRecord({ reveal_pace: 'ceremony_10m', snapshot: {} })).toBe(true);
    expect(isGroupOrCeremonyDrawRecord({ draw_scope: 'partner_draw', snapshot: { teams: [validTeam] } })).toBe(false);
  });

  it('extractSafePartnerTeams supports array, { teams }, { pairs }, { teams: { pairs } }, and JSON strings while filtering invalid entries', () => {
    const corrupt = { teamNumber: 2, playerA: { displayName: 'Missing ID' }, playerB: null };

    expect(isPartnerDrawTeam(validTeam)).toBe(true);
    expect(isPartnerDrawTeam(corrupt)).toBe(false);

    expect(extractSafePartnerTeams([validTeam, corrupt])).toEqual([validTeam]);
    expect(extractSafePartnerTeams({ teams: [validTeam, corrupt] })).toEqual([validTeam]);
    expect(extractSafePartnerTeams({ pairs: [validTeam, corrupt] })).toEqual([validTeam]);
    expect(extractSafePartnerTeams({ teams: { pairs: [validTeam] } })).toEqual([validTeam]);
    expect(extractSafePartnerTeams(JSON.stringify({ teams: [validTeam] }))).toEqual([validTeam]);
    expect(extractSafePartnerTeams({ teams: '{not valid' })).toEqual([]);
  });

  it('extractSafeGroupDrawSnapshot parses JSON strings, rejects partner arrays, and normalizes missing sub-arrays', () => {
    expect(extractSafeGroupDrawSnapshot([validTeam])).toBeNull();
    expect(extractSafeGroupDrawSnapshot(null)).toBeNull();
    expect(extractSafeGroupDrawSnapshot('{bad json')).toBeNull();

    const parsed = extractSafeGroupDrawSnapshot(
      JSON.stringify({
        format: 'rr_to_ko',
        rngSeed: 'seed-123',
        groups: [
          {
            code: 'A',
            name: 'Bảng A',
            teams: [{ id: 't1', name: 'Team 1', slotCode: 'A1' }, { bad: true }],
          },
        ],
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.groups).toHaveLength(1);
    expect(parsed?.groups[0].teams).toHaveLength(1);
    expect(parsed?.groups[0].matches).toEqual([]);
    expect(parsed?.bracketSlots).toEqual([]);
    expect(parsed?.bracketMatches).toEqual([]);
    expect(parsed?.decoyGroupCodes).toEqual({});
  });
});
