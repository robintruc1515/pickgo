export const TALL_PORTRAIT_RATIO_THRESHOLD = 1.35;

export type MediaOrientation =
  | 'tall-portrait'
  | 'portrait'
  | 'landscape'
  | 'square'
  | 'unknown';

export interface FeedMediaFrameClasses {
  isTallPortrait: boolean;
  isPortrait: boolean;
  slideBgClass: string;
  maxHeightClass: string;
  imgClassName: string;
}

/**
 * Determine media orientation cleanly from natural image dimensions.
 * Distinguishes tall vertical screenshots/posters (`height > width * 1.35`)
 * from standard portrait (`4:5`), landscape, and square assets.
 */
export function detectMediaOrientation(
  naturalWidth: number,
  naturalHeight: number,
): MediaOrientation {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return 'unknown';
  }
  if (naturalHeight > naturalWidth * TALL_PORTRAIT_RATIO_THRESHOLD) {
    return 'tall-portrait';
  }
  if (naturalHeight > naturalWidth) return 'portrait';
  if (naturalWidth > naturalHeight) return 'landscape';
  return 'square';
}

/**
 * Compute non-cropping, full-width Tailwind frame classes for feed post media.
 * Tall portrait / portrait (and not-yet-loaded) images use `w-full h-auto object-contain`
 * with generous vertical limits (`max-h-[680px] sm:max-h-[740px]` for tall images)
 * so text & stats render large and legible across mobile screens without distortion.
 */
export function getFeedMediaFrameClasses(
  orientation: MediaOrientation,
  isMulti: boolean,
): FeedMediaFrameClasses {
  const isTallPortrait = orientation === 'tall-portrait';
  const isPortrait = isTallPortrait || orientation === 'portrait';
  const useContain = isPortrait || orientation === 'unknown';

  const maxHeightClass = isTallPortrait
    ? isMulti
      ? 'max-h-[620px] sm:max-h-[680px]'
      : 'max-h-[680px] sm:max-h-[740px]'
    : useContain
      ? 'max-h-[620px] sm:max-h-[680px]'
      : isMulti
        ? 'max-h-[480px]'
        : 'max-h-[520px]';

  const slideBgClass = 'bg-[#F1F5F9]';
  const imgClassName = useContain
    ? `w-full h-auto ${maxHeightClass} object-contain`
    : `w-full h-auto ${maxHeightClass} object-cover`;

  return {
    isTallPortrait,
    isPortrait,
    slideBgClass,
    maxHeightClass,
    imgClassName,
  };
}
