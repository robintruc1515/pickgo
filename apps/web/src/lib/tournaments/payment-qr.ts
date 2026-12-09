import { resolveMediaUrl } from '../media/storage-adapter';

export interface TournamentPaymentConfig {
  paymentEnabled: boolean;
  paymentBankName: string | null;
  paymentBankBin: string | null;
  paymentAccountNumber: string | null;
  paymentAccountHolder: string | null;
  paymentFeeAmount: number | null;
  paymentMemoTemplate: string | null;
  paymentQrUrl: string | null;
  paymentNote: string | null;
  paymentUpdatedAt?: string | null;
}

export interface VietnamBankOption {
  code: string;
  shortName: string;
  bin: string;
  aliases: string[];
}

export const VIETNAM_POPULAR_BANKS: ReadonlyArray<VietnamBankOption> = [
  { code: 'MB', shortName: 'MB Bank', bin: '970422', aliases: ['mb', 'mbbank', 'quan doi'] },
  {
    code: 'VCB',
    shortName: 'Vietcombank',
    bin: '970436',
    aliases: ['vcb', 'vietcombank', 'ngoai thuong'],
  },
  {
    code: 'TCB',
    shortName: 'Techcombank',
    bin: '970407',
    aliases: ['tcb', 'techcombank', 'ky thuong'],
  },
  { code: 'BIDV', shortName: 'BIDV', bin: '970418', aliases: ['bidv'] },
  {
    code: 'ICB',
    shortName: 'VietinBank',
    bin: '970415',
    aliases: ['vietinbank', 'vietin', 'ctg', 'icb', 'cong thuong'],
  },
  { code: 'ACB', shortName: 'ACB', bin: '970416', aliases: ['acb', 'a chau'] },
  { code: 'VPB', shortName: 'VPBank', bin: '970432', aliases: ['vpbank', 'vpb'] },
  { code: 'TPB', shortName: 'TPBank', bin: '970423', aliases: ['tpbank', 'tpb', 'tien phong'] },
  { code: 'STB', shortName: 'Sacombank', bin: '970403', aliases: ['sacombank', 'stb'] },
  {
    code: 'VBA',
    shortName: 'Agribank',
    bin: '970405',
    aliases: ['agribank', 'vba', 'nong nghiep'],
  },
  { code: 'VIB', shortName: 'VIB', bin: '970441', aliases: ['vib', 'quoc te'] },
  { code: 'HDB', shortName: 'HDBank', bin: '970437', aliases: ['hdbank', 'hdb'] },
  { code: 'SHB', shortName: 'SHB', bin: '970443', aliases: ['shb'] },
  { code: 'MSB', shortName: 'MSB', bin: '970426', aliases: ['msb', 'hang hai'] },
  { code: 'OCB', shortName: 'OCB', bin: '970448', aliases: ['ocb', 'phuong dong'] },
  { code: 'SEAB', shortName: 'SeABank', bin: '970440', aliases: ['seabank', 'dong nam a'] },
  { code: 'LPB', shortName: 'LPBank', bin: '970449', aliases: ['lpbank', 'lienviet', 'lpb'] },
  { code: 'EIB', shortName: 'Eximbank', bin: '970431', aliases: ['eximbank', 'eib'] },
  { code: 'CAKE', shortName: 'Cake by VPBank', bin: '546034', aliases: ['cake'] },
  { code: 'TIMO', shortName: 'Timo', bin: '963388', aliases: ['timo'] },
];

function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function findBankByBin(bin: string | null | undefined): VietnamBankOption | null {
  const clean = (bin ?? '').replace(/[^0-9]/g, '');
  if (!clean) return null;
  return VIETNAM_POPULAR_BANKS.find((b) => b.bin === clean) ?? null;
}

export function inferBankBinFromName(bankName: string | null | undefined): string | null {
  const norm = stripVietnameseDiacritics((bankName ?? '').trim())
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!norm) return null;

  // Pass 1: exact shortName or code match
  for (const bank of VIETNAM_POPULAR_BANKS) {
    if (norm === bank.shortName.toLowerCase() || norm === bank.code.toLowerCase()) {
      return bank.bin;
    }
  }

  // Pass 2: whole-word / phrase boundary match so "vietcombank" never matches "mb"
  const padded = ` ${norm} `;
  for (const bank of VIETNAM_POPULAR_BANKS) {
    const shortNorm = bank.shortName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (padded.includes(` ${shortNorm} `) || padded.includes(` ${bank.code.toLowerCase()} `)) {
      return bank.bin;
    }
    if (
      bank.aliases.some((al) => {
        const cleanAlias = al.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        return cleanAlias.length >= 4
          ? norm.includes(cleanAlias)
          : padded.includes(` ${cleanAlias} `);
      })
    ) {
      return bank.bin;
    }
  }
  return null;
}

export function hasDisplayableTournamentPaymentInfo(
  config: TournamentPaymentConfig | null | undefined,
): boolean {
  if (!config || !config.paymentEnabled) return false;
  return Boolean(
    config.paymentAccountNumber?.trim() || config.paymentQrUrl?.trim(),
  );
}

/**
 * Renders the transfer memo string by substituting `{ten_doi}`, `{ten_vdv}`, and `{noidung}`
 * while keeping the string clean for banking apps.
 */
export function renderPaymentMemoTemplate(
  template: string | null | undefined,
  vars: {
    playerName?: string | null;
    teamName?: string | null;
    categoryName?: string | null;
    tournamentName?: string | null;
  },
): string {
  const rawTemplate = (template ?? '').trim() || 'DK {ten_vdv}';
  const vdv = (vars.playerName ?? '').trim() || 'Ten VDV';
  const doi = (vars.teamName ?? '').trim() || (vars.playerName ?? '').trim() || 'Ten Doi';
  const cat = (vars.categoryName ?? '').trim() || (vars.tournamentName ?? '').trim() || 'Giai';

  const replaced = rawTemplate
    .replace(/\{\s*(?:ten_doi|doi)\s*\}/gi, doi)
    .replace(/\{\s*(?:ten_vdv|vdv)\s*\}/gi, vdv)
    .replace(/\{\s*(?:noidung|noi_dung)\s*\}/gi, cat);

  return replaced.replace(/\s+/g, ' ').trim();
}

/**
 * Generates a concise default memo template for Team Battle 4-player squads
 * such as `[5H-S2] {ten_doi}` or `[PREFIX] {ten_doi}`.
 */
export function buildDefaultTeamBattleMemoTemplate(tournamentName: string): string {
  const norm = stripVietnameseDiacritics(tournamentName).toLowerCase();
  if (norm.includes('5h') && (norm.includes('s2') || norm.includes('season 2'))) {
    return '[5H-S2] {ten_doi}';
  }

  const tokens = stripVietnameseDiacritics(tournamentName)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return '[TEAM] {ten_doi}';
  }

  const joined = tokens.slice(0, 2).join('-');
  const prefix =
    joined.length <= 12
      ? joined
      : tokens
          .slice(0, 4)
          .map((t) => (t.length <= 3 ? t : t[0]))
          .join('')
          .slice(0, 12) || 'TEAM';

  return `[${prefix}] {ten_doi}`;
}

/**
 * Converts an ISO date (`YYYY-MM-DD` or timestamp) to Vietnamese `DD/MM/YYYY` format
 * without timezone drift.
 */
export function formatVietnameseDate(rawDate: string | null | undefined): string {
  const trimmed = (rawDate ?? '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return trimmed;
}

/**
 * Converts a transfer memo to clean ASCII (max 50 chars) for Napas VietQR `addInfo` query parameter.
 */
export function sanitizeMemoForVietQr(memo: string): string {
  return stripVietnameseDiacritics(memo)
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

export function computeRegistrationFeeSummary(params: {
  baseFeeAmount: number | null | undefined;
  isDoublesPairCombined: boolean;
}): {
  unitAmount: number;
  multiplier: 1 | 2;
  totalAmount: number;
} | null {
  const unit = Number(params.baseFeeAmount ?? 0);
  if (!Number.isFinite(unit) || unit <= 0) return null;
  const roundedUnit = Math.round(unit);
  const multiplier: 1 | 2 = params.isDoublesPairCombined ? 2 : 1;
  return {
    unitAmount: roundedUnit,
    multiplier,
    totalAmount: roundedUnit * multiplier,
  };
}

/**
 * Computes Team Battle squad fee (`teamFee = perPlayerFee * rosterSize`) from
 * `tournaments.payment_fee_amount` (which stores per-player entry fee) or category config.
 */
export function computeTeamBattleFeeSummary(params: {
  perPlayerFeeAmount: number | null | undefined;
  configFeePerPlayer?: number | null | undefined;
  configFeePerTeam?: number | null | undefined;
  rosterSize?: number | null | undefined;
}): {
  rosterSize: number;
  perPlayerFee: number;
  teamFee: number;
} {
  const rosterSize = Math.max(1, Math.round(Number(params.rosterSize ?? 4) || 4));
  const rawPerPlayer = Number(params.perPlayerFeeAmount ?? 0);
  if (Number.isFinite(rawPerPlayer) && rawPerPlayer > 0) {
    const perPlayerFee = Math.round(rawPerPlayer);
    return {
      rosterSize,
      perPlayerFee,
      teamFee: perPlayerFee * rosterSize,
    };
  }

  const rawCfgPerPlayer = Number(params.configFeePerPlayer ?? 0);
  if (Number.isFinite(rawCfgPerPlayer) && rawCfgPerPlayer > 0) {
    const perPlayerFee = Math.round(rawCfgPerPlayer);
    return {
      rosterSize,
      perPlayerFee,
      teamFee: perPlayerFee * rosterSize,
    };
  }

  const rawCfgPerTeam = Number(params.configFeePerTeam ?? 0);
  if (Number.isFinite(rawCfgPerTeam) && rawCfgPerTeam > 0) {
    const teamFee = Math.round(rawCfgPerTeam);
    return {
      rosterSize,
      perPlayerFee: Math.round(teamFee / rosterSize),
      teamFee,
    };
  }

  const defaultPerPlayer = 200_000;
  return {
    rosterSize,
    perPlayerFee: defaultPerPlayer,
    teamFee: defaultPerPlayer * rosterSize,
  };
}

/**
 * Resolves the QR image URL to display:
 * 1. Uploaded custom QR image (`paymentQrUrl`) if present
 * 2. Auto-generated Napas VietQR (`img.vietqr.io`) if bank BIN + account number are present
 * 3. `null` otherwise
 */
export function resolveTournamentPaymentQrImageUrl(
  config: Pick<
    TournamentPaymentConfig,
    | 'paymentQrUrl'
    | 'paymentBankBin'
    | 'paymentBankName'
    | 'paymentAccountNumber'
    | 'paymentAccountHolder'
  >,
  options?: {
    amount?: number | null;
    memo?: string | null;
  },
): { url: string; source: 'uploaded' | 'vietqr' } | null {
  if (config.paymentQrUrl?.trim()) {
    const resolved = resolveMediaUrl(config.paymentQrUrl.trim());
    if (resolved) {
      return { url: resolved, source: 'uploaded' };
    }
  }

  const accNo = (config.paymentAccountNumber ?? '').replace(/\s+/g, '').trim();
  const effectiveBin =
    (config.paymentBankBin ?? '').replace(/[^0-9]/g, '').trim() ||
    inferBankBinFromName(config.paymentBankName) ||
    '';

  if (accNo && effectiveBin.length === 6) {
    const qs = new URLSearchParams();
    if (options?.amount && options.amount > 0) {
      qs.set('amount', String(Math.round(options.amount)));
    }
    if (options?.memo?.trim()) {
      const cleanMemo = sanitizeMemoForVietQr(options.memo);
      if (cleanMemo) qs.set('addInfo', cleanMemo);
    }
    if (config.paymentAccountHolder?.trim()) {
      qs.set(
        'accountName',
        stripVietnameseDiacritics(config.paymentAccountHolder.trim()).toUpperCase(),
      );
    }
    const queryStr = qs.toString();
    const url = `https://img.vietqr.io/image/${encodeURIComponent(effectiveBin)}-${encodeURIComponent(accNo)}-compact2.png${queryStr ? `?${queryStr}` : ''}`;
    return { url, source: 'vietqr' };
  }

  return null;
}
