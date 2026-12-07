export type ScarNotifyEventKind = 'invited' | 'pending_confirm' | 'settled';

export interface ScarSessionParticipantRef {
  rsvp_status?: string | null;
  players?: { profile_id?: string | null } | null;
}

export interface ScarMatchParticipantRef {
  side: string;
  players?: { profile_id?: string | null } | null;
}

const TRUSTED_WEB_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'web.push.apple.com',
  'updates.push.services.mozilla.com',
]);

const TRUSTED_WEB_PUSH_SUFFIXES = [
  '.fcm.googleapis.com',
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  '.push.ubs.eset.com',
];

/**
 * SEC-08: Ensures push notification click-through URLs are strictly safe
 * internal relative paths (`/...`), blocking open redirects (`https://...`,
 * `//...`, `/\...`) and dangerous schemes (`javascript:`, `data:`).
 */
export function sanitizeInternalPushUrl(
  rawUrl: unknown,
  fallback = '/notifications',
): { valid: boolean; url: string } {
  if (rawUrl === undefined || rawUrl === null) {
    return { valid: true, url: fallback };
  }
  if (typeof rawUrl !== 'string') {
    return { valid: false, url: fallback };
  }

  const trimmed = rawUrl.trim();
  if (trimmed === '') {
    return { valid: true, url: fallback };
  }

  if (
    trimmed.length > 512 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return { valid: false, url: fallback };
  }

  return { valid: true, url: trimmed };
}

/**
 * SEC-10: Validates Web Push subscription endpoints against HTTPS + standard
 * browser vendor push domains (FCM, Apple APNs Web Push, Mozilla Autopush,
 * Windows WNS, Ubuntu/ESET Push) to prevent Stored SSRF to internal networks.
 */
export function isValidWebPushEndpoint(rawEndpoint: unknown): boolean {
  if (typeof rawEndpoint !== 'string') return false;
  const trimmed = rawEndpoint.trim();
  if (!trimmed || trimmed.length > 2048) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.port !== '' && parsed.port !== '443') return false;
  if (!parsed.pathname || parsed.pathname === '/') return false;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /^[\d.:[\]]+$/.test(host)) {
    return false;
  }

  if (TRUSTED_WEB_PUSH_EXACT_HOSTS.has(host)) {
    return true;
  }

  return TRUSTED_WEB_PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * SEC-03: Resolves notification recipients for a Scar Session strictly within
 * the session's verified participant set (never allowing arbitrary user UUIDs).
 */
export function resolveScarNotifyRecipients(params: {
  actorUserId: string;
  eventKind: ScarNotifyEventKind;
  sessionParticipants: ScarSessionParticipantRef[];
  targetUserIds?: unknown;
  hasMatchId?: boolean;
  matchFound?: boolean;
  matchWinnerSide?: string | null;
  matchParticipants?: ScarMatchParticipantRef[];
}): string[] {
  const {
    actorUserId,
    eventKind,
    sessionParticipants,
    targetUserIds,
    hasMatchId = false,
    matchFound = false,
    matchWinnerSide = null,
    matchParticipants = [],
  } = params;

  const validSessionUserIds = new Set<string>();
  const nonDeclinedSessionUserIds = new Set<string>();

  for (const row of sessionParticipants) {
    const uid = row.players?.profile_id;
    if (typeof uid === 'string' && uid.length > 0 && uid !== actorUserId) {
      validSessionUserIds.add(uid);
      if (row.rsvp_status !== 'declined') {
        nonDeclinedSessionUserIds.add(uid);
      }
    }
  }

  if (Array.isArray(targetUserIds) && targetUserIds.length > 0) {
    const filtered: string[] = [];
    const seen = new Set<string>();
    for (const rawUid of targetUserIds) {
      if (
        typeof rawUid === 'string' &&
        validSessionUserIds.has(rawUid) &&
        !seen.has(rawUid)
      ) {
        seen.add(rawUid);
        filtered.push(rawUid);
      }
    }
    return filtered;
  }

  if (eventKind === 'pending_confirm' && hasMatchId) {
    if (!matchFound) {
      return [];
    }
    const loserSide =
      matchWinnerSide === 'a' ? 'b' : matchWinnerSide === 'b' ? 'a' : null;
    const filtered: string[] = [];
    const seen = new Set<string>();
    for (const row of matchParticipants) {
      if (loserSide && row.side !== loserSide) continue;
      const uid = row.players?.profile_id;
      if (
        typeof uid === 'string' &&
        validSessionUserIds.has(uid) &&
        !seen.has(uid)
      ) {
        seen.add(uid);
        filtered.push(uid);
      }
    }
    return filtered;
  }

  return Array.from(nonDeclinedSessionUserIds);
}

/**
 * SEC-03: Sanitizes optional summary text in notification payloads.
 */
export function sanitizeSummaryText(raw: unknown, maxLen = 240): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\0]+/g, ' ').trim().slice(0, maxLen);
}
