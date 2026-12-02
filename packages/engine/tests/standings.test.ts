// ============================================================================
// Tests: Standings – Bảng xếp hạng Round-Robin
// ============================================================================

import { describe, it, expect } from 'vitest';
import { computeStandings } from '../src/ranking/standings.js';
import {
  createUUID,
  type UUID,
  type Match,
  type ScoringRules,
  type GameScore,
  DEFAULT_SCORING_RULES,
  HEAD_TO_HEAD_FIRST_TIE_BREAKERS,
  parseScoringRules,
} from '../src/types.js';

const groupId = createUUID();
const catId = 'cat-1' as UUID;
const tourId = 'tour-1' as UUID;

/** Helper: tạo 1 trận hoàn thành */
function completedMatch(
  t1: UUID,
  t2: UUID,
  scores: GameScore[],
  winnerId: UUID,
  overrides: Partial<Match> = {},
): Match {
  return {
    id: createUUID(),
    categoryId: catId,
    tournamentId: tourId,
    groupId,
    bracketPosition: null,
    round: 1,
    matchIndex: 0,
    team1Id: t1,
    team2Id: t2,
    scores,
    winnerId,
    loserId: winnerId === t1 ? t2 : t1,
    status: 'completed',
    courtId: null,
    scheduledTime: null,
    startedAt: null,
    completedAt: null,
    walkover: false,
    walkoverWinnerId: null,
    feederMatch1Id: null,
    feederMatch2Id: null,
    feederMatch1Slot: 'winner',
    feederMatch2Slot: 'winner',
    ...overrides,
  };
}

function gs(game: number, s1: number, s2: number): GameScore {
  return { game, team1Score: s1, team2Score: s2 };
}

describe('computeStandings – basic', () => {
  it('3 đội: A thắng B, B thắng C, A thắng C → A > B > C', () => {
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 11, 7)], a),   // A thắng B 2-0
      completedMatch(b, c, [gs(1, 11, 9), gs(2, 11, 8)], b),   // B thắng C 2-0
      completedMatch(a, c, [gs(1, 11, 3), gs(2, 11, 6)], a),   // A thắng C 2-0
    ];

    const result = computeStandings(matches, groupId, [a, b, c], DEFAULT_SCORING_RULES);

    expect(result.standings).toHaveLength(3);
    expect(result.standings[0].teamId).toBe(a);
    expect(result.standings[0].rank).toBe(1);
    expect(result.standings[0].won).toBe(2);
    expect(result.standings[0].standingPoints).toBe(2); // 2 wins * 1 pt

    expect(result.standings[1].teamId).toBe(b);
    expect(result.standings[1].rank).toBe(2);

    expect(result.standings[2].teamId).toBe(c);
    expect(result.standings[2].rank).toBe(3);
    expect(result.standings[2].standingPoints).toBe(0);
  });

  it('tính game diff và point diff chính xác', () => {
    const [a, b] = [createUUID(), createUUID()];

    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 7, 11), gs(3, 11, 9)], a),
    ];

    const result = computeStandings(matches, groupId, [a, b], DEFAULT_SCORING_RULES);

    const aStanding = result.standings.find(s => s.teamId === a)!;
    expect(aStanding.gamesWon).toBe(2);
    expect(aStanding.gamesLost).toBe(1);
    expect(aStanding.gameDiff).toBe(1);
    expect(aStanding.pointsScored).toBe(29);     // 11+7+11
    expect(aStanding.pointsConceded).toBe(25);    // 5+11+9
    expect(aStanding.pointsDiff).toBe(4);

    const bStanding = result.standings.find(s => s.teamId === b)!;
    expect(bStanding.gamesWon).toBe(1);
    expect(bStanding.gamesLost).toBe(2);
    expect(bStanding.gameDiff).toBe(-1);
  });
});

describe('computeStandings – tiebreakers', () => {
  it('2 đội đồng hạng → head-to-head', () => {
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    // Scenario: A thắng B, B thắng C, C thắng A → mỗi đội 1 thắng 1 thua
    // → 3 đội cùng 2 điểm → tiebreaker cần thiết
    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 11, 7)], a),   // A thắng B
      completedMatch(b, c, [gs(1, 11, 9), gs(2, 11, 8)], b),   // B thắng C
      completedMatch(c, a, [gs(1, 11, 3), gs(2, 11, 6)], c),   // C thắng A
    ];

    const result = computeStandings(matches, groupId, [a, b, c], DEFAULT_SCORING_RULES);

    // All 3 teams: 1 win, 1 loss → 1 point each → need resolution
    expect(result.standings).toHaveLength(3);
    result.standings.forEach(s => expect(s.standingPoints).toBe(1));

    // Should have mini-table resolution for all 3
    expect(result.miniTableResolutions.length).toBeGreaterThanOrEqual(1);
  });

  it('3 đội đồng hạng → mini-table resolution', () => {
    const [a, b, c, d] = [createUUID(), createUUID(), createUUID(), createUUID()];

    // Vòng tròn:
    // A thắng B (2-0: 11-5, 11-6)
    // B thắng C (2-0: 11-7, 11-8)
    // C thắng A (2-0: 11-9, 11-9)
    // D thua tất cả
    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 11, 6)], a),
      completedMatch(b, c, [gs(1, 11, 7), gs(2, 11, 8)], b),
      completedMatch(c, a, [gs(1, 11, 9), gs(2, 11, 9)], c),
      completedMatch(a, d, [gs(1, 11, 2), gs(2, 11, 3)], a),
      completedMatch(b, d, [gs(1, 11, 1), gs(2, 11, 2)], b),
      completedMatch(c, d, [gs(1, 11, 4), gs(2, 11, 5)], c),
    ];

    const result = computeStandings(
      matches,
      groupId,
      [a, b, c, d],
      DEFAULT_SCORING_RULES,
    );

    // A, B, C: each has 2 wins, 1 loss → 4 points
    // D: 0 wins → rank 4
    expect(result.standings[3].teamId).toBe(d);

    // Mini-table between A, B, C:
    // In mini-table: A beat B, B beat C, C beat A → still circular
    // Falls back to game diff, point diff, etc.
    expect(result.miniTableResolutions.length).toBeGreaterThanOrEqual(1);
    const resolution = result.miniTableResolutions.find(
      r => r.teamIds.length === 3,
    );
    expect(resolution).toBeDefined();
  });
});

describe('computeStandings – walkover policies', () => {
  it('default_score: walkover counts as normal win', () => {
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    const rules: ScoringRules = {
      ...DEFAULT_SCORING_RULES,
      walkoverPolicy: 'default_score',
      walkoverScore: [11, 0],
    };

    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 11, 7)], a),
      completedMatch(a, c, [gs(1, 11, 0), gs(2, 11, 0)], a, {
        status: 'walkover',
        walkover: true,
        walkoverWinnerId: a,
      }),
      completedMatch(b, c, [gs(1, 11, 0), gs(2, 11, 0)], b, {
        status: 'walkover',
        walkover: true,
        walkoverWinnerId: b,
      }),
    ];

    const result = computeStandings(matches, groupId, [a, b, c], rules);

    // A: 2 wins → rank 1
    expect(result.standings[0].teamId).toBe(a);
    // B: 1 win, 1 loss → rank 2
    expect(result.standings[1].teamId).toBe(b);
    // C: 0 wins → rank 3
    expect(result.standings[2].teamId).toBe(c);
  });

  it('remove_results: loại bỏ trận của đội bỏ cuộc', () => {
    const [a, b, c] = [createUUID(), createUUID(), createUUID()];

    const rules: ScoringRules = {
      ...DEFAULT_SCORING_RULES,
      walkoverPolicy: 'remove_results',
    };

    // C bỏ cuộc → walkover cho A và B
    // A đã đấu B trước đó: B thắng A
    const matches = [
      completedMatch(b, a, [gs(1, 11, 9), gs(2, 11, 8)], b),
      completedMatch(a, c, [gs(1, 11, 0), gs(2, 11, 0)], a, {
        status: 'walkover',
        walkover: true,
        walkoverWinnerId: a,
      }),
      completedMatch(b, c, [gs(1, 11, 0), gs(2, 11, 0)], b, {
        status: 'walkover',
        walkover: true,
        walkoverWinnerId: b,
      }),
    ];

    const result = computeStandings(matches, groupId, [a, b, c], rules);

    // C's matches removed → only B vs A counts
    // B: 1 win → rank 1
    // A: 1 loss → rank 2
    // C: 0 played → rank 3
    expect(result.standings[0].teamId).toBe(b);
    expect(result.standings[0].played).toBe(1);
    expect(result.standings[1].teamId).toBe(a);
    expect(result.standings[1].played).toBe(1);
    expect(result.standings[2].teamId).toBe(c);
    expect(result.standings[2].played).toBe(0);
  });
});

describe('computeStandings – edge cases', () => {
  it('không có trận nào hoàn thành → tất cả 0 điểm', () => {
    const [a, b] = [createUUID(), createUUID()];
    const result = computeStandings([], groupId, [a, b], DEFAULT_SCORING_RULES);

    expect(result.standings).toHaveLength(2);
    result.standings.forEach(s => {
      expect(s.played).toBe(0);
      expect(s.standingPoints).toBe(0);
    });
  });

  it('chỉ tính trận trong đúng groupId', () => {
    const [a, b] = [createUUID(), createUUID()];
    const otherGroup = createUUID();

    const matches = [
      completedMatch(a, b, [gs(1, 11, 5), gs(2, 11, 7)], a, { groupId: otherGroup }),
    ];

    const result = computeStandings(matches, groupId, [a, b], DEFAULT_SCORING_RULES);

    // Trận ở group khác → không tính
    expect(result.standings[0].played).toBe(0);
  });
});

describe('computeStandings – dynamic tie_breakers & parseScoringRules', () => {
  it('mặc định ưu tiên point_diff trước head_to_head_mini_table (Quyết-Hiền +26 xếp trên Chiến-Diệu +21)', () => {
    const [quyetHien, chienDieu, hungXinh, loiThao] = [
      createUUID(),
      createUUID(),
      createUUID(),
      createUUID(),
    ];

    // Chiến-Diệu thắng Quyết-Hiền sát nút (15-14), nhưng Quyết-Hiền thắng đậm hơn ở các trận khác
    // Cả 2 cùng 2 thắng 1 thua (2 điểm).
    const matches = [
      completedMatch(chienDieu, quyetHien, [gs(1, 15, 14)], chienDieu),
      completedMatch(quyetHien, hungXinh, [gs(1, 15, 2)], quyetHien),
      completedMatch(quyetHien, loiThao, [gs(1, 15, 3)], quyetHien),
      completedMatch(chienDieu, loiThao, [gs(1, 15, 10)], chienDieu),
      completedMatch(hungXinh, chienDieu, [gs(1, 15, 11)], hungXinh),
      completedMatch(hungXinh, loiThao, [gs(1, 11, 15)], loiThao),
    ];

    // Mode A (mặc định: point_diff trước)
    const defaultResult = computeStandings(
      matches,
      groupId,
      [quyetHien, chienDieu, hungXinh, loiThao],
      DEFAULT_SCORING_RULES,
    );
    expect(defaultResult.standings[0].teamId).toBe(quyetHien);
    expect(defaultResult.standings[0].standingPoints).toBe(2);
    expect(defaultResult.standings[1].teamId).toBe(chienDieu);
    expect(defaultResult.miniTableResolutions[0]?.method).toBe('point_diff');

    // Mode B (head_to_head_mini_table trước)
    const h2hFirstResult = computeStandings(
      matches,
      groupId,
      [quyetHien, chienDieu, hungXinh, loiThao],
      DEFAULT_SCORING_RULES,
      { tie_breakers: HEAD_TO_HEAD_FIRST_TIE_BREAKERS },
    );
    expect(h2hFirstResult.standings[0].teamId).toBe(chienDieu);
    expect(h2hFirstResult.standings[1].teamId).toBe(quyetHien);
    expect(h2hFirstResult.miniTableResolutions[0]?.method).toBe('head_to_head');
  });

  it('parseScoringRules hỗ trợ cả snake_case lẫn camelCase và mặc định winPoints = 1', () => {
    const parsedDefault = parseScoringRules(null);
    expect(parsedDefault.winPoints).toBe(1);
    expect(parsedDefault.lossPoints).toBe(0);

    const parsedSnake = parseScoringRules({
      win_points: 3,
      loss_points: 1,
      points_to_win: 15,
      tie_breakers: ['ranking_points', 'head_to_head_mini_table', 'point_diff'],
    });
    expect(parsedSnake.winPoints).toBe(3);
    expect(parsedSnake.lossPoints).toBe(1);
    expect(parsedSnake.pointsToWin).toBe(15);
    expect(parsedSnake.tieBreakers).toEqual([
      'ranking_points',
      'head_to_head_mini_table',
      'point_diff',
    ]);
  });

  it('khi chưa đấu trận nào (played === 0, 0 điểm) → needsPlayoffOrDraw === false cho 100% các đội và không sinh miniTableResolutions', () => {
    const teams = Array.from({ length: 16 }, () => createUUID());
    const result = computeStandings([], groupId, teams, DEFAULT_SCORING_RULES);

    expect(result.standings).toHaveLength(16);
    expect(result.miniTableResolutions).toHaveLength(0);
    for (const s of result.standings) {
      expect(s.played).toBe(0);
      expect(s.standingPoints).toBe(0);
      expect(s.needsPlayoffOrDraw).toBe(false);
      expect(s.tieBreakNote).toBe('Chưa thi đấu');
    }
  });
});
