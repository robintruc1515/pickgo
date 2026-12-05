export type MediaOrientation = 'portrait' | 'landscape' | 'square' | 'unknown';

export interface FeedMediaFrameClasses {
  isPortrait: boolean;
  slideBgClass: string;
  maxHeightClass: string;
  imgClassName: string;
}

/**
 * Determine media orientation cleanly from natural image dimensions.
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
  if (naturalHeight > naturalWidth) return 'portrait';
  if (naturalWidth > naturalHeight) return 'landscape';
  return 'square';
}

/**
 * Compute non-cropping Tailwind frame classes for feed post media.
 * Portrait (and not-yet-loaded) images use `object-contain` + `max-h-[560px]`
 * on a subtle light backdrop so posters & vertical standings screenshots never clip.
 */
export function getFeedMediaFrameClasses(
  orientation: MediaOrientation,
  isMulti: boolean,
): FeedMediaFrameClasses {
  const isPortrait = orientation === 'portrait';
  const useContain = isPortrait || orientation === 'unknown';
  const maxHeightClass = useContain
    ? 'max-h-[560px]'
    : isMulti
      ? 'max-h-[480px]'
      : 'max-h-[520px]';

  const slideBgClass = 'bg-[#F1F5F9]';
  const imgClassName = useContain
    ? `w-auto max-w-full h-auto ${maxHeightClass} object-contain mx-auto`
    : `w-full h-auto ${maxHeightClass} object-cover`;

  return {
    isPortrait,
    slideBgClass,
    maxHeightClass,
    imgClassName,
  };
}
