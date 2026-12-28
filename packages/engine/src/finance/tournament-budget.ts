import { buildUtf8BomCsv } from '../reports/csv-export.js';

export type TournamentLedgerDirection = 'income' | 'expense';

export type TournamentLedgerStatus = 'planned' | 'confirmed' | 'paid';

export type TournamentBudgetRowStatus =
  | 'pending_actual'
  | 'on_budget'
  | 'over_budget'
  | 'under_budget'
  | 'unplanned';

export interface TournamentLedgerItemInput {
  id?: string;
  type: TournamentLedgerDirection;
  category: string;
  is_in_kind?: boolean;
  description: string;
  planned_amount: number | string | null | undefined;
  actual_amount: number | string | null | undefined;
  amount?: number | string | null | undefined;
  status?: string | null;
  sponsor_name?: string | null;
  note?: string | null;
  proof_url?: string | null;
  actual_paid_at?: string | null;
  created_at?: string | null;
}

export interface TournamentLedgerEvaluatedItem {
  id?: string;
  type: TournamentLedgerDirection;
  category: string;
  categoryLabelVi: string;
  isInKind: boolean;
  description: string;
  plannedAmount: number;
  actualAmount: number | null;
  variance: number | null;
  variancePct: number | null;
  projectedAmount: number;
  rowStatus: TournamentBudgetRowStatus;
  rowStatusLabelVi: string;
  note: string | null;
}

export interface TournamentBudgetCategorySummary {
  category: string;
  categoryLabelVi: string;
  type: TournamentLedgerDirection;
  plannedTotal: number;
  actualTotal: number;
  projectedTotal: number;
  variance: number;
  itemCount: number;
  pendingCount: number;
}

export interface TournamentBudgetSummary {
  plannedIncome: number;
  actualIncome: number;
  incomeVariance: number;
  incomeRealizationPct: number | null;

  plannedExpense: number;
  actualExpense: number;
  expenseVariance: number;
  expenseRealizationPct: number | null;
  unplannedExpenseTotal: number;
  pendingExpenseCount: number;
  pendingIncomeCount: number;
  pendingTotalCount: number;
  overBudgetOrUnplannedCount: number;

  plannedBalance: number;
  actualBalance: number;
  projectedFinalBalance: number;

  inKindTotalPlanned: number;
  inKindTotalActual: number;

  items: TournamentLedgerEvaluatedItem[];
  byCategory: TournamentBudgetCategorySummary[];
}

export const TOURNAMENT_LEDGER_CATEGORY_LABELS_VI: Record<string, string> = {
  entry_fee: 'Lệ phí VĐV',
  cash_sponsorship: 'Tài trợ tiền mặt',
  in_kind_sponsorship: 'Tài trợ hiện vật',
  court_fee: 'Tiền sân',
  court_rental: 'Thuê sân thi đấu',
  referee_fee: 'Thù lao Trọng tài',
  trophy_medal: 'Cúp, Cờ & Huy chương',
  balls_equipment: 'Bóng thi đấu & Dụng cụ',
  water_fruit: 'Nước uống, Đá & Trái cây',
  printing_backdrop: 'In ấn, Backdrop & Truyền thông',
  medical_logistics: 'Y tế & Hậu cần',
  prize: 'Giải thưởng',
  cash_prize: 'Tiền thưởng Giải đấu',
  gala: 'Gala',
  gala_party: 'Tiệc Gala / Liên hoan',
  other: 'Khác',
};

export function getTournamentLedgerCategoryLabelVi(category: string): string {
  return TOURNAMENT_LEDGER_CATEGORY_LABELS_VI[category] ?? category;
}

function toNonNegativeInt(val: number | string | null | undefined): number {
  if (val === null || val === undefined || val === '') return 0;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function toNullableNonNegativeInt(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

export function evaluateTournamentLedgerRow(
  item: TournamentLedgerItemInput,
): TournamentLedgerEvaluatedItem {
  const plannedAmount = toNonNegativeInt(
    item.planned_amount !== undefined ? item.planned_amount : item.amount,
  );
  const actualAmount = toNullableNonNegativeInt(item.actual_amount);
  const isInKind = Boolean(item.is_in_kind);

  let variance: number | null = null;
  let variancePct: number | null = null;
  let rowStatus: TournamentBudgetRowStatus = 'pending_actual';
  let rowStatusLabelVi = 'Chưa chốt TT';

  if (actualAmount === null) {
    rowStatus = 'pending_actual';
    rowStatusLabelVi = 'Chưa chốt TT';
  } else {
    variance = actualAmount - plannedAmount;
    if (plannedAmount === 0 && actualAmount > 0) {
      rowStatus = 'unplanned';
      rowStatusLabelVi = 'Phát sinh mới';
      variancePct = null;
    } else if (actualAmount === plannedAmount) {
      rowStatus = 'on_budget';
      rowStatusLabelVi = 'Khớp dự tính';
      variancePct = 0;
    } else if (actualAmount > plannedAmount) {
      rowStatus = 'over_budget';
      variancePct =
        plannedAmount > 0 ? Math.round((variance / plannedAmount) * 1000) / 10 : null;
      rowStatusLabelVi = item.type === 'expense' ? 'Vượt dự tính' : 'Vượt mục tiêu';
    } else {
      rowStatus = 'under_budget';
      variancePct =
        plannedAmount > 0 ? Math.round((variance / plannedAmount) * 1000) / 10 : null;
      rowStatusLabelVi =
        item.type === 'expense'
          ? actualAmount === 0
            ? 'Đã hủy chi'
            : 'Tiết kiệm'
          : 'Thấp hơn dự tính';
    }
  }

  return {
    id: item.id,
    type: item.type,
    category: item.category,
    categoryLabelVi: getTournamentLedgerCategoryLabelVi(item.category),
    isInKind,
    description: item.description,
    plannedAmount,
    actualAmount,
    variance,
    variancePct,
    projectedAmount: actualAmount !== null ? actualAmount : plannedAmount,
    rowStatus,
    rowStatusLabelVi,
    note: item.note ?? null,
  };
}

/**
 * Pure aggregator separating cash flow (is_in_kind === false) from in-kind sponsorships.
 */
export function calculateTournamentBudgetSummary(
  rawItems: TournamentLedgerItemInput[],
): TournamentBudgetSummary {
  const items = rawItems.map(evaluateTournamentLedgerRow);

  let plannedIncome = 0;
  let actualIncome = 0;
  let plannedExpense = 0;
  let actualExpense = 0;
  let projectedExpenseTotal = 0;
  let unplannedExpenseTotal = 0;
  let pendingExpenseCount = 0;
  let pendingIncomeCount = 0;
  let overBudgetOrUnplannedCount = 0;
  let inKindTotalPlanned = 0;
  let inKindTotalActual = 0;

  const categoryMap = new Map<string, TournamentBudgetCategorySummary>();

  for (const row of items) {
    if (row.isInKind) {
      inKindTotalPlanned += row.plannedAmount;
      if (row.actualAmount !== null) {
        inKindTotalActual += row.actualAmount;
      }
      continue;
    }

    if (row.type === 'income') {
      plannedIncome += row.plannedAmount;
      if (row.actualAmount !== null) {
        actualIncome += row.actualAmount;
      } else {
        pendingIncomeCount += 1;
      }
    } else {
      plannedExpense += row.plannedAmount;
      projectedExpenseTotal += row.projectedAmount;
      if (row.actualAmount !== null) {
        actualExpense += row.actualAmount;
        if (row.rowStatus === 'unplanned') {
          unplannedExpenseTotal += row.actualAmount;
        }
        if (row.rowStatus === 'over_budget' || row.rowStatus === 'unplanned') {
          overBudgetOrUnplannedCount += 1;
        }
      } else {
        pendingExpenseCount += 1;
      }
    }

    const catKey = `${row.type}:${row.category}`;
    const existing = categoryMap.get(catKey);
    const actualForCat = row.actualAmount ?? 0;
    if (existing) {
      existing.plannedTotal += row.plannedAmount;
      existing.actualTotal += actualForCat;
      existing.projectedTotal += row.projectedAmount;
      existing.variance = existing.actualTotal - existing.plannedTotal;
      existing.itemCount += 1;
      if (row.actualAmount === null) existing.pendingCount += 1;
    } else {
      categoryMap.set(catKey, {
        category: row.category,
        categoryLabelVi: row.categoryLabelVi,
        type: row.type,
        plannedTotal: row.plannedAmount,
        actualTotal: actualForCat,
        projectedTotal: row.projectedAmount,
        variance: actualForCat - row.plannedAmount,
        itemCount: 1,
        pendingCount: row.actualAmount === null ? 1 : 0,
      });
    }
  }

  const incomeVariance = actualIncome - plannedIncome;
  const expenseVariance = actualExpense - plannedExpense;
  const plannedBalance = plannedIncome - plannedExpense;
  const actualBalance = actualIncome - actualExpense;
  const projectedFinalBalance = Math.max(plannedIncome, actualIncome) - projectedExpenseTotal;

  const byCategory = Array.from(categoryMap.values()).sort((a, b) => {
    if (a.type !== b.type) return a.type === 'income' ? -1 : 1;
    return Math.max(b.plannedTotal, b.actualTotal) - Math.max(a.plannedTotal, a.actualTotal);
  });

  return {
    plannedIncome,
    actualIncome,
    incomeVariance,
    incomeRealizationPct:
      plannedIncome > 0 ? Math.round((actualIncome / plannedIncome) * 1000) / 10 : null,

    plannedExpense,
    actualExpense,
    expenseVariance,
    expenseRealizationPct:
      plannedExpense > 0 ? Math.round((actualExpense / plannedExpense) * 1000) / 10 : null,
    unplannedExpenseTotal,
    pendingExpenseCount,
    pendingIncomeCount,
    pendingTotalCount: pendingIncomeCount + pendingExpenseCount,
    overBudgetOrUnplannedCount,

    plannedBalance,
    actualBalance,
    projectedFinalBalance,

    inKindTotalPlanned,
    inKindTotalActual,

    items,
    byCategory,
  };
}

/**
 * Formats live variance preview message for the Add/Edit ledger item form.
 */
export function formatLedgerVariancePreviewVi(
  type: TournamentLedgerDirection,
  plannedRaw: number | string | null | undefined,
  actualRaw: number | string | null | undefined,
): { text: string; tone: 'muted' | 'good' | 'warn' | 'bad' } {
  const evaluated = evaluateTournamentLedgerRow({
    type,
    category: 'other',
    description: '',
    planned_amount: plannedRaw,
    actual_amount: actualRaw,
  });

  if (evaluated.actualAmount === null) {
    return {
      text: 'Chưa nhập thực tế — hệ thống sẽ đánh dấu "Chưa chốt TT".',
      tone: 'muted',
    };
  }

  const fmt = (n: number) => `${Math.abs(n).toLocaleString('vi-VN')}đ`;
  const v = evaluated.variance ?? 0;

  if (evaluated.rowStatus === 'unplanned') {
    return {
      text: `Phát sinh ngoài dự tính: +${fmt(v)}`,
      tone: 'warn',
    };
  }
  if (evaluated.rowStatus === 'on_budget') {
    return {
      text: 'Khớp chính xác với dự tính (0đ).',
      tone: 'good',
    };
  }

  const pctStr =
    evaluated.variancePct !== null
      ? ` (${Math.abs(evaluated.variancePct).toLocaleString('vi-VN')}% dự tính)`
      : '';

  if (type === 'expense') {
    if (v > 0) {
      return { text: `Chênh lệch: +${fmt(v)} — Vượt dự tính${pctStr}`, tone: 'bad' };
    }
    return {
      text:
        evaluated.actualAmount === 0
          ? `Đã hủy chi — Tiết kiệm ${fmt(v)}${pctStr}`
          : `Chênh lệch: -${fmt(v)} — Tiết kiệm${pctStr}`,
      tone: 'good',
    };
  }

  if (v > 0) {
    return { text: `Chênh lệch: +${fmt(v)} — Thu vượt mục tiêu${pctStr}`, tone: 'good' };
  }
  return { text: `Chênh lệch: -${fmt(v)} — Thu thấp hơn dự tính${pctStr}`, tone: 'warn' };
}

/**
 * Generates a UTF-8 BOM CSV safe against Excel formula injection.
 */
export function buildTournamentBudgetCsv(rawItems: TournamentLedgerItemInput[]): string {
  const evaluated = rawItems.map(evaluateTournamentLedgerRow);
  const headers = [
    'Loại',
    'Hạng mục',
    'Tên khoản',
    'Dự tính (đ)',
    'Thực tế (đ)',
    'Chênh lệch (đ)',
    'Trạng thái',
    'Hiện vật',
    'Ghi chú',
  ];
  const rows = evaluated.map((row) => [
    row.type === 'income' ? 'Thu' : 'Chi',
    row.categoryLabelVi,
    row.description,
    row.plannedAmount,
    row.actualAmount === null ? '' : row.actualAmount,
    row.variance === null ? '' : row.variance,
    row.rowStatusLabelVi,
    row.isInKind ? 'Hiện vật' : 'Tiền mặt',
    row.note ?? '',
  ]);
  return buildUtf8BomCsv(headers, rows);
}
