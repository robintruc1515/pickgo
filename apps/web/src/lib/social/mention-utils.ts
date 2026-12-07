export interface MentionedUserToken {
  user_id: string;
  display_name: string;
  avatar_url?: string | null;
  club_label?: string | null;
}

export interface ActiveMentionTrigger {
  query: string;
  atIndex: number;
  cursorPos: number;
}

const UUID_PATTERN =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

/**
 * Detects an active `@query` right before `cursorPos`, supporting full Vietnamese
 * diacritics and multi-word name prefixes (up to 3 words, e.g. `@Quyết Hoàng`).
 */
export function detectActiveMentionQuery(
  text: string,
  cursorPos: number,
): ActiveMentionTrigger | null {
  if (cursorPos < 1 || cursorPos > text.length) {
    if (cursorPos !== text.length) return null;
  }
  const before = text.slice(0, cursorPos);
  const match = before.match(/(?:^|[\s([{"'])@([^\n@[\]()]{0,36})$/u);
  if (!match) return null;

  const rawQuery = match[1] ?? '';
  // Close autocomplete if user typed sentence punctuation or double spaces
  if (/[.,!?;:]/.test(rawQuery) || /\s{2,}/.test(rawQuery)) {
    return null;
  }
  const words = rawQuery.trim().split(/\s+/).filter(Boolean);
  if (words.length > 3) {
    return null;
  }
  // If user ended with a trailing space after >= 3 words, stop matching
  if (rawQuery.endsWith(' ') && words.length >= 3) {
    return null;
  }

  const atIndex = before.lastIndexOf('@');
  if (atIndex < 0) return null;

  return {
    query: rawQuery,
    atIndex,
    cursorPos,
  };
}

/**
 * Replaces the active `@query` slice `[atIndex, cursorPos)` with `@DisplayName `
 * and returns the updated text plus next cursor index.
 */
export function applyMentionInsertion(
  text: string,
  atIndex: number,
  cursorPos: number,
  displayName: string,
): { nextText: string; nextCursorPos: number } {
  const cleanName = displayName.trim();
  const prefix = text.slice(0, atIndex);
  const suffix = text.slice(cursorPos);
  const needsSpace = !suffix.startsWith(' ');
  const inserted = `@${cleanName}${needsSpace ? ' ' : ''}`;
  return {
    nextText: `${prefix}${inserted}${suffix}`,
    nextCursorPos: prefix.length + inserted.length,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Encodes `@DisplayName` occurrences in `rawText` into structured Facebook-style
 * tokens `@[DisplayName](user_id)` and returns the list of user IDs actually present in text.
 */
export function encodeMentionsInText(
  rawText: string,
  trackedUsers: MentionedUserToken[],
): {
  encodedText: string;
  activeUserIds: string[];
  isMentionAll: boolean;
} {
  if (!rawText) {
    return { encodedText: '', activeUserIds: [], isMentionAll: false };
  }

  // Deduplicate tracked users and sort by longest display_name first so
  // "@Quyết Hoàng" is matched before "@Quyết".
  const byId = new Map<string, MentionedUserToken>();
  for (const u of trackedUsers) {
    if (u.user_id && u.display_name?.trim()) {
      byId.set(u.user_id, { ...u, display_name: u.display_name.trim() });
    }
  }
  const sortedUsers = Array.from(byId.values()).sort(
    (a, b) => b.display_name.length - a.display_name.length,
  );

  let working = rawText;
  const activeSet = new Set<string>();

  // Preserve any pre-existing `@[Name](uuid)` tokens first
  const existingRegex = new RegExp(`@\\[([^\\]]+)\\]\\((${UUID_PATTERN})\\)`, 'g');
  let existingMatch: RegExpExecArray | null;
  while ((existingMatch = existingRegex.exec(working)) !== null) {
    if (existingMatch[2]) {
      activeSet.add(existingMatch[2]);
    }
  }

  for (const user of sortedUsers) {
    const escapedName = escapeRegExp(user.display_name);
    // Match `@DisplayName` not already followed by `](uuid)` and bounded by end/whitespace/punctuation
    const pattern = new RegExp(
      `@${escapedName}(?=$|[\\s.,!?;:)\\]}"'])`,
      'gu',
    );
    if (pattern.test(working)) {
      activeSet.add(user.user_id);
      working = working.replace(pattern, `@[${user.display_name}](${user.user_id})`);
    }
  }

  const isMentionAll = /(?:^|\s)@(?:All|all)\b/.test(working);

  return {
    encodedText: working,
    activeUserIds: Array.from(activeSet),
    isMentionAll,
  };
}

export type ParsedMentionSegment =
  | { type: 'text'; value: string }
  | { type: 'user_mention'; displayName: string; userId: string }
  | { type: 'legacy_mention'; value: string };

/**
 * Splits stored post/comment/chat text into plain text, linked `@[Name](uuid)` mentions,
 * and legacy `@All` / `@Name` mentions.
 */
export function parseMentionSegments(text: string): ParsedMentionSegment[] {
  if (!text) return [];

  const tokenRegex = new RegExp(
    `(@\\[[^\\]]+\\]\\(${UUID_PATTERN}\\)|@All\\b|@all\\b|@[^\\s@\\[\\]()]{1,30})`,
    'gu',
  );

  const structuredExtract = new RegExp(`^@\\[([^\\]]+)\\]\\((${UUID_PATTERN})\\)$`);
  const segments: ParsedMentionSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, idx) });
    }
    const token = match[0];
    const structured = token.match(structuredExtract);
    if (structured && structured[1] && structured[2]) {
      segments.push({
        type: 'user_mention',
        displayName: structured[1],
        userId: structured[2],
      });
    } else {
      segments.push({
        type: 'legacy_mention',
        value: token,
      });
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

/**
 * Strips `@[Tên Hiển Thị](uuid)` tokens back to clean human-readable `@Tên Hiển Thị`
 * for clipboard sharing or plain-text previews.
 */
export function stripMentionTokensToPlainText(text: string): string {
  if (!text) return '';
  const regex = new RegExp(`@\\[([^\\]]+)\\]\\(${UUID_PATTERN}\\)`, 'g');
  return text.replace(regex, '@$1');
}

/**
 * Formats Haversine distance in Vietnamese locale (e.g. `1,4 km` or `450 m`).
 */
export function formatDistanceKmVi(distanceKm: number | null | undefined): string | null {
  if (distanceKm === null || distanceKm === undefined || !Number.isFinite(distanceKm)) {
    return null;
  }
  if (distanceKm < 0.1) {
    return '< 100 m';
  }
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1).replace('.', ',')} km`;
}

export function formatVenueAreaLabel(
  district: string | null | undefined,
  city: string | null | undefined,
): string {
  const parts = [district?.trim(), city?.trim()].filter(Boolean);
  return parts.join(', ');
}

export function buildVenueGoogleMapsUrl(venue: {
  name: string;
  address?: string | null;
  area?: string | null;
  lat?: number | null;
  lng?: number | null;
}): string {
  if (
    typeof venue.lat === 'number' &&
    typeof venue.lng === 'number' &&
    Number.isFinite(venue.lat) &&
    Number.isFinite(venue.lng)
  ) {
    const q = encodeURIComponent(`${venue.name} ${venue.address ?? venue.area ?? ''}`.trim());
    return `https://www.google.com/maps/search/?api=1&query=${q}&center=${venue.lat},${venue.lng}`;
  }
  const query = [venue.name, venue.address, venue.area].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

