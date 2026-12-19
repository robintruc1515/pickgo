import { describe, expect, it } from 'vitest';
import {
  computeRankingDeltas,
  formatExternalRankingScore,
  formatTopRankingsForZalo,
  mergeRankingEntryPages,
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

  it('parses full 50 rows from both CSV and multi-line Copy Card formats cleanly', () => {
    const csvRows = Array.from({ length: 50 }, (_, idx) => {
      const rank = idx + 1;
      const score = (6.5 - idx * 0.025).toFixed(3);
      return `${rank}, VĐV Số ${rank}, VN, CLB ${rank}, ${score}`;
    }).join('\n');

    const parsedCsv = parseRawRankingTable(csvRows, 'rating', 'VN');
    expect(parsedCsv.entries).toHaveLength(50);
    expect(parsedCsv.entries[0]!.rank).toBe(1);
    expect(parsedCsv.entries[49]!.rank).toBe(50);

    const cardRows = Array.from({ length: 50 }, (_, idx) => {
      const rank = idx + 1;
      const score = (18000 - idx * 150).toLocaleString('en-US');
      return `#${rank}\nTay Vợt Card ${rank}\nUS\n${score}`;
    }).join('\n');

    const parsedCards = parseRawRankingTable(cardRows, 'points', 'US');
    expect(parsedCards.delimiter).toBe('card_multiline');
    expect(parsedCards.entries).toHaveLength(50);
    expect(parsedCards.entries[47]).toMatchObject({
      rank: 48,
      player_name: 'Tay Vợt Card 48',
      country_code: 'US',
      score_value: 18000 - 47 * 150,
    });
  });

  it('merges paginated slices 1-25 and 26-50 into full 50 unique entries', () => {
    const page1 = Array.from({ length: 25 }, (_, i) => ({
      rank: i + 1,
      player_name: `VĐV ${i + 1}`,
      country_code: 'VN',
      score_value: 6.4 - i * 0.02,
      avatar_url: i === 0 ? 'https://cdn.pickgo.live/top1.webp' : null,
    }));
    const page2 = Array.from({ length: 25 }, (_, i) => ({
      rank: i + 26,
      player_name: `VĐV ${i + 26}`,
      country_code: 'VN',
      score_value: 5.9 - i * 0.02,
    }));

    const merged = mergeRankingEntryPages(page1, page2, 50);
    expect(merged).toHaveLength(50);
    expect(merged[0]!.rank).toBe(1);
    expect(merged[0]!.avatar_url).toBe('https://cdn.pickgo.live/top1.webp');
    expect(merged[49]!.rank).toBe(50);

    // Override rank 24 when same player moves from 25 -> 24
    const updated = mergeRankingEntryPages(merged, [
      { rank: 24, player_name: 'VĐV 25', country_code: 'VN', score_value: 6.01 },
    ], 50);
    expect(updated.filter((e) => e.player_name === 'VĐV 25')).toHaveLength(1);
    expect(updated.find((e) => e.player_name === 'VĐV 25')!.rank).toBe(24);
  });

  it('emits under_target_top_n warning without blocking when fewer than 50 rows and supports allowShrinkOverride', () => {
    const sample20 = Array.from({ length: 20 }, (_, i) => ({
      rank: i + 1,
      player_name: `Player ${i + 1}`,
      score_value: 10000 - i * 100,
    }));
    const warnResult = validateRankingSnapshotGuardrail(sample20, 0, 'points', { targetTopN: 50 });
    expect(warnResult.valid).toBe(true);
    expect(warnResult.warning_codes).toContain('under_target_top_n');
    expect(warnResult.warnings.join(' ')).toContain('20/50');

    const shrinkOverride = validateRankingSnapshotGuardrail(sample20.slice(0, 5), 40, 'points', {
      allowShrinkOverride: true,
    });
    expect(shrinkOverride.valid).toBe(true);
    expect(shrinkOverride.warning_codes).toContain('shrink_warning');
  });

  it('parses 500-row CSV with Vietnam provinces and merges 5 paginated slices into 500 unique entries', () => {
    const csv500 = [
      'Rank,Player,Country,Province,Rating',
      ...Array.from({ length: 500 }, (_, i) => {
        const rank = i + 1;
        const prov = i % 3 === 0 ? 'Quảng Nam' : i % 3 === 1 ? 'Bình Dương' : 'Hà Nội';
        const score = (6.8 - i * 0.005).toFixed(3);
        return `${rank},Tay Vợt ${rank},VN,"${prov}",${score}`;
      }),
    ].join('\n');

    const parsed = parseRawRankingTable(csv500, 'rating', 'VN');
    expect(parsed.entries).toHaveLength(500);
    expect(parsed.entries[0]).toMatchObject({ vn_province_code: 'da-nang', vn_region_code: 'central' });
    expect(parsed.entries[1]).toMatchObject({ vn_province_code: 'ho-chi-minh', vn_region_code: 'south' });
    expect(parsed.entries[2]).toMatchObject({ vn_province_code: 'ha-noi', vn_region_code: 'north' });
    expect(parsed.entries[499]!.rank).toBe(500);

    let acc: typeof parsed.entries = [];
    for (let start = 0; start < 500; start += 100) {
      acc = mergeRankingEntryPages(acc, parsed.entries.slice(start, start + 100), 500);
    }
    expect(acc).toHaveLength(500);
    expect(acc[0]!.rank).toBe(1);
    expect(acc[499]!.rank).toBe(500);
  });

  it('formats localized Zalo copy with local_rank and national rank reference', () => {
    const zalo = formatTopRankingsForZalo(
      {
        sourceName: 'DUPR Việt Nam',
        categoryKey: 'doubles_men',
        metricType: 'rating',
        asOfDate: '2026-12-19',
        locationLabel: 'Đà Nẵng',
      },
      [
        { rank: 14, local_rank: 1, player_name: 'Lê Minh', club_or_region: 'Đà Nẵng', score_value: 5.45 },
      ],
      10,
    );
    expect(zalo).toContain('TOP 1 DUPR VIỆT NAM — Đôi Nam (ĐÀ NẴNG)');
    expect(zalo).toContain('🥇 Lê Minh (#14 VN) • Đà Nẵng — 5.450');
  });
});
