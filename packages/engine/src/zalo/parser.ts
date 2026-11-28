// ============================================================================
// Zalo Registration Text Parser & Club Directory Deduplication
// ============================================================================

import type { Gender } from '../types.js';

export interface ExistingClubPlayer {
  id: string;
  name: string;
  gender?: Gender | null;
  phone?: string | null;
}

export interface ParsedZaloPlayer {
  rawName: string;
  cleanName: string;
  gender: Gender | null;
  phone: string | null;
  matchedPlayerId: string | null;
  matchedPlayerName: string | null;
  isDuplicateInClub: boolean;
}

export interface ParsedZaloEntry {
  lineNumber: number;
  rawLine: string;
  isPair: boolean;
  players: ParsedZaloPlayer[];
  pairLabel: string;
}

export interface ZaloParseResult {
  entries: ParsedZaloEntry[];
  pairs: ParsedZaloEntry[];
  singles: ParsedZaloEntry[];
  totalPlayers: number;
  matchedExistingCount: number;
  ignoredLines: string[];
}

/**
 * Normalize Vietnamese text for fuzzy deduplication (lowercase, strip diacritics, collapse spaces).
 */
export function normalizeVietnameseName(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPhone(text: string): { phone: string | null; rest: string } {
  const phoneMatch = text.match(/(?:\+84|0)(?:\s*\.?\s*\d){8,10}/);
  if (!phoneMatch) return { phone: null, rest: text };
  const phone = phoneMatch[0].replace(/[\s.]/g, '');
  const rest = text.replace(phoneMatch[0], ' ').trim();
  return { phone, rest };
}

function extractGender(text: string): { gender: Gender | null; rest: string } {
  let gender: Gender | null = null;
  let rest = text;

  const femaleRegex = /(?:\(\s*(?:nữ|nu|female|f)\s*\)|\b(?:nữ|female)\b|♀️?)/i;
  const maleRegex = /(?:\(\s*(?:nam|male|m)\s*\)|\b(?:nam|male)\b|♂️?)/i;

  if (femaleRegex.test(rest)) {
    gender = 'female';
    rest = rest.replace(femaleRegex, ' ').trim();
  } else if (maleRegex.test(rest)) {
    gender = 'male';
    rest = rest.replace(maleRegex, ' ').trim();
  }

  return { gender, rest };
}

function cleanPlayerSegment(segment: string): ParsedZaloPlayer {
  const rawName = segment.trim();
  const { phone, rest: afterPhone } = extractPhone(rawName);
  const { gender, rest: afterGender } = extractGender(afterPhone);

  const cleanName = afterGender
    .replace(/^[0-9]+[.)\-:]\s*/, '')
    .replace(/^[•\-*✅☑️🎾🏆👉⚡🔥]+\s*/u, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    rawName,
    cleanName,
    gender,
    phone,
    matchedPlayerId: null,
    matchedPlayerName: null,
    isDuplicateInClub: false,
  };
}

function matchAgainstClub(
  player: ParsedZaloPlayer,
  existingPlayers: ExistingClubPlayer[],
): ParsedZaloPlayer {
  if (existingPlayers.length === 0) return player;

  // 1. Match by phone first if present
  if (player.phone) {
    const byPhone = existingPlayers.find(
      (ep) => ep.phone && ep.phone.replace(/[\s.]/g, '') === player.phone,
    );
    if (byPhone) {
      return {
        ...player,
        gender: player.gender ?? byPhone.gender ?? null,
        matchedPlayerId: byPhone.id,
        matchedPlayerName: byPhone.name,
        isDuplicateInClub: true,
      };
    }
  }

  // 2. Match by normalized Vietnamese name
  const norm = normalizeVietnameseName(player.cleanName);
  if (!norm) return player;

  const byName = existingPlayers.find(
    (ep) => normalizeVietnameseName(ep.name) === norm,
  );
  if (byName) {
    return {
      ...player,
      gender: player.gender ?? byName.gender ?? null,
      phone: player.phone ?? byName.phone ?? null,
      matchedPlayerId: byName.id,
      matchedPlayerName: byName.name,
      isDuplicateInClub: true,
    };
  }

  return player;
}

/**
 * Parse Zalo attendance / registration message into structured singles & fixed pairs,
 * detecting gender, phone numbers, and deduplicating against club players directory.
 */
export function parseZaloRegistrationText(
  rawText: string,
  existingPlayers: ExistingClubPlayer[] = [],
): ZaloParseResult {
  const lines = rawText.split(/\r?\n/);
  const entries: ParsedZaloEntry[] = [];
  const ignoredLines: string[] = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    // Skip obvious header/footer lines (e.g. "Danh sách đăng ký:", "---", "Tổng:")
    if (
      /^(?:danh sách|ds|lịch|thời gian|địa điểm|sân|tổng|ghi chú|chốt|===|---)/i.test(trimmed) &&
      !/^[0-9]+[.)]/.test(trimmed)
    ) {
      ignoredLines.push(trimmed);
      return;
    }

    // Strip leading numbering like "1.", "12)", "1 -"
    const withoutNumber = trimmed
      .replace(/^[0-9]{1,3}\s*[.):\-]\s*/, '')
      .replace(/^[•\-*✅☑️🎾🏆👉⚡🔥]+\s*/u, '')
      .trim();

    if (!withoutNumber) {
      ignoredLines.push(trimmed);
      return;
    }

    // Detect fixed pair separators: "A + B", "A - B", "A & B", "A / B"
    // Avoid splitting hyphenated names without spaces like "Ka-Long" by requiring spaces around '-' or '+'/'&'/'/'
    const pairParts = withoutNumber
      .split(/\s*(?:\+|&|\s-\s|\/)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (pairParts.length >= 2) {
      const p1 = matchAgainstClub(cleanPlayerSegment(pairParts[0]!), existingPlayers);
      const p2 = matchAgainstClub(cleanPlayerSegment(pairParts[1]!), existingPlayers);

      if (p1.cleanName && p2.cleanName) {
        entries.push({
          lineNumber: idx + 1,
          rawLine: trimmed,
          isPair: true,
          players: [p1, p2],
          pairLabel: `${p1.cleanName} + ${p2.cleanName}`,
        });
        return;
      }
    }

    const single = matchAgainstClub(cleanPlayerSegment(withoutNumber), existingPlayers);
    if (single.cleanName) {
      entries.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        isPair: false,
        players: [single],
        pairLabel: single.cleanName,
      });
    } else {
      ignoredLines.push(trimmed);
    }
  });

  const pairs = entries.filter((e) => e.isPair);
  const singles = entries.filter((e) => !e.isPair);
  const allPlayers = entries.flatMap((e) => e.players);

  return {
    entries,
    pairs,
    singles,
    totalPlayers: allPlayers.length,
    matchedExistingCount: allPlayers.filter((p) => p.isDuplicateInClub).length,
    ignoredLines,
  };
}
