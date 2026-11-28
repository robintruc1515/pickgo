// ============================================================================
// Gala Cost Split & Napas VietQR Builder
// ============================================================================

export type GalaTierPercent = 0 | 50 | 100;

export interface GalaMemberInput {
  id: string;
  name: string;
  tierPercent: GalaTierPercent;
  amountPaid?: number;
}

export interface GalaMemberSplit {
  id: string;
  name: string;
  tierPercent: GalaTierPercent;
  rawShare: number;
  amountDue: number;
  amountPaid: number;
  status: 'paid' | 'pending';
}

export interface GalaSplitResult {
  totalBill: number;
  totalCollectedTarget: number;
  surplusToClubFund: number;
  members: GalaMemberSplit[];
}

/**
 * Distribute `totalBill` across members weighted by `tierPercent` (0 / 50 / 100),
 * rounding each payable share UP to the nearest 1,000 VND.
 * Any rounding surplus is recorded to `surplusToClubFund`.
 */
export function computeGalaCostSplit(
  totalBill: number,
  members: GalaMemberInput[],
  roundingUnit = 1000,
): GalaSplitResult {
  const safeBill = Math.max(0, Math.round(totalBill));
  const totalWeight = members.reduce((sum, m) => sum + m.tierPercent, 0);

  if (safeBill === 0 || totalWeight === 0) {
    return {
      totalBill: safeBill,
      totalCollectedTarget: 0,
      surplusToClubFund: 0,
      members: members.map((m) => {
        const paid = Math.max(0, Math.round(m.amountPaid ?? 0));
        return {
          id: m.id,
          name: m.name,
          tierPercent: m.tierPercent,
          rawShare: 0,
          amountDue: 0,
          amountPaid: paid,
          status: 'paid',
        };
      }),
    };
  }

  const unit = Math.max(1, roundingUnit);
  const splits: GalaMemberSplit[] = members.map((m) => {
    const rawShare = (safeBill * m.tierPercent) / totalWeight;
    const amountDue = m.tierPercent === 0 ? 0 : Math.ceil(rawShare / unit) * unit;
    const amountPaid = Math.max(0, Math.round(m.amountPaid ?? 0));
    return {
      id: m.id,
      name: m.name,
      tierPercent: m.tierPercent,
      rawShare,
      amountDue,
      amountPaid,
      status: amountPaid >= amountDue ? 'paid' : 'pending',
    };
  });

  const totalCollectedTarget = splits.reduce((sum, s) => sum + s.amountDue, 0);
  const surplusToClubFund = Math.max(0, totalCollectedTarget - safeBill);

  return {
    totalBill: safeBill,
    totalCollectedTarget,
    surplusToClubFund,
    members: splits,
  };
}

export interface VietQrParams {
  bankBin: string;
  accountNo: string;
  accountName?: string;
  amount: number;
  description?: string;
}

/**
 * Build standard Napas VietQR image URL (img.vietqr.io compact2 template).
 */
export function buildVietQrUrl(params: VietQrParams): string {
  const bin = encodeURIComponent(params.bankBin.trim() || '970415');
  const acc = encodeURIComponent(params.accountNo.trim());
  const qs = new URLSearchParams();
  if (params.amount > 0) qs.set('amount', String(Math.round(params.amount)));
  if (params.description) qs.set('addInfo', params.description.slice(0, 50));
  if (params.accountName) qs.set('accountName', params.accountName);
  return `https://img.vietqr.io/image/${bin}-${acc}-compact2.png?${qs.toString()}`;
}
