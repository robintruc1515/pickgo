export const LAST_LOGIN_EMAIL_STORAGE_KEY = 'pickgo_last_login_email';
export const OTP_LENGTH = 6;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

/**
 * Only allow relative internal paths (starting with `/` and not `//`)
 * to preserve deep-link redirects without exposing open-redirect risk.
 */
export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback = '/dashboard',
): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}

export function extractOtpDigits(raw: string, length = OTP_LENGTH): string {
  return raw.replace(/\D/g, '').slice(0, length);
}

/**
 * Applies single-digit entry, deletion, or multi-digit paste/autofill across 6 OTP boxes
 * and returns the normalized 6-slot digit array plus the next input index to focus.
 */
export function applyOtpInput(
  currentDigits: string[],
  index: number,
  rawValue: string,
): { digits: string[]; nextFocusIndex: number } {
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => {
    const val = currentDigits[idx] ?? '';
    return /^\d$/.test(val) ? val : '';
  });

  if (index < 0 || index >= OTP_LENGTH) {
    return { digits, nextFocusIndex: 0 };
  }

  const cleaned = extractOtpDigits(rawValue, OTP_LENGTH);

  if (!cleaned) {
    digits[index] = '';
    return { digits, nextFocusIndex: index };
  }

  if (cleaned.length >= OTP_LENGTH) {
    for (let i = 0; i < OTP_LENGTH; i++) {
      digits[i] = cleaned[i] ?? '';
    }
    return { digits, nextFocusIndex: OTP_LENGTH - 1 };
  }

  if (cleaned.length > 1) {
    for (let offset = 0; offset < cleaned.length && index + offset < OTP_LENGTH; offset++) {
      digits[index + offset] = cleaned[offset] ?? '';
    }
    return {
      digits,
      nextFocusIndex: Math.min(index + cleaned.length, OTP_LENGTH - 1),
    };
  }

  digits[index] = cleaned;
  return {
    digits,
    nextFocusIndex: Math.min(index + 1, OTP_LENGTH - 1),
  };
}

export function isOtpComplete(digits: string[]): boolean {
  return digits.length === OTP_LENGTH && digits.every((d) => /^\d$/.test(d));
}
