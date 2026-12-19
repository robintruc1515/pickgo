import { resolveVietnamProvince, type VnRegionCode } from './vietnam-geo.js';

export type ExternalRankingSystemCode = 'dupr' | 'ppa' | 'pvna' | 'sportix';
export type ExternalRankingRegionScope = 'vietnam' | 'asia' | 'world';
export type ExternalRankingMetricType = 'rating' | 'points';
export type ExternalRankingCategoryKey =
  | 'overall_men'
  | 'overall_women'
  | 'singles_men'
  | 'singles_women'
  | 'doubles_men'
  | 'doubles_women'
  | 'mixed_doubles';

export interface ExternalRankingEntryInput {
  rank: number;
  player_name: string;
  country_code?: string | null;
  club_or_region?: string | null;
  score_value: number;
  profile_url?: string | null;
  avatar_url?: string | null;
  vn_province_code?: string | null;
  vn_region_code?: VnRegionCode | null;
  extra_meta?: Record<string, unknown>;
}

export interface ExternalRankingPreviousEntry {
  rank: number;
  player_name: string;
  player_name_normalized?: string | null;
  country_code?: string | null;
  score_value: number;
}

export interface ExternalRankingEntryWithDelta extends ExternalRankingEntryInput {
  player_name_normalized: string;
  country_code: string;
  prev_rank: number | null;
  rank_delta: number | null;
  score_delta: number | null;
  is_new_entry: boolean;
}

export interface RankingGuardrailOptions {
  targetTopN?: number;
  allowShrinkOverride?: boolean;
}

export interface RankingGuardrailResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  warning_codes?: Array<'under_target_top_n' | 'shrink_warning'>;
}

export interface ParsedRankingTableResult {
  entries: Array<ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }>;
  warnings: string[];
  delimiter: string;
}

export interface ZaloRankingMeta {
  sourceName: string;
  categoryKey: ExternalRankingCategoryKey | string;
  metricType: ExternalRankingMetricType;
  asOfDate: string;
  url?: string;
  locationLabel?: string | null;
}

export const EXTERNAL_RANKING_REGION_LABELS_VI: Record<ExternalRankingRegionScope, string> = {
  vietnam: '🇻🇳 Việt Nam',
  asia: '🌏 Châu Á',
  world: '🌐 Thế giới',
};

export const EXTERNAL_RANKING_CATEGORY_LABELS_VI: Record<ExternalRankingCategoryKey, string> = {
  overall_men: 'Tổng hợp Nam',
  overall_women: 'Tổng hợp Nữ',
  singles_men: 'Đơn Nam',
  doubles_men: 'Đôi Nam',
  singles_women: 'Đơn Nữ',
  doubles_women: 'Đôi Nữ',
  mixed_doubles: 'Đôi Nam Nữ',
};

export function normalizeRankingPlayerName(name: string): string {
  if (!name) return '';
  return name
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeRankingDeltas(
  currentEntries: ExternalRankingEntryInput[],
  previousEntries: ExternalRankingPreviousEntry[],
): ExternalRankingEntryWithDelta[] {
  const hasPrevious = previousEntries.length > 0;
  const prevByName = new Map<string, ExternalRankingPreviousEntry[]>();

  for (const prev of previousEntries) {
    const norm = prev.player_name_normalized?.trim() || normalizeRankingPlayerName(prev.player_name);
    if (!norm) continue;
    const list = prevByName.get(norm) ?? [];
    list.push(prev);
    prevByName.set(norm, list);
  }

  return currentEntries.map((entry) => {
    const norm = normalizeRankingPlayerName(entry.player_name);
    const country = (entry.country_code || 'VN').trim().toUpperCase() || 'VN';
    const candidates = prevByName.get(norm) ?? [];
    const matched =
      candidates.find((c) => (c.country_code || '').trim().toUpperCase() === country) ??
      candidates[0] ??
      null;

    if (matched) {
      const rankDelta = matched.rank - entry.rank;
      const rawScoreDelta = entry.score_value - matched.score_value;
      const scoreDelta = Math.round(rawScoreDelta * 1000) / 1000;
      return {
        ...entry,
        player_name_normalized: norm,
        country_code: country,
        prev_rank: matched.rank,
        rank_delta: rankDelta,
        score_delta: Number.isFinite(scoreDelta) ? scoreDelta : null,
        is_new_entry: false,
      };
    }

    return {
      ...entry,
      player_name_normalized: norm,
      country_code: country,
      prev_rank: null,
      rank_delta: null,
      score_delta: null,
      is_new_entry: hasPrevious,
    };
  });
}

export function validateRankingSnapshotGuardrail(
  entries: ExternalRankingEntryInput[],
  previousCount: number,
  metricType: ExternalRankingMetricType,
  options: RankingGuardrailOptions = {},
): RankingGuardrailResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const warningCodes: Array<'under_target_top_n' | 'shrink_warning'> = [];

  if (!Array.isArray(entries) || entries.length < 3) {
    errors.push(
      `Bảng xếp hạng phải có ít nhất 3 VĐV hợp lệ (hiện nhận được ${Array.isArray(entries) ? entries.length : 0} dòng).`,
    );
    return { valid: false, errors, warnings, warning_codes: warningCodes };
  }

  if (previousCount >= 10 && entries.length < Math.ceil(previousCount * 0.5)) {
    const msg = `Số lượng VĐV tụt bất thường xuống dưới 50% kỳ trước (${entries.length}/${previousCount} dòng) — nghi ngờ nguồn lỗi hoặc cắt trang.`;
    if (options.allowShrinkOverride) {
      warnings.push(msg);
      warningCodes.push('shrink_warning');
    } else {
      errors.push(msg);
    }
  }

  const seenRanks = new Set<number>();
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i]!;
    if (!item.player_name || !item.player_name.trim()) {
      errors.push(`Dòng #${i + 1}: thiếu tên VĐV.`);
      continue;
    }
    if (!Number.isInteger(item.rank) || item.rank < 1) {
      errors.push(`Dòng "${item.player_name}": hạng không hợp lệ (${item.rank}).`);
    } else if (seenRanks.has(item.rank)) {
      errors.push(`Phát hiện trùng hạng #${item.rank} ("${item.player_name}").`);
    } else {
      seenRanks.add(item.rank);
    }

    if (!Number.isFinite(item.score_value)) {
      errors.push(`Dòng #${item.rank} (${item.player_name}): điểm/rating không hợp lệ.`);
    } else if (metricType === 'rating') {
      if (item.score_value < 1.0 || item.score_value > 9.0) {
        errors.push(
          `Dòng #${item.rank} (${item.player_name}): chỉ số DUPR ${item.score_value} nằm ngoài khoảng hợp lệ 1.000–9.000.`,
        );
      }
    } else if (item.score_value < 0) {
      errors.push(
        `Dòng #${item.rank} (${item.player_name}): điểm ${item.score_value} không được âm.`,
      );
    }
  }

  if (previousCount > 0 && entries.length < previousCount && errors.length === 0) {
    warnings.push(
      `Lưu ý: số lượng VĐV kỳ này (${entries.length}) ít hơn kỳ trước (${previousCount}).`,
    );
  }

  if (
    typeof options.targetTopN === 'number' &&
    options.targetTopN >= 10 &&
    entries.length < options.targetTopN
  ) {
    warnings.push(
      `Nguồn chỉ trả về ${entries.length}/${options.targetTopN} VĐV — có thể bật ghép trang hoặc kiểm tra phân trang nguồn.`,
    );
    warningCodes.push('under_target_top_n');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    warning_codes: warningCodes,
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  if (delimiter !== ',') {
    return line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''));
  }
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseNumericScore(raw: string, metricType: ExternalRankingMetricType): number | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/(?:pts|points|đ|diem|dupr)$/i, '');
  if (!cleaned) return null;

  if (metricType === 'points') {
    // Handle 14,500 or 14.500 as 14500 when followed by 3 digits
    if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
      const n = Number(cleaned.replace(/[.,]/g, ''));
      return Number.isFinite(n) ? n : null;
    }
    const n = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  // Rating: support Vietnamese decimal comma like "6,265"
  const normalized = /^\d,\d{1,4}$/.test(cleaned)
    ? cleaned.replace(',', '.')
    : cleaned.replace(/,/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

function isHeaderLine(cells: string[]): boolean {
  const joined = normalizeRankingPlayerName(cells.join(' '));
  return (
    /^(#|hang|rank|stt|pos|player|ten|vdv|van dong vien)\b/.test(joined) &&
    /(player|ten|vdv|diem|points|rating|dupr|score)/.test(joined)
  );
}

const KNOWN_ISO_COUNTRY = /^[A-Z]{2}$/;

export function parseRawRankingTable(
  rawText: string,
  metricType: ExternalRankingMetricType,
  defaultCountry = 'VN',
): ParsedRankingTableResult {
  const warnings: string[] = [];
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { entries: [], warnings: ['Chưa có dữ liệu bảng để phân tích.'], delimiter: 'tab' };
  }

  const sample = lines.slice(0, 5).join('\n');
  let delimiter = 'multispace';
  if (sample.includes('\t')) delimiter = '\t';
  else if (sample.includes(';')) delimiter = ';';
  else if (sample.includes('|')) delimiter = '|';
  else if (lines.some((l) => (l.match(/,/g) ?? []).length >= 2)) delimiter = ',';

  const standaloneRankLinesCount = lines.filter((l) => /^#?\d{1,3}[.)]?$/.test(l)).length;
  if (delimiter === 'multispace' && standaloneRankLinesCount >= 3) {
    const cardEntries = parseMultiLineCopyCards(lines, metricType, defaultCountry);
    if (cardEntries.length >= 3) {
      return { entries: cardEntries, warnings: [], delimiter: 'card_multiline' };
    }
  }

  const entries: Array<
    ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
  > = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const cells =
      delimiter === 'multispace'
        ? line
            .split(/\s{2,}/)
            .map((c) => c.trim())
            .filter(Boolean)
        : splitCsvLine(line, delimiter).filter((c) => c.length > 0);

    if (idx === 0 && isHeaderLine(cells)) {
      continue;
    }

    if (cells.length === 1 && delimiter === 'multispace') {
      // Single-space format fallback: "1. Trương Vinh Hiển - VN - 6.320" or "1 Trương Vinh Hiển 6.320"
      const m = line.match(
        /^(?:#?\s*(\d+)\s*[.):-]?\s+)?(.+?)(?:\s+[-|–]\s+|\s+)(\d[\d.,]*)\s*$/,
      );
      if (m) {
        const parsedRank = m[1] ? Number(m[1]) : entries.length + 1;
        const rawPlayerPart = (m[2] ?? '').trim();
        const score = parseNumericScore(m[3] ?? '', metricType);
        if (rawPlayerPart && score !== null) {
          const countryMatch = rawPlayerPart.match(/\b([A-Z]{2})\b$/);
          const countryCode = countryMatch?.[1] ?? defaultCountry;
          const playerName = countryMatch
            ? rawPlayerPart.replace(/\s*[-|–]?\s*\b[A-Z]{2}\b$/, '').trim()
            : rawPlayerPart;
          entries.push({
            rank: parsedRank,
            player_name: playerName,
            player_name_normalized: normalizeRankingPlayerName(playerName),
            country_code: countryCode.toUpperCase(),
            club_or_region: null,
            score_value: score,
          });
          continue;
        }
      }
      warnings.push(`Bỏ qua dòng ${idx + 1} không nhận diện được: "${line}"`);
      continue;
    }

    if (cells.length < 2) {
      warnings.push(`Bỏ qua dòng ${idx + 1} thiếu cột dữ liệu: "${line}"`);
      continue;
    }

    let cursor = 0;
    let rank = entries.length + 1;
    const firstRankMatch = cells[0]!.match(/^#?(\d+)[.)]?$/);
    if (firstRankMatch && cells.length >= 3) {
      rank = Number(firstRankMatch[1]);
      cursor = 1;
    }

    // Search backwards from last column for the numeric score column
    let scoreIdx = -1;
    let scoreValue: number | null = null;
    for (let j = cells.length - 1; j >= cursor + 1; j--) {
      const candidate = parseNumericScore(cells[j]!, metricType);
      if (candidate !== null) {
        scoreIdx = j;
        scoreValue = candidate;
        break;
      }
    }

    if (scoreIdx === -1 || scoreValue === null) {
      warnings.push(`Dòng ${idx + 1} thiếu cột điểm/chỉ số hợp lệ: "${line}"`);
      continue;
    }

    const playerName = cells[cursor]!.trim();
    if (!playerName) {
      warnings.push(`Dòng ${idx + 1} thiếu tên VĐV.`);
      continue;
    }

    let countryCode = defaultCountry.toUpperCase();
    let clubOrRegion: string | null = null;
    let vnProvinceCode: string | null = null;
    let vnRegionCode: VnRegionCode | null = null;

    for (let k = cursor + 1; k < scoreIdx; k++) {
      const token = cells[k]!.trim();
      if (!token) continue;
      if (KNOWN_ISO_COUNTRY.test(token.toUpperCase()) && token.length === 2) {
        countryCode = token.toUpperCase();
      } else {
        const resolved = defaultCountry.toUpperCase() === 'VN' || countryCode === 'VN'
          ? resolveVietnamProvince(token)
          : null;
        if (resolved && !vnProvinceCode) {
          vnProvinceCode = resolved.provinceCode;
          vnRegionCode = resolved.regionCode;
        }
        if (!clubOrRegion) {
          clubOrRegion = token;
        }
      }
    }

    entries.push({
      rank,
      player_name: playerName,
      player_name_normalized: normalizeRankingPlayerName(playerName),
      country_code: countryCode,
      club_or_region: clubOrRegion,
      score_value: scoreValue,
      ...(vnProvinceCode ? { vn_province_code: vnProvinceCode, vn_region_code: vnRegionCode } : {}),
    });
  }

  if (entries.length < 3) {
    const cardEntries = parseMultiLineCopyCards(lines, metricType, defaultCountry);
    if (cardEntries.length >= 3 && cardEntries.length > entries.length) {
      return { entries: cardEntries, warnings: [], delimiter: 'card_multiline' };
    }
  }

  return { entries, warnings, delimiter };
}

function isIgnorableCardToken(line: string): boolean {
  const norm = normalizeRankingPlayerName(line);
  if (!norm) return true;
  if (/^(hang|rank|stt|pos|player|ten|vdv|diem|points|dupr|rating|new|moi)$/.test(norm)) {
    return true;
  }
  if (/^[▲▼+-]\s*\d+(\.\d+)?$/.test(line.trim())) return true;
  return line.trim() === '-' || line.trim() === '—';
}

function parseMultiLineCopyCards(
  lines: string[],
  metricType: ExternalRankingMetricType,
  defaultCountry: string,
): Array<ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }> {
  const results: Array<
    ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
  > = [];

  let i = 0;
  while (i < lines.length) {
    const rankMatch = lines[i]!.match(/^#?(\d{1,3})[.)]?$/);
    if (!rankMatch) {
      i++;
      continue;
    }

    const rank = Number(rankMatch[1]);
    if (rank < 1 || rank > 1000) {
      i++;
      continue;
    }

    let j = i + 1;
    let playerName = '';
    let countryCode = defaultCountry.toUpperCase();
    let clubOrRegion: string | null = null;
    let scoreValue: number | null = null;

    while (j < lines.length && j <= i + 6) {
      const token = lines[j]!.trim();
      // Stop if next card rank starts (only after we already saw a player name or score)
      if (/^#?\d{1,3}[.)]?$/.test(token) && (playerName || scoreValue !== null)) {
        const maybeNextRank = Number(token.replace(/[^\d]/g, ''));
        if (scoreValue !== null || maybeNextRank === rank + 1) {
          break;
        }
      }

      if (isIgnorableCardToken(token)) {
        j++;
        continue;
      }

      const candidateScore = parseNumericScore(token, metricType);
      const looksValidCardScore =
        candidateScore !== null &&
        (metricType === 'rating'
          ? candidateScore >= 1.0 && candidateScore <= 9.0 && /[.,]/.test(token)
          : !/^#?\d{1,3}$/.test(token) || candidateScore >= 250 || Boolean(playerName));

      if (looksValidCardScore && candidateScore !== null && playerName) {
        scoreValue = candidateScore;
        j++;
        break;
      }

      const upper = token.toUpperCase();
      if (/^[A-Z]{2}$/.test(upper)) {
        countryCode = upper;
      } else if (!playerName) {
        // Support "Player Name (VN)" or "Player Name • Club" on name line
        const parenCountry = token.match(/^(.+?)\s*\(([A-Z]{2})\)$/);
        if (parenCountry) {
          playerName = parenCountry[1]!.trim();
          countryCode = parenCountry[2]!.toUpperCase();
        } else {
          playerName = token;
        }
      } else if (!clubOrRegion) {
        clubOrRegion = token;
      }
      j++;
    }

    if (playerName && scoreValue !== null) {
      const resolved =
        countryCode === 'VN' && clubOrRegion ? resolveVietnamProvince(clubOrRegion) : null;
      results.push({
        rank,
        player_name: playerName,
        player_name_normalized: normalizeRankingPlayerName(playerName),
        country_code: countryCode,
        club_or_region: clubOrRegion,
        score_value: metricType === 'rating' ? Math.round(scoreValue * 1000) / 1000 : Math.round(scoreValue),
        ...(resolved
          ? { vn_province_code: resolved.provinceCode, vn_region_code: resolved.regionCode }
          : {}),
      });
      i = j;
    } else {
      i++;
    }
  }

  return results;
}

/**
 * Merges paginated ranking slices (e.g. ranks 1-25 + ranks 26-50) cleanly without
 * losing existing entries or duplicating athletes, sorted by `rank ASC` up to `maxRank`.
 */
export function mergeRankingEntryPages(
  baseEntries: Array<ExternalRankingEntryInput & { player_name_normalized?: string | null }>,
  incomingEntries: Array<ExternalRankingEntryInput & { player_name_normalized?: string | null }>,
  maxRank = 500,
): Array<ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }> {
  const rankCap = Math.max(1, Math.min(maxRank, 1000));
  const byRank = new Map<
    number,
    ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
  >();
  const normToRank = new Map<string, number>();

  const normalizeRow = (
    row: ExternalRankingEntryInput & { player_name_normalized?: string | null },
  ): (ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }) | null => {
    const name = (row.player_name ?? '').trim();
    const norm = normalizeRankingPlayerName(row.player_name_normalized || name);
    if (!name || !norm || !Number.isInteger(row.rank) || row.rank < 1 || row.rank > rankCap) {
      return null;
    }
    return {
      ...row,
      player_name: name,
      player_name_normalized: norm,
      country_code: (row.country_code || 'VN').trim().toUpperCase(),
    };
  };

  for (const raw of baseEntries) {
    const item = normalizeRow(raw);
    if (!item) continue;
    const prevRankForPlayer = normToRank.get(item.player_name_normalized);
    if (prevRankForPlayer !== undefined && prevRankForPlayer <= item.rank) continue;
    if (prevRankForPlayer !== undefined) {
      byRank.delete(prevRankForPlayer);
    }
    byRank.set(item.rank, item);
    normToRank.set(item.player_name_normalized, item.rank);
  }

  for (const raw of incomingEntries) {
    const item = normalizeRow(raw);
    if (!item) continue;

    // Remove previous rank for the same athlete if moved
    const prevRankForPlayer = normToRank.get(item.player_name_normalized);
    if (prevRankForPlayer !== undefined) {
      byRank.delete(prevRankForPlayer);
    }

    // If another athlete occupied incoming rank, evict old rank owner mapping
    const displaced = byRank.get(item.rank);
    if (displaced && displaced.player_name_normalized !== item.player_name_normalized) {
      normToRank.delete(displaced.player_name_normalized);
    }

    byRank.set(item.rank, item);
    normToRank.set(item.player_name_normalized, item.rank);
  }

  return Array.from(byRank.values()).sort((a, b) => a.rank - b.rank);
}

export function formatExternalRankingScore(
  scoreValue: number,
  metricType: ExternalRankingMetricType,
): string {
  if (!Number.isFinite(scoreValue)) return '—';
  if (metricType === 'rating') {
    return scoreValue.toFixed(3);
  }
  return Math.round(scoreValue).toLocaleString('vi-VN');
}

function formatDateDdMmYyyy(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate || '');
  if (!m) return isoDate || 'Hôm nay';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatTopRankingsForZalo(
  meta: ZaloRankingMeta,
  entries: Array<{
    rank: number;
    local_rank?: number | null;
    player_name: string;
    country_code?: string | null;
    club_or_region?: string | null;
    score_value: number;
    rank_delta?: number | null;
    is_new_entry?: boolean;
  }>,
  topN = 10,
): string {
  const categoryLabel =
    EXTERNAL_RANKING_CATEGORY_LABELS_VI[meta.categoryKey as ExternalRankingCategoryKey] ??
    meta.categoryKey;
  const locationSuffix = meta.locationLabel?.trim() ? ` (${meta.locationLabel.trim().toUpperCase()})` : '';
  const top = entries.slice(0, Math.max(1, topN));
  const lines: string[] = [
    `🏆 TOP ${top.length} ${meta.sourceName.toUpperCase()} — ${categoryLabel}${locationSuffix}`,
    `📅 Chốt dữ liệu: ${formatDateDdMmYyyy(meta.asOfDate)}`,
    '',
  ];

  for (const row of top) {
    const displayRank = typeof row.local_rank === 'number' && row.local_rank >= 1 ? row.local_rank : row.rank;
    const medal =
      displayRank === 1 ? '🥇' : displayRank === 2 ? '🥈' : displayRank === 3 ? '🥉' : `${displayRank}.`;
    const nationalTag =
      typeof row.local_rank === 'number' && row.local_rank >= 1 ? ` (#${row.rank} VN)` : '';
    const deltaTag = row.is_new_entry
      ? ' (Mới)'
      : typeof row.rank_delta === 'number' && row.rank_delta > 0
        ? ` (▲+${row.rank_delta})`
        : typeof row.rank_delta === 'number' && row.rank_delta < 0
          ? ` (▼${row.rank_delta})`
          : '';
    const region = row.club_or_region ? ` • ${row.club_or_region}` : '';
    const scoreStr = formatExternalRankingScore(row.score_value, meta.metricType);
    lines.push(`${medal} ${row.player_name}${nationalTag}${region} — ${scoreStr}${deltaTag}`);
  }

  lines.push('');
  lines.push(`🔎 Tra cứu & xem chi tiết tại: ${meta.url || 'https://www.pickgo.live/rankings'}`);
  return lines.join('\n');
}

const VN_PROVINCE_ABBR_TO_CODE: Record<string, string> = {
  hcm: 'ho-chi-minh',
  hcmc: 'ho-chi-minh',
  tphcm: 'ho-chi-minh',
  'tp hcm': 'ho-chi-minh',
  'tp ho chi minh': 'ho-chi-minh',
  'ho chi minh': 'ho-chi-minh',
  bd: 'ho-chi-minh',
  vt: 'ho-chi-minh',
  brvt: 'ho-chi-minh',
  hn: 'ha-noi',
  'ha noi': 'ha-noi',
  hanoi: 'ha-noi',
  dn: 'da-nang',
  'da nang': 'da-nang',
  danang: 'da-nang',
  qnam: 'da-nang',
  hue: 'hue',
  hp: 'hai-phong',
  hd: 'hai-phong',
  ct: 'can-tho',
  na: 'nghe-an',
  th: 'thanh-hoa',
  gl: 'gia-lai',
  bdi: 'gia-lai',
  dl: 'dak-lak',
  py: 'dak-lak',
  ld: 'lam-dong',
  bth: 'lam-dong',
  kh: 'khanh-hoa',
  nt: 'khanh-hoa',
  ag: 'an-giang',
  qt: 'quang-tri',
  qb: 'quang-tri',
  bn: 'bac-ninh',
  bg: 'bac-ninh',
  dt: 'dong-thap',
  ht: 'ha-tinh',
  dnai: 'dong-nai',
  tninh: 'tay-ninh',
  tn: 'thai-nguyen',
  tng: 'thai-nguyen',
  qninh: 'quang-ninh',
  qn: 'quang-ngai',
  nb: 'ninh-binh',
  pt: 'phu-tho',
  vp: 'phu-tho',
  hb: 'phu-tho',
  hy: 'hung-yen',
  tb: 'hung-yen',
  vl: 'vinh-long',
  bt: 'vinh-long',
  tv: 'vinh-long',
  cm: 'ca-mau',
  bl: 'ca-mau',
  tq: 'tuyen-quang',
  lc: 'lao-cai',
  cb: 'cao-bang',
  ls: 'lang-son',
  sl: 'son-la',
  db: 'dien-bien',
  lch: 'lai-chau',
};

const GENERIC_COUNTRY_TOKENS = new Set(['vn', 'vietnam', 'viet nam', 'việt nam']);

/**
 * Prevents duplicate province labels such as "Đà Nẵng Đà Nẵng", "Hà Nội Hà Nội",
 * "TP. Hồ Chí Minh HCM", or "Cần Thơ CT" next to the green Vietnam province badge.
 */
export function shouldDisplayClubSubtitle(
  clubOrRegion: string | null | undefined,
  vnProvinceName: string | null | undefined,
  vnProvinceCode?: string | null,
): boolean {
  const club = (clubOrRegion ?? '').trim();
  if (!club) return false;
  if (!vnProvinceName && !vnProvinceCode) return true;

  const normClub = normalizeRankingPlayerName(club);
  if (!normClub) return false;

  const normProvName = normalizeRankingPlayerName(vnProvinceName ?? '');
  const normProvCode = normalizeRankingPlayerName((vnProvinceCode ?? '').replace(/-/g, ' '));

  if (normProvName && normClub === normProvName) return false;
  if (normProvCode && normClub === normProvCode) return false;

  // Strip common prefixes ("tp", "thanh pho", "tinh") for comparison
  const stripAdminPrefix = (s: string) =>
    s
      .replace(/^(?:tp|thanh pho|tinh)\s+/, '')
      .trim();

  const clubStripped = stripAdminPrefix(normClub);
  const provStripped = stripAdminPrefix(normProvName);
  if (provStripped && clubStripped === provStripped) return false;

  if (GENERIC_COUNTRY_TOKENS.has(normClub)) return false;

  // Suppress 2-5 char PVNA province abbreviations matching the same province badge (e.g. CT, NA, HP, DNai, LD)
  const mappedAbbr = VN_PROVINCE_ABBR_TO_CODE[normClub];
  if (mappedAbbr && vnProvinceCode && mappedAbbr === vnProvinceCode) {
    return false;
  }

  // If the club text is just the province name (possibly old merged province like "Quảng Nam")
  if (provStripped) {
    const resolved = resolveVietnamProvince(club);
    if (resolved && vnProvinceCode && resolved.provinceCode === vnProvinceCode) {
      if (!/(clb|club|team|academy|hoc vien|pick|pickleball|center|court|san|arena|group|dao|phuc|pro|vip)/i.test(normClub)) {
        return false;
      }
    }
  }

  return true;
}
