import { normalizeRankingPlayerName } from './external-rankings.js';

export interface KnownVnProAliasEntry {
  canonicalName: string;
  internationalName: string;
  aliases: readonly string[];
}

export const KNOWN_VN_PRO_ALIASES: readonly KnownVnProAliasEntry[] = [
  {
    canonicalName: 'Trương Vinh Hiển',
    internationalName: 'Hien Truong',
    aliases: ['truong vinh hien', 'hien truong', 'vinh hien truong', 'hien vinh truong', 'truong hien'],
  },
  {
    canonicalName: 'Lý Hoàng Nam',
    internationalName: 'Hoang Nam Ly',
    aliases: ['ly hoang nam', 'nam ly', 'hoang nam ly', 'nam hoang ly', 'ly nam'],
  },
  {
    canonicalName: 'Trịnh Linh Giang',
    internationalName: 'Giang Trinh',
    aliases: ['trinh linh giang', 'giang trinh', 'linh giang trinh', 'giang linh trinh', 'trinh giang'],
  },
  {
    canonicalName: 'Huỳnh Thiên Phúc',
    internationalName: 'Phuc Huynh',
    aliases: ['huynh thien phuc', 'phuc huynh', 'thien phuc huynh', 'phuc thien huynh', 'huynh phuc'],
  },
  {
    canonicalName: 'Đỗ Minh Quân',
    internationalName: 'Quan Do',
    aliases: ['do minh quan', 'quan do', 'minh quan do', 'quan minh do', 'do quan'],
  },
  {
    canonicalName: 'Lê Quốc Khánh',
    internationalName: 'Khanh Le',
    aliases: ['le quoc khanh', 'khanh le', 'quoc khanh le', 'khanh quoc le', 'le khanh'],
  },
  {
    canonicalName: 'Nguyễn Anh Thắng',
    internationalName: 'Thang Nguyen',
    aliases: ['nguyen anh thang', 'thang nguyen', 'anh thang nguyen', 'thang anh nguyen', 'nguyen thang'],
  },
  {
    canonicalName: 'Phạm Minh Tuấn',
    internationalName: 'Tuan Pham',
    aliases: ['pham minh tuan', 'tuan pham', 'minh tuan pham', 'tuan minh pham', 'pham tuan'],
  },
  {
    canonicalName: 'Vũ Hà Minh Đức',
    internationalName: 'Minh Duc Vu',
    aliases: ['vu ha minh duc', 'duc vu', 'minh duc vu', 'ha minh duc vu', 'vu duc'],
  },
  {
    canonicalName: 'Trần Phương Anh',
    internationalName: 'Sophia Phuong Anh',
    aliases: ['tran phuong anh', 'sophia phuong anh', 'phuong anh tran', 'sophia tran', 'phuong anh'],
  },
  {
    canonicalName: 'Sophia Huỳnh Trần Ngọc Nhi',
    internationalName: 'Sophia Huynh',
    aliases: ['sophia huynh tran ngoc nhi', 'sophia huynh', 'ngoc nhi huynh', 'sophia ngoc nhi', 'huynh tran ngoc nhi'],
  },
];

const KNOWN_ALIAS_TO_ENTRY = new Map<string, KnownVnProAliasEntry>();
for (const entry of KNOWN_VN_PRO_ALIASES) {
  for (const a of entry.aliases) {
    const norm = normalizeRankingPlayerName(a);
    if (norm) KNOWN_ALIAS_TO_ENTRY.set(norm, entry);
  }
}

export function hasVietnameseDiacritics(name: string | null | undefined): boolean {
  if (!name) return false;
  return /[^\u0000-\u007F]/.test(name);
}

/**
 * Picks the canonical display name when merging two Vietnamese player records:
 * prefers names with Vietnamese diacritics and more tokens (full legal name).
 */
export function pickPreferredVnCanonicalName(a: string, b: string): {
  canonicalName: string;
  internationalName: string | null;
} {
  const cleanA = (a || '').trim();
  const cleanB = (b || '').trim();
  if (!cleanA) return { canonicalName: cleanB, internationalName: null };
  if (!cleanB) return { canonicalName: cleanA, internationalName: null };

  const normA = normalizeRankingPlayerName(cleanA);
  const normB = normalizeRankingPlayerName(cleanB);
  const known = KNOWN_ALIAS_TO_ENTRY.get(normA) ?? KNOWN_ALIAS_TO_ENTRY.get(normB);
  if (known) {
    return {
      canonicalName: known.canonicalName,
      internationalName: known.internationalName,
    };
  }

  const aDia = hasVietnameseDiacritics(cleanA);
  const bDia = hasVietnameseDiacritics(cleanB);
  const aTokens = normA.split(' ').filter(Boolean).length;
  const bTokens = normB.split(' ').filter(Boolean).length;

  let canonical = cleanA;
  let other = cleanB;

  if (bDia && !aDia) {
    canonical = cleanB;
    other = cleanA;
  } else if (aDia === bDia && bTokens > aTokens) {
    canonical = cleanB;
    other = cleanA;
  }

  const intl =
    normalizeRankingPlayerName(other) !== normalizeRankingPlayerName(canonical) ||
    (!hasVietnameseDiacritics(other) && hasVietnameseDiacritics(canonical))
      ? other
      : null;

  return { canonicalName: canonical, internationalName: intl };
}

/**
 * Generates normalized Vietnamese <-> International ordering variants for 2-4 token names.
 * Never returns 1-token fragments to prevent false merges on generic nicknames ("hiền", "phúc").
 */
export function generateVietnameseNameAliases(fullName: string): string[] {
  const norm = normalizeRankingPlayerName(fullName);
  if (!norm) return [];

  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length < 2) return [norm];

  const out = new Set<string>([norm]);

  // Known curated top VN pros
  const known = KNOWN_ALIAS_TO_ENTRY.get(norm);
  if (known) {
    for (const a of known.aliases) {
      const kNorm = normalizeRankingPlayerName(a);
      if (kNorm && kNorm.split(' ').length >= 2) out.add(kNorm);
    }
  }

  if (tokens.length === 2) {
    const [a, b] = tokens as [string, string];
    out.add(`${b} ${a}`);
  } else if (tokens.length === 3) {
    const [a, b, c] = tokens as [string, string, string];
    // Assume VN order [Họ, Đệm, Tên] = [a, b, c]
    out.add(`${c} ${a}`);       // [Tên] [Họ] -> Hien Truong
    out.add(`${a} ${c}`);       // [Họ] [Tên] -> Truong Hien
    out.add(`${b} ${c} ${a}`);  // [Đệm] [Tên] [Họ] -> Vinh Hien Truong / Hoang Nam Ly
    out.add(`${c} ${b} ${a}`);  // [Tên] [Đệm] [Họ] -> Hien Vinh Truong
    // Also assume Western order [Đệm, Tên, Họ] = [a, b, c] (e.g. Hoang Nam Ly)
    out.add(`${c} ${a} ${b}`);  // [Họ] [Đệm] [Tên] -> Ly Hoang Nam
    out.add(`${b} ${c}`);       // [Tên] [Họ] -> Nam Ly
    out.add(`${c} ${b}`);       // [Họ] [Tên] -> Ly Nam
  } else if (tokens.length >= 4) {
    const first = tokens[0]!;
    const last = tokens[tokens.length - 1]!;
    const middle = tokens.slice(1, -1).join(' ');
    // VN order [Họ, ...Đệm, Tên]
    out.add(`${last} ${first}`);
    out.add(`${first} ${last}`);
    out.add(`${middle} ${last} ${first}`);
    out.add(`${last} ${middle} ${first}`);
    // Western order [...First+Middle, Họ]
    out.add(`${last} ${first} ${middle}`);
  }

  // Re-check if any generated variant hits curated dictionary
  for (const variant of Array.from(out)) {
    const hit = KNOWN_ALIAS_TO_ENTRY.get(variant);
    if (hit) {
      for (const a of hit.aliases) {
        const kNorm = normalizeRankingPlayerName(a);
        if (kNorm && kNorm.split(' ').length >= 2) out.add(kNorm);
      }
    }
  }

  return Array.from(out).filter((v) => v.split(' ').filter(Boolean).length >= 2);
}

export interface VnIdentityPlayerRecord {
  id: string;
  canonical_name: string;
  name_normalized?: string | null;
  aliases?: readonly string[] | null;
  country_code?: string | null;
  is_vn_source?: boolean;
}

export type VnIdentityMatchConfidence = 'exact' | 'high' | 'ambiguous' | 'none';

export interface VnIdentityMatchResult {
  matchedPlayerId: string | null;
  confidence: VnIdentityMatchConfidence;
  reason: string;
  candidates: string[];
}

function isVietnameseEligible(p: { country_code?: string | null; is_vn_source?: boolean }): boolean {
  if (p.is_vn_source === true) return true;
  return (p.country_code ?? '').trim().toUpperCase() === 'VN';
}

function isExplicitlyForeign(p: { country_code?: string | null; is_vn_source?: boolean }): boolean {
  if (p.is_vn_source === true) return false;
  const code = (p.country_code ?? '').trim().toUpperCase();
  return code !== '' && code !== 'VN';
}

/**
 * Matches a candidate player record against existing pro players strictly enforcing
 * ZERO FALSE MERGES:
 * - Rejects immediately if either side is non-VN (US, AU, CA, etc.).
 * - Rejects single-token nicknames (< 2 words) to avoid matching generic names ("Hiền").
 * - Marks `ambiguous` when >= 2 distinct VN records share the same alias key.
 */
export function matchVietnameseToInternationalPlayer(
  candidate: {
    id?: string;
    canonical_name: string;
    name_normalized?: string | null;
    aliases?: readonly string[] | null;
    country_code?: string | null;
    is_vn_source?: boolean;
  },
  existingPlayers: readonly VnIdentityPlayerRecord[],
): VnIdentityMatchResult {
  if (isExplicitlyForeign(candidate) || !isVietnameseEligible(candidate)) {
    return {
      matchedPlayerId: null,
      confidence: 'none',
      reason: 'Ứng viên không mang quốc tịch Việt Nam (chống gộp nhầm).',
      candidates: [],
    };
  }

  const candNorm = normalizeRankingPlayerName(candidate.name_normalized || candidate.canonical_name);
  const candTokens = candNorm.split(' ').filter(Boolean);
  if (!candNorm || candTokens.length < 2) {
    return {
      matchedPlayerId: null,
      confidence: 'none',
      reason: 'Tên quá ngắn (< 2 từ) — không tự động gộp.',
      candidates: [],
    };
  }

  const candKnown = KNOWN_ALIAS_TO_ENTRY.get(candNorm);
  const candExactSet = new Set<string>([candNorm]);
  for (const a of candidate.aliases ?? []) {
    const na = normalizeRankingPlayerName(a);
    if (na && na.split(' ').length >= 2) candExactSet.add(na);
  }
  const candAliasSet = new Set<string>(generateVietnameseNameAliases(candNorm));
  for (const a of candExactSet) {
    for (const v of generateVietnameseNameAliases(a)) candAliasSet.add(v);
  }

  const exactMatches: VnIdentityPlayerRecord[] = [];
  const highMatches: VnIdentityPlayerRecord[] = [];

  for (const existing of existingPlayers) {
    if (candidate.id && existing.id === candidate.id) continue;
    if (isExplicitlyForeign(existing) || !isVietnameseEligible(existing)) continue;

    const exNorm = normalizeRankingPlayerName(existing.name_normalized || existing.canonical_name);
    if (!exNorm || exNorm.split(' ').length < 2) continue;

    const exExactSet = new Set<string>([exNorm]);
    for (const a of existing.aliases ?? []) {
      const na = normalizeRankingPlayerName(a);
      if (na && na.split(' ').length >= 2) exExactSet.add(na);
    }

    // 1. Direct normalized/alias intersection or shared curated VN pro entry
    const exKnown = KNOWN_ALIAS_TO_ENTRY.get(exNorm);
    const hasDirectHit =
      Array.from(candExactSet).some((k) => exExactSet.has(k)) ||
      (candKnown && exKnown && candKnown.canonicalName === exKnown.canonicalName);

    if (hasDirectHit) {
      exactMatches.push(existing);
      continue;
    }

    // 2. Algorithmic VN <-> International reorder match (strict zero false merge):
    //    - If BOTH have >= 3 words: require exact multiset/token equality (never merge Trần Đức Minh with Trần Tuấn Minh!)
    //    - If one has 2 words and the other has >= 2 words: allow [Tên] [Họ] <-> [Họ] ... [Tên]
    const candTokenList = candNorm.split(' ').filter(Boolean);
    const exTokenList = exNorm.split(' ').filter(Boolean);
    let hasAlgorithmicMatch = false;

    if (candTokenList.length >= 3 && exTokenList.length >= 3) {
      const sortedCand = [...candTokenList].sort().join(' ');
      const sortedEx = [...exTokenList].sort().join(' ');
      hasAlgorithmicMatch = sortedCand === sortedEx;
    } else if (candTokenList.length === 2 || exTokenList.length === 2) {
      const shortTokens = candTokenList.length === 2 ? candTokenList : exTokenList;
      const longTokens = candTokenList.length === 2 ? exTokenList : candTokenList;
      if (longTokens.length === 2) {
        hasAlgorithmicMatch =
          shortTokens[0] === longTokens[1] && shortTokens[1] === longTokens[0];
      } else {
        const longFirst = longTokens[0]!;
        const longLast = longTokens[longTokens.length - 1]!;
        // Match Western short form [Tên] [Họ] <-> VN full form [Họ] ... [Tên]
        // OR reversed [Họ] [Tên] when one record explicitly has no diacritics
        const westernPairMatch = shortTokens[0] === longLast && shortTokens[1] === longFirst;
        const vnShortPairMatch = shortTokens[0] === longFirst && shortTokens[1] === longLast;
        hasAlgorithmicMatch = westernPairMatch || vnShortPairMatch;
      }
    }

    if (hasAlgorithmicMatch) {
      highMatches.push(existing);
    }
  }

  if (exactMatches.length === 1) {
    const target = exactMatches[0]!;
    return {
      matchedPlayerId: target.id,
      confidence: 'exact',
      reason: `Khớp chính xác định danh VN (${candidate.canonical_name} ↔ ${target.canonical_name})`,
      candidates: [target.id],
    };
  }
  if (exactMatches.length > 1) {
    return {
      matchedPlayerId: null,
      confidence: 'ambiguous',
      reason: `Phát hiện ${exactMatches.length} hồ sơ VN trùng khóa chính xác với "${candidate.canonical_name}".`,
      candidates: exactMatches.map((m) => m.id),
    };
  }

  if (highMatches.length === 1) {
    const target = highMatches[0]!;
    return {
      matchedPlayerId: target.id,
      confidence: 'high',
      reason: `Khớp duy nhất biến thể tên VN ↔ Quốc tế (${candidate.canonical_name} ↔ ${target.canonical_name})`,
      candidates: [target.id],
    };
  }
  if (highMatches.length > 1) {
    return {
      matchedPlayerId: null,
      confidence: 'ambiguous',
      reason: `Có ${highMatches.length} hồ sơ VN cùng khớp tên quốc tế "${candidate.canonical_name}" — cần Admin duyệt tay.`,
      candidates: highMatches.map((m) => m.id),
    };
  }

  return {
    matchedPlayerId: null,
    confidence: 'none',
    reason: 'Không tìm thấy hồ sơ VN trùng khớp.',
    candidates: [],
  };
}
