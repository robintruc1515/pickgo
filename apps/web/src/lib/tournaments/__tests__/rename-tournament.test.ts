import { describe, expect, it } from 'vitest';
import {
  TOURNAMENT_NAME_MAX_LENGTH,
  normalizeTournamentNameInput,
  translateRenameTournamentError,
  validateTournamentNameInput,
} from '../rename-tournament';

describe('rename-tournament helpers', () => {
  it('collapses repeated whitespace and trims input', () => {
    expect(normalizeTournamentNameInput('   5H   Dawn   Cup   2026  ')).toBe('5H Dawn Cup 2026');
  });

  it('rejects empty, too-short, and too-long names', () => {
    expect(validateTournamentNameInput('   ', 'Old Name')).toMatchObject({
      valid: false,
      cleaned: '',
    });
    expect(validateTournamentNameInput('AB', 'Old Name')).toMatchObject({
      valid: false,
      cleaned: 'AB',
    });
    expect(
      validateTournamentNameInput('A'.repeat(TOURNAMENT_NAME_MAX_LENGTH + 1), 'Old Name').valid,
    ).toBe(false);
  });

  it('flags unchanged names cleanly', () => {
    const res = validateTournamentNameInput('  5H Dawn   Cup  ', '5H Dawn Cup');
    expect(res).toEqual({
      valid: true,
      cleaned: '5H Dawn Cup',
      unchanged: true,
      error: null,
    });
  });

  it('accepts valid new tournament names', () => {
    const res = validateTournamentNameInput('5H Dawn Cup — Tết 2027', '5H Dawn Cup');
    expect(res).toEqual({
      valid: true,
      cleaned: '5H Dawn Cup — Tết 2027',
      unchanged: false,
      error: null,
    });
  });

  it('translates RPC errors to friendly Vietnamese', () => {
    expect(translateRenameTournamentError('FORBIDDEN_TOURNAMENT_BTC_ONLY')).toContain('BTC');
    expect(translateRenameTournamentError('INVALID_TOURNAMENT_NAME')).toContain('3');
    expect(translateRenameTournamentError('CANNOT_RENAME_ARCHIVED_TOURNAMENT')).toContain('lưu trữ');
    expect(translateRenameTournamentError('TOURNAMENT_NOT_FOUND')).toContain('Không tìm thấy');
  });
});
