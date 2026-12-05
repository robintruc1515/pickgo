import { describe, expect, it } from 'vitest';
import {
  detectMediaOrientation,
  getFeedMediaFrameClasses,
  TALL_PORTRAIT_RATIO_THRESHOLD,
} from '../feed-media-layout';

describe('detectMediaOrientation', () => {
  it('classifies tall-portrait (>1.35x), portrait, landscape, square, and invalid dimensions cleanly', () => {
    expect(TALL_PORTRAIT_RATIO_THRESHOLD).toBe(1.35);
    expect(detectMediaOrientation(1080, 1920)).toBe('tall-portrait');
    expect(detectMediaOrientation(750, 1600)).toBe('tall-portrait');
    expect(detectMediaOrientation(1080, 1350)).toBe('portrait');
    expect(detectMediaOrientation(1920, 1080)).toBe('landscape');
    expect(detectMediaOrientation(1080, 1080)).toBe('square');
    expect(detectMediaOrientation(0, 100)).toBe('unknown');
    expect(detectMediaOrientation(100, 0)).toBe('unknown');
    expect(detectMediaOrientation(Number.NaN, 500)).toBe('unknown');
  });
});

describe('getFeedMediaFrameClasses', () => {
  it('renders tall-portrait images full-width (w-full), natural height (h-auto), object-contain, and generous 680px mobile cap', () => {
    const single = getFeedMediaFrameClasses('tall-portrait', false);
    expect(single.isTallPortrait).toBe(true);
    expect(single.isPortrait).toBe(true);
    expect(single.maxHeightClass).toContain('max-h-[680px]');
    expect(single.imgClassName).toContain('w-full');
    expect(single.imgClassName).toContain('h-auto');
    expect(single.imgClassName).toContain('object-contain');
    expect(single.imgClassName).toContain('max-h-[680px]');
    expect(single.imgClassName).not.toContain('object-cover');
    expect(single.imgClassName).not.toContain('h-full');

    const multi = getFeedMediaFrameClasses('tall-portrait', true);
    expect(multi.isTallPortrait).toBe(true);
    expect(multi.isPortrait).toBe(true);
    expect(multi.maxHeightClass).toContain('max-h-[620px]');
    expect(multi.imgClassName).toContain('w-full');
    expect(multi.imgClassName).toContain('object-contain');
    expect(multi.imgClassName).not.toContain('object-cover');
  });

  it('renders standard portrait and unknown (pre-load) images with w-full, h-auto, and non-cropping object-contain', () => {
    for (const orientation of ['portrait', 'unknown'] as const) {
      const frame = getFeedMediaFrameClasses(orientation, false);
      expect(frame.imgClassName).toContain('w-full');
      expect(frame.imgClassName).toContain('h-auto');
      expect(frame.imgClassName).toContain('object-contain');
      expect(frame.imgClassName).not.toContain('object-cover');
      expect(frame.imgClassName).not.toContain('h-full');
    }
  });

  it('keeps landscape and square images crisp with object-cover', () => {
    const landscape = getFeedMediaFrameClasses('landscape', false);
    expect(landscape.isTallPortrait).toBe(false);
    expect(landscape.isPortrait).toBe(false);
    expect(landscape.maxHeightClass).toBe('max-h-[520px]');
    expect(landscape.imgClassName).toContain('object-cover');

    const squareMulti = getFeedMediaFrameClasses('square', true);
    expect(squareMulti.isTallPortrait).toBe(false);
    expect(squareMulti.isPortrait).toBe(false);
    expect(squareMulti.maxHeightClass).toBe('max-h-[480px]');
    expect(squareMulti.imgClassName).toContain('object-cover');
  });
});
