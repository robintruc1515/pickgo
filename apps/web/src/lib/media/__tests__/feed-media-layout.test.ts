import { describe, expect, it } from 'vitest';
import {
  detectMediaOrientation,
  getFeedMediaFrameClasses,
} from '../feed-media-layout';

describe('detectMediaOrientation', () => {
  it('classifies portrait, landscape, square, and invalid dimensions cleanly', () => {
    expect(detectMediaOrientation(1080, 1920)).toBe('portrait');
    expect(detectMediaOrientation(750, 1600)).toBe('portrait');
    expect(detectMediaOrientation(1920, 1080)).toBe('landscape');
    expect(detectMediaOrientation(1080, 1080)).toBe('square');
    expect(detectMediaOrientation(0, 100)).toBe('unknown');
    expect(detectMediaOrientation(100, 0)).toBe('unknown');
    expect(detectMediaOrientation(Number.NaN, 500)).toBe('unknown');
  });
});

describe('getFeedMediaFrameClasses', () => {
  it('renders portrait images with object-contain, max-h-[560px], h-auto, and clean backdrop', () => {
    const single = getFeedMediaFrameClasses('portrait', false);
    expect(single.isPortrait).toBe(true);
    expect(single.maxHeightClass).toBe('max-h-[560px]');
    expect(single.imgClassName).toContain('object-contain');
    expect(single.imgClassName).toContain('h-auto');
    expect(single.imgClassName).toContain('max-h-[560px]');
    expect(single.imgClassName).not.toContain('object-cover');

    const multi = getFeedMediaFrameClasses('portrait', true);
    expect(multi.isPortrait).toBe(true);
    expect(multi.maxHeightClass).toBe('max-h-[560px]');
    expect(multi.imgClassName).toContain('object-contain');
    expect(multi.imgClassName).not.toContain('object-cover');
  });

  it('defaults unknown (pre-load) orientation to non-cropping object-contain so posters do not flash clipped', () => {
    const unknownFrame = getFeedMediaFrameClasses('unknown', false);
    expect(unknownFrame.imgClassName).toContain('object-contain');
    expect(unknownFrame.imgClassName).not.toContain('object-cover');
  });

  it('keeps landscape and square images crisp with object-cover', () => {
    const landscape = getFeedMediaFrameClasses('landscape', false);
    expect(landscape.isPortrait).toBe(false);
    expect(landscape.maxHeightClass).toBe('max-h-[520px]');
    expect(landscape.imgClassName).toContain('object-cover');

    const squareMulti = getFeedMediaFrameClasses('square', true);
    expect(squareMulti.isPortrait).toBe(false);
    expect(squareMulti.maxHeightClass).toBe('max-h-[480px]');
    expect(squareMulti.imgClassName).toContain('object-cover');
  });
});
