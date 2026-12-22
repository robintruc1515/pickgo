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
  extractedUrl?: string | null;
  hintPlaceName?: string | null;
}

export interface ExtractedMapsHtmlCoords {
  lat: number;
  lng: number;
  placeName: string | null;
}

function isInStrictVietnamFrame(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 8.1 &&
    lat <= 23.5 &&
    lng >= 102.1 &&
    lng <= 109.6
  );
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Detects Google Maps default datacenter coordinates for Singapore (`1.3140, 103.8254`
 * or `1.3521, 103.8198`) returned when fetching from Singapore-region servers (e.g. Vercel sin1).
 * Returns `false` if the place context explicitly mentions "Singapore".
 */
export function isSingaporeDatacenterFallback(
  lat: number,
  lng: number,
  contextText?: string | null,
): boolean {
  const isSgCenter =
    (Math.abs(lat - 1.314) < 0.05 && Math.abs(lng - 103.8254) < 0.05) ||
    (Math.abs(lat - 1.3521) < 0.05 && Math.abs(lng - 103.8198) < 0.05);
  if (!isSgCenter) return false;
  if ((contextText ?? '').toLowerCase().includes('singapore')) return false;
  return true;
}

/**
 * Splits multi-line or mixed text containing a place name plus a Google Maps URL
 * (e.g. `"Sân 91 Club\nhttps://maps.app.goo.gl/abc123"`).
 */
export function splitMapsUrlAndHint(rawInput: string): {
  url: string | null;
  hintPlaceName: string | null;
} {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return { url: null, hintPlaceName: null };

  const match = trimmed.match(/https?:\/\/\S+/i);
  if (!match?.[0]) {
    return { url: null, hintPlaceName: null };
  }

  const rawUrl = match[0];
  const cleanedUrl = rawUrl.replace(/[.,);\]>"']+$/g, '');
  const remainder = trimmed
    .replace(rawUrl, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    url: cleanedUrl || null,
    hintPlaceName: remainder || null,
  };
}

/**
 * Extracts a clean place title from Google Maps HTML `<meta property="og:title">`
 * (in either attribute order) or `<title>`, removing trailing `- Google Maps`.
 */
export function extractPlaceNameFromMapsHtml(html: string): string | null {
  if (!html) return null;

  const patterns = [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
    /<title[^>]*>([^<]+)<\/title>/i,
  ];

  for (const re of patterns) {
    const m = html.match(re);
    if (!m?.[1]) continue;
    const cleaned = decodeHtmlEntities(m[1])
      .replace(/\s*[·•–—-]\s*Google Maps.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && cleaned.toLowerCase() !== 'google maps') {
      return cleaned;
    }
  }

  return null;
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

function extractPlaceNameFromUrlQuery(parsed: URL): string | null {
  for (const key of ['q', 'query', 'destination']) {
    const raw = parsed.searchParams.get(key);
    if (!raw) continue;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(decoded.replace(/\+/g, ' '));
    } catch {
      decoded = decoded.replace(/\+/g, ' ');
    }
    const cleaned = decoded.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    // Skip raw coordinate pairs or DMS strings
    if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(cleaned)) continue;
    if (/^\d+°\d+'/.test(cleaned)) continue;
    if (/^https?:\/\//i.test(cleaned)) continue;
    return cleaned;
  }
  return null;
}

function pickPreferredPin(
  candidates: Array<{ lat: number; lng: number }>,
  contextText?: string | null,
): { lat: number; lng: number } | null {
  const safe = candidates.filter(
    (c) => isValidLatLng(c.lat, c.lng) && !isSingaporeDatacenterFallback(c.lat, c.lng, contextText),
  );
  if (safe.length === 0) return null;
  const inVn = safe.filter((c) => isInStrictVietnamFrame(c.lat, c.lng));
  if (inVn.length > 0) return inVn[inVn.length - 1]!;
  return safe[safe.length - 1]!;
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
      extractedUrl: null,
      hintPlaceName: null,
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
      extractedUrl: null,
      hintPlaceName: null,
    };
  }

  const { url: extractedUrl, hintPlaceName } = splitMapsUrlAndHint(trimmed);
  const candidateUrl = extractedUrl ?? trimmed;
  const isMapsUrl = isAllowedGoogleMapsUrl(candidateUrl);
  let lat: number | null = null;
  let lng: number | null = null;
  let placeName: string | null = hintPlaceName;
  let host = '';

  if (isMapsUrl) {
    try {
      const parsed = new URL(candidateUrl);
      host = parsed.hostname.toLowerCase();
      placeName =
        extractPlaceNameFromUrlPath(parsed.pathname) ??
        extractPlaceNameFromUrlQuery(parsed) ??
        hintPlaceName;

      // 2. Pin coordinates: !3d<lat>!4d<lng> (prefer Vietnam bounds, else last valid pair)
      const pinMatches = Array.from(
        candidateUrl.matchAll(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g),
      ).map((m) => ({
        lat: Number.parseFloat(m[1]!),
        lng: Number.parseFloat(m[2]!),
      }));
      const pickedPin = pickPreferredPin(pinMatches, placeName);
      if (pickedPin) {
        lat = pickedPin.lat;
        lng = pickedPin.lng;
      }

      // 3. Query params: q, ll, query, destination, daddr, sll (skip bare center fallback)
      if (lat == null || lng == null) {
        const paramKeys = ['q', 'll', 'query', 'destination', 'daddr', 'sll'];
        for (const key of paramKeys) {
          const val = parsed.searchParams.get(key);
          const pair = parseCoordsPair(val);
          if (pair && !isSingaporeDatacenterFallback(pair.lat, pair.lng, placeName)) {
            lat = pair.lat;
            lng = pair.lng;
            break;
          }
        }
      }

      // 4. Viewport center: @lat,lng
      if (lat == null || lng == null) {
        const atMatch = candidateUrl.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
        if (atMatch) {
          const candLat = Number.parseFloat(atMatch[1]!);
          const candLng = Number.parseFloat(atMatch[2]!);
          if (
            isValidLatLng(candLat, candLng) &&
            !isSingaporeDatacenterFallback(candLat, candLng, placeName)
          ) {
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
    extractedUrl: isMapsUrl ? candidateUrl : null,
    hintPlaceName,
  };
}

function extractStaticMapMarkerCoords(
  html: string,
  contextText?: string | null,
): { lat: number; lng: number } | null {
  const metaPatterns = [
    /<meta[^>]+(?:itemprop=["']image["']|property=["']og:image["'])[^>]+content=["']([^"']*staticmap\?[^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']*staticmap\?[^"']+)["'][^>]+(?:itemprop=["']image["']|property=["']og:image["'])/gi,
  ];

  for (const re of metaPatterns) {
    const matches = Array.from(html.matchAll(re));
    for (const m of matches) {
      const rawUrl = decodeHtmlEntities(m[1] ?? '');
      if (!rawUrl) continue;
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        continue;
      }

      const markers = parsed.searchParams.getAll('markers');
      const hasMarkers = markers.length > 0;
      if (!hasMarkers) continue;

      for (const markerVal of markers) {
        const pair = parseCoordsPair(markerVal);
        if (pair && !isSingaporeDatacenterFallback(pair.lat, pair.lng, contextText)) {
          return pair;
        }
      }

      // Only trust `center=` when `markers=` is also present on the staticmap URL
      const centerPair = parseCoordsPair(parsed.searchParams.get('center'));
      if (centerPair && !isSingaporeDatacenterFallback(centerPair.lat, centerPair.lng, contextText)) {
        return centerPair;
      }
    }
  }

  return null;
}

export function extractCoordinatesFromMapsHtml(
  html: string,
  contextPlaceName?: string | null,
): ExtractedMapsHtmlCoords | null {
  if (!html) return null;

  const htmlPlaceName = extractPlaceNameFromMapsHtml(html);
  const placeName = htmlPlaceName ?? (contextPlaceName?.trim() || null);
  const contextText = [contextPlaceName, htmlPlaceName].filter(Boolean).join(' ');

  let picked: { lat: number; lng: number } | null = null;

  // Priority 1: !3d<lat>!4d<lng> pin pairs (prefer Vietnam bounds, ignore Singapore fallback)
  const pinMatches = Array.from(
    html.matchAll(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/g),
  ).map((m) => ({
    lat: Number.parseFloat(m[1]!),
    lng: Number.parseFloat(m[2]!),
  }));
  if (pinMatches.length > 0) {
    picked = pickPreferredPin(pinMatches, contextText);
  }

  // Priority 2: staticmap meta tag ONLY when `markers=` is present
  if (!picked) {
    picked = extractStaticMapMarkerCoords(html, contextText);
  }

  // Priority 3: APP_INITIALIZATION_STATE `[null,null,lat,lng]` tuples
  if (!picked) {
    const appStateMatches = Array.from(
      html.matchAll(/\[null,null,(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})\]/g),
    ).map((m) => ({
      lat: Number.parseFloat(m[1]!),
      lng: Number.parseFloat(m[2]!),
    }));
    if (appStateMatches.length > 0) {
      picked = pickPreferredPin(appStateMatches, contextText);
    }
  }

  if (!picked) return null;
  if (isSingaporeDatacenterFallback(picked.lat, picked.lng, contextText)) {
    return null;
  }

  return {
    lat: Number(picked.lat.toFixed(6)),
    lng: Number(picked.lng.toFixed(6)),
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
