// ============================================================================
// "Gạ Kèo Kiếm Sẹo" — Scar-Based Court Cost Splitter & Zalo Recap Formatter
// ============================================================================

import { buildVietQrUrl } from './gala-split.js';

export type ScarRoundingMode = 'host_absorbs' | 'max_scar_player' | 'club_fund';

export interface ScarExpenseItem {
  label: string;
  amountVnd: number;
}

export interface ScarParticipantSplitInput {
  playerId: string;
  name: string;
  rsvpStatus?: 'invited' | 'accepted' | 'declined' | 'checked_in';
  totalScars: number;
  matchesPlayed?: number;
  matchesWon?: number;
  matchesLost?: number;
  paymentStatus?: 'unpaid' | 'paid' | 'waived';
}

export interface ScarHostBankInfo {
  bankBin: string;
  accountNo: string;
  accountName?: string;
}

export interface ScarSplitInput {
  sessionTitle?: string;
  location?: string | null;
  totalCostVnd: number;
  expenseItems?: ScarExpenseItem[];
  baseFeeVnd?: number;
  roundingMode?: ScarRoundingMode;
  roundingUnit?: number;
  participants: ScarParticipantSplitInput[];
  hostBank?: ScarHostBankInfo | null;
}

export interface ScarParticipantSplitResult {
  playerId: string;
  name: string;
  totalScars: number;
  matchesPlayed: number;
  matchesWon: number;
  matchesLost: number;
  rawAmountVnd: number;
  amountDueVnd: number;
  isWaived: boolean;
  isUndefeated: boolean;
  roundingAdjustmentVnd: number;
  transferMemo: string;
  vietQrImageUrl: string | null;
}

export interface ScarSplitResult {
  mode: 'scar_proportional' | 'even_fallback';
  totalCostVnd: number;
  baseFeeVnd: number;
  totalScars: number;
  rawCostPerScarVnd: number;
  costPerScarRoundedVnd: number;
  totalProjectedVnd: number;
  roundingDiffVnd: number;
  hostSurplusOrShortfallVnd: number;
  clubFundSurplusVnd: number;
  roundingMode: ScarRoundingMode;
  participants: ScarParticipantSplitResult[];
}

function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildScarTransferMemo(
  playerName: string,
  totalScars: number,
  isEvenFallback = false,
): string {
  const cleanName = stripVietnameseDiacritics(playerName || 'VDV')
    .split(' ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
    .slice(0, 18);

  if (isEvenFallback) {
    return `KIEMSEO ${cleanName} chiadeu`.slice(0, 48);
  }
  return `KIEMSEO ${cleanName} ${Math.max(0, Math.round(totalScars))}seo`.slice(0, 48);
}

function roundToNearestUnit(value: number, unit: number): number {
  if (value <= 0) return 0;
  return Math.round(value / unit) * unit;
}

/**
 * Computes how court & ball/water expenses are shared based on accumulated scars:
 * - Only eligible attending/active players (`checked_in`, or `accepted` with games/scars; fallback to `accepted`) are included.
 * - If `totalScars === 0`, falls back to even split across eligible players (`mode: 'even_fallback'`).
 * - If `totalScars > 0`:
 *   - `baseFeeTotal = baseFeeVnd * eligible.length` (default `baseFeeVnd = 0`).
 *   - `remainingCost = Math.max(0, totalCostVnd - baseFeeTotal)`.
 *   - `rawCostPerScar = remainingCost / totalScars`.
 *   - Each player pays `roundToNearestUnit(baseFeeVnd + scars * rawCostPerScar, 1000)` (`0đ` when `baseFeeVnd = 0` & `0` scars).
 * - Rounding drift (`totalProjectedVnd - totalCostVnd`):
 *   - `'host_absorbs'`: keeps rounded amounts; exposes `hostSurplusOrShortfallVnd`.
 *   - `'max_scar_player'`: adjusts the highest-scar player (must be >= 0) so `totalProjectedVnd === totalCostVnd` exactly.
 *   - `'club_fund'`: routes surplus (`Math.max(0, totalProjectedVnd - totalCostVnd)`) to club fund.
 */
export function computeScarCostSplit(input: ScarSplitInput): ScarSplitResult {
  const safeTotalCost = Math.max(0, Math.round(input.totalCostVnd));
  const safeBaseFee = Math.max(0, Math.round(input.baseFeeVnd ?? 0));
  const roundingMode: ScarRoundingMode = input.roundingMode ?? 'host_absorbs';
  const unit = Math.max(100, Math.round(input.roundingUnit ?? 1000));

  const checkedInOrPlayed = input.participants.filter((p) => {
    if (p.rsvpStatus === 'declined') return false;
    if (p.rsvpStatus === 'checked_in') return true;
    return (p.matchesPlayed ?? 0) > 0 || p.totalScars > 0;
  });

  const eligible =
    checkedInOrPlayed.length > 0
      ? checkedInOrPlayed
      : input.participants.filter((p) => p.rsvpStatus !== 'declined');

  const normalizedEligible = eligible.map((p) => ({
    playerId: p.playerId,
    name: p.name,
    totalScars: Math.max(0, Math.round(p.totalScars)),
    matchesPlayed: Math.max(0, Math.round(p.matchesPlayed ?? 0)),
    matchesWon: Math.max(0, Math.round(p.matchesWon ?? 0)),
    matchesLost: Math.max(0, Math.round(p.matchesLost ?? 0)),
  }));

  const totalScars = normalizedEligible.reduce((sum, p) => sum + p.totalScars, 0);

  if (normalizedEligible.length === 0 || safeTotalCost === 0) {
    return {
      mode: totalScars > 0 ? 'scar_proportional' : 'even_fallback',
      totalCostVnd: safeTotalCost,
      baseFeeVnd: safeBaseFee,
      totalScars,
      rawCostPerScarVnd: 0,
      costPerScarRoundedVnd: 0,
      totalProjectedVnd: 0,
      roundingDiffVnd: -safeTotalCost,
      hostSurplusOrShortfallVnd: -safeTotalCost,
      clubFundSurplusVnd: 0,
      roundingMode,
      participants: normalizedEligible.map((p) => ({
        ...p,
        rawAmountVnd: 0,
        amountDueVnd: 0,
        isWaived: true,
        isUndefeated: p.totalScars === 0,
        roundingAdjustmentVnd: 0,
        transferMemo: buildScarTransferMemo(p.name, p.totalScars, totalScars === 0),
        vietQrImageUrl: null,
      })),
    };
  }

  const isEvenFallback = totalScars === 0;
  const rawCostPerScar = isEvenFallback
    ? 0
    : Math.max(0, safeTotalCost - safeBaseFee * normalizedEligible.length) / totalScars;
  const costPerScarRoundedVnd = roundToNearestUnit(rawCostPerScar, unit);

  const initialRows = normalizedEligible.map((p) => {
    const rawAmountVnd = isEvenFallback
      ? safeTotalCost / normalizedEligible.length
      : safeBaseFee + p.totalScars * rawCostPerScar;

    const amountDueVnd =
      !isEvenFallback && safeBaseFee === 0 && p.totalScars === 0
        ? 0
        : roundToNearestUnit(rawAmountVnd, unit);

    return {
      ...p,
      rawAmountVnd,
      amountDueVnd,
      roundingAdjustmentVnd: 0,
      isUndefeated: p.totalScars === 0,
    };
  });

  let totalProjectedVnd = initialRows.reduce((sum, r) => sum + r.amountDueVnd, 0);
  let roundingDiffVnd = totalProjectedVnd - safeTotalCost;

  if (roundingMode === 'max_scar_player' && roundingDiffVnd !== 0 && initialRows.length > 0) {
    let targetIdx = 0;
    for (let i = 1; i < initialRows.length; i++) {
      const curr = initialRows[i]!;
      const best = initialRows[targetIdx]!;
      if (
        curr.totalScars > best.totalScars ||
        (curr.totalScars === best.totalScars && curr.amountDueVnd > best.amountDueVnd)
      ) {
        targetIdx = i;
      }
    }

    const target = initialRows[targetIdx]!;
    const adjusted = Math.max(0, target.amountDueVnd - roundingDiffVnd);
    target.roundingAdjustmentVnd = adjusted - target.amountDueVnd;
    target.amountDueVnd = adjusted;

    totalProjectedVnd = initialRows.reduce((sum, r) => sum + r.amountDueVnd, 0);
    roundingDiffVnd = totalProjectedVnd - safeTotalCost;
  }

  const participants: ScarParticipantSplitResult[] = initialRows.map((row) => {
    const transferMemo = buildScarTransferMemo(row.name, row.totalScars, isEvenFallback);
    const isWaived = row.amountDueVnd === 0;
    const vietQrImageUrl =
      !isWaived && input.hostBank?.accountNo && input.hostBank?.bankBin
        ? buildVietQrUrl({
            bankBin: input.hostBank.bankBin,
            accountNo: input.hostBank.accountNo,
            accountName: input.hostBank.accountName,
            amount: row.amountDueVnd,
            description: transferMemo,
          })
        : null;

    return {
      playerId: row.playerId,
      name: row.name,
      totalScars: row.totalScars,
      matchesPlayed: row.matchesPlayed,
      matchesWon: row.matchesWon,
      matchesLost: row.matchesLost,
      rawAmountVnd: row.rawAmountVnd,
      amountDueVnd: row.amountDueVnd,
      isWaived,
      isUndefeated: row.isUndefeated,
      roundingAdjustmentVnd: row.roundingAdjustmentVnd,
      transferMemo,
      vietQrImageUrl,
    };
  });

  const sortedParticipants = [...participants].sort((a, b) => {
    if (a.totalScars !== b.totalScars) return a.totalScars - b.totalScars;
    return b.matchesWon - a.matchesWon;
  });

  return {
    mode: isEvenFallback ? 'even_fallback' : 'scar_proportional',
    totalCostVnd: safeTotalCost,
    baseFeeVnd: safeBaseFee,
    totalScars,
    rawCostPerScarVnd: rawCostPerScar,
    costPerScarRoundedVnd,
    totalProjectedVnd,
    roundingDiffVnd,
    hostSurplusOrShortfallVnd: roundingMode === 'host_absorbs' ? roundingDiffVnd : 0,
    clubFundSurplusVnd: roundingMode === 'club_fund' ? Math.max(0, roundingDiffVnd) : 0,
    roundingMode,
    participants: sortedParticipants,
  };
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

import type { RotatingRankingMode } from '../ranking/rotating-partner-standings.js';

export interface ScarRotationTopStandingItem {
  rank: number;
  slotCode?: string | null;
  name: string;
  wins: number;
  losses: number;
  pointDiff: number;
  totalScars: number;
  pointsFor?: number;
  pointsAgainst?: number;
}

/**
 * Formats an App-Store-safe Zalo recap message ("Giao lưu Kiếm Sẹo — Chia chi phí sân bóng").
 */
export function formatScarZaloSummary(params: {
  sessionTitle: string;
  location?: string | null;
  playedDateLabel?: string;
  totalMatches: number;
  expenseItems?: ScarExpenseItem[];
  split: ScarSplitResult;
  bankHint?: string | null;
  sessionUrl?: string | null;
  rotationTopStandings?: ScarRotationTopStandingItem[];
  rotationSubtitle?: string | null;
  rankingMode?: RotatingRankingMode | null;
  rankingModeLabel?: string | null;
}): string {
  const { split } = params;
  const lines: string[] = [
    `⚔️ GIAO LƯU KIẾM SẸO — CHIA CHI PHÍ SÂN BÓNG`,
    `🏟️ ${params.sessionTitle}${params.location ? ` • ${params.location}` : ''}`,
    `${params.playedDateLabel ? `📅 ${params.playedDateLabel} • ` : ''}${params.totalMatches} trận đã đấu${params.rotationSubtitle ? ` • ${params.rotationSubtitle}` : ''}`,
    ``,
    `💰 Tổng chi phí buổi: ${formatVnd(split.totalCostVnd)}`,
  ];

  if (params.expenseItems && params.expenseItems.length > 0) {
    params.expenseItems
      .filter((item) => item.amountVnd > 0)
      .forEach((item) => {
        lines.push(`   • ${item.label}: ${formatVnd(item.amountVnd)}`);
      });
  }

  if (split.mode === 'even_fallback') {
    lines.push(`⚖️ Không phát sinh sẹo → Chia đều theo đầu người`);
  } else {
    lines.push(
      `🩹 Tổng số sẹo: ${split.totalScars} sẹo • Đơn giá: ~${formatVnd(split.costPerScarRoundedVnd)}/sẹo`,
    );
    if (split.baseFeeVnd > 0) {
      lines.push(`🎟️ Phí sân tối thiểu: ${formatVnd(split.baseFeeVnd)}/người`);
    }
  }

  if (params.rotationTopStandings && params.rotationTopStandings.length > 0) {
    const modeSuffix = params.rankingModeLabel ? ` (${params.rankingModeLabel})` : '';
    lines.push(``, `🏆 TOP 3 BXH CÁ NHÂN${modeSuffix}:`);
    params.rotationTopStandings.slice(0, 3).forEach((row) => {
      const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `#${row.rank}`;
      const slotTag = row.slotCode ? `[${row.slotCode}] ` : '';
      const diffText = row.pointDiff > 0 ? `+${row.pointDiff}` : `${row.pointDiff}`;
      const scoreLead =
        params.rankingMode === 'americano' && typeof row.pointsFor === 'number'
          ? `${row.pointsFor} điểm • ${row.wins}T–${row.losses}B`
          : `${row.wins}T–${row.losses}B`;
      lines.push(
        `${medal} ${slotTag}${row.name} • ${scoreLead} (HS ${diffText}) • ${row.totalScars} sẹo`,
      );
    });
  }

  lines.push(``, `📊 SỔ SẸO & ĐÓNG GÓP:`);

  split.participants.forEach((p) => {
    if (p.totalScars === 0 && p.amountDueVnd === 0) {
      lines.push(`🛡️ ${p.name}: 0 sẹo (Bất bại) → 0đ`);
    } else if (p.totalScars === 0) {
      lines.push(`🛡️ ${p.name}: 0 sẹo → ${formatVnd(p.amountDueVnd)}`);
    } else {
      lines.push(`🩹 ${p.name}: ${p.totalScars} sẹo → ${formatVnd(p.amountDueVnd)}`);
    }
  });

  if (params.bankHint) {
    lines.push(``, `🏦 Chuyển khoản Host: ${params.bankHint}`);
  }
  if (params.sessionUrl) {
    lines.push(`🔗 Xem chi tiết & QR: ${params.sessionUrl}`);
  }

  return lines.join('\n');
}
