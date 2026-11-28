import { describe, it, expect } from 'vitest';
import {
  generateDualMeetSchedule,
  computeTeamBattleScore,
  type DualMeetPair,
} from '../src/formats/dual-meet.js';

describe('Club vs. Club Dual Meet & Team Battle — Gáy Sớm × ToLo (31 trận + Team Battle 75đ)', () => {
  it('generates 31 interleaved matches without same-slot player conflicts and computes 75pt Team Battle (+5 bonus)', () => {
    // Build 31 match pairings across MD, WD, MXD, MS:
    // e.g. MD: 3x3=9, WD: 3x3=9, MXD: 3x3=9, MS: 2x2=4 => 9+9+9+4 = 31 matches!
    const clubAPairs: DualMeetPair[] = [
      { id: 'gs-md1', clubId: 'clubA', subEvent: 'mens_doubles', playerIds: ['gs-m1', 'gs-m2'], label: 'GS MD1' },
      { id: 'gs-md2', clubId: 'clubA', subEvent: 'mens_doubles', playerIds: ['gs-m3', 'gs-m4'], label: 'GS MD2' },
      { id: 'gs-md3', clubId: 'clubA', subEvent: 'mens_doubles', playerIds: ['gs-m5', 'gs-m6'], label: 'GS MD3' },
      { id: 'gs-wd1', clubId: 'clubA', subEvent: 'womens_doubles', playerIds: ['gs-w1', 'gs-w2'], label: 'GS WD1' },
      { id: 'gs-wd2', clubId: 'clubA', subEvent: 'womens_doubles', playerIds: ['gs-w3', 'gs-w4'], label: 'GS WD2' },
      { id: 'gs-wd3', clubId: 'clubA', subEvent: 'womens_doubles', playerIds: ['gs-w5', 'gs-w6'], label: 'GS WD3' },
      { id: 'gs-mxd1', clubId: 'clubA', subEvent: 'mixed_doubles', playerIds: ['gs-m1', 'gs-w1'], label: 'GS MXD1' },
      { id: 'gs-mxd2', clubId: 'clubA', subEvent: 'mixed_doubles', playerIds: ['gs-m3', 'gs-w3'], label: 'GS MXD2' },
      { id: 'gs-mxd3', clubId: 'clubA', subEvent: 'mixed_doubles', playerIds: ['gs-m5', 'gs-w5'], label: 'GS MXD3' },
      { id: 'gs-ms1', clubId: 'clubA', subEvent: 'mens_singles', playerIds: ['gs-m2'], label: 'GS MS1' },
      { id: 'gs-ms2', clubId: 'clubA', subEvent: 'mens_singles', playerIds: ['gs-m4'], label: 'GS MS2' },
    ];

    const clubBPairs: DualMeetPair[] = [
      { id: 'tl-md1', clubId: 'clubB', subEvent: 'mens_doubles', playerIds: ['tl-m1', 'tl-m2'], label: 'ToLo MD1' },
      { id: 'tl-md2', clubId: 'clubB', subEvent: 'mens_doubles', playerIds: ['tl-m3', 'tl-m4'], label: 'ToLo MD2' },
      { id: 'tl-md3', clubId: 'clubB', subEvent: 'mens_doubles', playerIds: ['tl-m5', 'tl-m6'], label: 'ToLo MD3' },
      { id: 'tl-wd1', clubId: 'clubB', subEvent: 'womens_doubles', playerIds: ['tl-w1', 'tl-w2'], label: 'ToLo WD1' },
      { id: 'tl-wd2', clubId: 'clubB', subEvent: 'womens_doubles', playerIds: ['tl-w3', 'tl-w4'], label: 'ToLo WD2' },
      { id: 'tl-wd3', clubId: 'clubB', subEvent: 'womens_doubles', playerIds: ['tl-w5', 'tl-w6'], label: 'ToLo WD3' },
      { id: 'tl-mxd1', clubId: 'clubB', subEvent: 'mixed_doubles', playerIds: ['tl-m1', 'tl-w1'], label: 'ToLo MXD1' },
      { id: 'tl-mxd2', clubId: 'clubB', subEvent: 'mixed_doubles', playerIds: ['tl-m3', 'tl-w3'], label: 'ToLo MXD2' },
      { id: 'tl-mxd3', clubId: 'clubB', subEvent: 'mixed_doubles', playerIds: ['tl-m5', 'tl-w5'], label: 'ToLo MXD3' },
      { id: 'tl-ms1', clubId: 'clubB', subEvent: 'mens_singles', playerIds: ['tl-m2'], label: 'ToLo MS1' },
      { id: 'tl-ms2', clubId: 'clubB', subEvent: 'mens_singles', playerIds: ['tl-m4'], label: 'ToLo MS2' },
    ];

    const schedule = generateDualMeetSchedule(clubAPairs, clubBPairs, 4);
    expect(schedule).toHaveLength(31);

    // Verify no player is scheduled twice in the same slotIndex
    const slotMap = new Map<number, Set<string>>();
    for (const m of schedule) {
      const set = slotMap.get(m.slotIndex) ?? new Set<string>();
      for (const pid of [...m.clubAPlayers, ...m.clubBPlayers]) {
        expect(set.has(pid)).toBe(false);
        set.add(pid);
      }
      slotMap.set(m.slotIndex, set);
    }

    // Team Battle Rally cumulative 75 points + 5 bonus
    const battle = computeTeamBattleScore(
      [
        { legNumber: 1, legLabel: 'Chặng 1 (Đôi Nam)', targetCumulative: 15, clubALegScore: 15, clubBLegScore: 12 },
        { legNumber: 2, legLabel: 'Chặng 2 (Đôi Nữ)', targetCumulative: 30, clubALegScore: 30, clubBLegScore: 27 },
        { legNumber: 3, legLabel: 'Chặng 3 (Mixed 1)', targetCumulative: 45, clubALegScore: 45, clubBLegScore: 41 },
        { legNumber: 4, legLabel: 'Chặng 4 (Mixed 2)', targetCumulative: 60, clubALegScore: 60, clubBLegScore: 55 },
        { legNumber: 5, legLabel: 'Chặng 5 (Chốt 75)', targetCumulative: 75, clubALegScore: 75, clubBLegScore: 69 },
      ],
      { targetPoints: 75, winnerBonus: 5, isCumulativeInput: true },
    );

    expect(battle.winner).toBe('clubA');
    expect(battle.clubARawTotal).toBe(75);
    expect(battle.clubBRawTotal).toBe(69);
    expect(battle.bonusPoints).toBe(5);
    expect(battle.clubAFinalTotal).toBe(80);
    expect(battle.clubBFinalTotal).toBe(69);
  });
});
