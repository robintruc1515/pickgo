// ============================================================================
// Zalo Ghost Player Bulk Parser & 2-Layer Deduplication
// ============================================================================
// Parses messy real-world Zalo attendance lists into clean Ghost Player rows
// with gender inference, skill tier detection, pair splitting, and 2-layer
// Vietnamese accent-insensitive deduplication to protect Top-3 Blacklists.
// ============================================================================

import {
  normalizeVietnameseName,
  type ExistingClubPlayer,
} from '../zalo/parser.js';

export type GhostGender = 'male' | 'female' | null;

export interface ParsedGhostPlayerDraft {
  tempId: string;
  rawLine: string;
  displayName: string;
  normalizedName: string;
  gender: GhostGender;
  skillTier: string | null;
  duplicateInInput: boolean;
  existingMatches: ExistingClubPlayer[];
  selected: boolean;
  confirmDuplicate: boolean;
}

export interface ZaloGhostParseOptions {
  /** Tách 1 dòng ghi cặp ("A - B", "A & B", "A / B") thành 2 người riêng (mặc định true) */
  splitPairs?: boolean;
}

export interface ZaloGhostParseResult {
  items: ParsedGhostPlayerDraft[];
  ignoredLines: string[];
  duplicateInInputCount: number;
  existingMatchCount: number;
  missingGenderCount: number;
}

const HEADER_LINE_REGEX =
  /^(?:danh\s*s[aá]ch|ds\b|[đd]i[eể]m\s*danh|[đd][aă]ng\s*k[yý]|l[iị]ch\b|gi[aả]i\b|ng[aà]y\b|s[aâ]n\b|th[oờ]i\s*gian|l[uư]u\s*[yý]|[-=_~*•]{3,})/i;

const KEYCAP_EMOJI_PREFIX = /^(?:[0-9]\uFE0F?\u20E3|🔟|\u2705|\u2611\uFE0F?|🏓|🎾|🏆|👉|⚡|🔥|✨|🌟)+\s*/gu;

function stripLeadingListMarkers(line: string): string {
  let s = line.trim();
  // Remove leading keycap/status emojis repeatedly
  s = s.replace(KEYCAP_EMOJI_PREFIX, '').trim();
  // Remove leading "+1" or numbering like "1.", "01)", "1 -", "1:", "-", "•", "*"
  s = s.replace(/^\+1\b\s*/i, '').trim();
  s = s.replace(/^[0-9]{1,3}\s*[.):\-–—]\s*/, '').trim();
  s = s.replace(/^[•\-–—*]+\s*/, '').trim();
  s = s.replace(KEYCAP_EMOJI_PREFIX, '').trim();
  return s;
}

function stripTrailingNotes(segment: string): string {
  let s = segment;
  // Remove phone numbers
  s = s.replace(/(?:\+84|0)(?:\s*\.?\s*\d){8,10}/g, ' ');
  // Remove common payment/status notes in parens or trailing
  s = s.replace(
    /\(\s*(?:đã\s*ck|da\s*ck|ck\s*rồi|ck\s*roi|ck|ok|xác\s*nhận|xac\s*nhan|đã\s*đóng|da\s*dong|paid|\+1)\s*\)/gi,
    ' ',
  );
  s = s.replace(
    /(?:^|\s)(?:đã\s*ck|da\s*ck|ck\s*rồi|ck\s*roi|\+1|ok)(?=\s|$)/gi,
    ' ',
  );
  // Remove trailing emojis
  s = s.replace(/[✅☑️🏓🎾🏆👍👌❤️🔥✨]+$/gu, ' ');
  return s.replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim();
}

function extractSkillTier(text: string): { skillTier: string | null; rest: string } {
  const patterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /(?:\(\s*|\[\s*|\b)(?:sơ\s*cấp|so\s*cap|newbie)(?:\s*\)|\s*\]|\b)/i, label: 'Sơ cấp' },
    { regex: /(?:\(\s*|\[\s*|\b)(?:trung\s*cấp|trung\s*cap|intermediate)(?:\s*\)|\s*\]|\b)/i, label: 'Trung cấp' },
    { regex: /(?:\(\s*|\[\s*|\b)(?:nâng\s*cao|nang\s*cao|advanced|pro)(?:\s*\)|\s*\]|\b)/i, label: 'Nâng cao' },
  ];
  for (const p of patterns) {
    if (p.regex.test(text)) {
      return {
        skillTier: p.label,
        rest: text.replace(p.regex, ' ').replace(/\s+/g, ' ').trim(),
      };
    }
  }
  return { skillTier: null, rest: text };
}

function extractGenderTagAndPrefix(text: string): { gender: GhostGender; rest: string } {
  let gender: GhostGender = null;
  let rest = text;

  // 1. Explicit bracket/dash gender tags (always stripped from displayName)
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

  rest = rest.replace(/\(\s*\)|\[\s*\]/g, '').replace(/\s+/g, ' ').trim();

  // 2. Honorific prefix inference (keeps display name natural; strips "A." / "C." shorthand only if needed)
  if (!gender) {
    if (/^(?:anh\s+|a\.\s*|mr\.?\s+)/i.test(rest)) {
      gender = 'male';
    } else if (/^(?:chị\s+|chi\s+|c\.\s*|ms\.?\s+|mrs\.?\s+|cô\s+)/i.test(rest)) {
      gender = 'female';
    }
  }

  return { gender, rest: rest.trim() };
}

function splitLineIntoPersonSegments(cleanedLine: string, splitPairs: boolean): string[] {
  if (!splitPairs) return [cleanedLine];

  // Temporarily protect trailing gender tags like "- Nam" / "- Nữ" / "/ Nam" / "/ Nữ"
  const protectedLine = cleanedLine.replace(
    /\s*[-–—/]\s*(nam|nữ|nu|male|female)(?=\s|$|[\[\(\),.;])/gi,
    ' ($1)',
  );

  // Split on pair separators: " - ", " – ", " — ", " & ", " / ", " + ", or tight "A–B"
  const parts = protectedLine
    .split(/\s*(?:\s[-–—/&+]\s|[–—&/+])\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  return parts.length > 1 ? parts : [protectedLine];
}

function findClubMatches(
  normalizedName: string,
  existingClubPlayers: ExistingClubPlayer[],
): ExistingClubPlayer[] {
  if (!normalizedName || normalizedName.length < 2) return [];
  const matches: ExistingClubPlayer[] = [];
  const inputTokens = normalizedName.split(' ');

  for (const existing of existingClubPlayers) {
    const normExisting = normalizeVietnameseName(existing.name);
    if (!normExisting) continue;

    if (normExisting === normalizedName) {
      matches.push(existing);
      continue;
    }

    const existingTokens = normExisting.split(' ');
    const contained =
      (normalizedName.length >= 3 && normExisting.includes(normalizedName)) ||
      (normExisting.length >= 3 && normalizedName.includes(normExisting));
    const exactTokenHit =
      contained &&
      (existingTokens.some((t) => t.length >= 2 && inputTokens.includes(t)) ||
        inputTokens.some((t) => t.length >= 2 && existingTokens.includes(t)));

    if (exactTokenHit) {
      matches.push(existing);
    }
  }

  return matches;
}

export function parseZaloGhostPlayers(
  rawText: string,
  existingClubPlayers: ExistingClubPlayer[] = [],
  options: ZaloGhostParseOptions = {},
): ZaloGhostParseResult {
  const splitPairs = options.splitPairs ?? true;
  const lines = rawText.split(/\r?\n/);
  const items: ParsedGhostPlayerDraft[] = [];
  const ignoredLines: string[] = [];
  const seenNormalized = new Set<string>();

  let seq = 0;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (HEADER_LINE_REGEX.test(trimmed) || trimmed.endsWith(':')) {
      ignoredLines.push(trimmed);
      continue;
    }

    const withoutMarkers = stripLeadingListMarkers(trimmed);
    if (!withoutMarkers || HEADER_LINE_REGEX.test(withoutMarkers)) {
      ignoredLines.push(trimmed);
      continue;
    }

    const segments = splitLineIntoPersonSegments(withoutMarkers, splitPairs);

    for (const seg of segments) {
      const afterNotes = stripTrailingNotes(seg);
      const { skillTier, rest: afterSkill } = extractSkillTier(afterNotes);
      const { gender, rest: displayName } = extractGenderTagAndPrefix(afterSkill);

      const finalName = displayName
        .replace(/^[-–—/+.,:;]+|[-–—/+.,:;]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!finalName || finalName.length < 2) {
        continue;
      }

      const normalizedName = normalizeVietnameseName(finalName);
      if (!normalizedName) continue;

      const duplicateInInput = seenNormalized.has(normalizedName);
      seenNormalized.add(normalizedName);

      const existingMatches = findClubMatches(normalizedName, existingClubPlayers);
      const hasAnyConflict = duplicateInInput || existingMatches.length > 0;

      seq += 1;
      items.push({
        tempId: `ghost-${seq}`,
        rawLine: trimmed,
        displayName: finalName,
        normalizedName,
        gender,
        skillTier,
        duplicateInInput,
        existingMatches,
        selected: !hasAnyConflict,
        confirmDuplicate: false,
      });
    }
  }

  return {
    items,
    ignoredLines,
    duplicateInInputCount: items.filter((i) => i.duplicateInInput).length,
    existingMatchCount: items.filter((i) => i.existingMatches.length > 0).length,
    missingGenderCount: items.filter((i) => i.selected && i.gender === null).length,
  };
}
