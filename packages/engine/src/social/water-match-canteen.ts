import type { CanteenItemLite } from './canteen-billing.js';

export type WaterMatchDrinkProgressStatus = 'empty' | 'under' | 'exact' | 'over';

export interface WaterMatchDrinkProgress {
  status: WaterMatchDrinkProgressStatus;
  selected: number;
  expected: number;
  remaining: number;
  label: string;
}

function normalizeViText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const KEYWORD_ALIAS_GROUPS: string[][] = [
  ['chanh muoi', 'revive chanh'],
  ['revive', 'isoton', 'dien giai', 'electrolyte'],
  ['pocari', 'bu nuoc', 'dien giai'],
  ['dua', 'coconut', 'nuoc dua'],
  ['ca phe', 'cafe', 'coffee', 'bac xiu'],
  ['tra', 'tea', 'o long'],
  ['suoi', 'nuoc loc', 'aquafina', 'lavie', 'dasani', 'water'],
  ['da bi', 'ly da'],
];

const GENERIC_DRINK_LABELS = new Set([
  'nuoc tu chon',
  'tu chon',
  'nuoc uong',
  'nuoc',
  'drink',
  'do uong',
]);

/**
 * Matches a water match's `drink_rule.item_label` against available club canteen items
 * using Vietnamese diacritic-insensitive matching and beverage alias groups.
 */
export function matchSuggestedCanteenItem(
  drinkRuleItemLabel: string | null | undefined,
  availableItems: CanteenItemLite[],
): CanteenItemLite | null {
  const inStock = availableItems.filter((item) => item.is_available);
  if (inStock.length === 0) return null;

  const queryNorm = normalizeViText(drinkRuleItemLabel ?? '');
  if (!queryNorm) {
    return (
      inStock.find((i) => i.category === 'electrolyte' || i.category === 'drink') ?? inStock[0]
    );
  }

  // 1. Exact normalized name match
  const exact = inStock.find((item) => normalizeViText(item.name) === queryNorm);
  if (exact) return exact;

  // 2. Direct substring match in either direction (ignoring overly generic query)
  if (!GENERIC_DRINK_LABELS.has(queryNorm)) {
    const queryTokens = queryNorm.split(' ').filter((t) => t.length >= 2);
    const directSub = inStock.find((item) => {
      const nameNorm = normalizeViText(item.name);
      return nameNorm.includes(queryNorm) || queryNorm.includes(nameNorm);
    });
    if (directSub) return directSub;

    // 3. Token overlap match (supports labels like "Revive / Pocari")
    let bestTokenItem: CanteenItemLite | null = null;
    let bestTokenScore = 0;
    for (const item of inStock) {
      const nameNorm = normalizeViText(item.name);
      let hits = 0;
      for (const tok of queryTokens) {
        if (nameNorm.includes(tok)) hits += 1;
      }
      if (hits > bestTokenScore) {
        bestTokenScore = hits;
        bestTokenItem = item;
      }
    }
    if (bestTokenItem && bestTokenScore > 0) return bestTokenItem;

    // 4. Keyword alias group match
    for (const group of KEYWORD_ALIAS_GROUPS) {
      if (group.some((kw) => queryNorm.includes(kw))) {
        const aliasHit = inStock.find((item) => {
          const nameNorm = normalizeViText(item.name);
          return group.some((kw) => nameNorm.includes(kw));
        });
        if (aliasHit) return aliasHit;
      }
    }
  }

  // 5. Fallback for generic labels ("Nước tự chọn") or unmatched custom text
  return (
    inStock.find((i) => i.category === 'electrolyte') ??
    inStock.find((i) => i.category === 'drink') ??
    inStock[0]
  );
}

/**
 * Builds a concise canteen delivery note referencing losers, winners, optional referee, and custom note.
 */
export function buildWaterMatchOrderSummaryNote(
  winnersNames: string[],
  refereeName: string | null | undefined,
  losersNames: string[],
  userNote?: string | null,
): string {
  const cleanLosers = losersNames.map((n) => n.trim()).filter(Boolean);
  const cleanWinners = winnersNames.map((n) => n.trim()).filter(Boolean);
  const cleanRef = refereeName?.trim() || null;
  const cleanNote = userNote?.trim() || null;

  const losersText = cleanLosers.length > 0 ? cleanLosers.join(' – ') : 'Đội thua';
  const winnersText = cleanWinners.length > 0 ? cleanWinners.join(' – ') : 'Đội thắng';
  const refPart = cleanRef ? ` + TT ${cleanRef}` : '';
  const summary = `Kèo Nước: ${losersText} mời ${winnersText}${refPart}`;

  if (!cleanNote) return summary;
  return `${summary} • ${cleanNote}`;
}

/**
 * Computes progress feedback comparing total selected drinks to expected drink count from `drink_rule`.
 */
export function evaluateWaterMatchDrinkProgress(
  selectedTotalQty: number,
  expectedDrinkCount: number,
): WaterMatchDrinkProgress {
  const selected = Math.max(0, Math.floor(Number.isFinite(selectedTotalQty) ? selectedTotalQty : 0));
  const expected = Math.max(1, Math.floor(Number.isFinite(expectedDrinkCount) ? expectedDrinkCount : 1));

  if (selected === 0) {
    return {
      status: 'empty',
      selected,
      expected,
      remaining: expected,
      label: `Chưa chọn nước (cần ${expected} phần)`,
    };
  }

  if (selected < expected) {
    const remaining = expected - selected;
    return {
      status: 'under',
      selected,
      expected,
      remaining,
      label: `Thiếu ${remaining} phần (${selected}/${expected})`,
    };
  }

  if (selected === expected) {
    return {
      status: 'exact',
      selected,
      expected,
      remaining: 0,
      label: `Đã chọn ${selected}/${expected} phần ✓`,
    };
  }

  const extra = selected - expected;
  return {
    status: 'over',
    selected,
    expected,
    remaining: 0,
    label: `Đã chọn ${selected}/${expected} phần (+${extra} thêm)`,
  };
}
