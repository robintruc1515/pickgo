export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface VietnamDistrictCentroid {
  name: string;
  lat: number;
  lng: number;
  aliases?: string[];
}

export interface VietnamRegionOption {
  code: string;
  name: string;
  lat: number;
  lng: number;
  aliases: string[];
  districts: VietnamDistrictCentroid[];
}

export const VIETNAM_REGIONS: VietnamRegionOption[] = [
  {
    code: 'da-nang',
    name: 'Đà Nẵng',
    lat: 16.0544,
    lng: 108.2022,
    aliases: ['da nang', 'danang', 'dn', 'tp da nang', 'thanh pho da nang', 'quang nam', 'hoi an'],
    districts: [
      { name: 'Hải Châu', lat: 16.0678, lng: 108.2208, aliases: ['hai chau'] },
      { name: 'Thanh Khê', lat: 16.0685, lng: 108.1873, aliases: ['thanh khe'] },
      { name: 'Sơn Trà', lat: 16.0853, lng: 108.2481, aliases: ['son tra', 'my khe'] },
      { name: 'Ngũ Hành Sơn', lat: 16.0195, lng: 108.2506, aliases: ['ngu hanh son', 'an thuong'] },
      { name: 'Liên Chiểu', lat: 16.0748, lng: 108.1499, aliases: ['lien chieu', 'hoa khanh'] },
      { name: 'Cẩm Lệ', lat: 16.0103, lng: 108.2041, aliases: ['cam le', 'hoa xuan'] },
      { name: 'Hòa Vang', lat: 15.9994, lng: 108.1111, aliases: ['hoa vang'] },
    ],
  },
  {
    code: 'ho-chi-minh',
    name: 'TP. Hồ Chí Minh',
    lat: 10.7769,
    lng: 106.7009,
    aliases: [
      'tp hcm',
      'tphcm',
      'hcm',
      'hcmc',
      'ho chi minh',
      'tp ho chi minh',
      'sai gon',
      'saigon',
    ],
    districts: [
      { name: 'Quận 1', lat: 10.7757, lng: 106.7004, aliases: ['quan 1', 'q1'] },
      { name: 'Quận 3', lat: 10.7844, lng: 106.6844, aliases: ['quan 3', 'q3'] },
      { name: 'Quận 7', lat: 10.734, lng: 106.7218, aliases: ['quan 7', 'q7', 'phu my hung'] },
      { name: 'Quận 10', lat: 10.7746, lng: 106.6674, aliases: ['quan 10', 'q10'] },
      { name: 'Bình Thạnh', lat: 10.8038, lng: 106.7091, aliases: ['binh thanh'] },
      { name: 'Phú Nhuận', lat: 10.7992, lng: 106.6803, aliases: ['phu nhuan'] },
      { name: 'Tân Bình', lat: 10.8015, lng: 106.6526, aliases: ['tan binh'] },
      { name: 'Gò Vấp', lat: 10.8387, lng: 106.6653, aliases: ['go vap'] },
      { name: 'TP. Thủ Đức', lat: 10.8231, lng: 106.7595, aliases: ['thu duc', 'tp thu duc', 'thao dien', 'quan 2', 'quan 9'] },
      { name: 'Bình Chánh', lat: 10.6874, lng: 106.5939, aliases: ['binh chanh'] },
    ],
  },
  {
    code: 'ha-noi',
    name: 'Hà Nội',
    lat: 21.0285,
    lng: 105.8542,
    aliases: ['ha noi', 'hanoi', 'hn', 'tp ha noi', 'thanh pho ha noi'],
    districts: [
      { name: 'Ba Đình', lat: 21.0358, lng: 105.8189, aliases: ['ba dinh'] },
      { name: 'Hoàn Kiếm', lat: 21.0285, lng: 105.8542, aliases: ['hoan kiem'] },
      { name: 'Cầu Giấy', lat: 21.0319, lng: 105.7889, aliases: ['cau giay'] },
      { name: 'Đống Đa', lat: 21.0181, lng: 105.8292, aliases: ['dong da'] },
      { name: 'Hai Bà Trưng', lat: 21.0091, lng: 105.8608, aliases: ['hai ba trung'] },
      { name: 'Tây Hồ', lat: 21.0642, lng: 105.8235, aliases: ['tay ho'] },
      { name: 'Thanh Xuân', lat: 20.9938, lng: 105.8065, aliases: ['thanh xuan'] },
      { name: 'Long Biên', lat: 21.0451, lng: 105.8946, aliases: ['long bien'] },
      { name: 'Nam Từ Liêm', lat: 21.0173, lng: 105.7647, aliases: ['nam tu liem', 'my dinh'] },
      { name: 'Hà Đông', lat: 20.9714, lng: 105.7788, aliases: ['ha dong'] },
    ],
  },
  {
    code: 'khanh-hoa',
    name: 'Khánh Hòa',
    lat: 12.2388,
    lng: 109.1967,
    aliases: ['khanh hoa', 'nha trang', 'cam ranh'],
    districts: [
      { name: 'Nha Trang', lat: 12.2388, lng: 109.1967, aliases: ['nha trang'] },
      { name: 'Cam Ranh', lat: 11.9214, lng: 109.1591, aliases: ['cam ranh'] },
      { name: 'Ninh Hòa', lat: 12.4945, lng: 109.1223, aliases: ['ninh hoa'] },
    ],
  },
  {
    code: 'can-tho',
    name: 'Cần Thơ',
    lat: 10.0452,
    lng: 105.7469,
    aliases: ['can tho', 'tp can tho'],
    districts: [
      { name: 'Ninh Kiều', lat: 10.0341, lng: 105.7795, aliases: ['ninh kieu'] },
      { name: 'Cái Răng', lat: 10.0029, lng: 105.7521, aliases: ['cai rang'] },
      { name: 'Bình Thủy', lat: 10.0681, lng: 105.7248, aliases: ['binh thuy'] },
    ],
  },
  {
    code: 'hai-phong',
    name: 'Hải Phòng',
    lat: 20.8449,
    lng: 106.6881,
    aliases: ['hai phong', 'haiphong', 'tp hai phong'],
    districts: [
      { name: 'Hồng Bàng', lat: 20.8617, lng: 106.6746, aliases: ['hong bang'] },
      { name: 'Ngô Quyền', lat: 20.8559, lng: 106.7011, aliases: ['ngo quyen'] },
      { name: 'Lê Chân', lat: 20.8359, lng: 106.6789, aliases: ['le chan'] },
      { name: 'Hải An', lat: 20.8371, lng: 106.7429, aliases: ['hai an'] },
    ],
  },
  {
    code: 'binh-duong',
    name: 'Bình Dương',
    lat: 10.9804,
    lng: 106.6519,
    aliases: ['binh duong', 'thu dau mot', 'thuan an', 'di an'],
    districts: [
      { name: 'Thủ Dầu Một', lat: 10.9804, lng: 106.6519, aliases: ['thu dau mot'] },
      { name: 'Thuận An', lat: 10.9165, lng: 106.7024, aliases: ['thuan an'] },
      { name: 'Dĩ An', lat: 10.9069, lng: 106.7694, aliases: ['di an'] },
    ],
  },
  {
    code: 'dong-nai',
    name: 'Đồng Nai',
    lat: 10.9574,
    lng: 106.8427,
    aliases: ['dong nai', 'bien hoa'],
    districts: [
      { name: 'Biên Hòa', lat: 10.9574, lng: 106.8427, aliases: ['bien hoa'] },
      { name: 'Long Thành', lat: 10.7854, lng: 106.9522, aliases: ['long thanh'] },
      { name: 'Nhơn Trạch', lat: 10.7204, lng: 106.8901, aliases: ['nhon trach'] },
    ],
  },
  {
    code: 'hue',
    name: 'Huế',
    lat: 16.4637,
    lng: 107.5909,
    aliases: ['hue', 'tp hue', 'thua thien hue'],
    districts: [
      { name: 'Thuận Hóa', lat: 16.4637, lng: 107.5909, aliases: ['thuan hoa', 'tp hue'] },
      { name: 'Phú Xuân', lat: 16.4718, lng: 107.5784, aliases: ['phu xuan'] },
    ],
  },
  {
    code: 'quang-ninh',
    name: 'Quảng Ninh',
    lat: 20.9599,
    lng: 107.0425,
    aliases: ['quang ninh', 'ha long'],
    districts: [
      { name: 'Hạ Long', lat: 20.9599, lng: 107.0425, aliases: ['ha long'] },
      { name: 'Cẩm Phả', lat: 21.0122, lng: 107.2747, aliases: ['cam pha'] },
    ],
  },
  {
    code: 'lam-dong',
    name: 'Lâm Đồng',
    lat: 11.9404,
    lng: 108.4583,
    aliases: ['lam dong', 'da lat', 'dalat'],
    districts: [
      { name: 'Đà Lạt', lat: 11.9404, lng: 108.4583, aliases: ['da lat', 'dalat'] },
      { name: 'Bảo Lộc', lat: 11.5474, lng: 107.8077, aliases: ['bao loc'] },
    ],
  },
  {
    code: 'ba-ria-vung-tau',
    name: 'Bà Rịa - Vũng Tàu',
    lat: 10.346,
    lng: 107.0843,
    aliases: ['ba ria vung tau', 'ba ria', 'vung tau', 'brvt'],
    districts: [
      { name: 'Vũng Tàu', lat: 10.346, lng: 107.0843, aliases: ['vung tau'] },
      { name: 'Bà Rịa', lat: 10.4959, lng: 107.1683, aliases: ['ba ria'] },
    ],
  },
  {
    code: 'nghe-an',
    name: 'Nghệ An',
    lat: 18.6796,
    lng: 105.6813,
    aliases: ['nghe an', 'tp vinh'],
    districts: [
      { name: 'TP. Vinh', lat: 18.6796, lng: 105.6813, aliases: ['tp vinh', 'vinh'] },
    ],
  },
  {
    code: 'thanh-hoa',
    name: 'Thanh Hóa',
    lat: 19.8067,
    lng: 105.7852,
    aliases: ['thanh hoa', 'tp thanh hoa'],
    districts: [
      { name: 'TP. Thanh Hóa', lat: 19.8067, lng: 105.7852, aliases: ['tp thanh hoa'] },
      { name: 'Sầm Sơn', lat: 19.7443, lng: 105.9012, aliases: ['sam son'] },
    ],
  },
  {
    code: 'dak-lak',
    name: 'Đắk Lắk',
    lat: 12.6667,
    lng: 108.05,
    aliases: ['dak lak', 'buon ma thuot', 'bmt'],
    districts: [
      { name: 'Buôn Ma Thuột', lat: 12.6667, lng: 108.05, aliases: ['buon ma thuot', 'bmt'] },
    ],
  },
  {
    code: 'bac-ninh',
    name: 'Bắc Ninh',
    lat: 21.1861,
    lng: 106.0763,
    aliases: ['bac ninh', 'tp bac ninh'],
    districts: [
      { name: 'TP. Bắc Ninh', lat: 21.1861, lng: 106.0763, aliases: ['tp bac ninh'] },
      { name: 'Từ Sơn', lat: 21.1194, lng: 105.9631, aliases: ['tu son'] },
    ],
  },
];

const EARTH_RADIUS_KM = 6371;
export const DEFAULT_DISCOVERY_RADIUS_KM = 20;
export const MIN_DISCOVERY_RADIUS_KM = 5;
export const MAX_NEW_USER_RADIUS_KM = 30;
export const MAX_MEMBER_RADIUS_KM = 50;

function stripVnDiacritics(raw: string): string {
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

export function findVietnamRegion(raw?: string | null): VietnamRegionOption | null {
  if (!raw) return null;
  const norm = stripVnDiacritics(raw);
  if (!norm) return null;

  for (const region of VIETNAM_REGIONS) {
    if (stripVnDiacritics(region.name) === norm || region.code === norm.replace(/\s+/g, '-')) {
      return region;
    }
    if (region.aliases.some((alias) => stripVnDiacritics(alias) === norm)) {
      return region;
    }
  }

  const padded = ` ${norm} `;
  for (const region of VIETNAM_REGIONS) {
    const candidates = [region.name, ...region.aliases]
      .map((s) => stripVnDiacritics(s))
      .filter((s) => s.length >= 3)
      .sort((a, b) => b.length - a.length);
    if (candidates.some((c) => padded.includes(` ${c} `))) {
      return region;
    }
  }

  return null;
}

export function normalizeVnRegionName(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const region = findVietnamRegion(trimmed);
  return region ? region.name : trimmed;
}

export function findRegionCentroid(
  city?: string | null,
  district?: string | null,
): { city: string; district: string | null; lat: number; lng: number } | null {
  const region = findVietnamRegion(city);
  if (!region) {
    if (district) {
      const distNorm = stripVnDiacritics(district);
      for (const r of VIETNAM_REGIONS) {
        const matched = r.districts.find(
          (d) =>
            stripVnDiacritics(d.name) === distNorm ||
            (d.aliases ?? []).some((a) => stripVnDiacritics(a) === distNorm),
        );
        if (matched) {
          return { city: r.name, district: matched.name, lat: matched.lat, lng: matched.lng };
        }
      }
    }
    return null;
  }

  if (district && district.trim()) {
    const distNorm = stripVnDiacritics(district);
    const matched = region.districts.find(
      (d) =>
        stripVnDiacritics(d.name) === distNorm ||
        (d.aliases ?? []).some((a) => stripVnDiacritics(a) === distNorm) ||
        ` ${distNorm} `.includes(` ${stripVnDiacritics(d.name)} `),
    );
    if (matched) {
      return { city: region.name, district: matched.name, lat: matched.lat, lng: matched.lng };
    }
  }

  return {
    city: region.name,
    district: district?.trim() || null,
    lat: region.lat,
    lng: region.lng,
  };
}

export function calculateHaversineKm(a: GeoCoords, b: GeoCoords): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const cosVal =
    Math.sin(lat1) * Math.sin(lat2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const clamped = Math.min(1, Math.max(-1, cosVal));
  return EARTH_RADIUS_KM * Math.acos(clamped);
}

export function clampDiscoveryRadiusKm(
  requestedKm: number | null | undefined,
  isNewUser: boolean,
): number {
  const maxKm = isNewUser ? MAX_NEW_USER_RADIUS_KM : MAX_MEMBER_RADIUS_KM;
  if (typeof requestedKm !== 'number' || !Number.isFinite(requestedKm)) {
    return DEFAULT_DISCOVERY_RADIUS_KM;
  }
  return Math.min(maxKm, Math.max(MIN_DISCOVERY_RADIUS_KM, Math.round(requestedKm)));
}

export function formatDistanceVi(distanceKm: number | null | undefined): string {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return '';
  }
  if (distanceKm < 1) {
    const meters = Math.max(50, Math.round((distanceKm * 1000) / 10) * 10);
    return `${meters} m`;
  }
  if (distanceKm < 100) {
    return `${distanceKm.toFixed(1).replace('.', ',')} km`;
  }
  return `${Math.round(distanceKm)} km`;
}

export function matchesClubRegion(
  clubCity?: string | null,
  targetCity?: string | null,
): boolean {
  const normClub = normalizeVnRegionName(clubCity);
  const normTarget = normalizeVnRegionName(targetCity);
  if (!normClub || !normTarget) return false;
  return stripVnDiacritics(normClub) === stripVnDiacritics(normTarget);
}
