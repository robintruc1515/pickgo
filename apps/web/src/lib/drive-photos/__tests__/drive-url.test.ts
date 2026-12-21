import { describe, expect, it } from 'vitest';
import {
  classifySubfolderCategory,
  isSafeGoogleMediaUrl,
  isSafeHttpUrl,
  mapDriveCategoryToMemoryCategory,
  normalizeDriveThumbnailUrl,
  parseGoogleDriveFolderId,
} from '../drive-url';

describe('parseGoogleDriveFolderId', () => {
  it('parses standard sharing folder URL', () => {
    expect(
      parseGoogleDriveFolderId(
        'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz123456?usp=sharing',
      ),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
  });

  it('parses /drive/u/0/folders/ URL', () => {
    expect(
      parseGoogleDriveFolderId(
        'https://drive.google.com/drive/u/0/folders/1XyZ987654321AbCdEfGhIjKlMnOp',
      ),
    ).toBe('1XyZ987654321AbCdEfGhIjKlMnOp');
  });

  it('parses /drive/mobile/folders/ URL', () => {
    expect(
      parseGoogleDriveFolderId(
        'https://drive.google.com/drive/mobile/folders/1MobileFolderId1234567890abcd?usp=drive_link',
      ),
    ).toBe('1MobileFolderId1234567890abcd');
  });

  it('parses /open?id= and /folderview?id= URLs', () => {
    expect(
      parseGoogleDriveFolderId('https://drive.google.com/open?id=1OpenFolderId1234567890abcdef'),
    ).toBe('1OpenFolderId1234567890abcdef');
    expect(
      parseGoogleDriveFolderId(
        'https://drive.google.com/folderview?id=1FolderViewId1234567890abcdef',
      ),
    ).toBe('1FolderViewId1234567890abcdef');
  });

  it('accepts raw Drive folder ID', () => {
    expect(parseGoogleDriveFolderId('1RawFolderId_1234567890-abcdef')).toBe(
      '1RawFolderId_1234567890-abcdef',
    );
  });

  it('rejects single-file links, non-Google domains, and junk', () => {
    expect(
      parseGoogleDriveFolderId('https://drive.google.com/file/d/1SingleFileId1234567890abcdef/view'),
    ).toBeNull();
    expect(
      parseGoogleDriveFolderId('https://evil.example.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz123'),
    ).toBeNull();
    expect(parseGoogleDriveFolderId('not a url')).toBeNull();
    expect(parseGoogleDriveFolderId('')).toBeNull();
  });
});

describe('classifySubfolderCategory', () => {
  it('classifies accented Vietnamese folder names', () => {
    expect(classifySubfolderCategory('01. Lễ Khai Mạc')).toBe('opening');
    expect(classifySubfolderCategory('Vòng bảng & Thi đấu')).toBe('matches');
    expect(classifySubfolderCategory('Bán kết - Chung kết')).toBe('finals');
    expect(classifySubfolderCategory('Lễ Trao Giải & Vinh Danh')).toBe('awards');
    expect(classifySubfolderCategory('Hậu trường & Giao lưu')).toBe('sideline');
  });

  it('classifies unaccented Vietnamese and English folder names', () => {
    expect(classifySubfolderCategory('Khai mac sang 20-12')).toBe('opening');
    expect(classifySubfolderCategory('Matches Day 1')).toBe('matches');
    expect(classifySubfolderCategory('Finals Court 1')).toBe('finals');
    expect(classifySubfolderCategory('Podium Awards')).toBe('awards');
    expect(classifySubfolderCategory('Behind the scenes')).toBe('sideline');
    expect(classifySubfolderCategory('Misc Folder')).toBe('general');
  });
});

describe('SSRF URL guards', () => {
  it('allows only HTTPS Google media hosts', () => {
    expect(isSafeGoogleMediaUrl('https://lh3.googleusercontent.com/drive-storage/abc=s220')).toBe(
      true,
    );
    expect(isSafeGoogleMediaUrl('https://drive.google.com/thumbnail?id=abc&sz=w800')).toBe(true);
    expect(isSafeGoogleMediaUrl('https://www.googleapis.com/drive/v3/files')).toBe(true);
    expect(isSafeGoogleMediaUrl('https://lh5.googleusercontent.com/foo')).toBe(true);
  });

  it('blocks HTTP, internal IPs, metadata endpoints, and userinfo spoofing', () => {
    expect(isSafeGoogleMediaUrl('http://lh3.googleusercontent.com/abc')).toBe(false);
    expect(isSafeGoogleMediaUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeGoogleMediaUrl('https://localhost:3000/api')).toBe(false);
    expect(isSafeGoogleMediaUrl('https://drive.google.com.evil.com/abc')).toBe(false);
    expect(isSafeGoogleMediaUrl('https://user:pass@drive.google.com/abc')).toBe(false);
  });

  it('normalizes Google thumbnail sizing suffix and rejects unsafe URLs', () => {
    expect(
      normalizeDriveThumbnailUrl('https://lh3.googleusercontent.com/abc=s220', 800),
    ).toBe('https://lh3.googleusercontent.com/abc=s800');
    expect(
      normalizeDriveThumbnailUrl('https://lh3.googleusercontent.com/abc=w400-h300-no', 800),
    ).toBe('https://lh3.googleusercontent.com/abc=s800');
    expect(normalizeDriveThumbnailUrl('https://evil.com/photo=s220', 800)).toBeNull();
  });

  it('validates safe HTTP(S) links', () => {
    expect(isSafeHttpUrl('https://facebook.com/photographer')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
  });

  it('maps Drive subfolder categories into memory_photos_category_check values', () => {
    expect(mapDriveCategoryToMemoryCategory('awards', 'Lễ Trao Giải')).toBe('podium');
    expect(mapDriveCategoryToMemoryCategory('matches', 'Vòng bảng')).toBe('match');
    expect(mapDriveCategoryToMemoryCategory('finals', 'Chung kết')).toBe('match');
    expect(mapDriveCategoryToMemoryCategory('opening', 'Khai mạc')).toBe('highlight');
    expect(mapDriveCategoryToMemoryCategory('sideline', 'Hậu trường')).toBe('gala');
    expect(mapDriveCategoryToMemoryCategory('general', 'Tiệc Gala cuối năm')).toBe('gala');
    expect(mapDriveCategoryToMemoryCategory('general', 'Tổng hợp')).toBe('general');
  });
});
