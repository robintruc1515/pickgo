import {
  formatCourtTierRangeVi,
  SKILL_TIER_META,
  type SkillTierNumber,
} from './court-scheduler.js';
import {
  parseRatingBandFromLabel,
  type SocialRatingSource,
  type SocialRatingSystem,
} from './rating-bands.js';

export interface ZaloPollOptionParsed {
  label: string;
  voteCountShown?: number | null;
  voters: string[];
}

export interface ParsedZaloPollResult {
  suggestedTitle: string | null;
  suggestedDate: string | null;
  suggestedStartTime: string | null;
  suggestedEndTime: string | null;
  options: ZaloPollOptionParsed[];
  isOverviewOnlyWithoutVoterNames: boolean;
}

export interface ZaloClubRosterEntry {
  userId?: string | null;
  playerId?: string | null;
  displayName: string;
  fullName?: string | null;
  gender?: string | null;
  skillTier?: SkillTierNumber | null;
  pvnaRating?: number | null;
  pvnaVerified?: boolean;
  duprRating?: number | null;
}

export interface ZaloExistingSessionEntry {
  id: string;
  user_id?: string | null;
  player_id?: string | null;
  display_name: string;
  zalo_display_name?: string | null;
  checkin_status?: string | null;
}

export interface ZaloMergedVoterCandidate {
  key: string;
  displayName: string;
  zaloDisplayName: string;
  votedOptionLabels: string[];
  isFlexibleTier: boolean;
  skillTier: SkillTierNumber;
  tierSource: 'pickgo_profile' | 'zalo_option';
  ratingValue: number | null;
  ratingBandLabel: string | null;
  ratingSource: SocialRatingSource;
  matchedPlayerId: string | null;
  matchedUserId: string | null;
  gender: string | null;
  isGuest: boolean;
  syncAction: 'insert_new' | 'already_in_session';
  existingEntryId: string | null;
}

export interface ZaloPollMergeResult {
  candidates: ZaloMergedVoterCandidate[];
  insertNewCount: number;
  flexibleCount: number;
  alreadyInSessionCount: number;
}

export function stripDiacriticsLower(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function stripEmojiAndJunk(raw: string): string {
  return raw
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/^[•·\-–—+*#]+\s*/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
    .replace(/\b(da binh chon|đã bình chọn|da ck|đã ck|chua ck|chưa ck|da tt|đã tt|da dong|đã đóng)\b/gi, ' ')
    .replace(/\(\s*(da ck|đã ck|chua ck|chưa ck|da tt|đã tt|da dong|đã đóng|da vao|đã vào|da binh chon|đã bình chọn)\s*\)/gi, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanZaloDisplayName(raw: string): string {
  const cleaned = stripEmojiAndJunk(raw)
    .replace(/^[,;:|]+|[,;:|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

export function normalizeZaloVoterName(raw: string): string {
  return stripDiacriticsLower(cleanZaloDisplayName(raw))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Infers PickGo 4 metal-paddle skill tier from Vietnamese Zalo poll option labels.
 */
export function inferSkillTierFromZaloOptionLabel(
  optionLabel: string,
): { tier: SkillTierNumber; rangeLabel: string } {
  const norm = stripDiacriticsLower(optionLabel ?? '');

  // Explicit high-tier checks first (3.5+, 4.0+, pro, bach kim, nang cao)
  if (
    /\b(3[.,][5-9]|4[.,]\d|5[.,]\d)\s*(\+\+?|tro len)?\b/.test(norm) ||
    /\b(pro|nang cao|bach kim|diamond|advanced)\b/.test(norm)
  ) {
    return { tier: 4, rangeLabel: '3.5++' };
  }

  // Range like 2.1-2.6 or 2.0 - 2.5
  const rangeMatch = norm.match(/(\d(?:[.,]\d)?)\s*[-–—~]\s*(\d(?:[.,]\d)?)/);
  if (rangeMatch) {
    const low = Number(rangeMatch[1].replace(',', '.'));
    const high = Number(rangeMatch[2].replace(',', '.'));
    const label = `${low.toFixed(1)}–${high.toFixed(1)}`;
    if (high <= 2.2) return { tier: 1, rangeLabel: label };
    if (high <= 2.65) return { tier: 2, rangeLabel: label };
    if (high <= 3.4) return { tier: 3, rangeLabel: label };
    return { tier: 4, rangeLabel: label };
  }

  // Single threshold <= 2.2 / newbie / so cap / vot dong
  if (
    /\b(newbie|so cap|co ban|moi choi|tap choi|vot dong)\b/.test(norm) ||
    /(<=|<)\s*2[.,][0-2]/.test(norm)
  ) {
    return { tier: 1, rangeLabel: '≤2.2' };
  }

  // Mid-high 2.7++, 2.7+, 3.0+, kha, vot vang
  if (
    /\b(2[.,][7-9]|3[.,][0-4])\s*(\+\+?|tro len|\+)?/.test(norm) ||
    /\b(kha|vot vang|gold)\b/.test(norm)
  ) {
    const hit = norm.match(/\b(2[.,][7-9]|3[.,][0-4])\s*\+{0,2}/);
    return {
      tier: 3,
      rangeLabel: hit ? `${hit[1].replace(',', '.')}++` : '2.7++',
    };
  }

  // <= 2.6 / trung cap / vot bac
  if (
    /(<=|<)\s*2[.,][3-6]/.test(norm) ||
    /\b(trung cap|vot bac|silver)\b/.test(norm)
  ) {
    return { tier: 2, rangeLabel: '2.1–2.6' };
  }

  return { tier: 2, rangeLabel: '2.1–2.6' };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function extractTimeRange(text: string): { start: string | null; end: string | null } {
  const m = text.match(/(\d{1,2})\s*[h:]\s*(\d{2})?\s*[-–—~tođến]+\s*(\d{1,2})\s*[h:]\s*(\d{2})?/i);
  if (!m) return { start: null, end: null };
  const sh = Number(m[1]);
  const sm = m[2] ? Number(m[2]) : 0;
  const eh = Number(m[3]);
  const em = m[4] ? Number(m[4]) : 0;
  if (sh > 23 || eh > 23 || sm > 59 || em > 59) return { start: null, end: null };
  return {
    start: `${pad2(sh)}:${pad2(sm)}`,
    end: `${pad2(eh)}:${pad2(em)}`,
  };
}

function extractDateIso(text: string, fallbackYear?: number): string | null {
  const year = fallbackYear ?? new Date().getFullYear();
  const fullMatch = text.match(/(\d{1,2})\s*[/\-]\s*(\d{1,2})\s*[/\-]\s*(\d{4})/);
  if (fullMatch) {
    const d = Number(fullMatch[1]);
    const mo = Number(fullMatch[2]);
    const y = Number(fullMatch[3]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }
  const shortMatch = text.match(/(?:^|\s|ngay|ngày|chiều|chieu|sáng|sang|tối|toi|cn|t[2-7])[^\d]{0,4}(\d{1,2})\s*[/\-]\s*(\d{1,2})(?!\d)/i);
  if (shortMatch) {
    const d = Number(shortMatch[1]);
    const mo = Number(shortMatch[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      return `${year}-${pad2(mo)}-${pad2(d)}`;
    }
  }
  return null;
}

function isLikelyOptionHeader(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const norm = stripDiacriticsLower(trimmed);

  // Skip overview meta lines
  if (/^\d+\s*nguoi\s*binh\s*chon/.test(norm)) return false;

  const hasTimeRange = /\d{1,2}\s*[h:]\s*\d{0,2}\s*[-–—~]\s*\d{1,2}\s*[h:]/.test(norm);
  const hasSkillPattern =
    /\b\d[.,]\d\s*([-–—~]\s*\d[.,]\d|\+\+?)\b/.test(norm) ||
    /\b(newbie|so cap|trung cap|nang cao|vot dong|vot bac|vot vang|bach kim)\b/.test(norm);
  const hasTrailingColonCount = /:\s*\(\d+\)\s*$|:\s*$/.test(trimmed);

  return hasTimeRange || hasSkillPattern || hasTrailingColonCount;
}

function parseVoteCountFromHeader(line: string): number | null {
  const m = line.match(/\((\d+)\s*(?:người|ng|phiếu|votes?)?\)/i);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Parses pasted text from Zalo PC poll copy-paste (grouped options or flat voter list).
 */
export function parseZaloPollTextInput(rawText: string, referenceYear?: number): ParsedZaloPollResult {
  const lines = (rawText ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let suggestedTitle: string | null = null;
  let suggestedDate: string | null = null;
  let suggestedStartTime: string | null = null;
  let suggestedEndTime: string | null = null;

  const options: ZaloPollOptionParsed[] = [];
  let currentOption: ZaloPollOptionParsed | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const norm = stripDiacriticsLower(line);

    // Check vote-count summary lines (overview only)
    const overviewCountMatch = norm.match(/^(\d+)\s*nguoi\s*binh\s*chon/);
    if (overviewCountMatch) {
      if (currentOption) {
        currentOption.voteCountShown = Number(overviewCountMatch[1]);
      }
      continue;
    }

    if (/^(da chon|chon nhieu phuong an|ket thuc luc|binh chon|xem tat ca|tham gia)/.test(norm)) {
      continue;
    }

    // Extract title if line 0 looks like a poll title rather than a voter or option
    if (i === 0 && !isLikelyOptionHeader(line) && !/^\d+[.)]\s*/.test(line)) {
      const hasTitleKeyword = /(social|xe ve|xé vé|keo|kèo|clb|chieu|chiều|sang|sáng|toi|tối|poll|binh chon|bình chọn|!|\d{1,2}\/\d{1,2})/.test(norm);
      if (hasTitleKeyword) {
        suggestedTitle = line.replace(/!{2,}$/, '').trim();
        suggestedDate = suggestedDate ?? extractDateIso(line, referenceYear);
        const tr = extractTimeRange(line);
        if (tr.start && !suggestedStartTime) suggestedStartTime = tr.start;
        if (tr.end && !suggestedEndTime) suggestedEndTime = tr.end;
        continue;
      }
    }

    if (isLikelyOptionHeader(line)) {
      const cleanHeader = line.replace(/:\s*$/, '').replace(/\(\d+\s*(?:người|ng|phiếu|votes?)?\)\s*$/i, '').trim();
      const tr = extractTimeRange(cleanHeader);
      if (tr.start && !suggestedStartTime) suggestedStartTime = tr.start;
      if (tr.end && !suggestedEndTime) suggestedEndTime = tr.end;
      if (!suggestedDate) suggestedDate = extractDateIso(cleanHeader, referenceYear);

      currentOption = {
        label: cleanHeader || line,
        voteCountShown: parseVoteCountFromHeader(line),
        voters: [],
      };
      options.push(currentOption);
      continue;
    }

    const voterName = cleanZaloDisplayName(line);
    if (!voterName || voterName.length < 2) continue;

    // Filter out pure metadata lines like "12/26" or "10:30"
    if (/^\d{1,2}[:/]\d{1,2}$/.test(voterName)) continue;

    if (!currentOption) {
      currentOption = {
        label: suggestedStartTime && suggestedEndTime
          ? `${suggestedStartTime.slice(0, 2)}h-${suggestedEndTime.slice(0, 2)}h`
          : 'Danh sách Zalo',
        voteCountShown: null,
        voters: [],
      };
      options.push(currentOption);
    }

    // Support comma-separated list on a single line inside an option
    if (line.includes(',') && !/^\d+[.)]/.test(line)) {
      const parts = line.split(',').map((p) => cleanZaloDisplayName(p)).filter((p) => p.length >= 2);
      for (const p of parts) {
        currentOption.voters.push(p);
      }
    } else {
      currentOption.voters.push(voterName);
    }
  }

  const totalVoters = options.reduce((sum, opt) => sum + opt.voters.length, 0);
  const totalShown = options.reduce((sum, opt) => sum + (opt.voteCountShown ?? 0), 0);

  return {
    suggestedTitle,
    suggestedDate,
    suggestedStartTime,
    suggestedEndTime,
    options,
    isOverviewOnlyWithoutVoterNames: totalVoters === 0 && (totalShown > 0 || options.length > 0),
  };
}

/**
 * Deduplicates voters who selected multiple Zalo poll options, matches club roster,
 * prioritizes PickGo verified skill tiers, and marks idempotent re-sync status.
 */
export function mergeAndMatchZaloPollVoters(
  parsedOptions: ZaloPollOptionParsed[],
  existingClubRoster: ZaloClubRosterEntry[],
  existingSessionEntries: ZaloExistingSessionEntry[],
  customOptionTierMap?: Record<string, SkillTierNumber>,
  ratingOptions?: {
    ratingSystem?: SocialRatingSystem;
    customOptionRatingMap?: Record<string, number | null>;
  },
): ZaloPollMergeResult {
  // Build normalized lookup maps for club roster & existing session entries
  const rosterByNorm = new Map<string, ZaloClubRosterEntry>();
  for (const r of existingClubRoster) {
    const keys = [
      normalizeZaloVoterName(r.displayName),
      r.fullName ? normalizeZaloVoterName(r.fullName) : '',
    ].filter(Boolean);
    for (const k of keys) {
      if (!rosterByNorm.has(k)) {
        rosterByNorm.set(k, r);
      }
    }
  }

  const existingByUserId = new Map<string, ZaloExistingSessionEntry>();
  const existingByPlayerId = new Map<string, ZaloExistingSessionEntry>();
  const existingByNormName = new Map<string, ZaloExistingSessionEntry>();

  for (const e of existingSessionEntries) {
    if (e.checkin_status === 'cancelled') continue;
    if (e.user_id) existingByUserId.set(e.user_id, e);
    if (e.player_id) existingByPlayerId.set(e.player_id, e);
    const n1 = normalizeZaloVoterName(e.display_name);
    const n2 = e.zalo_display_name ? normalizeZaloVoterName(e.zalo_display_name) : '';
    if (n1 && !existingByNormName.has(n1)) existingByNormName.set(n1, e);
    if (n2 && !existingByNormName.has(n2)) existingByNormName.set(n2, e);
  }

  // Group voters across all options by normalized name
  const grouped = new Map<
    string,
    {
      displayName: string;
      zaloDisplayName: string;
      labels: string[];
      highestOptionTier: SkillTierNumber;
      highestOptionRating: number | null;
      highestOptionBandLabel: string | null;
    }
  >();

  for (const opt of parsedOptions) {
    const optTier: SkillTierNumber =
      customOptionTierMap?.[opt.label] ?? inferSkillTierFromZaloOptionLabel(opt.label).tier;
    const parsedBand = parseRatingBandFromLabel(opt.label);
    const customRating = ratingOptions?.customOptionRatingMap?.[opt.label];
    const optRating =
      customRating !== undefined ? customRating : (parsedBand?.suggestedPlayerRating ?? null);
    const optBandLabel = parsedBand?.bandLabel ?? null;

    for (const rawVoter of opt.voters) {
      const cleaned = cleanZaloDisplayName(rawVoter);
      const normKey = normalizeZaloVoterName(cleaned);
      if (!normKey || cleaned.length < 2) continue;

      const cur = grouped.get(normKey);
      if (!cur) {
        grouped.set(normKey, {
          displayName: cleaned,
          zaloDisplayName: cleaned,
          labels: opt.label ? [opt.label] : [],
          highestOptionTier: optTier,
          highestOptionRating: optRating,
          highestOptionBandLabel: optBandLabel,
        });
      } else {
        if (opt.label && !cur.labels.includes(opt.label)) {
          cur.labels.push(opt.label);
        }
        if (optTier > cur.highestOptionTier) {
          cur.highestOptionTier = optTier;
        }
        if (optRating !== null && (cur.highestOptionRating === null || optRating > cur.highestOptionRating)) {
          cur.highestOptionRating = optRating;
          cur.highestOptionBandLabel = optBandLabel ?? cur.highestOptionBandLabel;
        }
      }
    }
  }

  const candidates: ZaloMergedVoterCandidate[] = [];
  let insertNewCount = 0;
  let flexibleCount = 0;
  let alreadyInSessionCount = 0;

  for (const [normKey, entry] of grouped.entries()) {
    const rosterMatch = rosterByNorm.get(normKey) ?? null;
    const isFlexibleTier = entry.labels.length >= 2;
    const hasPickGoTier = Boolean(rosterMatch?.skillTier && rosterMatch.skillTier >= 1 && rosterMatch.skillTier <= 4);

    const skillTier: SkillTierNumber = hasPickGoTier
      ? (rosterMatch!.skillTier as SkillTierNumber)
      : entry.highestOptionTier;

    const existing =
      (rosterMatch?.userId ? existingByUserId.get(rosterMatch.userId) : undefined) ??
      (rosterMatch?.playerId ? existingByPlayerId.get(rosterMatch.playerId) : undefined) ??
      existingByNormName.get(normKey) ??
      null;

    const syncAction = existing ? 'already_in_session' : 'insert_new';
    if (syncAction === 'already_in_session') {
      alreadyInSessionCount += 1;
    } else {
      insertNewCount += 1;
    }
    if (isFlexibleTier) flexibleCount += 1;

    let ratingValue: number | null = entry.highestOptionRating;
    let ratingSource: SocialRatingSource = ratingValue !== null ? 'zalo_poll' : 'unset';
    if (ratingOptions?.ratingSystem === 'dupr' && rosterMatch?.duprRating != null) {
      ratingValue = Number(rosterMatch.duprRating);
      ratingSource = 'dupr_profile';
    } else if (ratingOptions?.ratingSystem !== 'dupr' && rosterMatch?.pvnaRating != null) {
      ratingValue = Number(rosterMatch.pvnaRating);
      ratingSource = rosterMatch.pvnaVerified ? 'pvna_verified' : 'self_declared';
    }

    candidates.push({
      key: normKey,
      displayName: rosterMatch?.displayName || entry.displayName,
      zaloDisplayName: entry.zaloDisplayName,
      votedOptionLabels: entry.labels,
      isFlexibleTier,
      skillTier,
      tierSource: hasPickGoTier ? 'pickgo_profile' : 'zalo_option',
      ratingValue,
      ratingBandLabel: entry.highestOptionBandLabel,
      ratingSource,
      matchedPlayerId: rosterMatch?.playerId ?? null,
      matchedUserId: rosterMatch?.userId ?? null,
      gender: rosterMatch?.gender ?? null,
      isGuest: !rosterMatch,
      syncAction,
      existingEntryId: existing?.id ?? null,
    });
  }

  return {
    candidates,
    insertNewCount,
    flexibleCount,
    alreadyInSessionCount,
  };
}

/**
 * Formats a clean Zalo broadcast summary grouped by tier with the PickGo public session link.
 */
export function formatSocialSessionSummaryForZalo(
  session: {
    title: string;
    session_date: string;
    start_time: string;
    end_time: string;
    max_players?: number;
  },
  entries: Array<{
    display_name: string;
    skill_tier: SkillTierNumber;
    checkin_status?: string | null;
    is_flexible_tier?: boolean;
    payment_status?: string | null;
  }>,
  shareUrl: string,
): string {
  const active = entries.filter((e) => e.checkin_status !== 'cancelled' && e.checkin_status !== 'left');
  const lines: string[] = [
    `🏓 ${session.title}`,
    `📅 ${session.session_date} · ${session.start_time.slice(0, 5)}–${session.end_time.slice(0, 5)}`,
    `👥 Tổng cộng: ${active.length}${session.max_players ? `/${session.max_players}` : ''} người`,
    '',
  ];

  const byTier: Record<SkillTierNumber, typeof active> = { 1: [], 2: [], 3: [], 4: [] };
  for (const e of active) {
    const t: SkillTierNumber = e.skill_tier >= 1 && e.skill_tier <= 4 ? e.skill_tier : 2;
    byTier[t].push(e);
  }

  for (const tier of [1, 2, 3, 4] as SkillTierNumber[]) {
    const group = byTier[tier];
    if (group.length === 0) continue;
    const meta = SKILL_TIER_META[tier];
    lines.push(`${meta.emoji} ${meta.name} (${group.length}):`);
    group.forEach((p, idx) => {
      const flexTag = p.is_flexible_tier ? ' 🔀' : '';
      const paidTag = p.payment_status === 'paid' ? ' ✅' : '';
      lines.push(`${idx + 1}. ${p.display_name}${flexTag}${paidTag}`);
    });
    lines.push('');
  }

  lines.push('👉 Xem hàng chờ, nhận suất & gọi nước tại sân:');
  lines.push(shareUrl);
  return lines.join('\n').trim();
}

/**
 * Suggests court tier range overrides when creating a new session from parsed Zalo poll voters.
 */
export function suggestCourtTierOverridesFromZaloCandidates(
  courts: Array<{ id: string; court_number: number }>,
  candidates: Array<{ skillTier: SkillTierNumber }>,
): Record<string, { min_tier: SkillTierNumber; max_tier: SkillTierNumber; label: string }> {
  const result: Record<string, { min_tier: SkillTierNumber; max_tier: SkillTierNumber; label: string }> = {};
  if (courts.length < 2 || candidates.length === 0) return result;

  const hasLow = candidates.some((c) => c.skillTier <= 2);
  const hasHigh = candidates.some((c) => c.skillTier >= 3);
  if (!hasLow || !hasHigh) return result;

  const sorted = [...courts].sort((a, b) => a.court_number - b.court_number);
  const splitIdx = Math.ceil(sorted.length / 2);

  sorted.forEach((c, idx) => {
    if (idx < splitIdx) {
      result[c.id] = {
        min_tier: 1,
        max_tier: 2,
        label: formatCourtTierRangeVi(1, 2),
      };
    } else {
      result[c.id] = {
        min_tier: 3,
        max_tier: 4,
        label: formatCourtTierRangeVi(3, 4),
      };
    }
  });

  return result;
}
