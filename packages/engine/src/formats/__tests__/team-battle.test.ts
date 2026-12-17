import { describe, expect, it } from 'vitest';
import {
  DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
  TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE,
  buildRrToKoBracketSpec,
  calculateTeamBattleGroupStandings,
  computeKoGame4PointDiffHint,
  evaluateTeamMatchResult,
  generateTeamBattleGroupSchedule,
  parseTeamBattleConfig,
  validateTeamBattleSubMatchScore,
  type GroupDrawGroup,
  type TeamBattleParentMatchInput,
  type TeamBattleScheduleGroupInput,
  type TeamBattleSubMatchInput,
} from '../../index.js';

describe('Team Battle 4-Player Format Engine (5H Dawn Cup Rulebook)', () => {
  it('1. validateTeamBattleSubMatchScore: chạm 11 không cách 2 (11–10 hợp lệ, 12–10 bị chặn)', () => {
    expect(validateTeamBattleSubMatchScore(11, 10)).toEqual({
      valid: true,
      winnerSide: 'a',
    });
    expect(validateTeamBattleSubMatchScore(7, 11)).toEqual({
      valid: true,
      winnerSide: 'b',
    });
    expect(validateTeamBattleSubMatchScore(12, 10).valid).toBe(false);
    expect(validateTeamBattleSubMatchScore(11, 11).valid).toBe(false);
    expect(validateTeamBattleSubMatchScore(10, 8).valid).toBe(false);
  });

  it('2. evaluateTeamMatchResult — Vòng bảng 3 nội dung (2–1 và 3–0)', () => {
    const partial = evaluateTeamMatchResult('group', [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 10 },
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 8, scoreB: 11 },
      { slotOrder: 3, subCode: 'XD', status: 'scheduled', scoreA: 0, scoreB: 0 },
    ]);
    expect(partial.isComplete).toBe(false);
    expect(partial.teamScoreA).toBe(1);
    expect(partial.teamScoreB).toBe(1);

    const twoOne = evaluateTeamMatchResult('group', [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 10 },
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 8, scoreB: 11 },
      { slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 11, scoreB: 9 },
    ]);
    expect(twoOne.isComplete).toBe(true);
    expect(twoOne.teamScoreA).toBe(2);
    expect(twoOne.teamScoreB).toBe(1);
    expect(twoOne.winnerSide).toBe('a');
    expect(twoOne.resolutionMethod).toBe('sub_match_score');

    const threeZero = evaluateTeamMatchResult('group', [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 5, scoreB: 11 },
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 9, scoreB: 11 },
      { slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 10, scoreB: 11 },
    ]);
    expect(threeZero.isComplete).toBe(true);
    expect(threeZero.teamScoreA).toBe(0);
    expect(threeZero.teamScoreB).toBe(3);
    expect(threeZero.winnerSide).toBe('b');
  });

  it('3. evaluateTeamMatchResult — Knockout thắng 3–1, hòa 2–2 xét hiệu số điểm (+4 vs -4), và hòa 2–2 HS 0 -> Final Battle', () => {
    // 3-1 win
    const ko31 = evaluateTeamMatchResult('knockout', [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 9 },
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 7, scoreB: 11 },
      { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 8 },
      { slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 11, scoreB: 10 },
    ]);
    expect(ko31.isComplete).toBe(true);
    expect(ko31.winnerSide).toBe('a');
    expect(ko31.resolutionMethod).toBe('sub_match_score');
    expect(ko31.needsFinalBattle).toBe(false);

    // 2-2 tie resolved by total point diff (+4 vs -4)
    const koDiff = evaluateTeamMatchResult('knockout', [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 5 },  // +6
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 9, scoreB: 11 },  // -2
      { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 9 }, // +2
      { slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 9, scoreB: 11 }, // -2 => total +4
    ]);
    expect(koDiff.isComplete).toBe(true);
    expect(koDiff.teamScoreA).toBe(2);
    expect(koDiff.teamScoreB).toBe(2);
    expect(koDiff.totalPointDiffA).toBe(4);
    expect(koDiff.winnerSide).toBe('a');
    expect(koDiff.resolutionMethod).toBe('total_point_diff');
    expect(koDiff.needsFinalBattle).toBe(false);

    // 2-2 tie AND totalPointDiff === 0 -> requires Final Battle
    const baseZeroDiff: TeamBattleSubMatchInput[] = [
      { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 8 },  // +3
      { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 8, scoreB: 11 },  // -3
      { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 9 }, // +2
      { slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 9, scoreB: 11 }, // -2 => total 0
    ];
    const koDeadlock = evaluateTeamMatchResult('knockout', baseZeroDiff);
    expect(koDeadlock.isComplete).toBe(false);
    expect(koDeadlock.needsFinalBattle).toBe(true);
    expect(koDeadlock.winnerSide).toBeNull();
    expect(koDeadlock.resolutionMethod).toBe('final_battle_required');

    // Final Battle slot 5 played to 11-10 -> resolves parent Knockout match
    const koFinalBattleDone = evaluateTeamMatchResult('knockout', [
      ...baseZeroDiff,
      {
        slotOrder: 5,
        subCode: 'FINAL_BATTLE',
        isTiebreaker: true,
        status: 'confirmed',
        scoreA: 10,
        scoreB: 11,
      },
    ]);
    expect(koFinalBattleDone.isComplete).toBe(true);
    expect(koFinalBattleDone.needsFinalBattle).toBe(false);
    expect(koFinalBattleDone.winnerSide).toBe('b');
    expect(koFinalBattleDone.teamScoreA).toBe(2);
    expect(koFinalBattleDone.teamScoreB).toBe(3);
    expect(koFinalBattleDone.resolutionMethod).toBe('final_battle');
  });

  it('4. calculateTeamBattleGroupStandings — BXH 4 tiêu chí & bật cờ needsPlayoffOrDraw khi vòng lặp 3 đội bằng 100% chỉ số', () => {
    const teams = [
      { id: 'tA1', name: 'Đội Thông Xanh' },
      { id: 'tA2', name: 'Đội Tuần Lộc' },
      { id: 'tA3', name: 'Đội Tuyết Trắng' },
    ];

    // Scenario A: Direct H2H breaks a 2-way tie on teamPoints (4), subMatchDiff (+1), teamMatchesWon (1)
    // tA1 beats tA2 (2-1), tA2 beats tA3 (3-0), tA3 beats tA1 (2-1) ->
    // tA2: 1+3 = 4 pts, diff -1+3 = +2 (Rank 1!)
    // tA1: 2+1 = 3 pts, diff +1-1 = 0, wins = 1
    // tA3: 0+2 = 2 pts, diff -3+1 = -2
    // Now test exact 2-way tie broken by H2H in a 4-team group or 3-team circular deadlock:
    const circularParents: TeamBattleParentMatchInput[] = [
      { id: 'm1', team1Id: 'tA1', team2Id: 'tA2', winnerId: 'tA1', status: 'completed' },
      { id: 'm2', team1Id: 'tA2', team2Id: 'tA3', winnerId: 'tA2', status: 'completed' },
      { id: 'm3', team1Id: 'tA3', team2Id: 'tA1', winnerId: 'tA3', status: 'completed' },
    ];
    // Every match ends 2-1, even with DIFFERENT small point diffs — must NOT break tie silently by small point diff!
    const circularSubs: TeamBattleSubMatchInput[] = [
      // m1: tA1 beats tA2 2-1
      { parentMatchId: 'm1', slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 2 },
      { parentMatchId: 'm1', slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 3 },
      { parentMatchId: 'm1', slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 10, scoreB: 11 },
      // m2: tA2 beats tA3 2-1
      { parentMatchId: 'm2', slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 9 },
      { parentMatchId: 'm2', slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 10 },
      { parentMatchId: 'm2', slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 5, scoreB: 11 },
      // m3: tA3 beats tA1 2-1
      { parentMatchId: 'm3', slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 8 },
      { parentMatchId: 'm3', slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 8 },
      { parentMatchId: 'm3', slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 7, scoreB: 11 },
    ];

    const deadlocked = calculateTeamBattleGroupStandings(teams, circularParents, circularSubs);
    expect(deadlocked).toHaveLength(3);
    for (const row of deadlocked) {
      expect(row.teamPoints).toBe(3);
      expect(row.subMatchDiff).toBe(0);
      expect(row.teamMatchesWon).toBe(1);
      expect(row.needsPlayoffOrDraw).toBe(true);
      expect(row.tie_break_note).toBe(TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE);
    }

    // Scenario B: 2-way tie broken cleanly by Criterion 4 (Direct Head-to-Head) in a 4-team group
    const fourTeams = [...teams, { id: 'tA4', name: 'Đội Sao Vàng' }];
    const h2hParents: TeamBattleParentMatchInput[] = [
      // tA1 beats tA2 (2-1) -> direct H2H favors tA1!
      { id: 'h1', team1Id: 'tA1', team2Id: 'tA2', winnerId: 'tA1', status: 'completed' },
      // tA3 beats tA1 (2-1)
      { id: 'h2', team1Id: 'tA3', team2Id: 'tA1', winnerId: 'tA3', status: 'completed' },
      // tA1 beats tA4 (2-1) => tA1 total: 2+1+2 = 5 pts, subDiff +1, teamWins 2
      { id: 'h3', team1Id: 'tA1', team2Id: 'tA4', winnerId: 'tA1', status: 'completed' },
      // tA2 beats tA3 (2-1)
      { id: 'h4', team1Id: 'tA2', team2Id: 'tA3', winnerId: 'tA2', status: 'completed' },
      // tA2 beats tA4 (2-1) => tA2 total: 1+2+2 = 5 pts, subDiff +1, teamWins 2 (exact tie on Criteria 1-3 with tA1!)
      { id: 'h5', team1Id: 'tA2', team2Id: 'tA4', winnerId: 'tA2', status: 'completed' },
      // tA3 beats tA4 (3-0) => tA3 total: 2+1+3 = 6 pts (Rank 1)
      { id: 'h6', team1Id: 'tA3', team2Id: 'tA4', winnerId: 'tA3', status: 'completed' },
    ];
    const mk21 = (pid: string): TeamBattleSubMatchInput[] => [
      { parentMatchId: pid, slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 8 },
      { parentMatchId: pid, slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 9 },
      { parentMatchId: pid, slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 7, scoreB: 11 },
    ];
    const mk30 = (pid: string): TeamBattleSubMatchInput[] => [
      { parentMatchId: pid, slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 6 },
      { parentMatchId: pid, slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 6 },
      { parentMatchId: pid, slotOrder: 3, subCode: 'XD', status: 'confirmed', scoreA: 11, scoreB: 6 },
    ];
    const h2hSubs = [
      ...mk21('h1'),
      ...mk21('h2'),
      ...mk21('h3'),
      ...mk21('h4'),
      ...mk21('h5'),
      ...mk30('h6'),
    ];

    const resolvedH2H = calculateTeamBattleGroupStandings(fourTeams, h2hParents, h2hSubs);
    expect(resolvedH2H.map((r) => r.teamId)).toEqual(['tA3', 'tA1', 'tA2', 'tA4']);
    expect(resolvedH2H[1]!.teamId).toBe('tA1');
    expect(resolvedH2H[2]!.teamId).toBe('tA2');
    expect(resolvedH2H[1]!.needsPlayoffOrDraw).toBe(false);
    expect(resolvedH2H[2]!.needsPlayoffOrDraw).toBe(false);
  });

  it('5. generateTeamBattleGroupSchedule — 4 bảng × 3 đội sinh đúng 6 lượt (12 trận ĐĐ, 36 trận con) trên Sân 1–6 không trùng sân/đội, không đội nào đánh 2 lượt liên tiếp', () => {
    const groups: TeamBattleScheduleGroupInput[] = ['A', 'B', 'C', 'D'].map((code, idx) => ({
      code,
      name: `Bảng ${code}`,
      displayOrder: idx + 1,
      teams: [1, 2, 3].map((n) => ({
        id: `${code}${n}`,
        name: `Đội ${code}${n}`,
        slotCode: `${code}${n}`,
      })),
    }));

    const schedule = generateTeamBattleGroupSchedule(groups, {
      totalCourts: 8,
      primaryCourtsPerTurn: 6,
    });

    expect(schedule).toHaveLength(12);
    const totalSubMatches = schedule.reduce((acc, m) => acc + m.subMatches.length, 0);
    expect(totalSubMatches).toBe(36);

    // Exact 6 turns per 5H Dawn Cup rulebook
    const byTurn = new Map<number, typeof schedule>();
    for (const m of schedule) {
      const list = byTurn.get(m.turn) ?? [];
      list.push(m);
      byTurn.set(m.turn, list);
    }
    expect(byTurn.size).toBe(6);

    expect(byTurn.get(1)!.map((m) => m.slotLabel)).toEqual(['A1–A2', 'B1–B2']);
    expect(byTurn.get(2)!.map((m) => m.slotLabel)).toEqual(['C1–C2', 'D1–D2']);
    expect(byTurn.get(3)!.map((m) => m.slotLabel)).toEqual(['A2–A3', 'B2–B3']);
    expect(byTurn.get(4)!.map((m) => m.slotLabel)).toEqual(['C2–C3', 'D2–D3']);
    expect(byTurn.get(5)!.map((m) => m.slotLabel)).toEqual(['A1–A3', 'B1–B3']);
    expect(byTurn.get(6)!.map((m) => m.slotLabel)).toEqual(['C1–C3', 'D1–D3']);

    // Check zero court or team collision inside each turn & Courts 1-6 only (7-8 kept reserve)
    const lastTurnPlayedByTeam = new Map<string, number>();
    for (let turn = 1; turn <= 6; turn++) {
      const turnMatches = byTurn.get(turn)!;
      const teamsInTurn = new Set<string>();
      const courtsInTurn = new Set<number>();

      for (const tm of turnMatches) {
        expect(teamsInTurn.has(tm.team1Id)).toBe(false);
        expect(teamsInTurn.has(tm.team2Id)).toBe(false);
        teamsInTurn.add(tm.team1Id);
        teamsInTurn.add(tm.team2Id);

        // No team plays 2 consecutive turns
        const prev1 = lastTurnPlayedByTeam.get(tm.team1Id);
        const prev2 = lastTurnPlayedByTeam.get(tm.team2Id);
        if (prev1 !== undefined) expect(turn - prev1).toBeGreaterThan(1);
        if (prev2 !== undefined) expect(turn - prev2).toBeGreaterThan(1);
        lastTurnPlayedByTeam.set(tm.team1Id, turn);
        lastTurnPlayedByTeam.set(tm.team2Id, turn);

        for (const sm of tm.subMatches) {
          expect(sm.courtNumber).toBeGreaterThanOrEqual(1);
          expect(sm.courtNumber).toBeLessThanOrEqual(6);
          expect(courtsInTurn.has(sm.courtNumber)).toBe(false);
          courtsInTurn.add(sm.courtNumber);
        }
      }
      expect(courtsInTurn.size).toBe(6);
    }
  });

  it('6. parseTeamBattleConfig & buildRrToKoBracketSpec (adjacent_ab_cd) khớp đúng nhánh TK1..TK4 -> BK1/BK2 -> CK + H3', () => {
    const parsed = parseTeamBattleConfig(DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG);
    expect(parsed).not.toBeNull();
    expect(parsed!.roster_size).toBe(4);
    expect(parsed!.group_sub_matches).toHaveLength(3);
    expect(parsed!.knockout_sub_matches).toHaveLength(4);
    expect(parseTeamBattleConfig({ enabled: false })).toBeNull();
    expect(parseTeamBattleConfig(null)).toBeNull();

    const groups: GroupDrawGroup[] = ['A', 'B', 'C', 'D'].map((code, i) => ({
      code,
      name: `Bảng ${code}`,
      displayOrder: i + 1,
      teams: [1, 2, 3].map((n) => ({
        id: `${code}${n}`,
        name: `Đội ${code}${n}`,
        slotCode: `${code}${n}`,
        potNumber: n,
        groupCode: code,
      })),
    }));

    const spec = buildRrToKoBracketSpec(groups, 2, {
      hasThirdPlace: true,
      crossPairMode: 'adjacent_ab_cd',
    });

    const tk1 = spec.matches.find((m) => m.matchCode === 'TK1')!;
    const tk2 = spec.matches.find((m) => m.matchCode === 'TK2')!;
    const tk3 = spec.matches.find((m) => m.matchCode === 'TK3')!;
    const tk4 = spec.matches.find((m) => m.matchCode === 'TK4')!;
    const bk1 = spec.matches.find((m) => m.matchCode === 'BK1')!;
    const bk2 = spec.matches.find((m) => m.matchCode === 'BK2')!;
    const ck = spec.matches.find((m) => m.matchCode === 'CK')!;
    const h3 = spec.matches.find((m) => m.matchCode === 'H3')!;

    expect(`${tk1.sourceRankA}${tk1.sourceGroupCodeA}-${tk1.sourceRankB}${tk1.sourceGroupCodeB}`).toBe('1A-2B');
    expect(`${tk2.sourceRankA}${tk2.sourceGroupCodeA}-${tk2.sourceRankB}${tk2.sourceGroupCodeB}`).toBe('1B-2A');
    expect(`${tk3.sourceRankA}${tk3.sourceGroupCodeA}-${tk3.sourceRankB}${tk3.sourceGroupCodeB}`).toBe('1C-2D');
    expect(`${tk4.sourceRankA}${tk4.sourceGroupCodeA}-${tk4.sourceRankB}${tk4.sourceGroupCodeB}`).toBe('1D-2C');

    expect(bk1.feederMatchCodeA).toBe('TK1');
    expect(bk1.feederMatchCodeB).toBe('TK2');
    expect(bk2.feederMatchCodeA).toBe('TK3');
    expect(bk2.feederMatchCodeB).toBe('TK4');
    expect(ck.feederMatchCodeA).toBe('BK1');
    expect(ck.feederMatchCodeB).toBe('BK2');
    expect(h3.feederMatchCodeA).toBe('BK1');
    expect(h3.feederSlotA).toBe('loser');
    expect(h3.feederMatchCodeB).toBe('BK2');
    expect(h3.feederSlotB).toBe('loser');
  });

  it('7. evaluateTeamMatchResult (KO Point Diff, không Dreambreaker): Case 3–0 Knock Out sớm, Case 2–2 (39–34) thắng HS, Case 2–2 (38–38) chờ BTC', () => {
    // Case 1: 3-0 after 3 first games -> Knock Out immediately, cancel game 4
    const koThreeZero = evaluateTeamMatchResult(
      'knockout',
      [
        { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 6 },
        { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 11, scoreB: 8 },
        { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 9 },
        { slotOrder: 4, subCode: 'XD2', status: 'scheduled', scoreA: 0, scoreB: 0 },
      ],
      { expectedKnockoutSubMatches: 4, koEarlyKnockoutAt: 3, koDreambreakerEnabled: false },
    );
    expect(koThreeZero.isComplete).toBe(true);
    expect(koThreeZero.earlyKnockout).toBe(true);
    expect(koThreeZero.cancelledSlotOrders).toEqual([4]);
    expect(koThreeZero.winnerSide).toBe('a');
    expect(koThreeZero.needsFinalBattle).toBe(false);
    expect(koThreeZero.needsPlayoffOrDraw).toBe(false);
    expect(koThreeZero.resolutionNote).toBe('Knock Out 3–0');

    // Case 2: 2-2 tie with total points 39-34 (+5) -> Team A wins immediately, no game 5
    const koPointDiffWin = evaluateTeamMatchResult(
      'knockout',
      [
        { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 5 },
        { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 8, scoreB: 11 },
        { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 7 },
        { slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 9, scoreB: 11 },
      ],
      {
        expectedKnockoutSubMatches: 4,
        koEarlyKnockoutAt: 3,
        koTiebreakMode: 'point_diff',
        koDreambreakerEnabled: false,
      },
    );
    expect(koPointDiffWin.isComplete).toBe(true);
    expect(koPointDiffWin.teamScoreA).toBe(2);
    expect(koPointDiffWin.teamScoreB).toBe(2);
    expect(koPointDiffWin.totalPointsA).toBe(39);
    expect(koPointDiffWin.totalPointsB).toBe(34);
    expect(koPointDiffWin.totalPointDiffA).toBe(5);
    expect(koPointDiffWin.winnerSide).toBe('a');
    expect(koPointDiffWin.resolutionMethod).toBe('total_point_diff');
    expect(koPointDiffWin.needsFinalBattle).toBe(false);
    expect(koPointDiffWin.needsPlayoffOrDraw).toBe(false);
    expect(koPointDiffWin.resolutionNote).toContain('Hòa 2–2 • Thắng hiệu số (+5, 39–34)');

    // Case 3: 2-2 tie with total points 38-38 (0) -> sets needsPlayoffOrDraw = true, no random, no Final Battle
    const koZeroDiff = evaluateTeamMatchResult(
      'knockout',
      [
        { slotOrder: 1, subCode: 'MD', status: 'confirmed', scoreA: 11, scoreB: 8 },
        { slotOrder: 2, subCode: 'WD', status: 'confirmed', scoreA: 7, scoreB: 11 },
        { slotOrder: 3, subCode: 'XD1', status: 'confirmed', scoreA: 11, scoreB: 8 },
        { slotOrder: 4, subCode: 'XD2', status: 'confirmed', scoreA: 9, scoreB: 11 },
      ],
      {
        expectedKnockoutSubMatches: 4,
        koEarlyKnockoutAt: 3,
        koTiebreakMode: 'point_diff',
        koDreambreakerEnabled: false,
      },
    );
    expect(koZeroDiff.isComplete).toBe(false);
    expect(koZeroDiff.totalPointsA).toBe(38);
    expect(koZeroDiff.totalPointsB).toBe(38);
    expect(koZeroDiff.totalPointDiffA).toBe(0);
    expect(koZeroDiff.winnerSide).toBeNull();
    expect(koZeroDiff.needsFinalBattle).toBe(false);
    expect(koZeroDiff.needsPlayoffOrDraw).toBe(true);
    expect(koZeroDiff.resolutionMethod).toBe('btc_golden_point_required');

    // Case 4: computeKoGame4PointDiffHint when standing 2-1 before Game 4
    const hintNeedMargin = computeKoGame4PointDiffHint({
      teamAName: 'Đội A',
      teamBName: 'Đội B',
      teamScoreA: 2,
      teamScoreB: 1,
      totalPointsA: 30,
      totalPointsB: 27,
      regularCompletedCount: 3,
      expectedKnockoutSubMatches: 4,
      targetScore: 11,
    });
    expect(hintNeedMargin).not.toBeNull();
    expect(hintNeedMargin!.trailingSide).toBe('b');
    expect(hintNeedMargin!.neededMargin).toBe(4);
    expect(hintNeedMargin!.text).toContain('cách biệt ít nhất 4 điểm');

    const hintJustWin = computeKoGame4PointDiffHint({
      teamAName: 'Đội A',
      teamBName: 'Đội B',
      teamScoreA: 2,
      teamScoreB: 1,
      totalPointsA: 27,
      totalPointsB: 29,
      regularCompletedCount: 3,
      expectedKnockoutSubMatches: 4,
      targetScore: 11,
    });
    expect(hintJustWin).not.toBeNull();
    expect(hintJustWin!.text).toBe('Đội B chỉ cần thắng game 4 để vượt hiệu số');
  });
});
