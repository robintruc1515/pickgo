import { describe, expect, it } from 'vitest';
import {
  findFuzzyClubDirectoryMatches,
  formatGuestSkillLevelVi,
  formatPartnerGenderVi,
  isFuzzyVietnameseNameMatch,
  resolveAutoGuestPartnerGender,
  validateGuestPartnerGender,
} from '../guest-partner';

describe('guest-partner helpers', () => {
  it('matches Vietnamese names with/without diacritics, omitted middle names, and nicknames without false positives', () => {
    expect(isFuzzyVietnameseNameMatch('Nguyen Van Minh', 'Nguyễn Văn Minh')).toBe(true);
    expect(isFuzzyVietnameseNameMatch('Hoàng Nam', 'Lê Hoàng Nam')).toBe(true);
    expect(isFuzzyVietnameseNameMatch('Trần Minh', 'Trần Quốc Minh')).toBe(true);
    expect(isFuzzyVietnameseNameMatch('Minh Trần', 'Trần Minh')).toBe(true);
    expect(isFuzzyVietnameseNameMatch('Bình', 'Nguyễn Văn Bình')).toBe(true);

    // Different given name or different surname must NOT match
    expect(isFuzzyVietnameseNameMatch('Nguyễn Văn An', 'Nguyễn Văn Bình')).toBe(false);
    expect(isFuzzyVietnameseNameMatch('Lê Tuấn Minh', 'Trần Quốc Minh')).toBe(false);
    expect(isFuzzyVietnameseNameMatch('Nguyễn', 'Nguyễn Văn Bình')).toBe(false);
  });

  it('finds smart anti-duplicate directory suggestions excluding the primary player', () => {
    const roster = [
      { id: 'p1', name: 'Trúc Lê', gender: 'male' },
      { id: 'p2', name: 'Trần Thị Minh Anh', gender: 'female' },
      { id: 'p3', name: 'Nguyễn Văn Hùng', gender: 'male' },
    ];

    const hits = findFuzzyClubDirectoryMatches('Minh Anh', roster, {
      excludePlayerId: 'p1',
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe('p2');

    // Should exclude self
    const selfHits = findFuzzyClubDirectoryMatches('Truc Le', roster, {
      excludePlayerId: 'p1',
    });
    expect(selfHits).toHaveLength(0);
  });

  it('auto-selects and validates guest partner gender across doubles categories', () => {
    expect(resolveAutoGuestPartnerGender('mens_doubles', 'male')).toBe('male');
    expect(resolveAutoGuestPartnerGender('womens_doubles', 'female')).toBe('female');
    expect(resolveAutoGuestPartnerGender('mixed_doubles', 'male')).toBe('female');
    expect(resolveAutoGuestPartnerGender('mixed_doubles', 'female')).toBe('male');
    expect(resolveAutoGuestPartnerGender('mixed_doubles', null)).toBeNull();

    expect(validateGuestPartnerGender('mixed_doubles', 'male', 'female').valid).toBe(true);
    expect(validateGuestPartnerGender('mixed_doubles', 'male', 'male').valid).toBe(false);
    expect(validateGuestPartnerGender('mens_doubles', 'male', 'male').valid).toBe(true);
    expect(validateGuestPartnerGender('womens_doubles', 'female', 'male').valid).toBe(false);
  });

  it('formats Vietnamese labels for skill level and gender', () => {
    expect(formatGuestSkillLevelVi('beginner')).toBe('Sơ cấp');
    expect(formatGuestSkillLevelVi('intermediate')).toBe('Trung cấp');
    expect(formatGuestSkillLevelVi('advanced')).toBe('Nâng cao');
    expect(formatGuestSkillLevelVi('unknown')).toBeNull();

    expect(formatPartnerGenderVi('male')).toBe('Nam');
    expect(formatPartnerGenderVi('female')).toBe('Nữ');
  });
});
