import { describe, expect, it } from 'vitest';
import {
  assertAllowedClubMediaBucket,
  clampConcurrency,
  extractLegacyFeedPathsFromValue,
  inferContentTypeFromPath,
  isForbiddenSensitivePath,
  isLegacyClubMediaFeedPath,
  normalizeLegacyFeedPath,
  transformValueToR2,
} from './club-media-feed-migration-helpers';

const CLUB_UUID = 'ba1cde19-5112-40bb-ac65-c9d1338f069e';
const LEGACY_FULL = `${CLUB_UUID}/feed/a28d2366-8085-4e4d-9e46-b120a2f653ef-1796456636861-0.webp`;
const LEGACY_THUMB = `${CLUB_UUID}/feed/a28d2366-8085-4e4d-9e46-b120a2f653ef-1796456636861-0-thumb.webp`;

describe('club-media-feed-migration-helpers', () => {
  it('normalizes legacy feed paths to r2:club-media/... without double-prefixing', () => {
    const clean = normalizeLegacyFeedPath(LEGACY_FULL);
    expect(clean).toEqual({
      supabasePath: LEGACY_FULL,
      r2Key: `club-media/${LEGACY_FULL}`,
      dbValue: `r2:club-media/${LEGACY_FULL}`,
    });

    const alreadyPrefixed = normalizeLegacyFeedPath(`club-media/club-media/${LEGACY_THUMB}`);
    expect(alreadyPrefixed).toEqual({
      supabasePath: LEGACY_THUMB,
      r2Key: `club-media/${LEGACY_THUMB}`,
      dbValue: `r2:club-media/${LEGACY_THUMB}`,
    });

    expect(isLegacyClubMediaFeedPath(`r2:club-media/${LEGACY_FULL}`)).toBe(false);
    expect(isLegacyClubMediaFeedPath(`https://cdn.pickgo.live/club-media/${LEGACY_FULL}`)).toBe(
      false,
    );
    expect(isLegacyClubMediaFeedPath(`${CLUB_UUID}/memories/photo.webp`)).toBe(false);
  });

  it('transforms single strings, TEXT[] arrays, and nested JSONB immutably', () => {
    const pathMap = new Map<string, string>([
      [LEGACY_FULL, `r2:club-media/${LEGACY_FULL}`],
      [LEGACY_THUMB, `r2:club-media/${LEGACY_THUMB}`],
    ]);

    expect(transformValueToR2(LEGACY_FULL, pathMap)).toBe(`r2:club-media/${LEGACY_FULL}`);
    expect(transformValueToR2(`r2:club-media/${LEGACY_FULL}`, pathMap)).toBe(
      `r2:club-media/${LEGACY_FULL}`,
    );

    const arr = [LEGACY_FULL, `https://example.com/keep.webp`, LEGACY_THUMB];
    expect(transformValueToR2(arr, pathMap)).toEqual([
      `r2:club-media/${LEGACY_FULL}`,
      'https://example.com/keep.webp',
      `r2:club-media/${LEGACY_THUMB}`,
    ]);

    const jsonb = {
      title: 'Match Recap',
      count: 2,
      media: {
        path: LEGACY_FULL,
        thumb_path: LEGACY_THUMB,
        external_url: 'https://cdn.example.com/x.png',
      },
      extra: { pinned: true },
    };
    const extracted = extractLegacyFeedPathsFromValue(jsonb);
    expect(extracted).toEqual([LEGACY_FULL, LEGACY_THUMB]);

    const transformed = transformValueToR2(jsonb, pathMap);
    expect(transformed).toEqual({
      title: 'Match Recap',
      count: 2,
      media: {
        path: `r2:club-media/${LEGACY_FULL}`,
        thumb_path: `r2:club-media/${LEGACY_THUMB}`,
        external_url: 'https://cdn.example.com/x.png',
      },
      extra: { pinned: true },
    });
    // Original object remains untouched
    expect(jsonb.media.path).toBe(LEGACY_FULL);
  });

  it('hard-blocks private-financials bucket and sensitive receipt/bill paths', () => {
    expect(() => assertAllowedClubMediaBucket('club-media')).not.toThrow();
    expect(() => assertAllowedClubMediaBucket('private-financials')).toThrow(/FORBIDDEN_BUCKET/);
    expect(() => assertAllowedClubMediaBucket('registration-bills')).toThrow(/FORBIDDEN_BUCKET/);

    expect(isForbiddenSensitivePath(`private-financials/${CLUB_UUID}/receipt.jpg`)).toBe(true);
    expect(isForbiddenSensitivePath(`${CLUB_UUID}/feed/payment-bill-01.webp`)).toBe(true);
    expect(isForbiddenSensitivePath(`${CLUB_UUID}/feed/financial-report.png`)).toBe(true);
    expect(isForbiddenSensitivePath(`${CLUB_UUID}/feed/match-receipt.webp`)).toBe(true);

    expect(() =>
      normalizeLegacyFeedPath(`${CLUB_UUID}/feed/team-bill-01.webp`),
    ).toThrow(/FORBIDDEN_SENSITIVE_PATH/);
    expect(() =>
      extractLegacyFeedPathsFromValue({ path: `${CLUB_UUID}/feed/receipt-99.webp` }),
    ).toThrow(/FORBIDDEN_SENSITIVE_PATH/);
  });

  it('infers proper content types and clamps concurrency to 1..5', () => {
    expect(inferContentTypeFromPath(LEGACY_FULL)).toBe('image/webp');
    expect(inferContentTypeFromPath('a/b/feed/x.JPG')).toBe('image/jpeg');
    expect(inferContentTypeFromPath('a/b/feed/x.png')).toBe('image/png');
    expect(inferContentTypeFromPath('a/b/feed/x.mp4')).toBe('video/mp4');
    expect(clampConcurrency(undefined)).toBe(4);
    expect(clampConcurrency(0)).toBe(1);
    expect(clampConcurrency(20)).toBe(5);
  });
});
