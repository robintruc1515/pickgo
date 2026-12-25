export type PvnaCheckStatus =
  | 'unchecked'
  | 'verified'
  | 'not_found'
  | 'ambiguous'
  | 'manual_override'
  | 'error';

export type PvnaTierFlag =
  | 'ok'
  | 'warn_near_cap'
  | 'over_cap'
  | 'mismatch_name'
  | 'unverified'
  | 'approved_exception';

export interface PvnaTierBucket {
  code: string;
  label: string;
  max_rating: number;
}

export interface PvnaRulesConfig {
  enabled: boolean;
  rating_mode: 'doubles' | 'singles';
  max_individual_rating: number | null;
  max_pair_rating: number | null;
  tolerance: number;
  auto_check_on_register: boolean;
  tier_buckets: PvnaTierBucket[];
}

export interface PvnaEvaluationInput {
  isDoubles: boolean;
  playerName?: string | null;
  partnerName?: string | null;
  pvnaPlayerName?: string | null;
  pvnaPartnerName?: string | null;
  pvnaPlayerRating: number | null;
  pvnaPartnerRating: number | null;
  playerCheckStatus?: PvnaCheckStatus;
  partnerCheckStatus?: PvnaCheckStatus;
  approvedException?: boolean;
  exceptionNote?: string | null;
}

export interface PvnaEvaluationResult {
  checkStatus: PvnaCheckStatus;
  combinedRating: number | null;
  tierFlag: PvnaTierFlag;
  flagNote: string;
  suggestedTier: string | null;
  overIndividualBy: number;
  overPairBy: number;
}

export const DEFAULT_PVNA_TIER_BUCKETS: PvnaTierBucket[] = [
  { code: 'C', label: 'Trình C (Phong trào)', max_rating: 3.0 },
  { code: 'B', label: 'Trình B (Bán chuyên)', max_rating: 3.8 },
  { code: 'A', label: 'Trình A (Mở rộng)', max_rating: 8.0 },
];

export function parsePvnaRules(raw: unknown, categoryType?: string | null): PvnaRulesConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const defaultMode: 'doubles' | 'singles' = categoryType === 'singles' ? 'singles' : 'doubles';

  const toNullableNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };

  const rawTol = Number(obj.tolerance ?? 0);
  const tolerance = Number.isFinite(rawTol) && rawTol >= 0 ? Math.round(rawTol * 100) / 100 : 0;

  const rawBuckets = Array.isArray(obj.tier_buckets) ? obj.tier_buckets : [];
  const tier_buckets: PvnaTierBucket[] = rawBuckets
    .map((b) => {
      if (!b || typeof b !== 'object') return null;
      const item = b as Record<string, unknown>;
      const code = String(item.code ?? '').trim();
      const label = String(item.label ?? code).trim();
      const max_rating = Number(item.max_rating);
      if (!code || !Number.isFinite(max_rating) || max_rating <= 0) return null;
      return { code, label, max_rating: Math.round(max_rating * 100) / 100 };
    })
    .filter((b): b is PvnaTierBucket => b !== null)
    .sort((a, b) => a.max_rating - b.max_rating);

  return {
    enabled: obj.enabled === true,
    rating_mode:
      obj.rating_mode === 'singles' || obj.rating_mode === 'doubles'
        ? obj.rating_mode
        : defaultMode,
    max_individual_rating: toNullableNum(obj.max_individual_rating),
    max_pair_rating: toNullableNum(obj.max_pair_rating),
    tolerance,
    auto_check_on_register: obj.auto_check_on_register !== false,
    tier_buckets: tier_buckets.length > 0 ? tier_buckets : DEFAULT_PVNA_TIER_BUCKETS,
  };
}

export function normalizeVnNameForCompare(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Flags obvious name mismatch between PickGo registration name and PVNA profile name.
 * Returns false if either name is missing or at least 1 meaningful token (>=2 chars) overlaps.
 */
export function isSuspiciousNameMismatch(
  pickgoName: string | null | undefined,
  pvnaName: string | null | undefined,
): boolean {
  const a = normalizeVnNameForCompare(pickgoName ?? '');
  const b = normalizeVnNameForCompare(pvnaName ?? '');
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return false;

  const tokensA = a.split(' ').filter((t) => t.length >= 2);
  const tokensB = new Set(b.split(' ').filter((t) => t.length >= 2));
  if (tokensA.length === 0 || tokensB.size === 0) return false;

  const overlap = tokensA.filter((t) => tokensB.has(t)).length;
  return overlap === 0;
}

export function suggestSkillTier(
  effectiveRating: number | null,
  buckets: PvnaTierBucket[],
): string | null {
  if (effectiveRating === null || !Number.isFinite(effectiveRating) || buckets.length === 0) {
    return null;
  }
  const sorted = [...buckets].sort((a, b) => a.max_rating - b.max_rating);
  for (const bucket of sorted) {
    if (effectiveRating <= bucket.max_rating + 1e-6) {
      return bucket.code;
    }
  }
  return sorted[sorted.length - 1]?.code ?? null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function evaluatePvnaRegistrationTier(
  input: PvnaEvaluationInput,
  rules: PvnaRulesConfig,
): PvnaEvaluationResult {
  const p1 =
    input.pvnaPlayerRating !== null && Number.isFinite(input.pvnaPlayerRating)
      ? round2(input.pvnaPlayerRating)
      : null;
  const p2 =
    input.isDoubles &&
    input.pvnaPartnerRating !== null &&
    Number.isFinite(input.pvnaPartnerRating)
      ? round2(input.pvnaPartnerRating)
      : null;

  const combinedRating = input.isDoubles
    ? p1 !== null && p2 !== null
      ? round2(p1 + p2)
      : null
    : p1;

  // Derive aggregate check status
  let checkStatus: PvnaCheckStatus = input.playerCheckStatus ?? (p1 !== null ? 'verified' : 'not_found');
  if (input.isDoubles) {
    const s1 = input.playerCheckStatus ?? (p1 !== null ? 'verified' : 'not_found');
    const s2 = input.partnerCheckStatus ?? (p2 !== null ? 'verified' : 'not_found');
    if (s1 === 'manual_override' || s2 === 'manual_override') {
      checkStatus = 'manual_override';
    } else if (s1 === 'verified' && s2 === 'verified') {
      checkStatus = 'verified';
    } else if (s1 === 'ambiguous' || s2 === 'ambiguous') {
      checkStatus = 'ambiguous';
    } else if (s1 === 'error' || s2 === 'error') {
      checkStatus = 'error';
    } else if (s1 === 'verified' || s2 === 'verified') {
      checkStatus = 'ambiguous';
    } else {
      checkStatus = 'not_found';
    }
  }

  // Tier suggestion uses max individual rating (for doubles) or player rating (for singles)
  const tierBasis = input.isDoubles
    ? p1 !== null && p2 !== null
      ? Math.max(p1, p2)
      : p1 ?? p2
    : p1;
  const suggestedTier = suggestSkillTier(tierBasis, rules.tier_buckets);

  if (input.approvedException) {
    return {
      checkStatus: 'manual_override',
      combinedRating,
      tierFlag: 'approved_exception',
      flagNote: input.exceptionNote?.trim()
        ? `BTC đặc cách: ${input.exceptionNote.trim()}`
        : 'BTC đã duyệt đặc cách',
      suggestedTier,
      overIndividualBy: 0,
      overPairBy: 0,
    };
  }

  const missingRating = p1 === null || (input.isDoubles && p2 === null);
  const nameMismatchP1 = isSuspiciousNameMismatch(input.playerName, input.pvnaPlayerName);
  const nameMismatchP2 =
    input.isDoubles && isSuspiciousNameMismatch(input.partnerName, input.pvnaPartnerName);

  const tol = Math.max(0, rules.tolerance ?? 0);
  const maxInd = rules.max_individual_rating;
  const maxPair = rules.max_pair_rating;

  let overIndBy = 0;
  let nearIndBy = 0;
  const overNotes: string[] = [];
  const nearNotes: string[] = [];

  if (rules.enabled && maxInd !== null) {
    if (p1 !== null) {
      const diff = round2(p1 - maxInd);
      if (diff > tol + 1e-6) {
        overIndBy = Math.max(overIndBy, diff);
        overNotes.push(`VĐV 1 vượt trần cá nhân +${diff.toFixed(2)} (${p1.toFixed(2)} > ${maxInd.toFixed(2)})`);
      } else if (diff > 1e-6) {
        nearIndBy = Math.max(nearIndBy, diff);
        nearNotes.push(`VĐV 1 sát trần cá nhân +${diff.toFixed(2)} (trong dung sai ${tol.toFixed(2)})`);
      }
    }
    if (input.isDoubles && p2 !== null) {
      const diff = round2(p2 - maxInd);
      if (diff > tol + 1e-6) {
        overIndBy = Math.max(overIndBy, diff);
        overNotes.push(`VĐV 2 vượt trần cá nhân +${diff.toFixed(2)} (${p2.toFixed(2)} > ${maxInd.toFixed(2)})`);
      } else if (diff > 1e-6) {
        nearIndBy = Math.max(nearIndBy, diff);
        nearNotes.push(`VĐV 2 sát trần cá nhân +${diff.toFixed(2)} (trong dung sai ${tol.toFixed(2)})`);
      }
    }
  }

  let overPairBy = 0;
  let nearPairBy = 0;
  if (rules.enabled && input.isDoubles && maxPair !== null && combinedRating !== null) {
    const diff = round2(combinedRating - maxPair);
    if (diff > tol + 1e-6) {
      overPairBy = diff;
      overNotes.push(
        `Tổng cặp vượt trần +${diff.toFixed(2)} (${combinedRating.toFixed(2)} / ${maxPair.toFixed(2)})`,
      );
    } else if (diff > 1e-6) {
      nearPairBy = diff;
      nearNotes.push(
        `Tổng cặp sát trần +${diff.toFixed(2)} (trong dung sai ${tol.toFixed(2)})`,
      );
    }
  }

  // Priority order: over_cap > warn_near_cap > mismatch_name > unverified > ok
  if (overIndBy > 0 || overPairBy > 0) {
    return {
      checkStatus,
      combinedRating,
      tierFlag: 'over_cap',
      flagNote: overNotes.join(' · '),
      suggestedTier,
      overIndividualBy: overIndBy,
      overPairBy,
    };
  }

  if (nearIndBy > 0 || nearPairBy > 0) {
    return {
      checkStatus,
      combinedRating,
      tierFlag: 'warn_near_cap',
      flagNote: nearNotes.join(' · '),
      suggestedTier,
      overIndividualBy: 0,
      overPairBy: 0,
    };
  }

  if (nameMismatchP1 || nameMismatchP2) {
    const who =
      nameMismatchP1 && nameMismatchP2
        ? 'Cả 2 VĐV'
        : nameMismatchP1
          ? 'VĐV 1'
          : 'VĐV 2';
    return {
      checkStatus,
      combinedRating,
      tierFlag: 'mismatch_name',
      flagNote: `${who} có tên trên PVNA khác tên đăng ký — BTC cần đối chiếu`,
      suggestedTier,
      overIndividualBy: 0,
      overPairBy: 0,
    };
  }

  if (missingRating) {
    const missingWho =
      p1 === null && input.isDoubles && p2 === null
        ? 'Chưa có điểm PVNA cho cả 2 VĐV'
        : p1 === null
          ? 'Chưa có điểm PVNA của VĐV 1'
          : 'Chưa có điểm PVNA của đồng đội';
    return {
      checkStatus,
      combinedRating,
      tierFlag: 'unverified',
      flagNote: missingWho,
      suggestedTier,
      overIndividualBy: 0,
      overPairBy: 0,
    };
  }

  return {
    checkStatus,
    combinedRating,
    tierFlag: 'ok',
    flagNote: rules.enabled
      ? 'Đạt chuẩn giới hạn điểm PVNA'
      : 'Đã đối chiếu điểm PVNA hợp lệ',
    suggestedTier,
    overIndividualBy: 0,
    overPairBy: 0,
  };
}
