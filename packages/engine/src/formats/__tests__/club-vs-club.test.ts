import { describe, expect, it } from 'vitest';
import {
  advanceRelayTurnHistory,
  computeClubVsClubSummary,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  evaluateTeamBattleRelayState,
  generateClubBattleCrossMatches,
  isClubVsClubBattleConfig,
  parseClubVsClubBattleConfig,
  validateClubBattleLineup,
  type ClubBattleLineupSlots,
  type ClubBattleRosterPlayer,
  type ClubBattleSubMatchSummaryInput,
} from '../club-vs-club.js';
import { normalizeWaterScoringRules } from '../../water/water-match.js';

function makeClubFixture(prefix: string): {
  roster: ClubBattleRosterPlayer[];
  slots: ClubBattleLineupSlots;
} {
  const roster: ClubBattleRosterPlayer[] = [
    { playerId: `${prefix}-m1`, name: `${prefix} Nam 1`, gender: 'male' },
    { playerId: `${prefix}-m2`, name: `${prefix} Nam 2`, gender: 'male' },
    { playerId: `${prefix}-m3`, name: `${prefix} Nam 3`, gender: 'male' },
    { playerId: `${prefix}-m4`, name: `${prefix} Nam 4`, gender: 'male' },
    { playerId: `${prefix}-m5`, name: `${prefix} Nam 5`, gender: 'male' },
    { playerId: `${prefix}-m6`, name: `${prefix} Nam 6`, gender: 'male' },
    { playerId: `${prefix}-f1`, name: `${prefix} Nữ 1`, gender: 'female' },
    { playerId: `${prefix}-f2`, name: `${prefix} Nữ 2`, gender: 'female' },
    { playerId: `${prefix}-f3`, name: `${prefix} Nữ 3`, gender: 'female' },
    { playerId: `${prefix}-f4`, name: `${prefix} Nữ 4`, gender: 'female' },
    { playerId: `${prefix}-f5`, name: `${prefix} Nữ 5`, gender: 'female' },
    { playerId: `${prefix}-f6`, name: `${prefix} Nữ 6`, gender: 'female' },
  ];

  // Every player participates in at most 2 categories among MD, WD, XD, MS
  const slots: ClubBattleLineupSlots = {
    MD1: [`${prefix}-m1`, `${prefix}-m2`], // MD
    MD2: [`${prefix}-m3`, `${prefix}-m4`], // MD
    MD3: [`${prefix}-m5`, `${prefix}-m6`], // MD
    WD1: [`${prefix}-f1`, `${prefix}-f2`], // WD
    WD2: [`${prefix}-f3`, `${prefix}-f4`], // WD
    WD3: [`${prefix}-f5`, `${prefix}-f6`], // WD
    XD1: [`${prefix}-m1`, `${prefix}-f1`], // XD (2nd cat)
    XD2: [`${prefix}-m2`, `${prefix}-f2`], // XD (2nd cat)
    XD3: [`${prefix}-m3`, `${prefix}-f3`], // XD (2nd cat)
    MS1: [`${prefix}-m5`], // MS (2nd cat)
    MS2: [`${prefix}-m6`], // MS (2nd cat)
  };

  return { roster, slots };
}

describe('Club vs Club + 75-Point Rally Team Battle Engine', () => {
  it('parses club_vs_club_battle config and normalizes 75-point rally scoring rules', () => {
    expect(isClubVsClubBattleConfig(DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG)).toBe(true);
    expect(isClubVsClubBattleConfig({ enabled: true, format_preset: 'mlb_mlp' })).toBe(false);

    const parsed = parseClubVsClubBattleConfig({
      enabled: true,
      format_preset: 'club_vs_club_battle',
      part2_team_battle: {
        turn_rule: 'delta_per_turn',
        points_per_turn: 6,
        target_score: 50,
        bonus_points: 7,
        tiebreak_on_draw: 'shared_draw',
      },
      tiebreak_18_18: 'extra_rally_11',
    });
    expect(parsed?.part1_slots).toEqual({ MD: 3, WD: 3, XD: 3, MS: 2 });
    expect(parsed?.part2_team_battle.turn_rule).toBe('delta_per_turn');
    expect(parsed?.part2_team_battle.target_score).toBe(50);
    expect(parsed?.part2_team_battle.points_per_turn).toBe(6);
    expect(parsed?.part2_team_battle.bonus_points).toBe(7);
    expect(parsed?.part2_team_battle.tiebreak_on_draw).toBe('shared_draw');
    expect(parsed?.tiebreak_18_18).toBe('shared_draw');

    const parsedDefault = parseClubVsClubBattleConfig({
      enabled: true,
      format_preset: 'club_vs_club_battle',
      tiebreak_18_18: 'extra_rally_11',
    });
    expect(parsedDefault?.part2_team_battle.turn_rule).toBe('fixed_milestone');
    expect(parsedDefault?.part2_team_battle.target_score).toBe(75);
    expect(parsedDefault?.part2_team_battle.points_per_turn).toBe(5);
    expect(parsedDefault?.part2_team_battle.bonus_points).toBe(5);
    expect(parsedDefault?.tiebreak_18_18).toBe('extra_rally_11');

    const rules = normalizeWaterScoringRules({
      scoring_mode: 'rally',
      rally_scoring: true,
      best_of_sets: 1,
      target_score: 75,
      win_by_two: false,
    });
    expect(rules.scoring_mode).toBe('rally');
    expect(rules.target_score).toBe(75);
    expect(rules.win_by_two).toBe(false);
  });

  it('validates 11-slot Part 1 lineup and blocks any player exceeding 2 categories', () => {
    const clubA = makeClubFixture('A');
    const valid = validateClubBattleLineup(clubA.roster, clubA.slots, 2);
    expect(valid.valid).toBe(true);
    expect(valid.categoryCountByPlayer['A-m1']).toBe(2); // MD + XD
    expect(valid.categoryCountByPlayer['A-m5']).toBe(2); // MD + MS

    // Put A-m1 (already in MD and XD) into MS1 -> 3rd category -> MUST FAIL
    const threeCats = validateClubBattleLineup(
      clubA.roster,
      { ...clubA.slots, MS1: ['A-m1'] },
      2,
    );
    expect(threeCats.valid).toBe(false);
    expect(threeCats.code).toBe('MAX_CATEGORIES_EXCEEDED');

    // Wrong gender in WD1
    const badGender = validateClubBattleLineup(
      clubA.roster,
      { ...clubA.slots, WD1: ['A-m4', 'A-f2'] },
      2,
    );
    expect(badGender.valid).toBe(false);
    expect(badGender.code).toBe('GENDER_MISMATCH');

    // Duplicate pair in same category
    const dupPair = validateClubBattleLineup(
      clubA.roster,
      { ...clubA.slots, MD2: ['A-m2', 'A-m1'] },
      2,
    );
    expect(dupPair.valid).toBe(false);
    expect(dupPair.code).toBe('DUPLICATE_PAIR');
  });

  it('generates exactly 31 Part 1 cross-matches (9 MD + 9 WD + 9 XD + 4 MS)', () => {
    const clubA = makeClubFixture('A');
    const clubB = makeClubFixture('B');
    const matches = generateClubBattleCrossMatches(clubA.slots, clubB.slots);

    expect(matches).toHaveLength(31);
    expect(matches.map((m) => m.slotOrder)).toEqual(
      Array.from({ length: 31 }, (_, i) => i + 1),
    );
    expect(matches.filter((m) => m.category === 'MD')).toHaveLength(9);
    expect(matches.filter((m) => m.category === 'WD')).toHaveLength(9);
    expect(matches.filter((m) => m.category === 'XD')).toHaveLength(9);
    expect(matches.filter((m) => m.category === 'MS')).toHaveLength(4);
  });

  it('tracks fixed_milestone turns (5, 10, 15...), caps final milestone at target_score, and supports Undo', () => {
    // Fallback estimation at 42-38 without turnHistory -> floor(42/5) = 8 completed -> Turn #9 = XD2 (index 2) chasing 45
    const est = evaluateTeamBattleRelayState(42, 38, []);
    expect(est.turnRule).toBe('fixed_milestone');
    expect(est.turnNumber).toBe(9);
    expect(est.currentMilestone).toBe(45);
    expect(est.currentCode).toBe('XD2');
    expect(est.currentLabel).toBe('Đôi nam nữ 2');
    expect(est.turnPointsA).toBe(2);

    let history = [] as ReturnType<typeof advanceRelayTurnHistory>['nextHistory'];

    // Turn 1 (MD, milestone 5): reaches 5-3 -> ends Turn 1, moves to Turn 2 (XD1, milestone 10)
    let step = advanceRelayTurnHistory(history, 5, 3);
    expect(step.justCompletedTurn?.turnNumber).toBe(1);
    expect(step.justCompletedTurn?.code).toBe('MD');
    expect(step.evaluation.turnNumber).toBe(2);
    expect(step.evaluation.currentCode).toBe('XD1');
    expect(step.evaluation.currentMilestone).toBe(10);
    history = step.nextHistory;

    // At 7-8 under fixed_milestone, neither side reached 10 yet -> stays in Turn 2 (XD1)
    step = advanceRelayTurnHistory(history, 7, 8);
    expect(step.justCompletedTurn).toBeNull();
    expect(step.evaluation.turnNumber).toBe(2);
    expect(step.evaluation.currentCode).toBe('XD1');
    expect(step.evaluation.currentMilestone).toBe(10);
    history = step.nextHistory;

    // Reaching 7-10 crosses milestone 10 -> ends Turn 2 (XD1), moves to Turn 3 (XD2, milestone 15)
    step = advanceRelayTurnHistory(history, 7, 10);
    expect(step.justCompletedTurn?.turnNumber).toBe(2);
    expect(step.justCompletedTurn?.code).toBe('XD1');
    expect(step.evaluation.turnNumber).toBe(3);
    expect(step.evaluation.currentCode).toBe('XD2');
    expect(step.evaluation.currentMilestone).toBe(15);
    history = step.nextHistory;

    // Evaluate turnEnded directly right at milestone 15 before pushing Turn 3
    const atMilestone15 = evaluateTeamBattleRelayState(15, 11, history);
    expect(atMilestone15.turnEnded).toBe(true);
    expect(atMilestone15.currentMilestone).toBe(15);

    // Undo across boundary 7-10 -> 7-9 rolls back cleanly to Turn 2 (XD1, milestone 10)
    const undoMid = advanceRelayTurnHistory(history, 7, 9);
    expect(undoMid.nextHistory).toHaveLength(1);
    expect(undoMid.evaluation.turnNumber).toBe(2);
    expect(undoMid.evaluation.currentCode).toBe('XD1');
    expect(undoMid.evaluation.currentMilestone).toBe(10);

    // Undo across Turn 1 boundary 5-3 -> 4-3 rolls back cleanly to Turn 1 (MD, milestone 5)
    const undoStart = advanceRelayTurnHistory(undoMid.nextHistory, 4, 3);
    expect(undoStart.nextHistory).toHaveLength(0);
    expect(undoStart.evaluation.turnNumber).toBe(1);
    expect(undoStart.evaluation.currentCode).toBe('MD');
    expect(undoStart.evaluation.currentMilestone).toBe(5);
    expect(undoStart.evaluation.turnPointsA).toBe(4);
    expect(undoStart.evaluation.turnPointsB).toBe(3);

    // Full 6-category fixed_milestone rotation -> wraps to Turn 7 (MD)
    history = advanceRelayTurnHistory([], 5, 3).nextHistory; // Turn 1 (5) -> XD1
    history = advanceRelayTurnHistory(history, 7, 10).nextHistory; // Turn 2 (10) -> XD2
    history = advanceRelayTurnHistory(history, 15, 11).nextHistory; // Turn 3 (15) -> WD
    history = advanceRelayTurnHistory(history, 20, 14).nextHistory; // Turn 4 (20) -> MS
    history = advanceRelayTurnHistory(history, 22, 25).nextHistory; // Turn 5 (25) -> WS
    step = advanceRelayTurnHistory(history, 30, 26); // Turn 6 (30) -> Turn 7 (MD)
    expect(step.justCompletedTurn?.code).toBe('WS');
    expect(step.evaluation.turnNumber).toBe(7);
    expect(step.evaluation.currentCode).toBe('MD');
    expect(step.evaluation.currentMilestone).toBe(35);

    // Custom 6-pt turns to 50 caps final milestone at 50
    const customCfg = {
      part2_team_battle: {
        ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle,
        turn_rule: 'fixed_milestone' as const,
        points_per_turn: 6,
        target_score: 50,
      },
    };
    const capEval = evaluateTeamBattleRelayState(49, 44, [], customCfg);
    expect(capEval.turnNumber).toBe(9); // 8 * 6 = 48 -> turn 9
    expect(capEval.currentMilestone).toBe(50);
    expect(capEval.turnEnded).toBe(false);

    // Final point 75-71 ends match
    const finalEval = evaluateTeamBattleRelayState(75, 71, step.nextHistory);
    expect(finalEval.isMatchComplete).toBe(true);
    expect(finalEval.turnEnded).toBe(true);
    expect(finalEval.winnerSide).toBe('a');
  });

  it('tracks delta_per_turn (+N pts within turn) rotation and supports Undo across boundaries', () => {
    const deltaCfg = {
      part2_team_battle: {
        ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle,
        turn_rule: 'delta_per_turn' as const,
        points_per_turn: 5,
        target_score: 75,
      },
    };

    // Advance cleanly through Turn 1..6 using delta_per_turn (turnStartA, turnStartB tracked per turn)
    let history = advanceRelayTurnHistory([], 5, 3, deltaCfg).nextHistory; // Turn 1 MD done -> XD1 (base 5, 3)
    let step = advanceRelayTurnHistory(history, 7, 8, deltaCfg); // Turn 2 XD1 done (B scored +5: 3->8) -> XD2 (base 7, 8)
    expect(step.justCompletedTurn?.code).toBe('XD1');
    expect(step.evaluation.turnRule).toBe('delta_per_turn');
    expect(step.evaluation.turnNumber).toBe(3);
    expect(step.evaluation.currentCode).toBe('XD2');
    expect(step.evaluation.turnBaseA).toBe(7);
    expect(step.evaluation.turnBaseB).toBe(8);
    expect(step.evaluation.turnPointsA).toBe(0);
    expect(step.evaluation.turnPointsB).toBe(0);
    history = step.nextHistory;

    // Undo from 7-8 back to 7-7 rolls back Turn 2 completion -> back to XD1 with 2/5 – 4/5
    const undoDelta = advanceRelayTurnHistory(history, 7, 7, deltaCfg);
    expect(undoDelta.nextHistory).toHaveLength(1);
    expect(undoDelta.evaluation.turnNumber).toBe(2);
    expect(undoDelta.evaluation.currentCode).toBe('XD1');
    expect(undoDelta.evaluation.turnBaseA).toBe(5);
    expect(undoDelta.evaluation.turnBaseB).toBe(3);
    expect(undoDelta.evaluation.turnPointsA).toBe(2);
    expect(undoDelta.evaluation.turnPointsB).toBe(4);
    expect(undoDelta.evaluation.turnEnded).toBe(false);

    // Check turnEnded directly at 7-8 given only Turn 1 history
    const directTurnEnd = evaluateTeamBattleRelayState(7, 8, undoDelta.nextHistory, deltaCfg);
    expect(directTurnEnd.turnEnded).toBe(true);
    expect(directTurnEnd.turnPointsB).toBe(5);

    // Complete Turns 3..6 -> wraps back to Turn 7 (MD)
    history = advanceRelayTurnHistory(history, 12, 10, deltaCfg).nextHistory; // Turn 3 XD2 done -> WD
    history = advanceRelayTurnHistory(history, 17, 13, deltaCfg).nextHistory; // Turn 4 WD done -> MS
    history = advanceRelayTurnHistory(history, 19, 18, deltaCfg).nextHistory; // Turn 5 MS done -> WS
    step = advanceRelayTurnHistory(history, 24, 20, deltaCfg); // Turn 6 WS done -> Turn 7 (MD)
    expect(step.justCompletedTurn?.code).toBe('WS');
    expect(step.evaluation.turnNumber).toBe(7);
    expect(step.evaluation.currentCode).toBe('MD');
  });

  it('aggregates 36 total points (31 Part 1 + 5 Part 2) and supports shared_draw and point-diff tiebreaks', () => {
    const part1: ClubBattleSubMatchSummaryInput[] = Array.from({ length: 31 }, (_, idx) => {
      const aWins = idx < 18;
      return {
        sub_code: `M_${idx + 1}`,
        status: 'confirmed',
        score_a: aWins ? 11 : 9,
        score_b: aWins ? 6 : 11,
        winner_side: aWins ? 'a' : 'b',
      };
    });

    // Team A won 18 Part 1 matches, Team B won 13 Part 1 matches + won Team Battle (+5) => 18 - 18!
    // Team A Part 1 diff: 18*(11-6) + 13*(9-11) = +90 - 26 = +64
    const summary = computeClubVsClubSummary(part1, {
      sub_code: 'TEAM_BATTLE_75',
      status: 'confirmed',
      score_a: 72,
      score_b: 75,
      winner_side: 'b',
    });

    expect(summary.part1WinsA).toBe(18);
    expect(summary.part1WinsB).toBe(13);
    expect(summary.part2BonusA).toBe(0);
    expect(summary.part2BonusB).toBe(5);
    expect(summary.totalPointsA).toBe(18);
    expect(summary.totalPointsB).toBe(18);
    expect(summary.maxTotalPoints).toBe(36);
    expect(summary.isTied18_18).toBe(true);
    expect(summary.resolvedByTiebreak).toBe(true);
    expect(summary.winnerSide).toBe('a');

    // shared_draw keeps winnerSide = null with tiebreak resolutionNote
    const sharedCfg = parseClubVsClubBattleConfig({
      enabled: true,
      format_preset: 'club_vs_club_battle',
      part2_team_battle: {
        tiebreak_on_draw: 'shared_draw',
      },
    })!;
    const sharedSummary = computeClubVsClubSummary(
      part1,
      {
        sub_code: 'TEAM_BATTLE_75',
        status: 'confirmed',
        score_a: 72,
        score_b: 75,
        winner_side: 'b',
      },
      sharedCfg,
    );
    expect(sharedSummary.isTied18_18).toBe(true);
    expect(sharedSummary.resolvedByTiebreak).toBe(true);
    expect(sharedSummary.winnerSide).toBeNull();
    expect(sharedSummary.resolutionNote).toContain('Công nhận kết quả hòa 2 CLB');
  });
});
