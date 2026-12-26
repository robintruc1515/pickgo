export type ExploreTimeSlot = 'all' | 'morning' | 'afternoon' | 'evening';
export type ExploreDayFilter = 'all' | 'today' | 'tomorrow' | 'week';

export interface ExploreSessionCandidate {
  session_id: string;
  session_date: string;
  start_time: string;
  spots_left: number;
  distance_km: number | null;
  courts_summary?: {
    min_tier?: number | null;
    max_tier?: number | null;
  } | null;
}

/**
 * Computes great-circle distance in kilometers using the Haversine formula.
 */
export function computeHaversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function classifySocialTimeSlot(
  startTimeHHMM: string,
): 'morning' | 'afternoon' | 'evening' {
  const hour = parseInt(String(startTimeHHMM ?? '0').slice(0, 2), 10);
  if (!Number.isFinite(hour) || hour < 11) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function filterExploreSessions<T extends ExploreSessionCandidate>(
  sessions: T[],
  options: {
    radiusKm?: number | null;
    timeSlot?: ExploreTimeSlot;
    skillTier?: number | null;
    onlyAvailable?: boolean;
  },
): T[] {
  const { radiusKm = null, timeSlot = 'all', skillTier = null, onlyAvailable = false } = options;
  return sessions.filter((s) => {
    if (onlyAvailable && s.spots_left <= 0) return false;
    if (
      radiusKm !== null &&
      s.distance_km !== null &&
      s.distance_km > radiusKm
    ) {
      return false;
    }
    if (timeSlot !== 'all' && classifySocialTimeSlot(s.start_time) !== timeSlot) {
      return false;
    }
    if (skillTier !== null && s.courts_summary) {
      const minT = s.courts_summary.min_tier ?? 1;
      const maxT = s.courts_summary.max_tier ?? 4;
      if (skillTier < minT || skillTier > maxT) return false;
    }
    return true;
  });
}
