import { describe, expect, it } from 'vitest';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsEmbedUrl,
  extractCoordinatesFromMapsHtml,
  extractCoordinatesFromMapsInput,
  findNearestVietnamRegion,
  isAllowedGoogleMapsUrl,
  isSingaporeDatacenterFallback,
  matchVietnamRegionFromText,
  splitMapsUrlAndHint,
} from '../google-maps-parser';

describe('google-maps-parser', () => {
  it('flags Google Maps shortlinks for redirect resolution', () => {
    const url = 'https://maps.app.goo.gl/xyz123AbC';
    expect(isAllowedGoogleMapsUrl(url)).toBe(true);
    const parsed = extractCoordinatesFromMapsInput(url);
    expect(parsed.isMapsUrl).toBe(true);
    expect(parsed.needsRedirectResolve).toBe(true);
    expect(parsed.lat).toBeNull();
    expect(parsed.lng).toBeNull();
  });

  it('prefers exact !3d/!4d pin coordinates over @ viewport center (taking the last pair)', () => {
    const url =
      'https://www.google.com/maps/place/S%C3%A2n+Pickleball+365/@16.050000,108.200000,15z/data=!3m1!4b1!4m6!3m5!1s0x1!8m2!3d16.060000!4d108.210000!16s%2Fg%2F1!3d16.043812!4d108.223945';
    const parsed = extractCoordinatesFromMapsInput(url);
    expect(parsed.lat).toBeCloseTo(16.043812, 5);
    expect(parsed.lng).toBeCloseTo(108.223945, 5);
    expect(parsed.placeName).toBe('Sân Pickleball 365');
    expect(parsed.needsRedirectResolve).toBe(false);
    expect(parsed.isInVietnamBounds).toBe(true);
  });

  it('decodes Vietnamese place names from /maps/place/ paths', () => {
    const url =
      'https://www.google.com/maps/place/C%E1%BB%A5m+s%C3%A2n+Tuy%C3%AAn+S%C6%A1n/@16.0366,108.2254,17z';
    const parsed = extractCoordinatesFromMapsInput(url);
    expect(parsed.placeName).toBe('Cụm sân Tuyên Sơn');
    expect(parsed.lat).toBeCloseTo(16.0366, 4);
    expect(parsed.lng).toBeCloseTo(108.2254, 4);
  });

  it('extracts coordinates from query parameters ?q= and ?ll=', () => {
    const qUrl = 'https://maps.google.com/?q=16.067812,108.220834';
    expect(extractCoordinatesFromMapsInput(qUrl)).toMatchObject({
      lat: 16.067812,
      lng: 108.220834,
      isInVietnamBounds: true,
    });

    const llUrl = 'https://maps.google.com.vn/maps?ll=10.776900,106.700900&z=16';
    expect(extractCoordinatesFromMapsInput(llUrl)).toMatchObject({
      lat: 10.7769,
      lng: 106.7009,
      isInVietnamBounds: true,
    });
  });

  it('parses direct pasted coordinates', () => {
    const parsed = extractCoordinatesFromMapsInput('16.0678, 108.2208');
    expect(parsed.isDirectCoords).toBe(true);
    expect(parsed.isMapsUrl).toBe(false);
    expect(parsed.needsRedirectResolve).toBe(false);
    expect(parsed.lat).toBeCloseTo(16.0678, 4);
    expect(parsed.lng).toBeCloseTo(108.2208, 4);
    expect(parsed.isInVietnamBounds).toBe(true);
  });

  it('blocks non-Google-Maps, non-HTTPS, localhost, and lookalike URLs (SSRF guard)', () => {
    expect(isAllowedGoogleMapsUrl('http://localhost:3000/maps')).toBe(false);
    expect(isAllowedGoogleMapsUrl('http://127.0.0.1/maps?q=16,108')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://evil.com/maps/@16,108')).toBe(false);
    expect(isAllowedGoogleMapsUrl('http://maps.google.com/?q=16,108')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://maps.google.com.evil.com/?q=16,108')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://user:pass@maps.google.com/?q=16,108')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://www.google.com/url?q=https://evil.com')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://goo.gl/maps/abc123')).toBe(true);
  });

  it('extracts coordinates and og:title from Google Maps HTML snippet', () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="91 Club Pickleball · Google Maps" />
        </head>
        <body>
          <script>var p="!3d16.043812!4d108.223945";</script>
        </body>
      </html>
    `;
    expect(extractCoordinatesFromMapsHtml(html)).toEqual({
      lat: 16.043812,
      lng: 108.223945,
      placeName: '91 Club Pickleball',
    });
  });

  it('matches Vietnamese city and district from accented or unaccented address text', () => {
    expect(matchVietnamRegionFromText('Huỳnh Ngọc Huệ, Thanh Khe, Da Nang')).toEqual({
      city: 'Đà Nẵng',
      district: 'Thanh Khê',
    });
    expect(matchVietnamRegionFromText('Thảo Điền, TP. Thủ Đức, TP.HCM')).toEqual({
      city: 'TP. Hồ Chí Minh',
      district: 'TP. Thủ Đức',
    });
    expect(matchVietnamRegionFromText('Cầu Giấy, Hà Nội')).toEqual({
      city: 'Hà Nội',
      district: 'Cầu Giấy',
    });
  });

  it('finds nearest Vietnam region from GPS coordinates', () => {
    const nearest = findNearestVietnamRegion(16.068, 108.221);
    expect(nearest?.city).toBe('Đà Nẵng');
    expect(nearest?.district).toBe('Hải Châu');
    expect(findNearestVietnamRegion(35.6762, 139.6503)).toBeNull();
  });

  it('builds Google Maps directions and embed URLs', () => {
    expect(buildGoogleMapsDirectionsUrl(16.067812, 108.220834)).toBe(
      'https://www.google.com/maps/search/?api=1&query=16.067812,108.220834',
    );
    expect(buildGoogleMapsEmbedUrl(16.067812, 108.220834)).toBe(
      'https://maps.google.com/maps?q=16.067812,108.220834&z=16&output=embed',
    );
  });

  it('ignores Singapore datacenter center=1.3140,103.8254 and finds real Vietnam pin past 128 KB', () => {
    const padding = 'x'.repeat(140 * 1024);
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Sân Pickleball 91 Club - Google Maps" />
          <meta itemprop="image" content="https://maps.google.com/maps/api/staticmap?center=1.3140%2C103.8254&amp;zoom=12" />
        </head>
        <body>
          ${padding}
          <script>window.APP_INITIALIZATION_STATE=[[[null,null,16.067812,108.220834]]];</script>
        </body>
      </html>
    `;
    expect(isSingaporeDatacenterFallback(1.314, 103.8254, 'Sân Pickleball 91 Club')).toBe(true);
    expect(isSingaporeDatacenterFallback(1.314, 103.8254, 'Marina Bay Singapore')).toBe(false);
    expect(extractCoordinatesFromMapsHtml(html)).toEqual({
      lat: 16.067812,
      lng: 108.220834,
      placeName: 'Sân Pickleball 91 Club',
    });

    const htmlWithPin = `
      <html>
        <head>
          <meta content="https://maps.google.com/maps/api/staticmap?center=1.3140%2C103.8254" property="og:image" />
        </head>
        <body>${padding}<script>var d="!3d16.0678!4d108.2208";</script></body>
      </html>
    `;
    expect(extractCoordinatesFromMapsHtml(htmlWithPin)).toEqual({
      lat: 16.0678,
      lng: 108.2208,
      placeName: null,
    });

    const onlySingapore = `
      <html>
        <head>
          <meta property="og:title" content="Sân Pickleball 91 Club - Google Maps" />
          <meta itemprop="image" content="https://maps.google.com/maps/api/staticmap?center=1.3140%2C103.8254&amp;zoom=12" />
        </head>
      </html>
    `;
    expect(extractCoordinatesFromMapsHtml(onlySingapore)).toBeNull();
  });

  it('extracts Vietnamese place name from ?q= redirect URLs without coordinates', () => {
    const redirectUrl =
      'https://maps.google.com/?q=S%C3%A2n+Pickleball+91+Club+%C4%90%C3%A0+N%E1%BA%B5ng&ftid=0x314219&g_st=ic';
    const parsed = extractCoordinatesFromMapsInput(redirectUrl);
    expect(parsed.lat).toBeNull();
    expect(parsed.lng).toBeNull();
    expect(parsed.placeName).toBe('Sân Pickleball 91 Club Đà Nẵng');
    expect(parsed.needsRedirectResolve).toBe(true);
  });

  it('splits multi-line paste containing place name and maps.app.goo.gl shortlink', () => {
    const input = 'Sân 91 Club\nhttps://maps.app.goo.gl/abc123XYZ';
    expect(splitMapsUrlAndHint(input)).toEqual({
      url: 'https://maps.app.goo.gl/abc123XYZ',
      hintPlaceName: 'Sân 91 Club',
    });
    const parsed = extractCoordinatesFromMapsInput(input);
    expect(parsed.isMapsUrl).toBe(true);
    expect(parsed.needsRedirectResolve).toBe(true);
    expect(parsed.extractedUrl).toBe('https://maps.app.goo.gl/abc123XYZ');
    expect(parsed.placeName).toBe('Sân 91 Club');
  });
});
