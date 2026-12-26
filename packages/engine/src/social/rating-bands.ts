// ============================================================================
// Social Open-Play Numeric Rating Bands (PVNA / DUPR / Custom)
// Pure Engine — Zero hidden_mmr Dependency
// ============================================================================

export type SocialDivisionMode = 'paddle_tier' | 'rating_scale';
export type SocialRatingSystem = 'pvna' | 'dupr' | 'custom';
export type SocialRatingSource =
  | 'unset'
  | 'pvna_verified'
  | 'dupr_profile'
  | 'self_declared'
  | 'zalo_poll'
  | 'host_assigned';

export interface RatingPresetBand {
  label: string;
  min: number | null;
  max: number | null;
  suggestedValue?: number;
}

export interface ParsedRatingBand {
  minRating: number | null;
  maxRating: number | null;
  suggestedPlayerRating: number;
  bandLabel: string;
}

export const RATING_SYSTEM_LABELS_VI: Record<SocialRatingSystem, string> = {
  pvna: 'PVNA',
  dupr: 'DUPR',
  custom: 'Tự nhập',
};

export const PVNA_COURT_PRESETS: RatingPresetBand[] = [
  { label: '≤ 2.0', min: 0, max: 2.0, suggestedValue: 1.9 },
  { label: '2.1 – 2.6', min: 2.1, max: 2.6, suggestedValue: 2.35 },
  { label: '2.7++', min: 2.7, max: null, suggestedValue: 2.8 },
  { label: '3.2++', min: 3.2, max: null, suggestedValue: 3.3 },
  { label: 'Mở tự do', min: null, max: null },
];

export const DUPR_COURT_PRESETS: RatingPresetBand[] = [
  { label: '2.0 – 2.75', min: 2.0, max: 2.75, suggestedValue: 2.4 },
  { label: '2.75 – 3.25', min: 2.75, max: 3.25, suggestedValue: 3.0 },
  { label: '3.25 – 3.75', min: 3.25, max: 3.75, suggestedValue: 3.5 },
  { label: '3.75+', min: 3.75, max: null, suggestedValue: 3.9 },
  { label: 'Mở tự do', min: null, max: null },
];

export function getPresetsForRatingSystem(
  system: SocialRatingSystem,
  customPresets?: RatingPresetBand[] | null,
): RatingPresetBand[] {
  if (system === 'dupr') return DUPR_COURT_PRESETS;
  if (system === 'custom' && Array.isArray(customPresets) && customPresets.length > 0) {
    return customPresets;
  }
  return PVNA_COURT_PRESETS;
}

function fmtNum(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded).replace(/(\.\d)0$/, '$1');
}

export function formatRatingValue(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return Number(val).toFixed(2);
}

export function formatRatingBandLabel(
  minRating: number | null | undefined,
  maxRating: number | null | undefined,
  customLabel?: string | null,
): string {
  if (customLabel && customLabel.trim()) return customLabel.trim();
  const min = minRating === null || minRating === undefined ? null : Number(minRating);
  const max = maxRating === null || maxRating === undefined ? null : Number(maxRating);
  if (min === null && max === null) return 'Mở tự do';
  if (min !== null && max !== null) return `${fmtNum(min)} – ${fmtNum(max)}`;
  if (min !== null) return `${fmtNum(min)}++`;
  return `≤ ${fmtNum(max!)}`;
}

/**
 * Extracts numeric rating bounds and a representative player rating from Vietnamese Zalo poll labels.
 * E.g. "12h-15h (2.1-2.6)" -> { minRating: 2.1, maxRating: 2.6, suggestedPlayerRating: 2.35, bandLabel: '2.1 – 2.6' }
 */
export function parseRatingBandFromLabel(label: string | null | undefined): ParsedRatingBand | null {
  const raw = (label ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();

  // Strip time ranges like 12h-15h or 17:00-20:00 so they don't confuse numeric extraction
  const cleaned = raw
    .replace(/\b\d{1,2}\s*[h:]\s*\d{0,2}\s*[-–—~]\s*\d{1,2}\s*[h:]?\s*\d{0,2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Range: 2.1-2.6, 2.75 - 3.25
  const rangeMatch = cleaned.match(/(\d[.,]\d{1,2})\s*[-–—~]\s*(\d[.,]\d{1,2})/);
  if (rangeMatch) {
    const min = Number(rangeMatch[1].replace(',', '.'));
    const max = Number(rangeMatch[2].replace(',', '.'));
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min && max <= 10) {
      const mid = Math.round(((min + max) / 2) * 100) / 100;
      return {
        minRating: min,
        maxRating: max,
        suggestedPlayerRating: mid,
        bandLabel: formatRatingBandLabel(min, max),
      };
    }
  }

  // Upper bound: <= 2.2, < 2.5
  const upperMatch = cleaned.match(/(?:<=|<|duoi|tu\s*0\s*den)\s*(\d(?:[.,]\d{1,2})?)/);
  if (upperMatch) {
    const max = Number(upperMatch[1].replace(',', '.'));
    if (Number.isFinite(max) && max > 0 && max <= 10) {
      const suggested = Math.max(0, Math.round((max - 0.2) * 100) / 100);
      return {
        minRating: null,
        maxRating: max,
        suggestedPlayerRating: suggested,
        bandLabel: formatRatingBandLabel(null, max),
      };
    }
  }

  // Open-ended floor: 2.7++, 3.0+, 3.5 tro len
  const plusMatch = cleaned.match(/(\d(?:[.,]\d{1,2}))\s*(\+\+?|\s*tro\s*len)/);
  if (plusMatch) {
    const min = Number(plusMatch[1].replace(',', '.'));
    if (Number.isFinite(min) && min >= 0 && min <= 10) {
      const suggested = Math.min(10, Math.round((min + 0.1) * 100) / 100);
      return {
        minRating: min,
        maxRating: null,
        suggestedPlayerRating: suggested,
        bandLabel: formatRatingBandLabel(min, null),
      };
    }
  }

  if (/\b(newbie|so cap|moi choi)\b/.test(cleaned)) {
    return {
      minRating: 0,
      maxRating: 2.0,
      suggestedPlayerRating: 1.9,
      bandLabel: '≤ 2.0',
    };
  }

  return null;
}

export function isOpenRatingCourt(
  minRating: number | null | undefined,
  maxRating: number | null | undefined,
): boolean {
  return (minRating === null || minRating === undefined) && (maxRating === null || maxRating === undefined);
}

export function doesRatingFitCourt(
  ratingValue: number | null | undefined,
  minRating: number | null | undefined,
  maxRating: number | null | undefined,
  tolerance = 0,
): boolean {
  if (isOpenRatingCourt(minRating, maxRating)) return true;
  if (ratingValue === null || ratingValue === undefined || !Number.isFinite(Number(ratingValue))) {
    return false;
  }
  const r = Number(ratingValue);
  const tol = Math.max(0, Number(tolerance || 0));
  const lo = minRating === null || minRating === undefined ? -Infinity : Number(minRating) - tol;
  const hi = maxRating === null || maxRating === undefined ? Infinity : Number(maxRating) + tol;
  return r >= lo - 1e-6 && r <= hi + 1e-6;
}
