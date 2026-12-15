// ============================================================================
// Zalo Team Squad Parser & Club Directory Deduplication (4–6 Players)
// ============================================================================
// Parses Team Battle / MLB-MLP squad lists formatted as:
//   "Tên đội: Đội trưởng, TV2, TV3, TV4" (or up to 6 members for MLB/MLP)
// Supports numbered/bulleted lines, dress-code notes in parentheses on team name,
// safe member splitting (preserves '-' inside names like "Chiến - Tùng"),
// explicit bracketed gender tags "(Nam)"/"(Nữ)", phone numbers, and accent-insensitive
// matching against the club directory.
// ============================================================================

import { normalizeVietnameseName } from '../zalo/parser.js';

export type SquadMemberGender = 'male' | 'female' | null;
export type SquadMemberRole = 'captain' | 'member' | 'substitute';

export interface TeamSquadDirectoryEntry {
  playerId: string | null;
  userId?: string | null;
  displayName: string;
  gender?: SquadMemberGender | 'other';
  phone?: string | null;
  alreadyInEvent?: boolean;
}

export interface ZaloTeamSquadParseOptions {
  minPlayers?: number;
  maxPlayers?: number;
  requireBalancedGender?: boolean;
  minMale?: number;
  maxMale?: number;
  minFemale?: number;
  maxFemale?: number;
  existingEventMemberNames?: string[];
}

export interface ParsedSquadMember {
  tempId: string;
  slotIndex: number;
  rawText: string;
  cleanName: string;
  normalizedName: string;
  role: SquadMemberRole;
  gender: SquadMemberGender;
  phone: string | null;
  matchStatus: 'matched_club' | 'new_ghost';
  matchedPlayerId: string | null;
  matchedUserId: string | null;
  matchedPlayerName: string | null;
  duplicateInSquad: boolean;
  duplicateAcrossInput: boolean;
  alreadyInEvent: boolean;
}

export interface ParsedTeamSquad {
  tempId: string;
  lineNumber: number;
  rawLine: string;
  teamName: string;
  dressCodeNote: string | null;
  members: ParsedSquadMember[];
  warnings: string[];
  isValidCount: boolean;
  isValidGender: boolean;
}

export interface ZaloTeamSquadParseResult {
  squads: ParsedTeamSquad[];
  ignoredLines: string[];
  matchedClubCount: number;
  newGhostCount: number;
  duplicateWarningCount: number;
}

const HEADER_LINE_REGEX =
  /^(?:danh\s*s[aá]ch|ds\b|[đd]i[eể]m\s*danh|[đd][aă]ng\s*k[yý]|l[iị]ch\b|gi[aả]i\b|ng[aà]y\b|s[aâ]n\b|th[oờ]i\s*gian|l[uư]u\s*[yý]|[-=_~*•]{3,})/i;

const KEYCAP_EMOJI_PREFIX = /^(?:[0-9]\uFE0F?\u20E3|🔟|\u2705|\u2611\uFE0F?|🏓|🎾|🏆|⚔️?|👉|⚡|🔥|✨|🌟)+\s*/gu;

function stripLeadingListMarkers(line: string): string {
  let s = line.trim();
  s = s.replace(KEYCAP_EMOJI_PREFIX, '').trim();
  s = s.replace(/^[0-9]{1,3}\s*[.)\-–—]\s*/, '').trim();
  s = s.replace(/^[•\-–—*]+\s*/, '').trim();
  s = s.replace(KEYCAP_EMOJI_PREFIX, '').trim();
  return s;
}

function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length >= 10) {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

function extractPhone(text: string): { phone: string | null; rest: string } {
  const match = text.match(/(?:\+84|0)(?:\s*\.?\s*\d){8,10}/);
  if (!match) return { phone: null, rest: text };
  const phone = normalizePhone(match[0]);
  const rest = text.replace(match[0], ' ').replace(/\s+/g, ' ').trim();
  return { phone: phone || null, rest };
}

/**
 * Only strips explicit gender markers in brackets/parens, symbols (♂/♀), or "- Nam"/"- Nữ" suffix.
 * Never strips bare "Nam" inside player names such as "Hoàng Nam".
 */
function extractExplicitGender(text: string): { gender: SquadMemberGender; rest: string } {
  let gender: SquadMemberGender = null;
  let rest = text;

  const femaleTag =
    /(?:\(\s*(?:nữ|nu|female|f)\s*\)|\[\s*(?:nữ|nu|female|f)\s*\]|(?:[-–—/]\s*(?:nữ|nu|female)(?=\s|$|[\[\(\),.;]))|♀️?)/i;
  const maleTag =
    /(?:\(\s*(?:nam|male|m)\s*\)|\[\s*(?:nam|male|m)\s*\]|(?:[-–—/]\s*(?:nam|male)(?=\s|$|[\[\(\),.;]))|♂️?)/i;

  if (femaleTag.test(rest)) {
    gender = 'female';
    rest = rest.replace(femaleTag, ' ');
  } else if (maleTag.test(rest)) {
    gender = 'male';
    rest = rest.replace(maleTag, ' ');
  }

  rest = rest
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { gender, rest };
}

function extractTeamNameAndDressCode(rawHeader: string): {
  teamName: string;
  dressCodeNote: string | null;
} {
  let s = stripLeadingListMarkers(rawHeader);
  s = s.replace(/[⚔️🏆🏓🎾]+/gu, ' ').replace(/\s+/g, ' ').trim();

  const parenMatch = s.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch) {
    const baseName = parenMatch[1]?.trim() ?? '';
    const note = parenMatch[2]?.trim() ?? '';
    if (baseName.length > 0 && note.length > 0) {
      return { teamName: baseName, dressCodeNote: note };
    }
  }
  return { teamName: s, dressCodeNote: null };
}

function splitMemberSegments(rawMembersPart: string): string[] {
  const cleaned = rawMembersPart.trim();
  if (!cleaned) return [];

  // Prefer comma, semicolon, or bullet separators so hyphenated names ("Chiến - Tùng") stay intact
  if (/[,;•]/.test(cleaned)) {
    return cleaned
      .split(/[,;•]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  // Fallback to + or / when comma/semicolon aren't used
  if (/[+/]/.test(cleaned)) {
    return cleaned
      .split(/[+/]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  return [cleaned];
}

function parseMemberSegment(
  rawSegment: string,
  slotIndex: number,
  lineNumber: number,
  directory: TeamSquadDirectoryEntry[],
  seenNamesAcrossLines: Set<string>,
  existingEventNormSet: Set<string>,
): ParsedSquadMember {
  const { phone, rest: afterPhone } = extractPhone(rawSegment);
  const { gender: tagGender, rest: afterGender } = extractExplicitGender(afterPhone);
  const cleanName = afterGender
    .replace(/^[0-9]{1,2}\s*[.)]\s*/, '')
    .replace(/^[•*✅☑️]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  const normalizedName = normalizeVietnameseName(cleanName);

  // Lookup best match in club directory (phone match first, then accent-insensitive exact name)
  const candidates = directory.filter((entry) => {
    if (phone && entry.phone && normalizePhone(entry.phone) === phone) return true;
    const normEntry = normalizeVietnameseName(entry.displayName);
    return normalizedName.length > 0 && normEntry === normalizedName;
  });

  // Prefer linked account (userId != null) if multiple rows share display name
  candidates.sort((a, b) => {
    const aHasUser = a.userId ? 1 : 0;
    const bHasUser = b.userId ? 1 : 0;
    if (aHasUser !== bHasUser) return bHasUser - aHasUser;
    return 0;
  });

  const bestMatch = candidates[0] ?? null;
  const resolvedGender: SquadMemberGender =
    tagGender ??
    (bestMatch?.gender === 'male' || bestMatch?.gender === 'female' ? bestMatch.gender : null);

  const duplicateAcrossInput = normalizedName.length > 0 && seenNamesAcrossLines.has(normalizedName);
  const alreadyInEvent = Boolean(bestMatch?.alreadyInEvent) ||
    (normalizedName.length > 0 && existingEventNormSet.has(normalizedName));

  return {
    tempId: `squad-${lineNumber}-m-${slotIndex}`,
    slotIndex,
    rawText: rawSegment,
    cleanName,
    normalizedName,
    role: slotIndex === 0 ? 'captain' : 'member',
    gender: resolvedGender,
    phone,
    matchStatus: bestMatch ? 'matched_club' : 'new_ghost',
    matchedPlayerId: bestMatch?.playerId ?? null,
    matchedUserId: bestMatch?.userId ?? null,
    matchedPlayerName: bestMatch?.displayName ?? null,
    duplicateInSquad: false,
    duplicateAcrossInput,
    alreadyInEvent,
  };
}

/**
 * Heuristic check to detect whether a single-line input in manual "+ Thêm đội" box
 * is actually a pasted "Tên đội: Thành viên 1, Thành viên 2..." line.
 */
export function looksLikeZaloTeamSquadLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const colonIdx = trimmed.search(/[:：]/);
  if (colonIdx <= 0) return false;
  const afterColon = trimmed.slice(colonIdx + 1).trim();
  if (!afterColon) return false;
  const parts = splitMemberSegments(afterColon);
  return parts.length >= 2;
}

export function parseZaloTeamSquadList(
  rawText: string,
  clubDirectory: TeamSquadDirectoryEntry[] = [],
  options: ZaloTeamSquadParseOptions = {},
): ZaloTeamSquadParseResult {
  const minPlayers = Math.max(2, options.minPlayers ?? 4);
  const maxPlayers = Math.max(minPlayers, options.maxPlayers ?? minPlayers);
  const requireBalancedGender = options.requireBalancedGender ?? true;
  const minMale = options.minMale ?? 2;
  const maxMale = options.maxMale ?? (maxPlayers <= 4 ? 2 : Math.max(2, maxPlayers - 2));
  const minFemale = options.minFemale ?? 2;
  const maxFemale = options.maxFemale ?? (maxPlayers <= 4 ? 2 : Math.max(2, maxPlayers - 2));

  const existingEventNormSet = new Set(
    (options.existingEventMemberNames ?? [])
      .map((n) => normalizeVietnameseName(n))
      .filter(Boolean),
  );

  const lines = rawText.split(/\r?\n/);
  const squads: ParsedTeamSquad[] = [];
  const ignoredLines: string[] = [];
  const seenNamesAcrossLines = new Set<string>();

  let matchedClubCount = 0;
  let newGhostCount = 0;
  let duplicateWarningCount = 0;

  lines.forEach((rawLine, lineIdx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const noPrefix = stripLeadingListMarkers(trimmed);
    if (!noPrefix || HEADER_LINE_REGEX.test(noPrefix)) {
      ignoredLines.push(trimmed);
      return;
    }

    const colonMatch = noPrefix.match(/[:：]/);
    if (!colonMatch || colonMatch.index === undefined || colonMatch.index === 0) {
      ignoredLines.push(trimmed);
      return;
    }

    const headerPart = noPrefix.slice(0, colonMatch.index);
    const membersPart = noPrefix.slice(colonMatch.index + 1);
    const { teamName, dressCodeNote } = extractTeamNameAndDressCode(headerPart);
    const rawSegments = splitMemberSegments(membersPart);

    if (!teamName || rawSegments.length === 0) {
      ignoredLines.push(trimmed);
      return;
    }

    const lineNumber = lineIdx + 1;
    const seenInThisSquad = new Set<string>();
    const members: ParsedSquadMember[] = [];

    rawSegments.forEach((seg, idx) => {
      const parsedMember = parseMemberSegment(
        seg,
        idx,
        lineNumber,
        clubDirectory,
        seenNamesAcrossLines,
        existingEventNormSet,
      );
      if (!parsedMember.cleanName) return;

      if (parsedMember.normalizedName && seenInThisSquad.has(parsedMember.normalizedName)) {
        parsedMember.duplicateInSquad = true;
      }
      if (parsedMember.normalizedName) {
        seenInThisSquad.add(parsedMember.normalizedName);
      }

      if (parsedMember.matchStatus === 'matched_club') {
        matchedClubCount += 1;
      } else {
        newGhostCount += 1;
      }

      if (
        parsedMember.duplicateInSquad ||
        parsedMember.duplicateAcrossInput ||
        parsedMember.alreadyInEvent
      ) {
        duplicateWarningCount += 1;
      }

      members.push(parsedMember);
    });

    for (const m of members) {
      if (m.normalizedName) seenNamesAcrossLines.add(m.normalizedName);
    }

    const warnings: string[] = [];
    const isValidCount = members.length >= minPlayers && members.length <= maxPlayers;
    if (!isValidCount) {
      if (minPlayers === maxPlayers) {
        warnings.push(`Cần đúng ${minPlayers} VĐV (hiện tách được ${members.length} VĐV).`);
      } else {
        warnings.push(
          `Cần từ ${minPlayers} đến ${maxPlayers} VĐV (hiện tách được ${members.length} VĐV).`,
        );
      }
    }

    const maleCount = members.filter((m) => m.gender === 'male').length;
    const femaleCount = members.filter((m) => m.gender === 'female').length;
    const missingGenderCount = members.filter((m) => m.gender === null).length;

    const isValidGender =
      !requireBalancedGender ||
      (missingGenderCount === 0 &&
        maleCount >= minMale &&
        maleCount <= maxMale &&
        femaleCount >= minFemale &&
        femaleCount <= maxFemale);

    if (requireBalancedGender && !isValidGender) {
      if (missingGenderCount > 0) {
        warnings.push(
          `Còn ${missingGenderCount} VĐV chưa rõ giới tính — chạm nhanh ♂ Nam / ♀ Nữ bên dưới.`,
        );
      } else {
        warnings.push(
          `Tỷ lệ giới tính hiện tại ${maleCount} Nam – ${femaleCount} Nữ (cần ${minMale}–${maxMale} Nam, ${minFemale}–${maxFemale} Nữ).`,
        );
      }
    }

    if (members.some((m) => m.duplicateInSquad)) {
      warnings.push('Có VĐV bị trùng tên trong cùng đội.');
    }
    if (members.some((m) => m.duplicateAcrossInput)) {
      warnings.push('Có VĐV xuất hiện ở nhiều hơn 1 đội trong danh sách dán.');
    }
    if (members.some((m) => m.alreadyInEvent)) {
      warnings.push('Có VĐV đã thuộc đội khác trong giải đấu này.');
    }

    squads.push({
      tempId: `team-squad-${lineNumber}`,
      lineNumber,
      rawLine: trimmed,
      teamName,
      dressCodeNote,
      members,
      warnings,
      isValidCount,
      isValidGender,
    });
  });

  return {
    squads,
    ignoredLines,
    matchedClubCount,
    newGhostCount,
    duplicateWarningCount,
  };
}
