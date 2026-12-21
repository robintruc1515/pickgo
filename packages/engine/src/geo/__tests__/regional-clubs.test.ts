import { describe, expect, it } from 'vitest';
import {
  VIETNAM_REGIONS,
  calculateHaversineKm,
  clampDiscoveryRadiusKm,
  findRegionCentroid,
  formatDistanceVi,
  matchesClubRegion,
  normalizeVnRegionName,
} from '../regional-clubs';

describe('regional-clubs geo helpers', () => {
  it('computes accurate Haversine distance between Hải Châu and Liên Chiểu (Đà Nẵng)', () => {
    const haiChau = { lat: 16.0678, lng: 108.2208 };
    const lienChieu = { lat: 16.0748, lng: 108.1499 };
    const km = calculateHaversineKm(haiChau, lienChieu);
    expect(km).toBeGreaterThan(7);
    expect(km).toBeLessThan(9);
  });

  it('computes accurate Haversine distance between Đà Nẵng and Hà Nội (> 600 km)', () => {
    const daNang = { lat: 16.0544, lng: 108.2022 };
    const haNoi = { lat: 21.0285, lng: 105.8542 };
    expect(calculateHaversineKm(daNang, haNoi)).toBeGreaterThan(600);
  });

  it('returns 0 km for identical coordinates', () => {
    const point = { lat: 16.0544, lng: 108.2022 };
    expect(calculateHaversineKm(point, point)).toBe(0);
  });

  it('hard-clamps discovery radius to 5..30 km for new users', () => {
    expect(clampDiscoveryRadiusKm(500, true)).toBe(30);
    expect(clampDiscoveryRadiusKm(5000, true)).toBe(30);
    expect(clampDiscoveryRadiusKm(1, true)).toBe(5);
    expect(clampDiscoveryRadiusKm(20, true)).toBe(20);
    expect(clampDiscoveryRadiusKm(null, true)).toBe(20);
    expect(clampDiscoveryRadiusKm(Number.NaN, true)).toBe(20);
  });

  it('clamps discovery radius to 5..50 km for existing members', () => {
    expect(clampDiscoveryRadiusKm(100, false)).toBe(50);
    expect(clampDiscoveryRadiusKm(35, false)).toBe(35);
    expect(clampDiscoveryRadiusKm(2, false)).toBe(5);
    expect(clampDiscoveryRadiusKm(undefined, false)).toBe(20);
  });

  it('formats distances cleanly in Vietnamese', () => {
    expect(formatDistanceVi(0.65)).toBe('650 m');
    expect(formatDistanceVi(2.4)).toBe('2,4 km');
    expect(formatDistanceVi(125.4)).toBe('125 km');
    expect(formatDistanceVi(null)).toBe('');
    expect(formatDistanceVi(-1)).toBe('');
  });

  it('normalizes and matches region names case/diacritic/alias insensitively', () => {
    expect(normalizeVnRegionName('TP.HCM')).toBe('TP. Hồ Chí Minh');
    expect(normalizeVnRegionName('da nang')).toBe('Đà Nẵng');
    expect(matchesClubRegion('TP.HCM', 'TP. Hồ Chí Minh')).toBe(true);
    expect(matchesClubRegion('DA NANG', 'Đà Nẵng')).toBe(true);
    expect(matchesClubRegion('Đà Nẵng', 'Hà Nội')).toBe(false);
    expect(matchesClubRegion(null, 'Đà Nẵng')).toBe(false);
  });

  it('resolves district and city centroids from VIETNAM_REGIONS', () => {
    expect(VIETNAM_REGIONS.length).toBeGreaterThanOrEqual(8);
    const lienChieu = findRegionCentroid('Đà Nẵng', 'Liên Chiểu');
    expect(lienChieu).toEqual({
      city: 'Đà Nẵng',
      district: 'Liên Chiểu',
      lat: 16.0748,
      lng: 108.1499,
    });
    const hcmFallback = findRegionCentroid('TP.HCM', null);
    expect(hcmFallback?.city).toBe('TP. Hồ Chí Minh');
    expect(hcmFallback?.lat).toBeCloseTo(10.7769, 3);
  });
});
