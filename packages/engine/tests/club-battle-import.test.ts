import { describe, expect, it } from 'vitest';
import {
  formatImportedClubBattleZaloText,
  matchPlayerNameToRoster,
  normalizeImportedClubBattleSchedule,
  recalculateClubBattleImportConflicts,
  type ClubBattleImportCourtInput,
  type ClubBattleImportRosterPlayer,
} from '../src/index.js';

const ROSTER_A: ClubBattleImportRosterPlayer[] = [
  { id: 'a-long', name: 'Long', gender: 'male' },
  { id: 'a-tao', name: 'Tào', gender: 'male' },
  { id: 'a-hien', name: 'A Hiển', gender: 'male' },
  { id: 'a-huy', name: 'Huy', gender: 'male' },
  { id: 'a-truc', name: 'Trúc', gender: 'male' },
  { id: 'a-tu', name: 'Tú', gender: 'male' },
  { id: 'a-hang', name: 'Hằng', gender: 'female' },
  { id: 'a-quynh', name: 'Quỳnh', gender: 'female' },
  { id: 'a-tham', name: 'Thắm', gender: 'female' },
  { id: 'a-cuc', name: 'Cúc', gender: 'female' },
  { id: 'a-van', name: 'Vân', gender: 'female' },
];

const ROSTER_B: ClubBattleImportRosterPlayer[] = [
  { id: 'b-trung', name: 'Trung', gender: 'male' },
  { id: 'b-luu', name: 'Lưu', gender: 'male' },
  { id: 'b-hoang', name: 'Hoàng', gender: 'male' },
  { id: 'b-phu', name: 'Phú', gender: 'male' },
  { id: 'b-truong', name: 'Trường', gender: 'male' },
  { id: 'b-thanh', name: 'Thanh', gender: 'male' },
  { id: 'b-hang', name: 'Hằng', gender: 'female', aliases: ['Hằng Power'] },
  { id: 'b-trang', name: 'Trang', gender: 'female' },
  { id: 'b-quyen', name: 'Quyên', gender: 'female' },
  { id: 'b-tao', name: 'Tao', gender: 'female' },
  { id: 'b-nhung', name: 'Nhung', gender: 'female' },
];

const COURTS: ClubBattleImportCourtInput[] = [
  { id: 'c1', name: 'Sân 1', display_order: 0 },
  { id: 'c2', name: 'Sân 2', display_order: 1 },
  { id: 'c3', name: 'Sân 3', display_order: 2 },
];

describe('Club Battle AI Schedule Importer Engine', () => {
  it('distinguishes exact diacritics (Tào vs Tao), resolves honorifics/nicknames, and marks dual-club ambiguous names cleanly', () => {
    const resTaoNT = matchPlayerNameToRoster('Tào', ROSTER_A, ROSTER_B);
    expect(resTaoNT.matchedPlayerId).toBe('a-tao');
    expect(resTaoNT.side).toBe('A');
    expect(resTaoNT.confidence).toBe('exact');

    const resTaoCP = matchPlayerNameToRoster('Tao', ROSTER_A, ROSTER_B);
    expect(resTaoCP.matchedPlayerId).toBe('b-tao');
    expect(resTaoCP.side).toBe('B');
    expect(resTaoCP.confidence).toBe('exact');

    const resHien = matchPlayerNameToRoster('Hiền', ROSTER_A, ROSTER_B);
    expect(resHien.matchedPlayerId).toBe('a-hien');
    expect(resHien.side).toBe('A');

    // Nickname "Hằng Power" resolves cleanly to Team B ("Hằng")
    const resHangPower = matchPlayerNameToRoster('Hằng Power', ROSTER_A, ROSTER_B);
    expect(resHangPower.matchedPlayerId).toBe('b-hang');
    expect(resHangPower.side).toBe('B');

    // Bare "Hằng" without preferredSide is ambiguous across Club A and Club B
    const resBareHang = matchPlayerNameToRoster('Hằng', ROSTER_A, ROSTER_B);
    expect(resBareHang.confidence).toBe('ambiguous');
    expect(resBareHang.candidates.length).toBeGreaterThanOrEqual(2);

    // With preferredSide = 'A', bare "Hằng" resolves cleanly to Club A
    const resHangA = matchPlayerNameToRoster('Hằng', ROSTER_A, ROSTER_B, 'A');
    expect(resHangA.matchedPlayerId).toBe('a-hang');
    expect(resHangA.side).toBe('A');
  });

  it('auto-swaps B vs A -> A vs B, resolves partner hints, supports new rotated pairs, and detects zero conflicts on clean schedule', () => {
    const result = normalizeImportedClubBattleSchedule({
      rawMatches: [
        // Left is B (Trung - Lưu), Right is A (Trúc - Tú) -> auto-swap!
        {
          matchOrder: 1,
          category: 'Đôi nam',
          teamAPlayers: ['Trung', 'Lưu'],
          teamBPlayers: ['Trúc', 'Tú'],
          courtName: 'Court 1',
          time: '05:30',
        },
        // Same-side ambiguous "Hằng" resolved via partner "Trúc" (A) vs "Hằng Power" via alias/partner (B)
        {
          matchOrder: 2,
          category: 'Đôi nam nữ',
          teamAPlayers: ['Lưu', 'Trang'],
          teamBPlayers: ['Trúc', 'Hằng'],
          courtName: '2',
          time: '06:30',
        },
        // New rotated pair (Huy - Cúc vs Thanh - Nhung) outside standard cross slots
        {
          matchOrder: 3,
          category: 'XD',
          teamAPlayers: ['Huy', 'Cúc'],
          teamBPlayers: ['Thanh', 'Nhung'],
          courtName: 'Sân 3',
          time: '07:00',
        },
      ],
      rosterA: ROSTER_A,
      rosterB: ROSTER_B,
      courts: COURTS,
      tournamentDate: '2026-12-13',
      defaultDurationMinutes: 15,
    });

    expect(result.summary.total).toBe(3);
    expect(result.summary.errorCount).toBe(0);
    expect(result.summary.swappedCount).toBe(2);

    const m1 = result.matches[0]!;
    expect(m1.wasSideSwapped).toBe(true);
    expect(m1.courtId).toBe('c1');
    expect(m1.scheduledAt).toBe('2026-12-13T05:30:00+07:00');
    expect(m1.teamAPlayers.map((p) => p.playerId)).toEqual(['a-truc', 'a-tu']);
    expect(m1.teamBPlayers.map((p) => p.playerId)).toEqual(['b-trung', 'b-luu']);

    const m2 = result.matches[1]!;
    expect(m2.wasSideSwapped).toBe(true);
    expect(m2.teamAPlayers.map((p) => p.playerId)).toEqual(['a-truc', 'a-hang']);
    expect(m2.teamBPlayers.map((p) => p.playerId)).toEqual(['b-luu', 'b-trang']);

    const m3 = result.matches[2]!;
    expect(m3.wasSideSwapped).toBe(false);
    expect(m3.teamAPlayers.map((p) => p.playerId)).toEqual(['a-huy', 'a-cuc']);
    expect(m3.teamBPlayers.map((p) => p.playerId)).toEqual(['b-thanh', 'b-nhung']);

    const zalo = formatImportedClubBattleZaloText({
      tournamentName: 'Đại chiến Nhật thực - Cuồng Phong',
      tournamentDate: '2026-12-13',
      teamAName: 'Nhật Thực',
      teamBName: 'Cuồng Phong',
      matches: result.matches,
      includePart2TeamBattle: true,
    });
    expect(zalo).toContain('#01 | 05:30 | Sân 1 | Đôi nam: Trúc – Tú vs Trung – Lưu');
    expect(zalo).toContain('Team Battle Rally 75 điểm (+5đ chung cuộc)');
  });

  it('flags SCH-02 court conflicts, SCH-01 player conflicts, MIXED_CLUB_PAIR, SAME_CLUB_MATCH, and soft BACK_TO_BACK_WARN', () => {
    const result = normalizeImportedClubBattleSchedule({
      rawMatches: [
        {
          matchOrder: 1,
          category: 'MD',
          teamAPlayers: ['Long', 'Tào'],
          teamBPlayers: ['Trung', 'Lưu'],
          courtName: 'Sân 1',
          time: '05:30',
        },
        // Conflicts with Match 1 on BOTH Court 1 (SCH-02) AND Long (SCH-01)
        {
          matchOrder: 2,
          category: 'XD',
          teamAPlayers: ['Long', 'Cúc'],
          teamBPlayers: ['Hoàng', 'Trang'],
          courtName: 'Sân 1',
          time: '05:30',
        },
        // Mixed-club pair (Long [A] + Thanh [B]) + back-to-back Tào from 05:30 -> 05:45
        {
          matchOrder: 3,
          category: 'MD',
          teamAPlayers: ['Long', 'Thanh'],
          teamBPlayers: ['Trúc', 'Phú'],
          courtName: 'Sân 2',
          time: '05:45',
        },
        // Same-club match (both sides Team A) + back-to-back check
        {
          matchOrder: 4,
          category: 'MD',
          teamAPlayers: ['A Hiển', 'Huy'],
          teamBPlayers: ['Tào', 'Tú'],
          courtName: 'Sân 3',
          time: '05:45',
        },
        // New court needed (Sân 4)
        {
          matchOrder: 5,
          category: 'WD',
          teamAPlayers: ['Thắm', 'Vân'],
          teamBPlayers: ['Quyên', 'Nhung'],
          courtName: 'Sân 4',
          time: '06:00',
        },
      ],
      rosterA: ROSTER_A,
      rosterB: ROSTER_B,
      courts: COURTS,
      tournamentDate: '2026-12-13',
      defaultDurationMinutes: 15,
    });

    expect(result.summary.courtConflictCount).toBeGreaterThan(0);
    expect(result.summary.playerConflictCount).toBeGreaterThan(0);
    expect(result.summary.backToBackCount).toBeGreaterThan(0);
    expect(result.missingCourtNames).toEqual(['Sân 4']);

    expect(result.matches[0]!.issues.some((i) => i.code === 'COURT_CONFLICT')).toBe(true);
    expect(result.matches[1]!.issues.some((i) => i.code === 'PLAYER_CONFLICT')).toBe(true);
    expect(result.matches[2]!.issues.some((i) => i.code === 'MIXED_CLUB_PAIR')).toBe(true);
    expect(result.matches[3]!.issues.some((i) => i.code === 'SAME_CLUB_MATCH')).toBe(true);
    expect(result.matches[3]!.issues.some((i) => i.code === 'BACK_TO_BACK_WARN')).toBe(true);
    expect(result.matches[4]!.issues.some((i) => i.code === 'NEW_COURT_NEEDED')).toBe(true);

    // Verify client-side live recalculation clears SCH-02 when court changes
    const fixedMatch2 = {
      ...result.matches[1]!,
      courtId: 'c2',
      courtName: 'Sân 2',
    };
    const rechecked = recalculateClubBattleImportConflicts(
      [result.matches[0]!, fixedMatch2],
      COURTS,
      '2026-12-13',
      15,
    );
    expect(rechecked.summary.courtConflictCount).toBe(0);
    expect(rechecked.summary.playerConflictCount).toBe(1);
  });
});
