import { describe, expect, it } from 'vitest';
import {
  computeRankingDeltas,
  formatExternalRankingScore,
  formatTopRankingsForZalo,
  normalizeRankingPlayerName,
  parseRawRankingTable,
  validateRankingSnapshotGuardrail,
} from '../external-rankings.js';

describe('external-rankings pure engine', () => {
  it('normalizes Vietnamese player names accurately including đ/Đ and accents', () => {
    expect(normalizeRankingPlayerName('  Nguyễn Anh Thắng ')).toBe('nguyen anh thang');
    expect(normalizeRankingPlayerName('Đỗ Minh Quân')).toBe('do minh quan');
    expect(normalizeRankingPlayerName('Trương Vinh Hiển')).toBe('truong vinh hien');
  });

  it('computes rank_delta, score_delta, and is_new_entry against previous snapshot', () => {
    const prev = [
      { rank: 1, player_name: 'Trương Vinh Hiển', country_code: 'VN', score_value: 6.275 },
      { rank: 2, player_name: 'Trịnh Linh Giang', country_code: 'VN', score_value: 6.255 },
      { rank: 3, player_name: 'Lý Hoàng Nam', country_code: 'VN', score_value: 6.205 },
    ];
    const curr = [
      { rank: 1, player_name: 'Lý Hoàng Nam', country_code: 'VN', score_value: 6.305 },
      { rank: 2, player_name: 'Trương Vinh Hiển', country_code: 'VN', score_value: 6.29 },
      { rank: 3, player_name: 'Vũ Hà Minh Đức', country_code: 'VN', score_value: 5.85 },
    ];

    const res = computeRankingDeltas(curr, prev);
    expect(res[0]).toMatchObject({
      prev_rank: 3,
      rank_delta: 2,
      score_delta: 0.1,
      is_new_entry: false,
    });
    expect(res[1]).toMatchObject({
      prev_rank: 1,
      rank_delta: -1,
      score_delta: 0.015,
      is_new_entry: false,
    });
    expect(res[2]).toMatchObject({
      prev_rank: null,
      rank_delta: null,
      is_new_entry: true,
    });
  });

  it('does not mark entries as is_new_entry on the very first snapshot', () => {
    const res = computeRankingDeltas(
      [
        { rank: 1, player_name: 'Ben Johns', country_code: 'US', score_value: 18450 },
        { rank: 2, player_name: 'Federico Staksrud', country_code: 'AR', score_value: 16920 },
      ],
      [],
    );
    expect(res[0]!.is_new_entry).toBe(false);
    expect(res[1]!.is_new_entry).toBe(false);
  });

  it('blocks guardrails on < 3 rows, >50% drop, duplicate ranks, or out-of-range DUPR rating', () => {
    const tooFew = validateRankingSnapshotGuardrail(
      [
        { rank: 1, player_name: 'A', score_value: 5.5 },
        { rank: 2, player_name: 'B', score_value: 5.4 },
      ],
      0,
      'rating',
    );
    expect(tooFew.valid).toBe(false);

    const sharpDrop = validateRankingSnapshotGuardrail(
      [
        { rank: 1, player_name: 'A', score_value: 5.5 },
        { rank: 2, player_name: 'B', score_value: 5.4 },
        { rank: 3, player_name: 'C', score_value: 5.3 },
      ],
      20,
      'rating',
    );
    expect(sharpDrop.valid).toBe(false);
    expect(sharpDrop.errors.join(' ')).toContain('50%');

    const badDupAndRange = validateRankingSnapshotGuardrail(
      [
        { rank: 1, player_name: 'A', score_value: 10.5 },
        { rank: 1, player_name: 'B', score_value: 5.4 },
        { rank: 3, player_name: 'C', score_value: 5.3 },
      ],
      0,
      'rating',
    );
    expect(badDupAndRange.valid).toBe(false);
    expect(badDupAndRange.errors.length).toBeGreaterThanOrEqual(2);
  });

  it('parses TSV and quoted CSV ranking tables for both rating and points', () => {
    const tsv = [
      'Hạng\tVĐV\tQuốc gia\tKhu vực\tChỉ số DUPR',
      '1\tTrương Vinh Hiển\tVN\tTP.HCM\t6.320',
      '2\tLý Hoàng Nam\tVN\tTây Ninh\t6,265',
      '3\tTrịnh Linh Giang\tVN\tHà Nội\t6.240',
    ].join('\n');
    const parsedRating = parseRawRankingTable(tsv, 'rating', 'VN');
    expect(parsedRating.entries).toHaveLength(3);
    expect(parsedRating.entries[1]).toMatchObject({
      rank: 2,
      player_name: 'Lý Hoàng Nam',
      country_code: 'VN',
      club_or_region: 'Tây Ninh',
      score_value: 6.265,
    });

    const csv = [
      'Rank,Player,Country,Points',
      '1,Ben Johns,US,"18,450"',
      '2,Federico Staksrud,AR,"16,920"',
      '3,Christian Alshon,US,"14,800"',
    ].join('\n');
    const parsedPoints = parseRawRankingTable(csv, 'points', 'US');
    expect(parsedPoints.entries).toHaveLength(3);
    expect(parsedPoints.entries[0]!.score_value).toBe(18450);
    expect(parsedPoints.entries[2]!.score_value).toBe(14800);
  });

  it('formats Top 10 Zalo share post cleanly in Vietnamese with medals and deltas', () => {
    const text = formatTopRankingsForZalo(
      {
        sourceName: 'DUPR Việt Nam',
        categoryKey: 'doubles_men',
        metricType: 'rating',
        asOfDate: '2026-12-16',
      },
      [
        { rank: 1, player_name: 'Trương Vinh Hiển', club_or_region: 'HCM', score_value: 6.32, rank_delta: 0 },
        { rank: 2, player_name: 'Lý Hoàng Nam', club_or_region: 'Tây Ninh', score_value: 6.265, rank_delta: 1 },
        { rank: 3, player_name: 'Vũ Hà Minh Đức', club_or_region: 'Hà Nội', score_value: 5.76, is_new_entry: true },
      ],
      10,
    );

    expect(text).toContain('TOP 3 DUPR VIỆT NAM — Đôi Nam');
    expect(text).toContain('Chốt dữ liệu: 16/12/2026');
    expect(text).toContain('🥇 Trương Vinh Hiển • HCM — 6.320');
    expect(text).toContain('🥈 Lý Hoàng Nam • Tây Ninh — 6.265 (▲+1)');
    expect(text).toContain('🥉 Vũ Hà Minh Đức • Hà Nội — 5.760 (Mới)');
    expect(text).toContain('https://www.pickgo.live/rankings');
    expect(formatExternalRankingScore(18450, 'points')).toBe('18.450');
  });
});
