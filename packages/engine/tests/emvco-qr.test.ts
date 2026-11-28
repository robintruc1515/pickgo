import { describe, it, expect } from 'vitest';
import { decodeEmvcoQr, computeClubFundBalance } from '../src/finance/emvco-qr.js';

function tlv(tag: string, value: string): string {
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

describe('decodeEmvcoQr & computeClubFundBalance', () => {
  it('decodes VietQR / MoMo Group EMVCo payload into bankBin and accountNo', () => {
    const innerBeneficiary = tlv('00', '970422') + tlv('01', '0901234567');
    const tag38 = tlv('38', tlv('00', 'A000000727') + tlv('01', innerBeneficiary));
    const payload =
      tlv('00', '01') +
      tlv('01', '11') +
      tag38 +
      tlv('54', '150000') +
      tlv('59', 'CLB GAY SOM') +
      tlv('62', tlv('08', 'Quy thang 11'));

    const decoded = decodeEmvcoQr(payload);
    expect(decoded.valid).toBe(true);
    expect(decoded.bankBin).toBe('970422');
    expect(decoded.accountNo).toBe('0901234567');
    expect(decoded.amount).toBe(150000);
    expect(decoded.merchantName).toBe('CLB GAY SOM');
    expect(decoded.purpose).toBe('Quy thang 11');
  });

  it('computes club fund ledger balance accurately', () => {
    const summary = computeClubFundBalance([
      { direction: 'income', amount: 2_000_000 },
      { direction: 'income', amount: 500_000 },
      { direction: 'expense', amount: 850_000 },
    ]);
    expect(summary.totalIncome).toBe(2_500_000);
    expect(summary.totalExpense).toBe(850_000);
    expect(summary.ledgerBalance).toBe(1_650_000);
  });
});
