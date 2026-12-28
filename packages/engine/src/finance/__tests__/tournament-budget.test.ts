import { describe, expect, it } from 'vitest';
import {
  buildTournamentBudgetCsv,
  calculateTournamentBudgetSummary,
  evaluateTournamentLedgerRow,
  formatLedgerVariancePreviewVi,
  type TournamentLedgerItemInput,
} from '../tournament-budget.js';

describe('tournament-budget engine', () => {
  it('marks an expense matching planned amount as on_budget', () => {
    const row = evaluateTournamentLedgerRow({
      type: 'expense',
      category: 'referee_fee',
      description: 'Thù lao trọng tài',
      planned_amount: 1_500_000,
      actual_amount: 1_500_000,
    });
    expect(row.rowStatus).toBe('on_budget');
    expect(row.variance).toBe(0);
    expect(row.variancePct).toBe(0);
    expect(row.projectedAmount).toBe(1_500_000);
  });

  it('flags over-budget expense with exact positive variance and percentage', () => {
    const row = evaluateTournamentLedgerRow({
      type: 'expense',
      category: 'court_rental',
      description: 'Thuê sân thi đấu',
      planned_amount: 4_000_000,
      actual_amount: 4_500_000,
    });
    expect(row.rowStatus).toBe('over_budget');
    expect(row.variance).toBe(500_000);
    expect(row.variancePct).toBe(12.5);
    expect(row.rowStatusLabelVi).toBe('Vượt dự tính');
  });

  it('flags under-budget savings accurately', () => {
    const row = evaluateTournamentLedgerRow({
      type: 'expense',
      category: 'water_fruit',
      description: 'Nước uống',
      planned_amount: 1_000_000,
      actual_amount: 700_000,
    });
    expect(row.rowStatus).toBe('under_budget');
    expect(row.variance).toBe(-300_000);
    expect(row.variancePct).toBe(-30);
    expect(row.rowStatusLabelVi).toBe('Tiết kiệm');
  });

  it('flags unplanned expense when planned_amount is 0 and actual_amount > 0', () => {
    const row = evaluateTournamentLedgerRow({
      type: 'expense',
      category: 'medical_logistics',
      description: 'Phát sinh băng keo thể thao',
      planned_amount: 0,
      actual_amount: 300_000,
    });
    expect(row.rowStatus).toBe('unplanned');
    expect(row.variance).toBe(300_000);
    expect(row.variancePct).toBeNull();
    expect(row.rowStatusLabelVi).toBe('Phát sinh mới');
  });

  it('handles cancelled planned expense with actual_amount = 0 as savings', () => {
    const row = evaluateTournamentLedgerRow({
      type: 'expense',
      category: 'gala_party',
      description: 'Tiệc Gala bị hủy',
      planned_amount: 2_000_000,
      actual_amount: 0,
    });
    expect(row.rowStatus).toBe('under_budget');
    expect(row.variance).toBe(-2_000_000);
    expect(row.projectedAmount).toBe(0);
    expect(row.rowStatusLabelVi).toBe('Đã hủy chi');
  });

  it('isolates in-kind sponsorships from cash flow totals', () => {
    const items: TournamentLedgerItemInput[] = [
      {
        type: 'income',
        category: 'entry_fee',
        is_in_kind: false,
        description: 'Lệ phí VĐV',
        planned_amount: 10_000_000,
        actual_amount: 10_000_000,
      },
      {
        type: 'income',
        category: 'in_kind_sponsorship',
        is_in_kind: true,
        description: 'Tài trợ 20 hộp bóng',
        planned_amount: 5_000_000,
        actual_amount: 6_000_000,
      },
      {
        type: 'expense',
        category: 'court_rental',
        is_in_kind: false,
        description: 'Thuê sân',
        planned_amount: 4_000_000,
        actual_amount: 4_000_000,
      },
    ];

    const summary = calculateTournamentBudgetSummary(items);
    expect(summary.plannedIncome).toBe(10_000_000);
    expect(summary.actualIncome).toBe(10_000_000);
    expect(summary.actualBalance).toBe(6_000_000);
    expect(summary.inKindTotalPlanned).toBe(5_000_000);
    expect(summary.inKindTotalActual).toBe(6_000_000);
    // In-kind must not pollute cash categories
    expect(summary.byCategory.some((c) => c.category === 'in_kind_sponsorship')).toBe(false);
  });

  it('computes accurate projectedFinalBalance when half the items are still pending actuals', () => {
    const items: TournamentLedgerItemInput[] = [
      {
        type: 'income',
        category: 'entry_fee',
        description: 'Lệ phí VĐV',
        planned_amount: 12_000_000,
        actual_amount: 8_000_000,
      },
      {
        type: 'expense',
        category: 'court_rental',
        description: 'Thuê sân',
        planned_amount: 4_000_000,
        actual_amount: 4_500_000,
      },
      {
        type: 'expense',
        category: 'cash_prize',
        description: 'Tiền thưởng',
        planned_amount: 5_000_000,
        actual_amount: null,
      },
      {
        type: 'expense',
        category: 'other',
        description: 'Mua băng đá phát sinh',
        planned_amount: 0,
        actual_amount: 300_000,
      },
    ];

    const summary = calculateTournamentBudgetSummary(items);
    expect(summary.plannedBalance).toBe(3_000_000); // 12M - 9M
    expect(summary.actualBalance).toBe(3_200_000); // 8M - 4.8M
    // Projected = max(12M, 8M) - (4.5M + 5M + 0.3M) = 12M - 9.8M = 2.2M
    expect(summary.projectedFinalBalance).toBe(2_200_000);
    expect(summary.pendingExpenseCount).toBe(1);
    expect(summary.unplannedExpenseTotal).toBe(300_000);
    expect(summary.overBudgetOrUnplannedCount).toBe(2);
  });

  it('exports UTF-8 BOM CSV with Vietnamese headers and formula injection protection', () => {
    const csv = buildTournamentBudgetCsv([
      {
        type: 'expense',
        category: 'court_rental',
        description: '=SUM(A1:A2) Sân số 1',
        planned_amount: 4_000_000,
        actual_amount: 4_500_000,
        note: 'Có hóa đơn VAT',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Loại,Hạng mục,Tên khoản,Dự tính (đ),Thực tế (đ),Chênh lệch (đ),Trạng thái,Hiện vật,Ghi chú');
    expect(csv).toContain("'=SUM(A1:A2) Sân số 1");
    expect(csv).toContain('4000000,4500000,500000,Vượt dự tính,Tiền mặt,Có hóa đơn VAT');
  });

  it('formats live variance preview message cleanly for form UX', () => {
    expect(formatLedgerVariancePreviewVi('expense', 4_000_000, 4_500_000).tone).toBe('bad');
    expect(formatLedgerVariancePreviewVi('expense', 4_000_000, 4_500_000).text).toContain('Vượt dự tính');
    expect(formatLedgerVariancePreviewVi('expense', 4_000_000, null).tone).toBe('muted');
    expect(formatLedgerVariancePreviewVi('expense', 0, 300_000).tone).toBe('warn');
  });
});
