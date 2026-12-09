import { describe, expect, it } from 'vitest';
import {
  computeLiveCourtEta,
  getCourtOccupancyStatus,
  isCourtOperational,
  isCourtVisibleOnLive,
  type DynamicCourtItem,
} from '../dynamic-courts';

describe('dynamic-courts helpers', () => {
  const teamMap = new Map<string, string>([
    ['t1', 'Đội A'],
    ['t2', 'Đội B'],
    ['t3', 'Đội C'],
    ['t4', 'Đội D'],
  ]);

  it('determines operational & live-visibility status across active, maintenance, and disabled courts', () => {
    const activeCourt: DynamicCourtItem = { id: 'c1', name: 'Sân 1', is_active: true, status: 'active' };
    const maintHidden: DynamicCourtItem = {
      id: 'c2',
      name: 'Sân 2',
      is_active: false,
      status: 'maintenance',
      show_on_live_when_maintenance: false,
    };
    const maintShown: DynamicCourtItem = {
      id: 'c3',
      name: 'Sân 3',
      is_active: false,
      status: 'maintenance',
      show_on_live_when_maintenance: true,
    };
    const disabledCourt: DynamicCourtItem = {
      id: 'c4',
      name: 'Sân 4',
      is_active: false,
      status: 'disabled',
      show_on_live_when_maintenance: true,
    };

    expect(isCourtOperational(activeCourt)).toBe(true);
    expect(isCourtVisibleOnLive(activeCourt)).toBe(true);

    expect(isCourtOperational(maintHidden)).toBe(false);
    expect(isCourtVisibleOnLive(maintHidden)).toBe(false);

    expect(isCourtOperational(maintShown)).toBe(false);
    expect(isCourtVisibleOnLive(maintShown)).toBe(true);

    expect(isCourtOperational(disabledCourt)).toBe(false);
    expect(isCourtVisibleOnLive(disabledCourt)).toBe(false);
  });

  it('reports live, calling, maintenance, free, and history across regular matches & Team Battle sub-matches', () => {
    const c1: DynamicCourtItem = { id: 'c1', name: 'Sân 1', is_active: true, status: 'active' };
    const c2: DynamicCourtItem = { id: 'c2', name: 'Sân 2', is_active: true, status: 'active' };
    const c3: DynamicCourtItem = { id: 'c3', name: 'Sân 3', is_active: true, status: 'active' };
    const c4: DynamicCourtItem = { id: 'c4', name: 'Sân 4', is_active: false, status: 'maintenance' };

    const matches = [
      { id: 'm1', court_id: 'c1', status: 'in_progress', team1_id: 't1', team2_id: 't2' },
      { id: 'm2', court_id: null, status: 'in_progress', team1_id: 't3', team2_id: 't4' },
      { id: 'm3', court_id: 'c3', status: 'completed', team1_id: 't1', team2_id: 't3' },
    ];
    const subMatches = [
      {
        id: 'sm1',
        parent_match_id: 'm2',
        court_id: 'c2',
        status: 'calling',
        sub_label: 'Đôi nam',
      },
    ];

    const s1 = getCourtOccupancyStatus(c1, matches, subMatches, teamMap);
    expect(s1.state).toBe('in_progress');
    expect(s1.hasInProgress).toBe(true);
    expect(s1.badgeLabel).toContain('Đội A vs Đội B');

    const s2 = getCourtOccupancyStatus(c2, matches, subMatches, teamMap);
    expect(s2.state).toBe('calling');
    expect(s2.hasCalling).toBe(true);
    expect(s2.badgeLabel).toContain('Đôi nam • Đội C vs Đội D');

    const s3 = getCourtOccupancyStatus(c3, matches, subMatches, teamMap);
    expect(s3.state).toBe('free');
    expect(s3.hasHistory).toBe(true);

    const s4 = getCourtOccupancyStatus(c4, matches, subMatches, teamMap);
    expect(s4.state).toBe('maintenance');
  });

  it('dynamically updates ETA when active court count changes', () => {
    const eta6 = computeLiveCourtEta({ activeCourtsCount: 6, remainingMatchesCount: 12, avgMatchMinutes: 15 });
    const eta8 = computeLiveCourtEta({ activeCourtsCount: 8, remainingMatchesCount: 12, avgMatchMinutes: 15 });
    expect(eta6.estimatedMinutes).toBe(30);
    expect(eta6.label).toBe('~30p');
    expect(eta8.estimatedMinutes).toBe(30);

    const eta7 = computeLiveCourtEta({ activeCourtsCount: 6, remainingMatchesCount: 24, avgMatchMinutes: 15 });
    const eta8More = computeLiveCourtEta({ activeCourtsCount: 8, remainingMatchesCount: 24, avgMatchMinutes: 15 });
    expect(eta7.estimatedMinutes).toBe(60);
    expect(eta7.label).toBe('~1g');
    expect(eta8More.estimatedMinutes).toBe(45);
    expect(eta8More.label).toBe('~45p');
  });
});
