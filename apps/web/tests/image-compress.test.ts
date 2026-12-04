import { describe, expect, it } from 'vitest';
import {
  computeScaledDimensions,
  FULL_IMAGE_MAX_HEIGHT,
  FULL_IMAGE_MAX_WIDTH,
  FULL_IMAGE_QUALITY,
  THUMB_IMAGE_MAX_HEIGHT,
  THUMB_IMAGE_MAX_WIDTH,
  THUMB_IMAGE_QUALITY,
} from '../src/lib/image-compress';

describe('image compression scaling & quality defaults', () => {
  it('uses sharp WebP quality and width-first bounds for full and thumb', () => {
    expect(FULL_IMAGE_MAX_WIDTH).toBe(1440);
    expect(FULL_IMAGE_MAX_HEIGHT).toBe(3200);
    expect(FULL_IMAGE_QUALITY).toBe(0.85);
    expect(THUMB_IMAGE_MAX_WIDTH).toBe(640);
    expect(THUMB_IMAGE_MAX_HEIGHT).toBe(1600);
    expect(THUMB_IMAGE_QUALITY).toBe(0.8);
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
