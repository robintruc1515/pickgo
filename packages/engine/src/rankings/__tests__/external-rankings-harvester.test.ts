import { describe, expect, it } from 'vitest';
import { shouldDisplayClubSubtitle } from '../external-rankings.js';

describe('shouldDisplayClubSubtitle', () => {
  it('suppresses exact duplicate Vietnamese province names', () => {
    expect(shouldDisplayClubSubtitle('Đà Nẵng', 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('Hà Nội', 'Hà Nội', 'ha-noi')).toBe(false);
    expect(shouldDisplayClubSubtitle('TP. Hồ Chí Minh', 'TP. Hồ Chí Minh', 'ho-chi-minh')).toBe(
      false,
    );
  });

  it('suppresses short province codes and generic country tokens matching the badge', () => {
    expect(shouldDisplayClubSubtitle('DN', 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('HN', 'Hà Nội', 'ha-noi')).toBe(false);
    expect(shouldDisplayClubSubtitle('HCM', 'TP. Hồ Chí Minh', 'ho-chi-minh')).toBe(false);
    expect(shouldDisplayClubSubtitle('TPHCM', 'TP. Hồ Chí Minh', 'ho-chi-minh')).toBe(false);
    expect(shouldDisplayClubSubtitle('Việt Nam', 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('VN', 'Hà Nội', 'ha-noi')).toBe(false);
    expect(shouldDisplayClubSubtitle('Hồ Chí Minh', 'TP. Hồ Chí Minh', 'ho-chi-minh')).toBe(false);
    expect(shouldDisplayClubSubtitle('Quảng Nam', 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('CT', 'Cần Thơ', 'can-tho')).toBe(false);
    expect(shouldDisplayClubSubtitle('NA', 'Nghệ An', 'nghe-an')).toBe(false);
    expect(shouldDisplayClubSubtitle('HP', 'Hải Phòng', 'hai-phong')).toBe(false);
    expect(shouldDisplayClubSubtitle('DNai', 'Đồng Nai', 'dong-nai')).toBe(false);
    expect(shouldDisplayClubSubtitle('LD', 'Lâm Đồng', 'lam-dong')).toBe(false);
    expect(shouldDisplayClubSubtitle('DL', 'Đắk Lắk', 'dak-lak')).toBe(false);
  });

  it('keeps genuine distinct club names visible next to the province badge', () => {
    expect(shouldDisplayClubSubtitle('CLB Đà Nẵng Pro', 'Đà Nẵng', 'da-nang')).toBe(true);
    expect(shouldDisplayClubSubtitle('Sài Gòn Pickleball Club', 'TP. Hồ Chí Minh', 'ho-chi-minh')).toBe(
      true,
    );
    expect(shouldDisplayClubSubtitle('Hanoi Pickleball Academy', 'Hà Nội', 'ha-noi')).toBe(true);
  });

  it('handles missing province or club gracefully', () => {
    expect(shouldDisplayClubSubtitle(null, 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('  ', 'Đà Nẵng', 'da-nang')).toBe(false);
    expect(shouldDisplayClubSubtitle('USA', null, null)).toBe(true);
  });
});
