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

  it('NEVER merges Sophia Huỳnh Trần Ngọc Nhi with Sophia Phương Anh / Trần Phương Anh', () => {
    const nhiAliases = generateVietnameseNameAliases('Sophia Huỳnh Trần');
    expect(nhiAliases).not.toContain('sophia tran');
    expect(nhiAliases).not.toContain('tran sophia');
    expect(nhiAliases).not.toContain('phuong anh');

    const existingPa: VnIdentityPlayerRecord[] = [
      { id: 'vn-pa', canonical_name: 'Sophia Phương Anh', country_code: 'VN', gender: 'female' },
      { id: 'vn-tpa', canonical_name: 'Trần Phương Anh', country_code: 'VN', gender: 'female' },
    ];
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Sophia Huỳnh Trần', country_code: 'VN', gender: 'female' },
        existingPa,
      ).confidence,
    ).toBe('none');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Sophia Huỳnh Trần Ngọc Nhi', country_code: 'VN', gender: 'female' },
        existingPa,
      ).confidence,
    ).toBe('none');
  });

  it('matches Sophia Huỳnh Trần <-> Sophia Nhi Huynh and Sophia Phương Anh <-> Sophia Phuong Anh Tran', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-nhi', canonical_name: 'Sophia Huỳnh Trần Ngọc Nhi', country_code: 'VN', gender: 'female' },
      { id: 'vn-pa', canonical_name: 'Sophia Phương Anh', country_code: 'VN', gender: 'female' },
    ];
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Sophia Huỳnh Trần', country_code: 'VN', gender: 'female' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-nhi');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Sophia Nhi Huynh', country_code: 'VN', gender: 'female' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-nhi');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Sophia Phuong Anh Tran', country_code: 'VN', gender: 'female' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-pa');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Trần Phương Anh', country_code: 'VN', gender: 'female' },
        existing,
      ).matchedPlayerId,
    ).toBe('vn-pa');
  });

  it('NEVER merges opposite-gender players even with identical names', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-pa-f', canonical_name: 'Sophia Phương Anh', country_code: 'VN', gender: 'female' },
      { id: 'vn-pa-f2', canonical_name: 'Phương Anh', country_code: 'VN', gender: 'female' },
    ];
    const res = matchVietnameseToInternationalPlayer(
      { canonical_name: 'Phương Anh', country_code: 'VN', gender: 'male' },
      existing,
    );
    expect(res.matchedPlayerId).toBeNull();
    expect(res.confidence).toBe('none');
  });

  it('NEVER merges Bùi Vân Anh with Bùi Hoàng Anh or Lê Huỳnh Phương with Lê Thanh Phương via 2-word aliases', () => {
    const existing: VnIdentityPlayerRecord[] = [
      { id: 'vn-bva', canonical_name: 'Bùi Vân Anh', aliases: ['bui van anh', 'anh bui'], country_code: 'VN' },
      { id: 'vn-lhp', canonical_name: 'Lê Huỳnh Phương', aliases: ['le huynh phuong', 'phuong le'], country_code: 'VN' },
    ];
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Bùi Hoàng Anh', aliases: ['bui hoang anh', 'anh bui'], country_code: 'VN' },
        existing,
      ).confidence,
    ).toBe('none');
    expect(
      matchVietnameseToInternationalPlayer(
        { canonical_name: 'Lê Thanh Phương', aliases: ['le thanh phuong', 'phuong le'], country_code: 'VN' },
        existing,
      ).confidence,
    ).toBe('none');
  });
});
