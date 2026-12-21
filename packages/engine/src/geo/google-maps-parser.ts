import {
  VIETNAM_REGIONS,
  calculateHaversineKm,
  normalizeVnRegionName,
} from './regional-clubs.js';

export const ALLOWED_GOOGLE_MAPS_HOSTS = [
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.google.com.vn',
  'www.google.com.vn',
] as const;

const ALLOWED_HOST_SET = new Set<string>(ALLOWED_GOOGLE_MAPS_HOSTS);

export interface ExtractedMapsInput {
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  needsRedirectResolve: boolean;
  isInVietnamBounds: boolean;
  isDirectCoords: boolean;
  isMapsUrl: boolean;
}

export interface ExtractedMapsHtmlCoords {
  lat: number;
  lng: number;
  placeName: string | null;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function isIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) return true;
  if (lower.includes(':') || lower.startsWith('[')) return true;
  return false;
}

function stripDiacritics(raw: string): string {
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

export function isInVietnamBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 8.0 &&
    lat <= 23.6 &&
    lng >= 102.0 &&
    lng <= 110.5
  );
}

export function isAllowedGoogleMapsUrl(input: string): boolean {
  if (!input || typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (isIpOrLocalhost(host)) return false;
  if (!ALLOWED_HOST_SET.has(host)) return false;

  if (host === 'goo.gl') {
    return parsed.pathname.startsWith('/maps/') || parsed.pathname === '/maps';
  }
  if (host === 'google.com' || host === 'www.google.com' || host === 'www.google.com.vn') {
    return parsed.pathname.startsWith('/maps') || parsed.pathname === '/search';
  }

  return true;
}

function parseDirectCoords(input: string): { lat: number; lng: number } | null {
  const m = input
    .trim()
    .match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number.parseFloat(m[1]!);
  const lng = Number.parseFloat(m[2]!);
  if (!isValidLatLng(lat, lng)) return null;
  return { lat, lng };
}

function parseCoordsPair(raw: string | null | undefined): { lat: number; lng: number } | null {
  if (!raw) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();
  const m = decoded.match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number.parseFloat(m[1]!);
  const lng = Number.parseFloat(m[2]!);
  if (!isValidLatLng(lat, lng)) return null;
  return { lat, lng };
}

function extractPlaceNameFromUrlPath(pathname: string): string | null {
  const m = pathname.match(/\/maps\/place\/([^/@?#]+)/i);
  if (!m?.[1]) return null;
  let decoded = m[1];
  try {
    decoded = decodeURIComponent(decoded.replace(/\+/g, ' '));
  } catch {
    decoded = decoded.replace(/\+/g, ' ');
  }
  decoded = decoded.trim();
  if (!decoded) return null;
  // Ignore raw coordinate strings like "16°04'04.1"N 108°13'15.0"E" or "16.0678,108.2208"
  if (/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(decoded)) return null;
  if (/^\d+°\d+'/.test(decoded)) return null;
  return decoded;
}

export function extractCoordinatesFromMapsInput(input: string): ExtractedMapsInput {
  const trimmed = (input ?? '').trim();
  if (!trimmed) {
    return {
      lat: null,
      lng: null,
      placeName: null,
      needsRedirectResolve: false,
      isInVietnamBounds: false,
      isDirectCoords: false,
      isMapsUrl: false,
    };
  }

  // 1. Direct pasted coordinates
  const direct = parseDirectCoords(trimmed);
  if (direct) {
    return {
      lat: Number(direct.lat.toFixed(6)),
      lng: Number(direct.lng.toFixed(6)),
      placeName: null,
      needsRedirectResolve: false,
      isInVietnamBounds: isInVietnamBounds(direct.lat, direct.lng),
      isDirectCoords: true,
      isMapsUrl: false,
    };
  }

  const isMapsUrl = isAllowedGoogleMapsUrl(trimmed);
  let lat: number | null = null;
  let lng: number | null = null;
  let placeName: string | null = null;
  let host = '';

  if (isMapsUrl) {
    try {
      const parsed = new URL(trimmed);
      host = parsed.hostname.toLowerCase();
      placeName = extractPlaceNameFromUrlPath(parsed.pathname);

      // 2. Pin coordinates: !3d<lat>!4d<lng> (take LAST valid pair)
      const pinMatches = Array.from(
        trimmed.matchAll(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g),
      );
      for (let i = pinMatches.length - 1; i >= 0; i--) {
        const candLat = Number.parseFloat(pinMatches[i]![1]!);
        const candLng = Number.parseFloat(pinMatches[i]![2]!);
        if (isValidLatLng(candLat, candLng)) {
          lat = candLat;
          lng = candLng;
          break;
        }
      }

      // 3. Query params: q, ll, query, destination, center, daddr, sll
      if (lat == null || lng == null) {
        const paramKeys = ['q', 'll', 'query', 'destination', 'center', 'daddr', 'sll'];
        for (const key of paramKeys) {
          const val = parsed.searchParams.get(key);
          const pair = parseCoordsPair(val);
          if (pair) {
            lat = pair.lat;
            lng = pair.lng;
            break;
          }
        }
      }

      // 4. Viewport center: @lat,lng
      if (lat == null || lng == null) {
        const atMatch = trimmed.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
        if (atMatch) {
          const candLat = Number.parseFloat(atMatch[1]!);
          const candLng = Number.parseFloat(atMatch[2]!);
          if (isValidLatLng(candLat, candLng)) {
            lat = candLat;
            lng = candLng;
          }
        }
      }
    } catch {
      // ignore invalid URL parse
    }
  }

  const isShortHost = host === 'maps.app.goo.gl' || host === 'goo.gl';
  const roundedLat = lat != null ? Number(lat.toFixed(6)) : null;
  const roundedLng = lng != null ? Number(lng.toFixed(6)) : null;

  return {
    lat: roundedLat,
    lng: roundedLng,
    placeName,
    needsRedirectResolve: isMapsUrl && (isShortHost || roundedLat == null || roundedLng == null),
    isInVietnamBounds:
      roundedLat != null && roundedLng != null ? isInVietnamBounds(roundedLat, roundedLng) : false,
    isDirectCoords: false,
    isMapsUrl,
  };
}

export function extractCoordinatesFromMapsHtml(html: string): ExtractedMapsHtmlCoords | null {
  if (!html) return null;

  let lat: number | null = null;
  let lng: number | null = null;

  const pinMatches = Array.from(
    html.matchAll(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/g),
  );
  if (pinMatches.length > 0) {
    for (let i = pinMatches.length - 1; i >= 0; i--) {
      const candLat = Number.parseFloat(pinMatches[i]![1]!);
      const candLng = Number.parseFloat(pinMatches[i]![2]!);
      if (isValidLatLng(candLat, candLng)) {
        lat = candLat;
        lng = candLng;
        break;
      }
    }
  }

  if (lat == null || lng == null) {
    const centerMatch = html.match(
      /(?:center|ll)=(-?\d{1,2}\.\d{3,})(?:,|%2C)(-?\d{1,3}\.\d{3,})/i,
    );
    if (centerMatch) {
      const candLat = Number.parseFloat(centerMatch[1]!);
      const candLng = Number.parseFloat(centerMatch[2]!);
      if (isValidLatLng(candLat, candLng)) {
        lat = candLat;
        lng = candLng;
      }
    }
  }

  if (lat == null || lng == null) return null;

  let placeName: string | null = null;
  const ogTitle = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
  );
  if (ogTitle?.[1]) {
    const cleaned = ogTitle[1]
      .replace(/\s*[·•-]\s*Google Maps.*$/i, '')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .trim();
    if (cleaned && cleaned.toLowerCase() !== 'google maps') {
      placeName = cleaned;
    }
  }

  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    placeName,
  };
}

export function matchVietnamRegionFromText(
  addressText?: string | null,
): { city: string; district: string | null } | null {
  if (!addressText || !addressText.trim()) return null;
  const norm = stripDiacritics(addressText);
  if (!norm) return null;
  const padded = ` ${norm} `;

  // 1. Try matching city + district together (longest district first)
  let matchedCity: string | null = null;
  for (const region of VIETNAM_REGIONS) {
    const cityAliases = [region.name, ...region.aliases]
      .map(stripDiacritics)
      .filter((s) => s.length >= 3)
      .sort((a, b) => b.length - a.length);
    if (cityAliases.some((a) => padded.includes(` ${a} `))) {
      matchedCity = region.name;
      const districtsSorted = [...region.districts].sort(
        (a, b) => stripDiacritics(b.name).length - stripDiacritics(a.name).length,
      );
      for (const dist of districtsSorted) {
        const distAliases = [dist.name, ...(dist.aliases ?? [])]
          .map(stripDiacritics)
          .filter((s) => s.length >= 2);
        if (distAliases.some((a) => padded.includes(` ${a} `))) {
          return { city: region.name, district: dist.name };
        }
      }
      break;
    }
  }

  if (matchedCity) {
    return { city: normalizeVnRegionName(matchedCity) ?? matchedCity, district: null };
  }

  // 2. Fallback: match unique district name directly
  for (const region of VIETNAM_REGIONS) {
    for (const dist of region.districts) {
      const distAliases = [dist.name, ...(dist.aliases ?? [])]
        .map(stripDiacritics)
        .filter((s) => s.length >= 4);
      if (distAliases.some((a) => padded.includes(` ${a} `))) {
        return { city: region.name, district: dist.name };
      }
    }
  }

  return null;
}

export function findNearestVietnamRegion(
  lat: number,
  lng: number,
): { city: string; district: string | null } | null {
  if (!isInVietnamBounds(lat, lng)) return null;

  let best: { city: string; district: string | null; distKm: number } | null = null;

  for (const region of VIETNAM_REGIONS) {
    for (const dist of region.districts) {
      const d = calculateHaversineKm({ lat, lng }, { lat: dist.lat, lng: dist.lng });
      if (!best || d < best.distKm) {
        best = { city: region.name, district: dist.name, distKm: d };
      }
    }
    const cityDist = calculateHaversineKm({ lat, lng }, { lat: region.lat, lng: region.lng });
    if (!best || cityDist < best.distKm) {
      best = { city: region.name, district: null, distKm: cityDist };
    }
  }

  if (!best || best.distKm > 60) return null;
  return { city: best.city, district: best.district };
}

export function buildGoogleMapsDirectionsUrl(
  lat: number,
  lng: number,
  _label?: string | null,
): string {
  return `https://www.google.com/maps/search/?api=1&query=${Number(lat.toFixed(6))},${Number(lng.toFixed(6))}`;
}

export function buildGoogleMapsEmbedUrl(lat: number, lng: number): string {
  return `https://maps.google.com/maps?q=${Number(lat.toFixed(6))},${Number(lng.toFixed(6))}&z=16&output=embed`;
}
