import { describe, expect, it } from 'vitest';
import {
  VN_PROVINCES_34,
  VN_REGIONS,
  getVietnamProvinceByCode,
  resolveVietnamProvince,
  searchVietnamProvinces,
} from '../vietnam-geo.js';

describe('Vietnam 3-Region / 34-Province taxonomy', () => {
  it('contains exact 34 unique provinces distributed 15 North + 11 Central + 8 South', () => {
    expect(VN_REGIONS).toHaveLength(3);
    expect(VN_PROVINCES_34).toHaveLength(34);
    const codes = new Set(VN_PROVINCES_34.map((p) => p.code));
    expect(codes.size).toBe(34);
    expect(VN_PROVINCES_34.filter((p) => p.regionCode === 'north')).toHaveLength(15);
    expect(VN_PROVINCES_34.filter((p) => p.regionCode === 'central')).toHaveLength(11);
    expect(VN_PROVINCES_34.filter((p) => p.regionCode === 'south')).toHaveLength(8);
  });

  it('maps pre-2025 merged province names & English spellings accurately', () => {
    expect(resolveVietnamProvince('Quảng Nam')).toMatchObject({
      provinceCode: 'da-nang',
      regionCode: 'central',
    });
    expect(resolveVietnamProvince('Bình Dương')).toMatchObject({
      provinceCode: 'ho-chi-minh',
      regionCode: 'south',
    });
    expect(resolveVietnamProvince('Bà Rịa - Vũng Tàu')).toMatchObject({
      provinceCode: 'ho-chi-minh',
      regionCode: 'south',
    });
    expect(resolveVietnamProvince('HCMC')).toMatchObject({
      provinceCode: 'ho-chi-minh',
      regionCode: 'south',
    });
    expect(resolveVietnamProvince('Hải Dương')).toMatchObject({
      provinceCode: 'hai-phong',
      regionCode: 'north',
    });
    expect(resolveVietnamProvince('Bình Định')).toMatchObject({
      provinceCode: 'gia-lai',
      regionCode: 'central',
    });
    expect(resolveVietnamProvince('Thừa Thiên Huế')).toMatchObject({
      provinceCode: 'hue',
      regionCode: 'central',
    });
    expect(resolveVietnamProvince('CLB Hải Đăng Tây Ninh')).toMatchObject({
      provinceCode: 'tay-ninh',
      regionCode: 'south',
    });
    expect(getVietnamProvinceByCode('da-nang')?.name).toBe('Đà Nẵng');
  });

  it('supports accent-free search discovering merged old province hints', () => {
    const qn = searchVietnamProvinces('Quảng Nam');
    expect(qn.length).toBeGreaterThan(0);
    expect(qn[0]?.province.code).toBe('da-nang');
    expect(qn[0]?.province.mergedNote).toContain('Quảng Nam');

    const bd = searchVietnamProvinces('binh duong');
    expect(bd.some((r) => r.province.code === 'ho-chi-minh')).toBe(true);
  });

  it('does not false-match player names containing "Vinh"', () => {
    expect(resolveVietnamProvince('Trương Vinh Hiển')).toBeNull();
    expect(resolveVietnamProvince('TP Vinh')).toMatchObject({ provinceCode: 'nghe-an' });
  });
});
