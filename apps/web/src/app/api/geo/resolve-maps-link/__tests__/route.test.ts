import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetUser = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
  })),
}));

import { POST } from '../route';

function makeRequest(input: unknown) {
  return new Request('http://localhost:3100/api/geo/resolve-maps-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
  });
}

describe('POST /api/geo/resolve-maps-link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u-test-1' } } });
  });

  it('rejects unauthenticated requests with HTTP 401', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const res = await POST(makeRequest('16.0678, 108.2208'));
    expect(res.status).toBe(401);
  });

  it('blocks SSRF / non-Google-Maps URLs with HTTP 400', async () => {
    for (const badUrl of [
      'http://127.0.0.1/admin',
      'http://localhost:3000/api/test',
      'https://example.com/maps/@16.06,108.22',
      'https://maps.google.com.evil.com/?q=16.06,108.22',
    ]) {
      const res = await POST(makeRequest(badUrl));
      expect(res.status).toBe(400);
    }
  });

  it('resolves direct pasted coordinates (MAP-02)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            display_name: 'Hải Châu, Đà Nẵng, Việt Nam',
            address: { city_district: 'Hải Châu', city: 'Đà Nẵng' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const res = await POST(makeRequest('16.0678, 108.2208'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.mode).toBe('resolved');
    expect(json.lat).toBeCloseTo(16.0678, 4);
    expect(json.lng).toBeCloseTo(108.2208, 4);
    expect(json.regionCity).toBe('Đà Nẵng');
    expect(json.regionDistrict).toBe('Hải Châu');
    expect(json.isInVietnamBounds).toBe(true);
    vi.unstubAllGlobals();
  });

  it('follows shortlink redirects inside Google Maps whitelist (MAP-01)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://maps.app.goo.gl/')) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              'https://www.google.com/maps/place/S%C3%A2n+Pickleball+365/@16.0438,108.2239,17z/data=!3d16.043812!4d108.223945',
          },
        });
      }
      return new Response(
        JSON.stringify({
          display_name: 'Hải Châu, Đà Nẵng, Việt Nam',
          address: { city_district: 'Hải Châu', city: 'Đà Nẵng' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeRequest('https://maps.app.goo.gl/abcXYZ'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.mode).toBe('resolved');
    expect(json.placeName).toBe('Sân Pickleball 365');
    expect(json.lat).toBeCloseTo(16.043812, 5);
    expect(json.lng).toBeCloseTo(108.223945, 5);
    expect(json.regionCity).toBe('Đà Nẵng');
    vi.unstubAllGlobals();
  });

  it('blocks redirect hops leaving Google Maps whitelist with HTTP 400 (SSRF)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        }),
      ),
    );
    const res = await POST(makeRequest('https://maps.app.goo.gl/evilHop'));
    expect(res.status).toBe(400);
    vi.unstubAllGlobals();
  });

  it('returns address suggestions for plain-text queries (MAP-02)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            {
              lat: '16.0685',
              lon: '108.1812',
              name: '365 Huỳnh Ngọc Huệ',
              display_name: '365 Huỳnh Ngọc Huệ, Thanh Khê, Đà Nẵng, Việt Nam',
              address: { city_district: 'Thanh Khê', city: 'Đà Nẵng' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const res = await POST(makeRequest('365 Huỳnh Ngọc Huệ, Đà Nẵng'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { mode: string; suggestions: Array<Record<string, unknown>> };
    expect(json.mode).toBe('suggestions');
    expect(json.suggestions).toHaveLength(1);
    expect(json.suggestions[0]!.regionCity).toBe('Đà Nẵng');
    expect(json.suggestions[0]!.regionDistrict).toBe('Thanh Khê');
    vi.unstubAllGlobals();
  });

  it('rejects Singapore datacenter fallback HTML and falls back to Nominatim geocode', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://maps.app.goo.gl/')) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              'https://maps.google.com/?q=S%C3%A2n+Pickleball+91+Club+%C4%90%C3%A0+N%E1%BA%B5ng&ftid=0x123&g_st=ic',
          },
        });
      }
      if (url.startsWith('https://maps.google.com/')) {
        return new Response(
          `<html><head>
            <meta property="og:title" content="Sân Pickleball 91 Club Đà Nẵng - Google Maps" />
            <meta itemprop="image" content="https://maps.google.com/maps/api/staticmap?center=1.3140%2C103.8254&amp;zoom=12" />
          </head><body></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      }
      if (url.includes('nominatim.openstreetmap.org/search')) {
        return new Response(
          JSON.stringify([
            {
              lat: '16.0678',
              lon: '108.2208',
              name: 'Sân Pickleball 91 Club',
              display_name: 'Sân Pickleball 91 Club, Hải Châu, Đà Nẵng, Việt Nam',
              address: { city_district: 'Hải Châu', city: 'Đà Nẵng' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          display_name: 'Hải Châu, Đà Nẵng, Việt Nam',
          address: { city_district: 'Hải Châu', city: 'Đà Nẵng' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeRequest('https://maps.app.goo.gl/sgFallbackTest'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.mode).toBe('resolved');
    expect(json.lat).toBeCloseTo(16.0678, 4);
    expect(json.lng).toBeCloseTo(108.2208, 4);
    expect(json.isInVietnamBounds).toBe(true);
    expect(json.regionCity).toBe('Đà Nẵng');
    vi.unstubAllGlobals();
  });

  it('returns HTTP 422 with extractedQuery instead of Singapore coords when geocode finds nothing', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://maps.app.goo.gl/')) {
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://maps.google.com/?q=S%C3%A2n+B%C3%AD+M%E1%BA%ADt+XYZ&g_st=ic',
          },
        });
      }
      if (url.startsWith('https://maps.google.com/')) {
        return new Response(
          `<html><head>
            <meta itemprop="image" content="https://maps.google.com/maps/api/staticmap?center=1.3140%2C103.8254" />
          </head></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.includes('nominatim.openstreetmap.org/search')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeRequest('https://maps.app.goo.gl/noMatchTest'));
    expect(res.status).toBe(422);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.extractedQuery).toBe('Sân Bí Mật XYZ');
    expect(json.lat).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('handles multi-line paste containing place name and maps.app.goo.gl URL', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://maps.app.goo.gl/')) {
        return new Response(null, {
          status: 302,
          headers: {
            location: 'https://www.google.com/maps/@16.0544,108.2022,17z/data=!3d16.0544!4d108.2022',
          },
        });
      }
      return new Response(
        JSON.stringify({
          display_name: 'Hải Châu, Đà Nẵng, Việt Nam',
          address: { city_district: 'Hải Châu', city: 'Đà Nẵng' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeRequest('Sân 91 Club\nhttps://maps.app.goo.gl/multilineTest'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.mode).toBe('resolved');
    expect(json.placeName).toBe('Sân 91 Club');
    expect(json.lat).toBeCloseTo(16.0544, 4);
    expect(json.lng).toBeCloseTo(108.2022, 4);
    vi.unstubAllGlobals();
  });
});
