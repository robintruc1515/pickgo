import { describe, expect, it } from 'vitest';
import {
  classifySocialTimeSlot,
  computeHaversineKm,
  filterExploreSessions,
} from '../explore-filters';

describe('social/explore-filters', () => {
  it('computes Haversine distance accurately in km', () => {
    // Da Nang Dragon Bridge to My Khe Beach (~2.5 km)
    const km = computeHaversineKm(16.0611, 108.2275, 16.0628, 108.2485);
    expect(km).toBeGreaterThan(1.8);
    expect(km).toBeLessThan(3.0);
    expect(computeHaversineKm(16.06, 108.22, 16.06, 108.22)).toBe(0);
  });

  it('classifies morning, afternoon, and evening slots', () => {
    expect(classifySocialTimeSlot('06:30')).toBe('morning');
    expect(classifySocialTimeSlot('10:59')).toBe('morning');
    expect(classifySocialTimeSlot('11:00')).toBe('afternoon');
    expect(classifySocialTimeSlot('16:30')).toBe('afternoon');
    expect(classifySocialTimeSlot('17:00')).toBe('evening');
    expect(classifySocialTimeSlot('20:15')).toBe('evening');
  });

  it('filters sessions by radius, time slot, skill tier, and availability', () => {
    const items = [
      {
        session_id: 's1',
        session_date: '2026-12-26',
        start_time: '07:00',
        spots_left: 4,
        distance_km: 3.2,
        courts_summary: { min_tier: 1, max_tier: 2 },
      },
      {
        session_id: 's2',
        session_date: '2026-12-26',
        start_time: '17:30',
        spots_left: 0,
        distance_km: 5.0,
        courts_summary: { min_tier: 2, max_tier: 4 },
      },
      {
        session_id: 's3',
        session_date: '2026-12-26',
        start_time: '18:00',
        spots_left: 6,
        distance_km: 24.5,
        courts_summary: { min_tier: 2, max_tier: 3 },
      },
    ];

    expect(filterExploreSessions(items, { onlyAvailable: true }).map((x) => x.session_id)).toEqual([
      's1',
      's3',
    ]);
    expect(filterExploreSessions(items, { radiusKm: 10, timeSlot: 'morning' }).map((x) => x.session_id)).toEqual([
      's1',
    ]);
    expect(filterExploreSessions(items, { skillTier: 3, onlyAvailable: true }).map((x) => x.session_id)).toEqual([
      's3',
    ]);
  });
});
