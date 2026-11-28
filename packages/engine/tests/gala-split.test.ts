import { describe, it, expect } from 'vitest';
import { computeGalaCostSplit, buildVietQrUrl } from '../src/finance/gala-split.js';

describe('computeGalaCostSplit & buildVietQrUrl', () => {
  it('rounds up to 1,000 VND, allocates surplus to club fund, and computes paid status', () => {
    const result = computeGalaCostSplit(1_000_000, [
      { id: '1', name: 'An (100%)', tierPercent: 100, amountPaid: 400_000 },
      { id: '2', name: 'Bình (100%)', tierPercent: 100, amountPaid: 200_000 },
      { id: '3', name: 'Chi (50%)', tierPercent: 50, amountPaid: 200_000 },
      { id: '4', name: 'Dũng (0% - Nhà tài trợ)', tierPercent: 0, amountPaid: 0 },
    ]);

    // Total weight = 250.
    // An: 400,000; Bình: 400,000; Chi: 200,000; Dũng: 0
    expect(result.members[0]!.amountDue).toBe(400_000);
    expect(result.members[0]!.status).toBe('paid');
    expect(result.members[1]!.status).toBe('pending');
    expect(result.members[2]!.amountDue).toBe(200_000);
    expect(result.members[2]!.status).toBe('paid');
    expect(result.members[3]!.amountDue).toBe(0);
    expect(result.members[3]!.status).toBe('paid');
    expect(result.surplusToClubFund).toBe(0);
  });

  it('records rounding-up surplus into surplusToClubFund when bill is not evenly divisible', () => {
    const result = computeGalaCostSplit(1_000_000, [
      { id: '1', name: 'A', tierPercent: 100 },
      { id: '2', name: 'B', tierPercent: 100 },
      { id: '3', name: 'C', tierPercent: 100 },
    ]);

    // 1,000,000 / 3 = 333,333.33 -> ceil to 334,000 each => 1,002,000 total => surplus 2,000
    expect(result.members[0]!.amountDue).toBe(334_000);
    expect(result.totalCollectedTarget).toBe(1_002_000);
    expect(result.surplusToClubFund).toBe(2_000);
  });

  it('builds valid Napas VietQR image URL', () => {
    const url = buildVietQrUrl({
      bankBin: '970415',
      accountNo: '113366668888',
      accountName: 'CLB PICKLEBALL',
      amount: 334000,
      description: 'Gala Giai Pickleball',
    });

    expect(url).toContain('https://img.vietqr.io/image/970415-113366668888-compact2.png');
    expect(url).toContain('amount=334000');
  });
});
