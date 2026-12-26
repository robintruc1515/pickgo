export type SosRequestStatus = 'open' | 'filled' | 'cancelled' | 'expired';

export interface SosExpiryInput {
  status: string;
  expires_at: string | null;
}

/**
 * Returns true if an SOS fill-in request should be considered expired or inactive.
 */
export function isSosExpired(req: SosExpiryInput, nowMs: number = Date.now()): boolean {
  if (req.status !== 'open') return true;
  if (!req.expires_at) return false;
  const expMs = Date.parse(req.expires_at);
  if (!Number.isFinite(expMs)) return false;
  return expMs <= nowMs;
}

/**
 * Computes an ISO UTC expiration timestamp in Vietnam time (+07:00)
 * from play_date (YYYY-MM-DD) and end_time (or start_time + 2h).
 */
export function computeSosExpiresAtVn(
  playDate: string,
  startTime: string,
  endTime?: string | null,
): string {
  const datePart = String(playDate ?? '').trim().slice(0, 10);
  const startPart = String(startTime ?? '18:00').trim().slice(0, 5);
  const endPart = endTime ? String(endTime).trim().slice(0, 5) : '';

  const baseIso = `${datePart}T${startPart}:00+07:00`;
  const baseMs = Date.parse(baseIso);
  if (!Number.isFinite(baseMs)) {
    return new Date(Date.now() + 3 * 3600_000).toISOString();
  }

  if (endPart) {
    let endMs = Date.parse(`${datePart}T${endPart}:00+07:00`);
    if (Number.isFinite(endMs)) {
      if (endMs <= baseMs) endMs += 24 * 3600_000;
      return new Date(endMs).toISOString();
    }
  }

  return new Date(baseMs + 2 * 3600_000).toISOString();
}

export interface PartnerCategoryEligibilityInput {
  type: string;
  format?: string | null;
  draw_rules?: unknown;
}

/**
 * Partner Finder is strictly enabled for Doubles categories where players pick
 * their own partner (never Singles, never random_partner / random_partner_8).
 */
export function isCategoryEligibleForPartnerFinder(
  category: PartnerCategoryEligibilityInput | null | undefined,
): boolean {
  if (!category) return false;
  const doublesTypes = ['mens_doubles', 'womens_doubles', 'mixed_doubles'];
  if (!doublesTypes.includes(category.type)) return false;
  if (category.format === 'random_partner_8') return false;

  if (category.draw_rules && typeof category.draw_rules === 'object') {
    const dr = category.draw_rules as Record<string, unknown>;
    const pairingMode = String(dr.pairing_mode ?? '').toLowerCase();
    const teamFormation = String(dr.team_formation_mode ?? '').toLowerCase();
    if (pairingMode.startsWith('random_partner') || teamFormation.startsWith('random_partner')) {
      return false;
    }
  }
  return true;
}

export interface PartnerPairPvnaInput {
  myRating: number | null;
  partnerRating: number | null;
  maxPairRating: number | null;
  tolerance?: number;
}

export interface PartnerPairPvnaEvaluation {
  status: 'no_cap' | 'unknown' | 'ok' | 'near_cap' | 'over_cap';
  combined: number | null;
  maxAllowed: number | null;
  labelVi: string;
}

export function evaluatePartnerPairPvna(
  input: PartnerPairPvnaInput,
): PartnerPairPvnaEvaluation {
  const { myRating, partnerRating, maxPairRating, tolerance = 0 } = input;
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0;

  if (maxPairRating === null || !Number.isFinite(maxPairRating) || maxPairRating <= 0) {
    const knownSum =
      myRating !== null && partnerRating !== null
        ? Math.round((myRating + partnerRating) * 100) / 100
        : null;
    return {
      status: 'no_cap',
      combined: knownSum,
      maxAllowed: null,
      labelVi: knownSum !== null ? `Tổng điểm ${knownSum}` : 'Không giới hạn trình',
    };
  }

  const maxAllowed = Math.round((maxPairRating + tol) * 100) / 100;
  if (myRating === null || partnerRating === null) {
    return {
      status: 'unknown',
      combined: null,
      maxAllowed,
      labelVi: `Trần cặp ≤ ${maxAllowed}`,
    };
  }

  const combined = Math.round((myRating + partnerRating) * 100) / 100;
  if (combined > maxAllowed) {
    return {
      status: 'over_cap',
      combined,
      maxAllowed,
      labelVi: `Vượt trần (${combined} / ${maxAllowed})`,
    };
  }

  if (combined > maxPairRating) {
    return {
      status: 'near_cap',
      combined,
      maxAllowed,
      labelVi: `Chạm dung sai (${combined} / ${maxPairRating}+${tol})`,
    };
  }

  return {
    status: 'ok',
    combined,
    maxAllowed,
    labelVi: `Hợp lệ (${combined} / ${maxPairRating})`,
  };
}
