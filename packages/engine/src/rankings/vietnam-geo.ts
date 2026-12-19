export type VnRegionCode = 'north' | 'central' | 'south';

export interface VnRegionMeta {
  code: VnRegionCode;
  name: string;
  shortLabel: string;
}

export interface VnProvinceMeta {
  code: string;
  name: string;
  regionCode: VnRegionCode;
  regionName: string;
  aliases: string[];
  displayOrder: number;
  /** Old pre-2025 province names merged into this municipality/province for UI hints. */
  mergedNote?: string;
}

export interface ResolvedVnProvince {
  provinceCode: string;
  provinceName: string;
  regionCode: VnRegionCode;
  regionName: string;
}

export const VN_REGIONS: VnRegionMeta[] = [
  { code: 'north', name: 'Miền Bắc', shortLabel: 'Miền Bắc' },
  { code: 'central', name: 'Miền Trung', shortLabel: 'Miền Trung' },
  { code: 'south', name: 'Miền Nam', shortLabel: 'Miền Nam' },
];

export const VN_PROVINCES_34: VnProvinceMeta[] = [
  // Miền Bắc (15)
  { code: 'ha-noi', name: 'Hà Nội', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['ha noi', 'hanoi', 'hn', 'thu do'], displayOrder: 1 },
  { code: 'hai-phong', name: 'Hải Phòng', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['hai phong', 'haiphong', 'hai duong', 'hải dương'], displayOrder: 2, mergedNote: 'gồm Hải Dương cũ' },
  { code: 'quang-ninh', name: 'Quảng Ninh', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['quang ninh', 'ha long', 'hạ long'], displayOrder: 3 },
  { code: 'bac-ninh', name: 'Bắc Ninh', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['bac ninh', 'bac giang', 'bắc giang'], displayOrder: 4, mergedNote: 'gồm Bắc Giang cũ' },
  { code: 'hung-yen', name: 'Hưng Yên', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['hung yen', 'thai binh', 'thái bình'], displayOrder: 5, mergedNote: 'gồm Thái Bình cũ' },
  { code: 'ninh-binh', name: 'Ninh Bình', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['ninh binh', 'ha nam', 'hà nam', 'nam dinh', 'nam định'], displayOrder: 6, mergedNote: 'gồm Hà Nam, Nam Định cũ' },
  { code: 'phu-tho', name: 'Phú Thọ', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['phu tho', 'vinh phuc', 'vĩnh phúc', 'hoa binh', 'hòa bình'], displayOrder: 7, mergedNote: 'gồm Vĩnh Phúc, Hòa Bình cũ' },
  { code: 'thai-nguyen', name: 'Thái Nguyên', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['thai nguyen', 'bac kan', 'bắc kạn'], displayOrder: 8, mergedNote: 'gồm Bắc Kạn cũ' },
  { code: 'tuyen-quang', name: 'Tuyên Quang', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['tuyen quang', 'ha giang', 'hà giang'], displayOrder: 9, mergedNote: 'gồm Hà Giang cũ' },
  { code: 'lao-cai', name: 'Lào Cai', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['lao cai', 'yen bai', 'yên bái'], displayOrder: 10, mergedNote: 'gồm Yên Bái cũ' },
  { code: 'cao-bang', name: 'Cao Bằng', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['cao bang'], displayOrder: 11 },
  { code: 'lang-son', name: 'Lạng Sơn', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['lang son'], displayOrder: 12 },
  { code: 'son-la', name: 'Sơn La', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['son la'], displayOrder: 13 },
  { code: 'dien-bien', name: 'Điện Biên', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['dien bien'], displayOrder: 14 },
  { code: 'lai-chau', name: 'Lai Châu', regionCode: 'north', regionName: 'Miền Bắc', aliases: ['lai chau'], displayOrder: 15 },

  // Miền Trung (11)
  { code: 'thanh-hoa', name: 'Thanh Hóa', regionCode: 'central', regionName: 'Miền Trung', aliases: ['thanh hoa'], displayOrder: 16 },
  { code: 'nghe-an', name: 'Nghệ An', regionCode: 'central', regionName: 'Miền Trung', aliases: ['nghe an', 'vinh'], displayOrder: 17 },
  { code: 'ha-tinh', name: 'Hà Tĩnh', regionCode: 'central', regionName: 'Miền Trung', aliases: ['ha tinh'], displayOrder: 18 },
  { code: 'quang-tri', name: 'Quảng Trị', regionCode: 'central', regionName: 'Miền Trung', aliases: ['quang tri', 'quang binh', 'quảng bình', 'dong hoi', 'đồng hới'], displayOrder: 19, mergedNote: 'gồm Quảng Bình cũ' },
  { code: 'hue', name: 'Huế', regionCode: 'central', regionName: 'Miền Trung', aliases: ['hue', 'thua thien hue', 'thừa thiên huế', 'tp hue'], displayOrder: 20, mergedNote: 'Thừa Thiên Huế cũ' },
  { code: 'da-nang', name: 'Đà Nẵng', regionCode: 'central', regionName: 'Miền Trung', aliases: ['da nang', 'danang', 'dn', 'quang nam', 'quảng nam', 'hoi an', 'hội an', 'tam ky', 'tam kỳ'], displayOrder: 21, mergedNote: 'gồm Quảng Nam cũ' },
  { code: 'quang-ngai', name: 'Quảng Ngãi', regionCode: 'central', regionName: 'Miền Trung', aliases: ['quang ngai', 'kon tum'], displayOrder: 22, mergedNote: 'gồm Kon Tum cũ' },
  { code: 'gia-lai', name: 'Gia Lai', regionCode: 'central', regionName: 'Miền Trung', aliases: ['gia lai', 'binh dinh', 'bình định', 'quy nhon', 'quy nhơn', 'pleiku'], displayOrder: 23, mergedNote: 'gồm Bình Định cũ' },
  { code: 'dak-lak', name: 'Đắk Lắk', regionCode: 'central', regionName: 'Miền Trung', aliases: ['dak lak', 'phu yen', 'phú yên', 'buon ma thuot', 'buôn ma thuột', 'tuy hoa', 'tuy hòa'], displayOrder: 24, mergedNote: 'gồm Phú Yên cũ' },
  { code: 'khanh-hoa', name: 'Khánh Hòa', regionCode: 'central', regionName: 'Miền Trung', aliases: ['khanh hoa', 'ninh thuan', 'ninh thuận', 'nha trang', 'phan rang'], displayOrder: 25, mergedNote: 'gồm Ninh Thuận cũ' },
  { code: 'lam-dong', name: 'Lâm Đồng', regionCode: 'central', regionName: 'Miền Trung', aliases: ['lam dong', 'dak nong', 'đắk nông', 'binh thuan', 'bình thuận', 'da lat', 'đà lạt', 'phan thiet', 'phan thiết'], displayOrder: 26, mergedNote: 'gồm Đắk Nông, Bình Thuận cũ' },

  // Miền Nam (8)
  { code: 'ho-chi-minh', name: 'TP. Hồ Chí Minh', regionCode: 'south', regionName: 'Miền Nam', aliases: ['ho chi minh', 'hcm', 'hcmc', 'tphcm', 'tp hcm', 'sai gon', 'saigon', 'binh duong', 'bình dương', 'ba ria vung tau', 'bà rịa vũng tàu', 'ba ria', 'vung tau', 'vũng tàu', 'thu duc', 'thủ đức'], displayOrder: 27, mergedNote: 'gồm Bình Dương, BR-VT cũ' },
  { code: 'dong-nai', name: 'Đồng Nai', regionCode: 'south', regionName: 'Miền Nam', aliases: ['dong nai', 'binh phuoc', 'bình phước', 'bien hoa', 'biên hòa'], displayOrder: 28, mergedNote: 'gồm Bình Phước cũ' },
  { code: 'tay-ninh', name: 'Tây Ninh', regionCode: 'south', regionName: 'Miền Nam', aliases: ['tay ninh', 'long an'], displayOrder: 29, mergedNote: 'gồm Long An cũ' },
  { code: 'can-tho', name: 'Cần Thơ', regionCode: 'south', regionName: 'Miền Nam', aliases: ['can tho', 'soc trang', 'sóc trăng', 'hau giang', 'hậu giang'], displayOrder: 30, mergedNote: 'gồm Sóc Trăng, Hậu Giang cũ' },
  { code: 'dong-thap', name: 'Đồng Tháp', regionCode: 'south', regionName: 'Miền Nam', aliases: ['dong thap', 'tien giang', 'tiền giang', 'my tho', 'mỹ tho'], displayOrder: 31, mergedNote: 'gồm Tiền Giang cũ' },
  { code: 'vinh-long', name: 'Vĩnh Long', regionCode: 'south', regionName: 'Miền Nam', aliases: ['vinh long', 'ben tre', 'bến tre', 'tra vinh', 'trà vinh'], displayOrder: 32, mergedNote: 'gồm Bến Tre, Trà Vinh cũ' },
  { code: 'an-giang', name: 'An Giang', regionCode: 'south', regionName: 'Miền Nam', aliases: ['an giang', 'kien giang', 'kiên giang', 'phu quoc', 'phú quốc', 'rach gia', 'rạch giá'], displayOrder: 33, mergedNote: 'gồm Kiên Giang cũ' },
  { code: 'ca-mau', name: 'Cà Mau', regionCode: 'south', regionName: 'Miền Nam', aliases: ['ca mau', 'bac lieu', 'bạc liêu'], displayOrder: 34, mergedNote: 'gồm Bạc Liêu cũ' },
];

const PROVINCE_BY_CODE = new Map<string, VnProvinceMeta>(
  VN_PROVINCES_34.map((p) => [p.code, p]),
);

function normalizeVnGeoText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface CompiledAliasRule {
  phrase: string;
  padded: string;
  isShortCode: boolean;
  province: VnProvinceMeta;
}

const COMPILED_ALIAS_RULES: CompiledAliasRule[] = (() => {
  const rules: CompiledAliasRule[] = [];
  for (const province of VN_PROVINCES_34) {
    const rawTokens = new Set<string>([
      province.name,
      province.code.replace(/-/g, ' '),
      ...province.aliases,
    ]);
    for (const token of rawTokens) {
      const phrase = normalizeVnGeoText(token);
      if (!phrase) continue;
      rules.push({
        phrase,
        padded: ` ${phrase} `,
        isShortCode: phrase.length <= 2,
        province,
      });
    }
  }
  // Match longest phrases first so "ba ria vung tau" wins over shorter aliases
  rules.sort((a, b) => b.phrase.length - a.phrase.length);
  return rules;
})();

export function getVietnamProvinceByCode(code?: string | null): VnProvinceMeta | null {
  if (!code) return null;
  return PROVINCE_BY_CODE.get(code.trim().toLowerCase()) ?? null;
}

/**
 * Resolves free-text city/province/club labels (including pre-2025 63-province names,
 * English spellings, and major cities) to one of the 34 official provinces & 3 regions.
 * Uses strict word-boundary checks and avoids false positives on short abbreviations.
 */
export function resolveVietnamProvince(rawText?: string | null): ResolvedVnProvince | null {
  const norm = normalizeVnGeoText(rawText);
  if (!norm) return null;

  // 1. Exact full match (allows short codes like "hn" / "dn" when the whole field is just the code)
  for (const rule of COMPILED_ALIAS_RULES) {
    if (norm === rule.phrase) {
      return {
        provinceCode: rule.province.code,
        provinceName: rule.province.name,
        regionCode: rule.province.regionCode,
        regionName: rule.province.regionName,
      };
    }
  }

  // 2. Word-boundary substring match (skip 2-char abbreviations inside longer text to prevent false matches)
  const paddedInput = ` ${norm} `;
  for (const rule of COMPILED_ALIAS_RULES) {
    if (rule.isShortCode) continue;
    // Special guard: "vinh" alone inside names like "Trương Vinh Hiển" or "Vĩnh Long" must match only whole club/location context
    if (rule.phrase === 'vinh' && !/\b(tp vinh|thanh pho vinh|nghe an)\b/.test(norm)) {
      continue;
    }
    if (paddedInput.includes(rule.padded)) {
      return {
        provinceCode: rule.province.code,
        provinceName: rule.province.name,
        regionCode: rule.province.regionCode,
        regionName: rule.province.regionName,
      };
    }
  }

  return null;
}

export interface VnProvinceSearchResult {
  province: VnProvinceMeta;
  matchedAlias: string | null;
}

/**
 * Accent-free search across all 34 provinces including pre-2025 merged province names.
 */
export function searchVietnamProvinces(query: string): VnProvinceSearchResult[] {
  const qNorm = normalizeVnGeoText(query);
  if (!qNorm) {
    return VN_PROVINCES_34.map((province) => ({ province, matchedAlias: null }));
  }

  const out: VnProvinceSearchResult[] = [];
  for (const province of VN_PROVINCES_34) {
    const nameNorm = normalizeVnGeoText(province.name);
    const codeNorm = normalizeVnGeoText(province.code.replace(/-/g, ' '));
    if (nameNorm.includes(qNorm) || codeNorm.includes(qNorm)) {
      out.push({ province, matchedAlias: null });
      continue;
    }
    const matched = province.aliases.find((al) => normalizeVnGeoText(al).includes(qNorm)) ?? null;
    if (matched) {
      out.push({ province, matchedAlias: matched });
    }
  }
  return out;
}
