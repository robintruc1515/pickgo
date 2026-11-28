// ============================================================================
// EMVCo / VietQR / MoMo Group QR Decoder & Club Fund Reconciliation
// ============================================================================

export interface DecodedEmvcoQr {
  valid: boolean;
  bankBin: string | null;
  accountNo: string | null;
  amount: number | null;
  merchantName: string | null;
  purpose: string | null;
}

function parseTlv(payload: string): Map<string, string> {
  const map = new Map<string, string>();
  let idx = 0;
  while (idx + 4 <= payload.length) {
    const tag = payload.slice(idx, idx + 2);
    const lenStr = payload.slice(idx + 2, idx + 4);
    const len = Number.parseInt(lenStr, 10);
    if (Number.isNaN(len) || len < 0 || idx + 4 + len > payload.length) {
      break;
    }
    const val = payload.slice(idx + 4, idx + 4 + len);
    map.set(tag, val);
    idx += 4 + len;
  }
  return map;
}

/**
 * Decode an EMVCo / VietQR / MoMo Group QR string into Bank BIN & Account Number.
 * Tag 38 holds VietQR/Napas Merchant Account Information:
 *   - Subtag 01 -> Sub-subtag 00 = Bank BIN (6 digits), Sub-subtag 01 = Account No
 */
export function decodeEmvcoQr(qrPayload: string): DecodedEmvcoQr {
  const trimmed = qrPayload.trim();
  if (!trimmed || !trimmed.startsWith('0002')) {
    return { valid: false, bankBin: null, accountNo: null, amount: null, merchantName: null, purpose: null };
  }

  const root = parseTlv(trimmed);
  let bankBin: string | null = null;
  let accountNo: string | null = null;

  const tag38 = root.get('38');
  if (tag38) {
    const sub38 = parseTlv(tag38);
    const beneficiary = sub38.get('01');
    if (beneficiary) {
      const inner = parseTlv(beneficiary);
      bankBin = inner.get('00') ?? null;
      accountNo = inner.get('01') ?? null;
    }
  }

  const amountRaw = root.get('54');
  const amount = amountRaw ? Number(amountRaw) : null;
  const merchantName = root.get('59') ?? null;

  let purpose: string | null = null;
  const tag62 = root.get('62');
  if (tag62) {
    const sub62 = parseTlv(tag62);
    purpose = sub62.get('08') ?? null;
  }

  return {
    valid: Boolean(bankBin || accountNo || root.has('00')),
    bankBin,
    accountNo,
    amount: amount !== null && !Number.isNaN(amount) ? amount : null,
    merchantName,
    purpose,
  };
}

export interface ClubFundEntry {
  direction: 'income' | 'expense';
  amount: number;
}

export interface ClubFundBalanceSummary {
  totalIncome: number;
  totalExpense: number;
  ledgerBalance: number;
}

export function computeClubFundBalance(entries: ClubFundEntry[]): ClubFundBalanceSummary {
  let totalIncome = 0;
  let totalExpense = 0;
  for (const e of entries) {
    if (e.direction === 'income') totalIncome += e.amount;
    else totalExpense += e.amount;
  }
  return {
    totalIncome,
    totalExpense,
    ledgerBalance: totalIncome - totalExpense,
  };
}
