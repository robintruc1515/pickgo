// ============================================================================
// PickGo Club vs Club Battle (`club_vs_club_battle`) AI Schedule Importer Engine
// ============================================================================
// Pure TypeScript module for:
//   1. Matching raw Vietnamese player names/nicknames against Roster A & Roster B
//   2. Auto-normalizing swapped sides (B vs A -> A vs B)
//   3. Mapping categories, courts & +07:00 schedule timestamps
//   4. Validating SCH-01 (player conflict), SCH-02 (court conflict),
//      mixed-club/same-club pair errors & soft back-to-back rest warnings.
// ============================================================================

import type { ClubBattlePart1Category } from '../formats/club-vs-club.js';

export interface ClubBattleImportRosterPlayer {
  id: string;
  name: string;
  gender?: string | null;
  aliases?: string[];
}

export interface ClubBattleImportCourtInput {
  id: string;
  name: string;
  display_order?: number;
}

export type ClubBattleMatchConfidence = 'exact' | 'fuzzy' | 'ambiguous' | 'unmatched';

export interface PlayerMatchCandidate {
  playerId: string;
  name: string;
  side: 'A' | 'B';
  score: number;
}

export interface PlayerMatchResult {
  rawName: string;
  matchedPlayerId: string | null;
  matchedName: string | null;
  side: 'A' | 'B' | null;
  confidence: ClubBattleMatchConfidence;
  candidates: PlayerMatchCandidate[];
}

export type ClubBattleImportIssueSeverity = 'error' | 'warning';

export type ClubBattleImportIssueCode =
  | 'UNMATCHED_PLAYER'
  | 'AMBIGUOUS_PLAYER'
  | 'MIXED_CLUB_PAIR'
  | 'SAME_CLUB_MATCH'
  | 'COURT_CONFLICT'
  | 'PLAYER_CONFLICT'
  | 'FUZZY_PLAYER_MATCH'
  | 'NEW_COURT_NEEDED'
  | 'MISSING_TIME'
  | 'BACK_TO_BACK_WARN';

export interface ClubBattleImportIssue {
  code: ClubBattleImportIssueCode;
  severity: ClubBattleImportIssueSeverity;
  message: string;
  detail?: string;
}

export interface RawImportedClubBattleMatch {
  matchOrder?: number;
  category?: string | null;
  teamAPlayers?: string[];
  teamBPlayers?: string[];
  courtName?: string | null;
  time?: string | null;
  scheduledAt?: string | null;
  label?: string | null;
}

export interface NormalizedPlayerSlot {
  rawName: string;
  playerId: string | null;
  playerName: string;
  side: 'A' | 'B' | null;
  confidence: ClubBattleMatchConfidence;
  candidates: PlayerMatchCandidate[];
}

export interface NormalizedImportedClubBattleMatch {
  clientId: string;
  matchOrder: number;
  category: ClubBattlePart1Category;
  categoryLabel: string;
  time: string;
  scheduledAt: string | null;
  courtId: string | null;
  courtName: string;
  isNewCourtNeeded: boolean;
  label: string;
  wasSideSwapped: boolean;
  teamAPlayers: NormalizedPlayerSlot[];
  teamBPlayers: NormalizedPlayerSlot[];
  issues: ClubBattleImportIssue[];
  hasError: boolean;
  hasWarning: boolean;
}

export interface NormalizeImportedClubBattleInput {
  rawMatches: RawImportedClubBattleMatch[];
  rosterA: ClubBattleImportRosterPlayer[];
  rosterB: ClubBattleImportRosterPlayer[];
  courts: ClubBattleImportCourtInput[];
  tournamentDate: string;
  defaultDurationMinutes?: number;
}

export interface ClubBattleImportSummary {
  total: number;
  readyCount: number;
  warningCount: number;
  errorCount: number;
  swappedCount: number;
  courtConflictCount: number;
  playerConflictCount: number;
  backToBackCount: number;
}

export interface NormalizeImportedClubBattleResult {
  matches: NormalizedImportedClubBattleMatch[];
  missingCourtNames: string[];
  summary: ClubBattleImportSummary;
}

const CATEGORY_LABEL_MAP: Record<ClubBattlePart1Category, string> = {
  MD: 'Đôi nam',
  WD: 'Đôi nữ',
  XD: 'Đôi nam nữ',
  MS: 'Đơn nam',
  WS: 'Đơn nữ',
};

const HONORIFIC_REGEX = /^(?:a\.?|anh|chi|em|chu|co|mr\.?|mrs\.?|ms\.?)\s+(.+)$/i;

export function stripVietnameseDiacriticsLower(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[()[\]{}.,:;!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function preserveDiacriticsCleanLower(raw: string): string {
  return String(raw ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.,:;!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingHonorificNormalized(norm: string): string {
  const m = HONORIFIC_REGEX.exec(norm);
  if (m && m[1] && m[1].trim().length >= 2) {
    return m[1].trim();
  }
  return norm;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n]!;
}

function similarityRatio(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

function scoreCandidate(rawName: string, player: ClubBattleImportRosterPlayer): number {
  const exactRaw = String(rawName ?? '').normalize('NFC').trim().toLowerCase();
  const exactPlayer = String(player.name ?? '').normalize('NFC').trim().toLowerCase();
  if (!exactRaw || !exactPlayer) return 0;

  // 1. Exact diacritic match (crucial for distinguishing "Tào" vs "Tao")
  if (exactRaw === exactPlayer) return 1.0;

  const cleanExactRaw = preserveDiacriticsCleanLower(rawName);
  const cleanExactPlayer = preserveDiacriticsCleanLower(player.name);
  if (cleanExactRaw && cleanExactRaw === cleanExactPlayer) return 0.99;

  // Also check explicit aliases if provided
  for (const alias of player.aliases ?? []) {
    if (String(alias).normalize('NFC').trim().toLowerCase() === exactRaw) return 0.99;
    if (stripVietnameseDiacriticsLower(alias) === stripVietnameseDiacriticsLower(rawName)) {
      return 0.96;
    }
  }

  // 2. Exact diacritics match on stripped honorific (e.g., "A Hiển" vs "Hiển")
  const normRaw = stripVietnameseDiacriticsLower(rawName);
  const normPlayer = stripVietnameseDiacriticsLower(player.name);
  if (!normRaw || !normPlayer) return 0;

  const coreRaw = stripLeadingHonorificNormalized(normRaw);
  const corePlayer = stripLeadingHonorificNormalized(normPlayer);

  if (normRaw === normPlayer) return 0.96;
  if (coreRaw && corePlayer && coreRaw === corePlayer) {
    // Check whether diacritics also match closely on core words
    const exactCoreRaw = cleanExactRaw.replace(/^(?:a|anh|chị|em|chú|cô)\s+/i, '').trim();
    const exactCorePlayer = cleanExactPlayer.replace(/^(?:a|anh|chị|em|chú|cô)\s+/i, '').trim();
    return exactCoreRaw === exactCorePlayer ? 0.98 : 0.93;
  }

  // 3. Token & nickname containment (e.g., "Hằng Power" <-> "Hằng", "A Hiển" <-> "Hiền")
  const rawTokens = coreRaw.split(' ').filter(Boolean);
  const candTokens = corePlayer.split(' ').filter(Boolean);
  if (rawTokens.length > 0 && candTokens.length > 0) {
    const rawSet = new Set(rawTokens);
    const candSet = new Set(candTokens);

    if (candTokens.every((t) => rawSet.has(t))) {
      // e.g. cand "Hằng" inside raw "Hằng Power" -> boost if diacritics of first/last match
      const exactRawTokens = cleanExactRaw.split(' ').filter(Boolean);
      const exactCandTokens = cleanExactPlayer.split(' ').filter(Boolean);
      const exactOverlap = exactCandTokens.every((t) => exactRawTokens.includes(t));
      return exactOverlap ? 0.92 : 0.89;
    }
    if (rawTokens.every((t) => candSet.has(t))) {
      return 0.9;
    }

    const lastRaw = rawTokens[rawTokens.length - 1]!;
    const lastCand = candTokens[candTokens.length - 1]!;
    if (lastRaw.length >= 2 && lastRaw === lastCand) {
      return 0.87;
    }

    // Given name (first token of raw nickname like "Hằng Power") == last/only token of cand ("Hằng")
    const firstRaw = rawTokens[0]!;
    if (firstRaw.length >= 2 && firstRaw === lastCand) {
      return 0.86;
    }

    // Token overlap
    const shared = rawTokens.filter((t) => candSet.has(t));
    if (shared.length > 0) {
      const unionSize = new Set([...rawTokens, ...candTokens]).size;
      const jaccard = shared.length / unionSize;
      if (jaccard >= 0.5) return 0.78 + jaccard * 0.1;
    }
  }

  // 4. Fuzzy Levenshtein similarity (for typos/missing accents on short names)
  const sim = similarityRatio(coreRaw, corePlayer);
  if (sim >= 0.72) {
    return Number((0.72 + (sim - 0.72) * 0.6).toFixed(4));
  }

  return 0;
}

export function matchPlayerNameToRoster(
  rawName: string,
  rosterA: readonly ClubBattleImportRosterPlayer[],
  rosterB: readonly ClubBattleImportRosterPlayer[],
  preferredSide?: 'A' | 'B' | null,
): PlayerMatchResult {
  const cleanedRaw = String(rawName ?? '').trim();
  if (!cleanedRaw) {
    return {
      rawName: cleanedRaw,
      matchedPlayerId: null,
      matchedName: null,
      side: null,
      confidence: 'unmatched',
      candidates: [],
    };
  }

  const scored: PlayerMatchCandidate[] = [];
  for (const p of rosterA) {
    const score = scoreCandidate(cleanedRaw, p);
    if (score > 0.65) {
      scored.push({ playerId: p.id, name: p.name, side: 'A', score });
    }
  }
  for (const p of rosterB) {
    const score = scoreCandidate(cleanedRaw, p);
    if (score > 0.65) {
      scored.push({ playerId: p.id, name: p.name, side: 'B', score });
    }
  }

  if (scored.length === 0) {
    return {
      rawName: cleanedRaw,
      matchedPlayerId: null,
      matchedName: null,
      side: null,
      confidence: 'unmatched',
      candidates: [],
    };
  }

  scored.sort((x, y) => {
    if (Math.abs(y.score - x.score) > 0.005) return y.score - x.score;
    if (preferredSide) {
      if (x.side === preferredSide && y.side !== preferredSide) return -1;
      if (y.side === preferredSide && x.side !== preferredSide) return 1;
    }
    return x.name.localeCompare(y.name, 'vi');
  });

  const top = scored[0]!;
  const second = scored[1];
  const isNearTie =
    second !== undefined &&
    Math.abs(top.score - second.score) <= 0.015 &&
    top.playerId !== second.playerId;

  // If tied across/within side AND preferredSide did NOT strictly resolve a side difference
  if (isNearTie) {
    const preferredTop = preferredSide
      ? scored.filter((c) => c.side === preferredSide && Math.abs(c.score - top.score) <= 0.02)
      : [];

    if (preferredSide && preferredTop.length === 1) {
      const winner = preferredTop[0]!;
      return {
        rawName: cleanedRaw,
        matchedPlayerId: winner.playerId,
        matchedName: winner.name,
        side: winner.side,
        confidence: winner.score >= 0.98 ? 'exact' : 'fuzzy',
        candidates: scored.slice(0, 6),
      };
    }

    return {
      rawName: cleanedRaw,
      matchedPlayerId: null,
      matchedName: null,
      side: null,
      confidence: 'ambiguous',
      candidates: scored.slice(0, 6),
    };
  }

  return {
    rawName: cleanedRaw,
    matchedPlayerId: top.playerId,
    matchedName: top.name,
    side: top.side,
    confidence: top.score >= 0.97 ? 'exact' : 'fuzzy',
    candidates: scored.slice(0, 6),
  };
}

export function normalizeCategoryCode(
  rawCat: string | null | undefined,
  sideA: NormalizedPlayerSlot[],
  sideB: NormalizedPlayerSlot[],
  rosterById: Map<string, ClubBattleImportRosterPlayer>,
): ClubBattlePart1Category {
  const val = stripVietnameseDiacriticsLower(rawCat ?? '');
  if (
    val === 'md' ||
    val.includes('doi nam') && !val.includes('nu') && !val.includes('don')
  ) {
    return 'MD';
  }
  if (val === 'wd' || (val.includes('doi nu') && !val.includes('nam'))) {
    return 'WD';
  }
  if (
    val === 'xd' ||
    val.includes('nam nu') ||
    val.includes('hon hop') ||
    val.includes('mixed')
  ) {
    return 'XD';
  }
  if (val === 'ms' || val.includes('don nam')) {
    return 'MS';
  }
  if (val === 'ws' || val.includes('don nu')) {
    return 'WS';
  }

  // Fallback: infer from resolved genders
  const allSlots = [...sideA, ...sideB];
  const genders = allSlots
    .map((s) => (s.playerId ? rosterById.get(s.playerId)?.gender : null))
    .filter((g): g is string => g === 'male' || g === 'female');
  const maxPerSide = Math.max(sideA.length, sideB.length);
  if (maxPerSide === 1) {
    if (genders.length > 0 && genders.every((g) => g === 'female')) return 'WS';
    if (genders.length > 0 && genders.every((g) => g === 'male')) return 'MS';
  }
  if (genders.length > 0) {
    const hasMale = genders.includes('male');
    const hasFemale = genders.includes('female');
    if (hasMale && hasFemale) return 'XD';
    if (hasFemale && !hasMale) return 'WD';
    if (hasMale && !hasFemale) return 'MD';
  }
  return 'MD';
}

export function normalizeTimeHHMM(rawTime: string | null | undefined, rawScheduledAt?: string | null): string {
  const candidate = String(rawTime ?? '').trim();
  const hhmmMatch = /(\d{1,2})\s*[:hH.]\s*(\d{2})/.exec(candidate);
  if (hhmmMatch) {
    const h = Number(hhmmMatch[1]);
    const m = Number(hhmmMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  if (rawScheduledAt) {
    const isoMatch = /T(\d{2}):(\d{2})/.exec(rawScheduledAt);
    if (isoMatch) {
      return `${isoMatch[1]}:${isoMatch[2]}`;
    }
  }
  return '';
}

export function buildScheduledAtVN(tournamentDate: string, timeHHMM: string): string | null {
  if (!timeHHMM || !/^\d{2}:\d{2}$/.test(timeHHMM)) return null;
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(tournamentDate.trim())
    ? tournamentDate.trim()
    : new Date().toISOString().slice(0, 10);
  return `${cleanDate}T${timeHHMM}:00+07:00`;
}

function extractTrailingNumber(str: string): number | null {
  const m = /(\d+)\s*$/.exec(str.trim());
  return m ? Number(m[1]) : null;
}

export function resolveImportedCourt(
  rawCourtName: string | null | undefined,
  courts: readonly ClubBattleImportCourtInput[],
): { courtId: string | null; courtName: string; isNewCourtNeeded: boolean } {
  const cleaned = String(rawCourtName ?? '').trim();
  if (!cleaned) {
    const first = courts[0];
    return first
      ? { courtId: first.id, courtName: first.name, isNewCourtNeeded: false }
      : { courtId: null, courtName: 'Sân 1', isNewCourtNeeded: true };
  }

  const normCleaned = stripVietnameseDiacriticsLower(cleaned);
  for (const c of courts) {
    if (stripVietnameseDiacriticsLower(c.name) === normCleaned) {
      return { courtId: c.id, courtName: c.name, isNewCourtNeeded: false };
    }
  }

  const num = extractTrailingNumber(normCleaned);
  if (num !== null) {
    const byNum = courts.find((c) => extractTrailingNumber(stripVietnameseDiacriticsLower(c.name)) === num);
    if (byNum) {
      return { courtId: byNum.id, courtName: byNum.name, isNewCourtNeeded: false };
    }
    return { courtId: null, courtName: `Sân ${num}`, isNewCourtNeeded: true };
  }

  return { courtId: null, courtName: cleaned, isNewCourtNeeded: true };
}

function resolvePairWithTwoPasses(
  rawNames: readonly string[],
  rosterA: readonly ClubBattleImportRosterPlayer[],
  rosterB: readonly ClubBattleImportRosterPlayer[],
): NormalizedPlayerSlot[] {
  const nonEmpty = rawNames.map((n) => String(n ?? '').trim()).filter(Boolean);
  if (nonEmpty.length === 0) return [];

  // Pass 1: independent resolution
  const pass1 = nonEmpty.map((raw) => matchPlayerNameToRoster(raw, rosterA, rosterB, null));

  // Determine clear partner club if any player resolved unambiguously
  const definiteSides = Array.from(
    new Set(pass1.filter((r) => r.side !== null && r.confidence !== 'ambiguous').map((r) => r.side!)),
  );
  const partnerHint: 'A' | 'B' | null = definiteSides.length === 1 ? definiteSides[0]! : null;

  // Pass 2: re-run fuzzy/ambiguous names with partnerSide hint
  return nonEmpty.map((raw, idx) => {
    const p1 = pass1[idx]!;
    const res =
      (p1.confidence === 'ambiguous' || p1.confidence === 'fuzzy' || p1.confidence === 'unmatched') &&
      partnerHint
        ? matchPlayerNameToRoster(raw, rosterA, rosterB, partnerHint)
        : p1;

    return {
      rawName: raw,
      playerId: res.matchedPlayerId,
      playerName: res.matchedName ?? raw,
      side: res.side,
      confidence: res.confidence,
      candidates: res.candidates,
    };
  });
}

function toMinutes(timeHHMM: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(timeHHMM);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function recalculateClubBattleImportConflicts(
  inputMatches: readonly NormalizedImportedClubBattleMatch[],
  courts: readonly ClubBattleImportCourtInput[],
  tournamentDate: string,
  defaultDurationMinutes = 15,
): NormalizeImportedClubBattleResult {
  const matches: NormalizedImportedClubBattleMatch[] = inputMatches.map((m, idx) => {
    const time = normalizeTimeHHMM(m.time, m.scheduledAt);
    const scheduledAt = buildScheduledAtVN(tournamentDate, time);
    const courtMeta = m.courtId
      ? courts.find((c) => c.id === m.courtId)
        ? {
            courtId: m.courtId,
            courtName: courts.find((c) => c.id === m.courtId)!.name,
            isNewCourtNeeded: false,
          }
        : resolveImportedCourt(m.courtName, courts)
      : resolveImportedCourt(m.courtName, courts);

    const issues: ClubBattleImportIssue[] = [];

    // Check unmatched / ambiguous / fuzzy players on both sides
    for (const slot of [...m.teamAPlayers, ...m.teamBPlayers]) {
      if (slot.confidence === 'unmatched' || !slot.playerId) {
        issues.push({
          code: 'UNMATCHED_PLAYER',
          severity: 'error',
          message: `Chưa khớp được VĐV "${slot.rawName || '?'}"`,
        });
      } else if (slot.confidence === 'ambiguous') {
        issues.push({
          code: 'AMBIGUOUS_PLAYER',
          severity: 'error',
          message: `Tên "${slot.rawName}" trùng ở cả 2 CLB`,
        });
      } else if (slot.confidence === 'fuzzy') {
        issues.push({
          code: 'FUZZY_PLAYER_MATCH',
          severity: 'warning',
          message: `Đã ghép "${slot.rawName}" → "${slot.playerName}"`,
        });
      }
    }

    // Check mixed-club within same pair or same-club match
    const aSides = Array.from(new Set(m.teamAPlayers.map((s) => s.side).filter((s): s is 'A' | 'B' => Boolean(s))));
    const bSides = Array.from(new Set(m.teamBPlayers.map((s) => s.side).filter((s): s is 'A' | 'B' => Boolean(s))));

    if (aSides.length > 1 || bSides.length > 1) {
      issues.push({
        code: 'MIXED_CLUB_PAIR',
        severity: 'error',
        message: 'Cùng 1 cặp đang ghép VĐV từ 2 CLB khác nhau.',
      });
    } else if (
      (aSides[0] === 'B' && bSides[0] === 'B') ||
      (aSides[0] === 'A' && bSides[0] === 'A')
    ) {
      issues.push({
        code: 'SAME_CLUB_MATCH',
        severity: 'error',
        message: 'Cả 2 bên trong trận đều thuộc cùng 1 CLB.',
      });
    } else if (aSides[0] === 'B' || bSides[0] === 'A') {
      issues.push({
        code: 'MIXED_CLUB_PAIR',
        severity: 'error',
        message: 'VĐV bên CLB A đang bị chọn nhầm sang CLB B hoặc ngược lại.',
      });
    }

    // Check duplicate player within the same match
    const allIdsInMatch = [...m.teamAPlayers, ...m.teamBPlayers]
      .map((s) => s.playerId)
      .filter((id): id is string => Boolean(id));
    if (new Set(allIdsInMatch).size < allIdsInMatch.length) {
      issues.push({
        code: 'PLAYER_CONFLICT',
        severity: 'error',
        message: 'Cùng 1 VĐV xuất hiện 2 lần trong cùng 1 trận.',
      });
    }

    if (courtMeta.isNewCourtNeeded) {
      issues.push({
        code: 'NEW_COURT_NEEDED',
        severity: 'warning',
        message: `Cần tạo thêm "${courtMeta.courtName}" khi đồng bộ.`,
      });
    }

    if (!time) {
      issues.push({
        code: 'MISSING_TIME',
        severity: 'warning',
        message: 'Chưa có giờ thi đấu cụ thể.',
      });
    }

    const catLabel = CATEGORY_LABEL_MAP[m.category] ?? 'Đôi nam';
    const order = m.matchOrder > 0 ? m.matchOrder : idx + 1;
    const cleanLabel = m.label?.trim()
      ? m.label
      : time
        ? `${time} • ${catLabel}`
        : catLabel;

    return {
      ...m,
      matchOrder: order,
      categoryLabel: catLabel,
      time,
      scheduledAt,
      courtId: courtMeta.courtId,
      courtName: courtMeta.courtName,
      isNewCourtNeeded: courtMeta.isNewCourtNeeded,
      label: cleanLabel,
      issues,
      hasError: false,
      hasWarning: false,
    };
  });

  // Cross-match checks: SCH-02 (court conflict), SCH-01 (player conflict), BACK_TO_BACK_WARN
  let courtConflictCount = 0;
  let playerConflictCount = 0;
  let backToBackCount = 0;

  const timed = matches
    .map((m, idx) => ({ m, idx, startMin: toMinutes(m.time) }))
    .filter((item): item is { m: NormalizedImportedClubBattleMatch; idx: number; startMin: number } =>
      item.startMin !== null,
    );

  // Pairwise overlapping window check for SCH-01 & SCH-02
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i]!;
      const b = timed[j]!;
      const endA = a.startMin + defaultDurationMinutes;
      const endB = b.startMin + defaultDurationMinutes;
      const overlaps = a.startMin < endB && b.startMin < endA;
      if (!overlaps) continue;

      const courtKeyA = a.m.courtId ?? stripVietnameseDiacriticsLower(a.m.courtName);
      const courtKeyB = b.m.courtId ?? stripVietnameseDiacriticsLower(b.m.courtName);
      if (courtKeyA && courtKeyA === courtKeyB) {
        courtConflictCount++;
        a.m.issues.push({
          code: 'COURT_CONFLICT',
          severity: 'error',
          message: `Trùng ${a.m.courtName} lúc ${a.m.time} với trận #${b.m.matchOrder} (SCH-02)`,
        });
        b.m.issues.push({
          code: 'COURT_CONFLICT',
          severity: 'error',
          message: `Trùng ${b.m.courtName} lúc ${b.m.time} với trận #${a.m.matchOrder} (SCH-02)`,
        });
      }

      const idsA = [...a.m.teamAPlayers, ...a.m.teamBPlayers].filter((p) => p.playerId);
      const idsB = [...b.m.teamAPlayers, ...b.m.teamBPlayers].filter((p) => p.playerId);
      const mapB = new Map(idsB.map((p) => [p.playerId!, p.playerName]));
      for (const pA of idsA) {
        if (mapB.has(pA.playerId!)) {
          playerConflictCount++;
          a.m.issues.push({
            code: 'PLAYER_CONFLICT',
            severity: 'error',
            message: `${pA.playerName} bị trùng giờ lúc ${a.m.time} với trận #${b.m.matchOrder} (SCH-01)`,
          });
          b.m.issues.push({
            code: 'PLAYER_CONFLICT',
            severity: 'error',
            message: `${pA.playerName} bị trùng giờ lúc ${b.m.time} với trận #${a.m.matchOrder} (SCH-01)`,
          });
        }
      }
    }
  }

  // Soft back-to-back rest check across consecutive slots
  const slotGroups = new Map<number, NormalizedImportedClubBattleMatch[]>();
  for (const item of timed) {
    const arr = slotGroups.get(item.startMin) ?? [];
    arr.push(item.m);
    slotGroups.set(item.startMin, arr);
  }
  const sortedStarts = Array.from(slotGroups.keys()).sort((x, y) => x - y);
  for (let sIdx = 0; sIdx < sortedStarts.length - 1; sIdx++) {
    const t1 = sortedStarts[sIdx]!;
    const t2 = sortedStarts[sIdx + 1]!;
    // Immediately consecutive turn (within duration + 5m grace)
    if (t2 - t1 <= defaultDurationMinutes + 5) {
      const group1 = slotGroups.get(t1) ?? [];
      const group2 = slotGroups.get(t2) ?? [];
      const players1 = new Set<string>();
      for (const m1 of group1) {
        for (const p of [...m1.teamAPlayers, ...m1.teamBPlayers]) {
          if (p.playerId) players1.add(p.playerId);
        }
      }
      for (const m2 of group2) {
        const b2bNames: string[] = [];
        for (const p of [...m2.teamAPlayers, ...m2.teamBPlayers]) {
          if (p.playerId && players1.has(p.playerId)) {
            b2bNames.push(p.playerName);
          }
        }
        if (b2bNames.length > 0) {
          backToBackCount++;
          m2.issues.push({
            code: 'BACK_TO_BACK_WARN',
            severity: 'warning',
            message: `${Array.from(new Set(b2bNames)).join(', ')} đánh 2 lượt liền nhau`,
          });
        }
      }
    }
  }

  let readyCount = 0;
  let warningCount = 0;
  let errorCount = 0;
  let swappedCount = 0;
  const missingCourtSet = new Set<string>();

  for (const m of matches) {
    m.hasError = m.issues.some((i) => i.severity === 'error');
    m.hasWarning = !m.hasError && m.issues.some((i) => i.severity === 'warning');
    if (m.hasError) errorCount++;
    else if (m.hasWarning) warningCount++;
    else readyCount++;
    if (m.wasSideSwapped) swappedCount++;
    if (m.isNewCourtNeeded && m.courtName) missingCourtSet.add(m.courtName);
  }

  return {
    matches,
    missingCourtNames: Array.from(missingCourtSet),
    summary: {
      total: matches.length,
      readyCount,
      warningCount,
      errorCount,
      swappedCount,
      courtConflictCount,
      playerConflictCount,
      backToBackCount,
    },
  };
}

export function normalizeImportedClubBattleSchedule(
  input: NormalizeImportedClubBattleInput,
): NormalizeImportedClubBattleResult {
  const {
    rawMatches,
    rosterA,
    rosterB,
    courts,
    tournamentDate,
    defaultDurationMinutes = 15,
  } = input;

  const rosterById = new Map<string, ClubBattleImportRosterPlayer>();
  for (const p of [...rosterA, ...rosterB]) {
    rosterById.set(p.id, p);
  }

  const prelim: NormalizedImportedClubBattleMatch[] = rawMatches.map((raw, idx) => {
    const leftResolved = resolvePairWithTwoPasses(raw.teamAPlayers ?? [], rosterA, rosterB);
    const rightResolved = resolvePairWithTwoPasses(raw.teamBPlayers ?? [], rosterA, rosterB);

    const leftSides = Array.from(
      new Set(leftResolved.map((s) => s.side).filter((s): s is 'A' | 'B' => Boolean(s))),
    );
    const rightSides = Array.from(
      new Set(rightResolved.map((s) => s.side).filter((s): s is 'A' | 'B' => Boolean(s))),
    );

    const leftClub = leftSides.length === 1 ? leftSides[0]! : null;
    const rightClub = rightSides.length === 1 ? rightSides[0]! : null;

    const shouldSwap =
      (leftClub === 'B' && rightClub === 'A') ||
      (leftClub === 'B' && rightClub === null && !leftSides.includes('A')) ||
      (leftClub === null && rightClub === 'A' && !rightSides.includes('B'));

    const teamAPlayers = shouldSwap ? rightResolved : leftResolved;
    const teamBPlayers = shouldSwap ? leftResolved : rightResolved;

    const category = normalizeCategoryCode(raw.category, teamAPlayers, teamBPlayers, rosterById);
    const time = normalizeTimeHHMM(raw.time, raw.scheduledAt);
    const scheduledAt = buildScheduledAtVN(tournamentDate, time);
    const courtMeta = resolveImportedCourt(raw.courtName, courts);

    return {
      clientId: `imp-${idx + 1}-${Date.now()}`,
      matchOrder: Number(raw.matchOrder) > 0 ? Number(raw.matchOrder) : idx + 1,
      category,
      categoryLabel: CATEGORY_LABEL_MAP[category],
      time,
      scheduledAt,
      courtId: courtMeta.courtId,
      courtName: courtMeta.courtName,
      isNewCourtNeeded: courtMeta.isNewCourtNeeded,
      label: raw.label?.trim() || (time ? `${time} • ${CATEGORY_LABEL_MAP[category]}` : CATEGORY_LABEL_MAP[category]),
      wasSideSwapped: shouldSwap,
      teamAPlayers,
      teamBPlayers,
      issues: [],
      hasError: false,
      hasWarning: false,
    };
  });

  // Sort chronologically if times are present, preserving relative order
  prelim.sort((a, b) => a.matchOrder - b.matchOrder);
  return recalculateClubBattleImportConflicts(
    prelim,
    courts,
    tournamentDate,
    defaultDurationMinutes,
  );
}

export function formatImportedClubBattleZaloText(params: {
  tournamentName: string;
  tournamentDate?: string | null;
  teamAName: string;
  teamBName: string;
  matches: ReadonlyArray<{
    matchOrder: number;
    time: string;
    courtName: string;
    categoryLabel: string;
    teamAPlayers: ReadonlyArray<{ playerName: string }>;
    teamBPlayers: ReadonlyArray<{ playerName: string }>;
  }>;
  includePart2TeamBattle?: boolean;
  part2TargetScore?: number;
  part2BonusPoints?: number;
}): string {
  const lines: string[] = [];
  lines.push(`⚔️ LỊCH THI ĐẤU: ${params.tournamentName}`);
  lines.push(
    `🏟️ ${params.teamAName} vs ${params.teamBName}${params.tournamentDate ? ` • Ngày ${params.tournamentDate}` : ''}`,
  );
  lines.push(`📋 Phần 1 (${params.matches.length} trận Đôi/Đơn):`);

  for (const m of params.matches) {
    const aNames = m.teamAPlayers.map((p) => p.playerName).join(' – ') || params.teamAName;
    const bNames = m.teamBPlayers.map((p) => p.playerName).join(' – ') || params.teamBName;
    const no = String(m.matchOrder).padStart(2, '0');
    lines.push(
      `#${no} | ${m.time || '--:--'} | ${m.courtName} | ${m.categoryLabel}: ${aNames} vs ${bNames}`,
    );
  }

  if (params.includePart2TeamBattle) {
    lines.push(
      `🔥 Phần 2: Team Battle Rally ${params.part2TargetScore ?? 75} điểm (+${params.part2BonusPoints ?? 5}đ chung cuộc)`,
    );
  }

  return lines.join('\n');
}
