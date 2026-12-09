import { describe, expect, it } from 'vitest';
import {
  applyPickleballServeAction,
  checkPickleballSetStatus,
  extractPickleballLiveStateJson,
  getPickleballCallout,
  getPickleballCourtTokens,
  getPickleballServeCurve,
  initPickleballServeState,
} from '../serve-engine.js';
import { parseScoringRules } from '../../types.js';

const teamA = [
  { id: 'a1', name: 'Quyết' },
  { id: 'a2', name: 'Hiền' },
];
const teamB = [
  { id: 'b1', name: 'Chiến' },
  { id: 'b2', name: 'Diệu' },
];

describe('International Pickleball Serve Engine', () => {
  it('runs the full 6-phase 0-0-2 international doubles serve & box rotation accurately', () => {
    let s = initPickleballServeState({
      format: 'doubles',
      scoringRules: { scoring_mode: 'side_out', target_score: 11, win_by_two: false },
      teamA,
      teamB,
    });

    // Phase 1: 0 - 0 - 2 (Quyết serves from Right box to Chiến)
    let callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('0 - 0 - 2');
    expect(callout.info.serverName).toBe('Quyết');
    expect(callout.info.serverBox).toBe('right');
    expect(callout.info.receiverName).toBe('Chiến');

    // Phase 2: Team A scores -> 1 - 0 - 2, Team A swaps boxes (Quyết moves to Left, Hiền moves to Right)
    s = applyPickleballServeAction(s, { type: 'SERVING_SCORES' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('1 - 0 - 2');
    expect(callout.info.serverName).toBe('Quyết');
    expect(callout.info.serverBox).toBe('left');
    expect(callout.info.receiverName).toBe('Diệu');
    expect(s.positions.a.right_player_id).toBe('a2');
    expect(s.positions.a.left_player_id).toBe('a1');

    // Phase 3: Side-out -> 0 - 1 - 1 (Team B serves, Chiến in Right box is Server 1)
    s = applyPickleballServeAction(s, { type: 'SERVING_FAULT' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('0 - 1 - 1');
    expect(s.servingSide).toBe('b');
    expect(callout.info.serverName).toBe('Chiến');
    expect(callout.info.serverBox).toBe('right');

    // Phase 4: Fault on Server 1 -> 0 - 1 - 2 (Diệu becomes Server 2 in Left box)
    s = applyPickleballServeAction(s, { type: 'SERVING_FAULT' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('0 - 1 - 2');
    expect(callout.info.serverName).toBe('Diệu');
    expect(callout.info.serverBox).toBe('left');

    // Phase 5: Team B scores -> 1 - 1 - 2, Team B swaps boxes (Diệu moves to Right)
    s = applyPickleballServeAction(s, { type: 'SERVING_SCORES' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('1 - 1 - 2');
    expect(callout.info.serverName).toBe('Diệu');
    expect(callout.info.serverBox).toBe('right');
    expect(callout.info.receiverName).toBe('Hiền');

    // Phase 6: Side-out back to Team A -> 1 - 1 - 1, Hiền is in Right box so Hiền is Server 1!
    s = applyPickleballServeAction(s, { type: 'SERVING_FAULT' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('1 - 1 - 1');
    expect(s.servingSide).toBe('a');
    expect(callout.info.serverName).toBe('Hiền');
    expect(callout.info.serverBox).toBe('right');

    // UNDO restores Phase 5 cleanly
    s = applyPickleballServeAction(s, { type: 'UNDO' });
    callout = getPickleballCallout(s);
    expect(callout.formatted).toBe('1 - 1 - 2');
    expect(s.servingSide).toBe('b');
    expect(callout.info.serverName).toBe('Diệu');
  });

  it('positions tactical baseline vs kitchen tokens and builds diagonal SVG serve arc', () => {
    const s = initPickleballServeState({
      format: 'doubles',
      scoringRules: { scoring_mode: 'side_out', target_score: 11 },
      teamA,
      teamB,
    });

    const tokens = getPickleballCourtTokens(s);
    expect(tokens).toHaveLength(4);
    const server = tokens.find((t) => t.isServer);
    const receiver = tokens.find((t) => t.isReceiver);
    const recPartner = tokens.find((t) => t.isReceiverPartner);

    expect(server?.name).toBe('Quyết');
    expect(server?.xPct).toBe(9);
    expect(server?.yPct).toBe(75); // Left half Even/Right box = bottom 75%

    expect(receiver?.name).toBe('Chiến');
    expect(receiver?.xPct).toBe(91);
    expect(receiver?.yPct).toBe(25); // Right half Even/Right box = top 25%

    expect(recPartner?.name).toBe('Diệu');
    expect(recPartner?.xPct).toBe(69); // Tactical kitchen line!

    const curve = getPickleballServeCurve(tokens);
    expect(curve?.d).toContain('M ');
    expect(curve?.d).toContain(' Q 250 ');
  });

  it('supports Rally scoring, Singles even/odd placement, mid-swap alert, and hydration round-trip', () => {
    let s = initPickleballServeState({
      format: 'singles',
      scoringRules: { scoring_mode: 'rally', target_score: 11, win_by_two: true, cap_score: 15 },
      teamA: [teamA[0]],
      teamB: [teamB[0]],
    });

    expect(getPickleballCallout(s).formatted).toBe('0 - 0');
    expect(getPickleballCallout(s).info.serverBox).toBe('right');

    // Team B wins rally directly -> 0 - 1, Team B serves from Odd (left) box
    s = applyPickleballServeAction(s, { type: 'RALLY_POINT', side: 'b' });
    expect(s.servingSide).toBe('b');
    expect(getPickleballCallout(s).formatted).toBe('1 - 0');
    expect(getPickleballCallout(s).info.serverBox).toBe('left');

    // Live state JSON round-trip
    const liveJson = extractPickleballLiveStateJson(s);
    const hydrated = initPickleballServeState({
      format: 'singles',
      scoringRules: { scoring_mode: 'rally', target_score: 11, win_by_two: true, cap_score: 15 },
      teamA: [teamA[0]],
      teamB: [teamB[0]],
      sets: s.sets,
      initialLiveState: liveJson,
    });
    expect(hydrated.servingSide).toBe('b');
    expect(hydrated.sets[0]?.score_b).toBe(1);

    // Check mid-game swap banner at 6 points
    let midState = hydrated;
    for (let i = 0; i < 5; i += 1) {
      midState = applyPickleballServeAction(midState, { type: 'RALLY_POINT', side: 'b' });
    }
    const status = checkPickleballSetStatus(midState);
    expect(status.showMidSwap).toBe(true);
    expect(status.halfMark).toBe(6);

    // 21-point game (e.g. MLB Dreambreaker) swaps at 11, not at 6
    let s21 = initPickleballServeState({
      format: 'singles',
      scoringRules: { scoring_mode: 'rally', target_score: 21, win_by_two: true, best_of_sets: 1 },
      teamA,
      teamB,
    });
    for (let i = 0; i < 6; i += 1) {
      s21 = applyPickleballServeAction(s21, { type: 'RALLY_POINT', side: 'a' });
    }
    expect(checkPickleballSetStatus(s21).halfMark).toBe(11);
    expect(checkPickleballSetStatus(s21).showMidSwap).toBe(false);
    for (let i = 0; i < 5; i += 1) {
      s21 = applyPickleballServeAction(s21, { type: 'RALLY_POINT', side: 'a' });
    }
    expect(checkPickleballSetStatus(s21).showMidSwap).toBe(true);
  });

  it('reconfigures scoringMode, targetScore, winByTwo, capScore, and bestOfSets via UPDATE_RULE and parseScoringRules', () => {
    let s = initPickleballServeState({
      format: 'doubles',
      scoringRules: { scoring_mode: 'side_out', target_score: 11, win_by_two: false, best_of_sets: 1 },
      teamA,
      teamB,
    });
    expect(s.bestOfSets).toBe(1);
    expect(s.scoringMode).toBe('side_out');

    s = applyPickleballServeAction(s, {
      type: 'UPDATE_RULE',
      scoringMode: 'rally',
      targetScore: 15,
      winByTwo: true,
      capScore: 17,
      bestOfSets: 3,
    });
    expect(s.scoringMode).toBe('rally');
    expect(s.targetScore).toBe(15);
    expect(s.winByTwo).toBe(true);
    expect(s.capScore).toBe(17);
    expect(s.bestOfSets).toBe(3);

    const parsed = parseScoringRules({
      rally_scoring: true,
      target_score: 21,
      win_by_two: true,
      best_of_sets: 3,
      cap_score: 23,
    });
    expect(parsed.pointsToWin).toBe(21);
    expect(parsed.mustWinByTwo).toBe(true);
    expect(parsed.gamesPerMatch).toBe(3);
    expect(parsed.maxPoints).toBe(23);
    expect(parsed.rallyScoring).toBe(true);
  });
});
