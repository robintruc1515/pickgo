import { describe, expect, it } from 'vitest';
import {
  KNOWN_VN_PRO_ALIASES,
  generateVietnameseNameAliases,
  matchVietnameseToInternationalPlayer,
  pickPreferredVnCanonicalName,
  type VnIdentityPlayerRecord,
} from '../vn-identity-matcher';

describe('VN <-> International Pro Player Identity Matcher', () => {
  it('generates bidirectional aliases for Vietnamese and Western-ordered names', () => {
    const vnAliases = generateVietnameseNameAliases('Trương Vinh Hiển');
    expect(vnAliases).toContain('truong vinh hien');
    expect(vnAliases).toContain('hien truong');
    expect(vnAliases).toContain('vinh hien truong');
    expect(vnAliases).toContain('truong hien');

    const intlAliases = generateVietnameseNameAliases('Hien Truong');
    expect(intlAliases).toContain('hien truong');
    expect(intlAliases).toContain('truong hien');
    expect(intlAliases).toContain('truong vinh hien');

    expect(KNOWN_VN_PRO_ALIASES.length).toBeGreaterThanOrEqual(11);
  });

  it('matches Trương Vinh Hiển (VN) with Hien Truong (VN) at exact/high confidence', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-1', canonical_name: 'Trương Vinh Hiển', country_code: 'VN' },
      { id: 'us-1', canonical_name: 'Jonathan Truong', country_code: 'US' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Hien Truong', country_code: 'VN' },
      existing,
    );
    expect(res.matchedPlayerId).toBe('vn-1');
    expect(['exact', 'high']).toContain(res.confidence);
  });

  it('matches Huỳnh Thiên Phúc (VN) with Phuc Huynh (VN)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-phuc', canonical_name: 'Huỳnh Thiên Phúc', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Phuc Huynh', country_code: 'VN' },
      existing,
    );
    expect(res.matchedPlayerId).toBe('vn-phuc');
    expect(['exact', 'high']).toContain(res.confidence);
  });

  it('matches Lý Hoàng Nam (VN) with Nam Ly (VN) and Hoang Nam Ly (VN)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-nam', canonical_name: 'Lý Hoàng Nam', country_code: 'VN' },
    ];
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Nam Ly', country_code: 'VN' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-nam');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Hoang Nam Ly', country_code: 'VN' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-nam');
  });

  it('matches Trịnh Linh Giang (VN) with Giang Trinh (VN)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-giang', canonical_name: 'Trịnh Linh Giang', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Giang Trinh', country_code: 'VN' },
      existing,
    );
    expect(res.matchedPlayerId).toBe('vn-giang');
    expect(['exact', 'high']).toContain(res.confidence);
  });

  it('matches non-curated VN players by algorithmic reordering (Ngô Hải Đăng ↔ Hai Dang Ngo)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-dang', canonical_name: 'Ngô Hải Đăng', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Hai Dang Ngo', country_code: 'VN' },
      existing,
    );
    expect(res.matchedPlayerId).toBe('vn-dang');
    expect(res.confidence).toBe('high');
  });

  it('NEVER merges Trương Vinh Hiển (VN) with Jonathan Truong (US)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-hien', canonical_name: 'Trương Vinh Hiển', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Jonathan Truong', country_code: 'US' },
      existing,
    );
    expect(res.matchedPlayerId).toBeNull();
    expect(res.confidence).toBe('none');
  });

  it('NEVER merges Phạm Minh Tuấn (VN) with Luc Pham (US)', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-tuan', canonical_name: 'Phạm Minh Tuấn', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Luc Pham', country_code: 'US' },
      existing,
    );
    expect(res.matchedPlayerId).toBeNull();
    expect(res.confidence).toBe('none');
  });

  it('skips single-word nicknames like Hiền to prevent false merges', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-hien-intl', canonical_name: 'Hien Truong', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Hiền', country_code: 'VN', is_vn_source: true },
      existing,
    );
    expect(res.matchedPlayerId).toBeNull();
    expect(res.confidence).toBe('none');
  });

  it('returns ambiguous when multiple VN players match the same short international name', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-hung-1', canonical_name: 'Nguyễn Văn Hùng', country_code: 'VN' },
      { id: 'vn-hung-2', canonical_name: 'Nguyễn Minh Hùng', country_code: 'VN' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Hung Nguyen', country_code: 'VN' },
      existing,
    );
    expect(res.matchedPlayerId).toBeNull();
    expect(res.confidence).toBe('ambiguous');
    expect(res.candidates).toEqual(['vn-hung-1', 'vn-hung-2']);
  });

  it('prefers full Vietnamese name with diacritics as canonical and keeps English name as international', () => {
    expect(pickPreferredVnCanonicalName('Hien Truong', 'Trương Vinh Hiển')).toEqual({
      canonicalName: 'Trương Vinh Hiển',
      internationalName: 'Hien Truong',
    });
    expect(pickPreferredVnCanonicalName('Ngô Hải Đăng', 'Hai Dang Ngo')).toEqual({
      canonicalName: 'Ngô Hải Đăng',
      internationalName: 'Hai Dang Ngo',
    });
  });

  it('NEVER merges two different 3-word Vietnamese names sharing only surname and given name', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-duc-minh', canonical_name: 'Trần Đức Minh', country_code: 'VN' },
      { id: 'vn-hoang-tuan', canonical_name: 'Hoàng Minh Tuấn', country_code: 'VN' },
    ];
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Trần Tuấn Minh', country_code: 'VN' },
        existing,
      ).matchedPlayerId,
    ).toBeNull();
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Phạm Minh Tuấn', country_code: 'VN' },
        existing,
      ).matchedPlayerId,
    ).toBeNull();
  });
});
