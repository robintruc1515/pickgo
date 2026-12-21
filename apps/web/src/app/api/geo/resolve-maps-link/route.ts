import { NextResponse } from 'next/server';
import {
  buildGoogleMapsDirectionsUrl,
  extractCoordinatesFromMapsHtml,
  extractCoordinatesFromMapsInput,
  findNearestVietnamRegion,
  isAllowedGoogleMapsUrl,
  isInVietnamBounds,
  matchVietnamRegionFromText,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REDIRECT_HOPS = 5;
const REDIRECT_TIMEOUT_MS = 6000;
const HTML_READ_LIMIT_BYTES = 128 * 1024;
const NOMINATIM_SEARCH_TIMEOUT_MS = 5000;
const NOMINATIM_REVERSE_TIMEOUT_MS = 4000;
const NOMINATIM_USER_AGENT = 'PickGo-RegionalClubs/1.0';

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  const ipv4 = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return true;
  }
  if (lower.includes(':') || lower.startsWith('[')) return true;
  return false;
}

function assertSafeGoogleUrl(rawUrl: string): boolean {
  if (!isAllowedGoogleMapsUrl(rawUrl)) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (isPrivateOrLoopbackHost(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function readHtmlPrefix(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let result = '';
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      received += value.byteLength;
      result += decoder.decode(value, { stream: true });
      if (received >= maxBytes) {
        void reader.cancel().catch(() => {});
        break;
      }
    }
    result += decoder.decode();
  } catch {
    // ignore stream cancellation errors
  }
  return result;
}

interface NominatimAddress {
  road?: string;
  suburb?: string;
  quarter?: string;
  neighbourhood?: string;
  city_district?: string;
  district?: string;
  county?: string;
  town?: string;
  city?: string;
  state?: string;
  municipality?: string;
}

async function reverseGeocodeBestEffort(
  lat: number,
  lng: number,
): Promise<{
  addressLabel: string | null;
  regionCity: string | null;
  regionDistrict: string | null;
  placeName: string | null;
}> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat),
    )}&lon=${encodeURIComponent(String(lng))}&zoom=17&accept-language=vi&addressdetails=1`;
    const res = await fetch(url, {
      headers: { 'User-Agent': NOMINATIM_USER_AGENT },
      signal: AbortSignal.timeout(NOMINATIM_REVERSE_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) {
      return { addressLabel: null, regionCity: null, regionDistrict: null, placeName: null };
    }
    const json = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: NominatimAddress;
    };
    const addr = json.address ?? {};
    const districtCandidate =
      addr.city_district ?? addr.district ?? addr.county ?? addr.town ?? null;
    const cityCandidate = addr.city ?? addr.state ?? addr.municipality ?? null;
    const combinedText = [districtCandidate, cityCandidate, json.display_name]
      .filter(Boolean)
      .join(', ');
    const matched = matchVietnamRegionFromText(combinedText);
    const shortParts = [
      addr.road ?? addr.suburb ?? addr.neighbourhood ?? null,
      matched?.district ?? districtCandidate,
      matched?.city ?? cityCandidate,
    ].filter(Boolean);
    const addressLabel =
      shortParts.length > 0
        ? Array.from(new Set(shortParts)).join(', ')
        : json.display_name
          ? json.display_name.split(',').slice(0, 3).map((s) => s.trim()).join(', ')
          : null;

    return {
      addressLabel,
      regionCity: matched?.city ?? cityCandidate ?? null,
      regionDistrict: matched?.district ?? districtCandidate ?? null,
      placeName: json.name?.trim() || null,
    };
  } catch {
    return { addressLabel: null, regionCity: null, regionDistrict: null, placeName: null };
  }
}

async function buildResolvedResponse(params: {
  lat: number;
  lng: number;
  placeName: string | null;
  originalUrl: string | null;
}) {
  const lat = Number(params.lat.toFixed(6));
  const lng = Number(params.lng.toFixed(6));
  const rev = await reverseGeocodeBestEffort(lat, lng);
  const nearest =
    !rev.regionCity || !rev.regionDistrict ? findNearestVietnamRegion(lat, lng) : null;

  const regionCity = rev.regionCity ?? nearest?.city ?? null;
  const regionDistrict = rev.regionDistrict ?? nearest?.district ?? null;
  const placeName = params.placeName ?? rev.placeName ?? null;
  const addressLabel =
    rev.addressLabel ??
    ([regionDistrict, regionCity].filter(Boolean).join(', ') || null);

  return NextResponse.json({
    mode: 'resolved',
    lat,
    lng,
    placeName,
    addressLabel,
    regionCity,
    regionDistrict,
    canonicalMapsUrl: buildGoogleMapsDirectionsUrl(lat, lng, placeName),
    originalUrl: params.originalUrl,
    isInVietnamBounds: isInVietnamBounds(lat, lng),
  });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'Vui lòng đăng nhập để sử dụng tính năng định vị CLB.' },
      { status: 401 },
    );
  }

  let body: { input?: unknown } | null = null;
  try {
    body = (await req.json()) as { input?: unknown };
  } catch {
    return NextResponse.json({ error: 'Dữ liệu gửi lên không hợp lệ.' }, { status: 400 });
  }

  const rawInput = typeof body?.input === 'string' ? body.input.trim() : '';
  if (!rawInput) {
    return NextResponse.json(
      { error: 'Vui lòng dán link Google Maps, tọa độ hoặc gõ địa chỉ sân.' },
      { status: 400 },
    );
  }

  // Case A: Direct pasted coordinates ("16.0678, 108.2208")
  const initialParsed = extractCoordinatesFromMapsInput(rawInput);
  if (initialParsed.isDirectCoords && initialParsed.lat != null && initialParsed.lng != null) {
    return buildResolvedResponse({
      lat: initialParsed.lat,
      lng: initialParsed.lng,
      placeName: null,
      originalUrl: null,
    });
  }

  // Case B: Any URL (strict SSRF whitelist)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawInput)) {
    if (!assertSafeGoogleUrl(rawInput)) {
      return NextResponse.json(
        {
          error:
            'Chỉ hỗ trợ đường dẫn Google Maps hợp lệ (maps.app.goo.gl, goo.gl/maps, maps.google.com, google.com/maps).',
        },
        { status: 400 },
      );
    }

    if (!initialParsed.needsRedirectResolve && initialParsed.lat != null && initialParsed.lng != null) {
      return buildResolvedResponse({
        lat: initialParsed.lat,
        lng: initialParsed.lng,
        placeName: initialParsed.placeName,
        originalUrl: rawInput,
      });
    }

    // Follow redirects manually with strict whitelist verification at each hop
    let currentUrl = rawInput;
    let lastHtmlSnippet = '';
    const deadline = Date.now() + REDIRECT_TIMEOUT_MS;

    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      const remainingMs = Math.max(500, deadline - Date.now());
      let res: Response;
      try {
        res = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (compatible; PickGo-RegionalClubs/1.0; +https://pickgo.live)',
            'Accept-Language': 'vi,en;q=0.8',
          },
          signal: AbortSignal.timeout(remainingMs),
          cache: 'no-store',
        });
      } catch {
        return NextResponse.json(
          {
            error:
              'Không thể kết nối tới link Google Maps lúc này. Hãy thử sao chép link đầy đủ từ trình duyệt hoặc gõ tên/địa chỉ sân.',
          },
          { status: 422 },
        );
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        let resolvedNext: string;
        try {
          resolvedNext = new URL(location, currentUrl).toString();
        } catch {
          return NextResponse.json(
            { error: 'Đường dẫn chuyển hướng từ Google Maps không hợp lệ.' },
            { status: 400 },
          );
        }

        if (!assertSafeGoogleUrl(resolvedNext)) {
          return NextResponse.json(
            {
              error:
                'Đường dẫn chuyển hướng không thuộc Google Maps hợp lệ nên đã bị chặn để bảo mật.',
            },
            { status: 400 },
          );
        }

        currentUrl = resolvedNext;
        const hopParsed = extractCoordinatesFromMapsInput(currentUrl);
        if (hopParsed.lat != null && hopParsed.lng != null) {
          return buildResolvedResponse({
            lat: hopParsed.lat,
            lng: hopParsed.lng,
            placeName: hopParsed.placeName,
            originalUrl: rawInput,
          });
        }
        continue;
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/html') || contentType.includes('text/plain')) {
        lastHtmlSnippet = await readHtmlPrefix(res, HTML_READ_LIMIT_BYTES);
      }
      break;
    }

    // Re-check final URL and HTML prefix
    const finalParsed = extractCoordinatesFromMapsInput(currentUrl);
    if (finalParsed.lat != null && finalParsed.lng != null) {
      return buildResolvedResponse({
        lat: finalParsed.lat,
        lng: finalParsed.lng,
        placeName: finalParsed.placeName,
        originalUrl: rawInput,
      });
    }

    if (lastHtmlSnippet) {
      const htmlCoords = extractCoordinatesFromMapsHtml(lastHtmlSnippet);
      if (htmlCoords) {
        return buildResolvedResponse({
          lat: htmlCoords.lat,
          lng: htmlCoords.lng,
          placeName: htmlCoords.placeName ?? finalParsed.placeName,
          originalUrl: rawInput,
        });
      }
    }

    return NextResponse.json(
      {
        error:
          'Không tìm thấy tọa độ trong link Google Maps này. Vui lòng chọn đúng ghim sân trên Google Maps → Chia sẻ → Sao chép đường liên kết, hoặc gõ trực tiếp địa chỉ sân.',
      },
      { status: 422 },
    );
  }

  // Case C: Plain text address search via OpenStreetMap Nominatim (Vietnam only)
  try {
    const searchUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=vn&limit=5&accept-language=vi&addressdetails=1&q=${encodeURIComponent(
      rawInput,
    )}`;
    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': NOMINATIM_USER_AGENT },
      signal: AbortSignal.timeout(NOMINATIM_SEARCH_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: 'Dịch vụ tìm địa chỉ tạm thời bận. Vui lòng dán link Google Maps trực tiếp.' },
        { status: 502 },
      );
    }

    const rows = (await res.json()) as Array<{
      lat: string;
      lon: string;
      name?: string;
      display_name: string;
      address?: NominatimAddress;
    }>;

    const suggestions = rows
      .map((row) => {
        const lat = Number.parseFloat(row.lat);
        const lng = Number.parseFloat(row.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const addr = row.address ?? {};
        const distCandidate =
          addr.city_district ?? addr.district ?? addr.county ?? addr.town ?? null;
        const cityCandidate = addr.city ?? addr.state ?? addr.municipality ?? null;
        const matched = matchVietnamRegionFromText(
          [distCandidate, cityCandidate, row.display_name].filter(Boolean).join(', '),
        );
        const nearest =
          !matched?.city || !matched?.district ? findNearestVietnamRegion(lat, lng) : null;
        const regionCity = matched?.city ?? nearest?.city ?? cityCandidate ?? null;
        const regionDistrict = matched?.district ?? nearest?.district ?? distCandidate ?? null;
        const shortName =
          row.name?.trim() ||
          row.display_name.split(',')[0]?.trim() ||
          rawInput;

        return {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          placeName: shortName,
          displayName: row.display_name,
          regionCity,
          regionDistrict,
          canonicalMapsUrl: buildGoogleMapsDirectionsUrl(lat, lng, shortName),
          isInVietnamBounds: isInVietnamBounds(lat, lng),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return NextResponse.json({
      mode: 'suggestions',
      suggestions,
    });
  } catch {
    return NextResponse.json(
      { error: 'Không thể tìm địa chỉ lúc này. Bạn hãy dán link Google Maps trực tiếp.' },
      { status: 502 },
    );
  }
}
