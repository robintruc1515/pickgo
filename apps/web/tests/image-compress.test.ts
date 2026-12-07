import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMPRESSED_RETRY_THRESHOLD_BYTES,
  computeScaledDimensions,
  FULL_IMAGE_MAX_HEIGHT,
  FULL_IMAGE_MAX_WIDTH,
  FULL_IMAGE_QUALITY,
  FULL_IMAGE_RETRY_QUALITY,
  isVideoMediaFile,
  MAX_RAW_IMAGE_SIZE_BYTES,
  THUMB_IMAGE_MAX_HEIGHT,
  THUMB_IMAGE_MAX_WIDTH,
  THUMB_IMAGE_QUALITY,
  validateRawImageFileSize,
} from '../src/lib/image-compress';

describe('image compression scaling & quality defaults', () => {
  it('uses sharp WebP quality (1440px @ 0.85, 0.75 retry > 4MB) and 20MB raw gallery allowance', () => {
    expect(FULL_IMAGE_MAX_WIDTH).toBe(1440);
    expect(FULL_IMAGE_MAX_HEIGHT).toBe(3200);
    expect(FULL_IMAGE_QUALITY).toBe(0.85);
    expect(FULL_IMAGE_RETRY_QUALITY).toBe(0.75);
    expect(COMPRESSED_RETRY_THRESHOLD_BYTES).toBe(4 * 1024 * 1024);
    expect(MAX_RAW_IMAGE_SIZE_BYTES).toBe(20 * 1024 * 1024);
    expect(THUMB_IMAGE_MAX_WIDTH).toBe(640);
    expect(THUMB_IMAGE_MAX_HEIGHT).toBe(1600);
    expect(THUMB_IMAGE_QUALITY).toBe(0.8);
  });

  it('allows raw phone photos up to 20MB before compression and rejects > 20MB', () => {
    expect(() => validateRawImageFileSize(8 * 1024 * 1024)).not.toThrow();
    expect(() => validateRawImageFileSize(20 * 1024 * 1024)).not.toThrow();
    expect(() => validateRawImageFileSize(21 * 1024 * 1024)).toThrow(/20MB/);
  });

  it('detects iOS HEIC/JPEG photos vs short videos reliably even when file.type is empty', () => {
    expect(isVideoMediaFile({ type: 'image/heic', name: 'IMG_1024.HEIC' })).toBe(false);
    expect(isVideoMediaFile({ type: '', name: 'IMG_1025.HEIC' })).toBe(false);
    expect(isVideoMediaFile({ type: 'image/jpeg', name: 'IMG_1026.JPG' })).toBe(false);
    expect(isVideoMediaFile({ type: 'video/quicktime', name: 'IMG_1027.MOV' })).toBe(true);
    expect(isVideoMediaFile({ type: '', name: 'clip.mov' })).toBe(true);
  });

  it('guards against iOS Safari WebKit canvas.toBlob(image/webp) silent PNG fallback and sets 10MB presign ceiling', () => {
    const compressSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/lib/image-compress.ts'),
      'utf8',
    );
    expect(compressSrc).toContain("blob.type !== 'image/webp'");
    expect(compressSrc).toContain("targetMime = 'image/jpeg'");

    const presignSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/app/api/media/presign/route.ts'),
      'utf8',
    );
    expect(presignSrc).toContain('MAX_IMAGE_PRESIGN_BYTES = 10 * 1024 * 1024');
    expect(presignSrc).toContain('MAX_VIDEO_PRESIGN_BYTES = 20 * 1024 * 1024');
  });

  it('preserves full width of vertical iPhone screenshots (1170x2532)', () => {
    expect(
      computeScaledDimensions(1170, 2532, FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 1170, height: 2532 });

    expect(
      computeScaledDimensions(1170, 2532, THUMB_IMAGE_MAX_WIDTH, THUMB_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 640, height: 1385 });
  });

  it('caps ultra-tall scroll screenshots by maxHeight while keeping readability', () => {
    expect(
      computeScaledDimensions(1170, 4800, FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 780, height: 3200 });

    expect(
      computeScaledDimensions(1170, 4800, THUMB_IMAGE_MAX_WIDTH, THUMB_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 390, height: 1600 });
  });

  it('scales large landscape images down cleanly without upscaling small ones', () => {
    expect(
      computeScaledDimensions(4000, 3000, FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 1440, height: 1080 });

    expect(
      computeScaledDimensions(4000, 3000, THUMB_IMAGE_MAX_WIDTH, THUMB_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 640, height: 480 });

    expect(
      computeScaledDimensions(500, 400, FULL_IMAGE_MAX_WIDTH, FULL_IMAGE_MAX_HEIGHT),
    ).toEqual({ width: 500, height: 400 });
  });
});
