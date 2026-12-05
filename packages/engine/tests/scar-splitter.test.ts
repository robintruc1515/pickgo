import { describe, expect, it } from 'vitest';
import { computeScarCostSplit, formatScarZaloSummary } from '../src/finance/scar-splitter.js';

describe('computeScarCostSplit', () => {
  it('1. splits 500.000đ proportionally across scars when baseFeeVnd = 0', () => {
    const result = computeScarCostSplit({
      totalCostVnd: 500_000,
      baseFeeVnd: 0,
      roundingMode: 'host_absorbs',
      participants: [
        { playerId: 'p1', name: 'An', rsvpStatus: 'checked_in', totalScars: 0, matchesPlayed: 3 },
        { playerId: 'p2', name: 'Bình', rsvpStatus: 'checked_in', totalScars: 1, matchesPlayed: 3 },
        { playerId: 'p3', name: 'Cường', rsvpStatus: 'checked_in', totalScars: 2, matchesPlayed: 3 },
        { playerId: 'p4', name: 'Dũng', rsvpStatus: 'checked_in', totalScars: 2, matchesPlayed: 3 },
        { playerId: 'p5', name: 'Hùng HD', rsvpStatus: 'checked_in', totalScars: 5, matchesPlayed: 4 },
        { playerId: 'p6', name: 'Khánh', rsvpStatus: 'declined', totalScars: 0, matchesPlayed: 0 },
      ],
    });

    expect(result.mode).toBe('scar_proportional');
    expect(result.totalScars).toBe(10);
    expect(result.costPerScarRoundedVnd).toBe(50_000);
    expect(result.totalProjectedVnd).toBe(500_000);
    expect(result.participants).toHaveLength(5);

    const byId = Object.fromEntries(result.participants.map((p) => [p.playerId, p]));
    expect(byId.p1?.amountDueVnd).toBe(0);
    expect(byId.p2?.amountDueVnd).toBe(50_000);
    expect(byId.p3?.amountDueVnd).toBe(100_000);
    expect(byId.p5?.amountDueVnd).toBe(250_000);
  });

  it('2. waives payment (0đ) for 0-scar undefeated player when baseFeeVnd = 0', () => {
    const result = computeScarCostSplit({
      totalCostVnd: 300_000,
      participants: [
        { playerId: 'ace', name: 'Bất Bại', rsvpStatus: 'checked_in', totalScars: 0, matchesWon: 4 },
        { playerId: 'b', name: 'Bình', rsvpStatus: 'checked_in', totalScars: 3 },
        { playerId: 'c', name: 'Chi', rsvpStatus: 'checked_in', totalScars: 3 },
      ],
    });

    const ace = result.participants.find((p) => p.playerId === 'ace');
    expect(ace?.amountDueVnd).toBe(0);
    expect(ace?.isWaived).toBe(true);
    expect(ace?.isUndefeated).toBe(true);
    expect(ace?.vietQrImageUrl).toBeNull();
  });

  it('3. applies optional baseFeeVnd minimum court fee before scar split', () => {
    const result = computeScarCostSplit({
      totalCostVnd: 500_000,
      baseFeeVnd: 30_000,
      roundingMode: 'host_absorbs',
      participants: [
        { playerId: 'p1', name: 'An', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p2', name: 'Bình', rsvpStatus: 'checked_in', totalScars: 2 },
        { playerId: 'p3', name: 'Cường', rsvpStatus: 'checked_in', totalScars: 2 },
        { playerId: 'p4', name: 'Dũng', rsvpStatus: 'checked_in', totalScars: 2 },
      ],
    });

    // 4 * 30.000 = 120.000 base fee, remaining = 380.000 across 6 scars -> 63.333 / scar -> 63.000
    const byId = Object.fromEntries(result.participants.map((p) => [p.playerId, p]));
    expect(byId.p1?.amountDueVnd).toBe(30_000);
    expect(byId.p1?.isWaived).toBe(false);
    expect(byId.p2?.amountDueVnd).toBe(157_000); // round(30.000 + 126.666.6)
  });

  it('4. adjusts max_scar_player so totalProjectedVnd equals totalCostVnd 100% and updates VietQR', () => {
    const result = computeScarCostSplit({
      totalCostVnd: 500_000,
      roundingMode: 'max_scar_player',
      hostBank: {
        bankBin: '970415',
        accountNo: '1000123456',
        accountName: 'NGUYEN VAN HOST',
      },
      participants: [
        { playerId: 'p1', name: 'An', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p2', name: 'Bình', rsvpStatus: 'checked_in', totalScars: 1 },
        { playerId: 'p3', name: 'Cường', rsvpStatus: 'checked_in', totalScars: 2 },
        { playerId: 'p4', name: 'Hùng HD', rsvpStatus: 'checked_in', totalScars: 4 },
      ],
    });

    // 500.000 / 7 = 71.428.57 -> 71k, 143k, 286k = 500k (or let's test an uneven sum like 410.000 / 7)
    expect(result.totalProjectedVnd).toBe(500_000);
    expect(result.roundingDiffVnd).toBe(0);

    const uneven = computeScarCostSplit({
      totalCostVnd: 500_000,
      roundingMode: 'max_scar_player',
      hostBank: {
        bankBin: '970415',
        accountNo: '1000123456',
      },
      participants: [
        { playerId: 'p1', name: 'An', rsvpStatus: 'checked_in', totalScars: 1 },
        { playerId: 'p2', name: 'Bình', rsvpStatus: 'checked_in', totalScars: 1 },
        { playerId: 'p3', name: 'Hùng HD', rsvpStatus: 'checked_in', totalScars: 1 },
      ],
    });

    // 500.000 / 3 = 166.666 -> 167k * 3 = 501k -> adjust -1k on highest -> 166k -> sum = 500k exact!
    expect(uneven.totalProjectedVnd).toBe(500_000);
    expect(uneven.roundingDiffVnd).toBe(0);
    const adjusted = uneven.participants.find((p) => p.roundingAdjustmentVnd !== 0);
    expect(adjusted?.roundingAdjustmentVnd).toBe(-1000);
    expect(adjusted?.vietQrImageUrl).toContain('amount=166000');
  });

  it('5. falls back to even split when totalScars === 0 and formats clean App-Store-safe Zalo recap', () => {
    const result = computeScarCostSplit({
      totalCostVnd: 600_000,
      participants: [
        { playerId: 'p1', name: 'Hưng HD', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p2', name: 'Minh Anh', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p3', name: 'Tuấn', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p4', name: 'Long', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p5', name: 'Huy', rsvpStatus: 'checked_in', totalScars: 0 },
        { playerId: 'p6', name: 'Khôi', rsvpStatus: 'checked_in', totalScars: 0 },
      ],
    });

    expect(result.mode).toBe('even_fallback');
    expect(result.totalScars).toBe(0);
    expect(result.participants.every((p) => p.amountDueVnd === 100_000)).toBe(true);
    expect(result.participants[0]?.transferMemo).toMatch(/^KIEMSEO [A-Za-z0-9]+ chiadeu$/);

    const recap = formatScarZaloSummary({
      sessionTitle: 'Kèo Tối Thứ 5',
      location: 'Sân 123 Cầu Giấy',
      totalMatches: 0,
      split: result,
    });
    expect(recap).toContain('GIAO LƯU KIẾM SẸO — CHIA CHI PHÍ SÂN BÓNG');
    expect(recap).toContain('600.000đ');
  });
});
