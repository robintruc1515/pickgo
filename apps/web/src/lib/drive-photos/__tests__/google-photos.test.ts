import { describe, expect, it } from 'vitest';
import {
  detectExternalAlbumSource,
  parseGooglePhotosShareHtml,
} from '../google-photos';

describe('detectExternalAlbumSource', () => {
  it('detects Google Photos shortlink', () => {
    expect(
      detectExternalAlbumSource('https://photos.app.goo.gl/oYv8tyRSzPgizurLA'),
    ).toEqual({
      provider: 'google_photos',
      normalizedUrl: 'https://photos.app.goo.gl/oYv8tyRSzPgizurLA',
    });
  });

  it('detects Google Photos share URL', () => {
    const shareUrl =
      'https://photos.google.com/share/AF1QipME5nmP0Tms6svmLskyXks8KrW7cogwBIMh0?key=Nm5tcU5wSmdn';
    expect(detectExternalAlbumSource(shareUrl)).toEqual({
      provider: 'google_photos',
      normalizedUrl: shareUrl,
    });
  });

  it('detects Google Drive folder URL', () => {
    const url = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz123456';
    expect(detectExternalAlbumSource(url)).toEqual({
      provider: 'google_drive',
      folderId: '1AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      normalizedUrl: url,
    });
  });

  it('blocks HTTP, spoofed domains, credentials, and unrelated paths', () => {
    expect(detectExternalAlbumSource('http://photos.app.goo.gl/oYv8tyRSzPgizurLA')).toBeNull();
    expect(detectExternalAlbumSource('https://evil.example.com/share/AF1Qip123456')).toBeNull();
    expect(
      detectExternalAlbumSource('https://photos.google.com.evil.com/share/AF1Qip123456'),
    ).toBeNull();
    expect(
      detectExternalAlbumSource('https://user:pass@photos.google.com/share/AF1Qip123456'),
    ).toBeNull();
    expect(detectExternalAlbumSource('https://photos.google.com/albums')).toBeNull();
    expect(detectExternalAlbumSource('')).toBeNull();
  });
});

describe('parseGooglePhotosShareHtml', () => {
  const sampleFinalUrl =
    'https://photos.google.com/share/AF1QipAlbumShare12345?key=SecretKeyABC';

  it('extracts valid /pw/ photos, ignores avatars, and deduplicates by photoId', () => {
    const payload = [
      null,
      [
        [
          'AF1QipPhotoOne_123456789',
          ['https://lh3.googleusercontent.com/pw/AP1GczOneBaseUrl=w200-h200', 4032, 3024],
          1734680000000,
        ],
        [
          'AF1QipPhotoOne_123456789',
          ['https://lh3.googleusercontent.com/pw/AP1GczOneBaseUrl', 4032, 3024],
          1734680000000,
        ],
        [
          'AF1QipAvatarIgnore_12345',
          ['https://lh3.googleusercontent.com/a/ACg8ocAvatarNotPW', 96, 96],
          1734680000000,
        ],
        [
          'AF1QipPhotoTwo_987654321',
          ['https://lh3.googleusercontent.com/pw/AP1GczTwoBaseUrl', 3000, 2000],
          1734690000000,
        ],
      ],
    ];
    const html = `<script>AF_initDataCallback({key: 'ds:1', hash: '1', data:${JSON.stringify(payload)}, sideChannel: {}});</script>`;

    const result = parseGooglePhotosShareHtml(html, sampleFinalUrl, 10);
    expect(result.truncated).toBe(false);
    expect(result.files).toHaveLength(2);
    expect(result.files[0]).toMatchObject({
      photoId: 'AF1QipPhotoOne_123456789',
      driveFileId: 'gphoto:AF1QipPhotoOne_123456789',
      thumbnailHint: 'https://lh3.googleusercontent.com/pw/AP1GczOneBaseUrl=w640',
      downloadUrl: 'https://lh3.googleusercontent.com/pw/AP1GczOneBaseUrl=d',
      originalUrl:
        'https://photos.google.com/share/AF1QipAlbumShare12345/photo/AF1QipPhotoOne_123456789?key=SecretKeyABC',
      width: 4032,
      height: 3024,
    });
    expect(result.files[0]!.takenAt).toBe(new Date(1734680000000).toISOString());
    expect(result.files[1]!.driveFileId).toBe('gphoto:AF1QipPhotoTwo_987654321');
  });

  it('gracefully returns empty array when Google HTML changes or has no photos', () => {
    const result = parseGooglePhotosShareHtml('<html><body>empty</body></html>', sampleFinalUrl);
    expect(result.files).toEqual([]);
    expect(result.truncated).toBe(false);
  });
});
