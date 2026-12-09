export type GuestPartnerSkillLevel = 'beginner' | 'intermediate' | 'advanced';
export type PartnerGenderBinary = 'male' | 'female';

export const GUEST_PARTNER_SKILL_OPTIONS: ReadonlyArray<{
  value: GuestPartnerSkillLevel;
  label: string;
}> = [
  { value: 'beginner', label: 'Sơ cấp' },
  { value: 'intermediate', label: 'Trung cấp' },
  { value: 'advanced', label: 'Nâng cao' },
];

export function formatGuestSkillLevelVi(skill: string | null | undefined): string | null {
  if (!skill) return null;
  const found = GUEST_PARTNER_SKILL_OPTIONS.find((o) => o.value === skill);
  return found?.label ?? null;
}

export function formatPartnerGenderVi(gender: string | null | undefined): string | null {
  if (gender === 'male') return 'Nam';
  if (gender === 'female') return 'Nữ';
  return null;
}

export function normalizeVnNameForFuzzyMatch(input: string | null | undefined): string {
  if (!input) return '';
  return input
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
 * Mirrors `public.is_fuzzy_vn_name_match(p_name_a, p_name_b)` in PostgreSQL:
 * - Exact normalized match ("Nguyen Van Minh" === "Nguyễn Văn Minh")
 * - Same multi-word token set in any order ("Minh Tran" === "Trần Minh")
 * - Multi-word token subset sharing the Vietnamese given name (last token),
 *   e.g. "Hoàng Nam" ~ "Lê Hoàng Nam", "Trần Minh" ~ "Trần Quốc Minh"
 * - Single-word nickname (>= 2 chars) matching the given name (last token),
 *   e.g. "Bình" ~ "Nguyễn Văn Bình"
 */
export function isFuzzyVietnameseNameMatch(
  nameA: string | null | undefined,
  nameB: string | null | undefined,
): boolean {
  const a = normalizeVnNameForFuzzyMatch(nameA);
  const b = normalizeVnNameForFuzzyMatch(nameB);
  if (!a || !b) return false;
  if (a === b) return true;

  const toksA = a.split(' ').filter(Boolean);
  const toksB = b.split(' ').filter(Boolean);
  if (toksA.length === 0 || toksB.length === 0) return false;

  const setA = new Set(toksA);
  const setB = new Set(toksB);
  const aSubsetB = toksA.every((t) => setB.has(t));
  const bSubsetA = toksB.every((t) => setA.has(t));

  if (toksA.length >= 2 && toksB.length >= 2 && aSubsetB && bSubsetA) {
    return true;
  }

  const lastA = toksA[toksA.length - 1];
  const lastB = toksB[toksB.length - 1];

  if (toksA.length >= 2 && toksB.length >= 2 && lastA === lastB && (aSubsetB || bSubsetA)) {
    return true;
  }

  if (toksA.length === 1 && a.length >= 2 && a === lastB) {
    return true;
  }

  if (toksB.length === 1 && b.length >= 2 && b === lastA) {
    return true;
  }

  return false;
}

export interface DirectoryCandidateForFuzzyMatch {
  id: string;
  name: string;
  gender?: string | null;
}

export function findFuzzyClubDirectoryMatches<T extends DirectoryCandidateForFuzzyMatch>(
  guestName: string,
  candidates: readonly T[],
  options?: {
    excludePlayerId?: string | null;
    limit?: number;
  },
): T[] {
  const normGuest = normalizeVnNameForFuzzyMatch(guestName);
  if (normGuest.length < 2) return [];

  const excludeId = options?.excludePlayerId ?? null;
  const limit = options?.limit ?? 3;

  const scored: Array<{ item: T; score: number }> = [];
  for (const item of candidates) {
    if (excludeId && item.id === excludeId) continue;
    const normItem = normalizeVnNameForFuzzyMatch(item.name);
    if (!normItem) continue;

    if (normItem === normGuest) {
      scored.push({ item, score: 0 });
    } else if (isFuzzyVietnameseNameMatch(guestName, item.name)) {
      scored.push({ item, score: 1 });
    } else if (normGuest.length >= 4 && normItem.includes(normGuest)) {
      scored.push({ item, score: 2 });
    }
  }

  return scored
    .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name, 'vi'))
    .slice(0, limit)
    .map((s) => s.item);
}

/**
 * Resolves the required/default partner gender based on category type and primary player's gender.
 */
export function resolveAutoGuestPartnerGender(
  categoryType: string,
  selfGender: 'male' | 'female' | null,
): PartnerGenderBinary | null {
  if (categoryType === 'mens_doubles') return 'male';
  if (categoryType === 'womens_doubles') return 'female';
  if (categoryType === 'mixed_doubles') {
    if (selfGender === 'male') return 'female';
    if (selfGender === 'female') return 'male';
    return null;
  }
  return null;
}

export function validateGuestPartnerGender(
  categoryType: string,
  selfGender: 'male' | 'female' | null,
  partnerGender: '' | PartnerGenderBinary,
): { valid: boolean; lockedGender: PartnerGenderBinary | null; errorMessage: string | null } {
  if (categoryType === 'mens_doubles') {
    return {
      valid: selfGender === 'male' && partnerGender === 'male',
      lockedGender: 'male',
      errorMessage:
        selfGender !== 'male'
          ? 'Nội dung Đôi Nam yêu cầu bạn có giới tính Nam.'
          : partnerGender && partnerGender !== 'male'
            ? 'Nội dung Đôi Nam yêu cầu đồng đội có giới tính Nam.'
            : null,
    };
  }

  if (categoryType === 'womens_doubles') {
    return {
      valid: selfGender === 'female' && partnerGender === 'female',
      lockedGender: 'female',
      errorMessage:
        selfGender !== 'female'
          ? 'Nội dung Đôi Nữ yêu cầu bạn có giới tính Nữ.'
          : partnerGender && partnerGender !== 'female'
            ? 'Nội dung Đôi Nữ yêu cầu đồng đội có giới tính Nữ.'
            : null,
    };
  }

  if (categoryType === 'mixed_doubles') {
    if (!selfGender) {
      return {
        valid: false,
        lockedGender: null,
        errorMessage: 'Vui lòng chọn giới tính của bạn ở phía trên để hệ thống khớp cặp Nam – Nữ.',
      };
    }
    const expected: PartnerGenderBinary = selfGender === 'male' ? 'female' : 'male';
    return {
      valid: partnerGender === expected,
      lockedGender: expected,
      errorMessage:
        partnerGender && partnerGender !== expected
          ? `Nội dung Đôi Nam Nữ yêu cầu đồng đội giới tính ${expected === 'female' ? 'Nữ' : 'Nam'}.`
          : null,
    };
  }

  return {
    valid: partnerGender === 'male' || partnerGender === 'female',
    lockedGender: null,
    errorMessage: null,
  };
}
