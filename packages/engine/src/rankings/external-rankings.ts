export type ExternalRankingSystemCode = 'dupr' | 'ppa' | 'pvna';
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

export interface RankingGuardrailResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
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
): RankingGuardrailResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Array.isArray(entries) || entries.length < 3) {
    errors.push(
      `Bảng xếp hạng phải có ít nhất 3 VĐV hợp lệ (hiện nhận được ${Array.isArray(entries) ? entries.length : 0} dòng).`,
    );
    return { valid: false, errors, warnings };
  }

  if (previousCount >= 10 && entries.length < Math.ceil(previousCount * 0.5)) {
    errors.push(
      `Số lượng VĐV tụt bất thường xuống dưới 50% kỳ trước (${entries.length}/${previousCount} dòng) — nghi ngờ nguồn lỗi hoặc cắt trang.`,
    );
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

  return {
    valid: errors.length === 0,
    errors,
    warnings,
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

    for (let k = cursor + 1; k < scoreIdx; k++) {
      const token = cells[k]!.trim();
      if (!token) continue;
      if (KNOWN_ISO_COUNTRY.test(token.toUpperCase()) && token.length === 2) {
        countryCode = token.toUpperCase();
      } else if (!clubOrRegion) {
        clubOrRegion = token;
      }
    }

    entries.push({
      rank,
      player_name: playerName,
      player_name_normalized: normalizeRankingPlayerName(playerName),
      country_code: countryCode,
      club_or_region: clubOrRegion,
      score_value: scoreValue,
    });
  }

  return { entries, warnings, delimiter };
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
  const top = entries.slice(0, Math.max(1, topN));
  const lines: string[] = [
    `🏆 TOP ${top.length} ${meta.sourceName.toUpperCase()} — ${categoryLabel}`,
    `📅 Chốt dữ liệu: ${formatDateDdMmYyyy(meta.asOfDate)}`,
    '',
  ];

  for (const row of top) {
    const medal =
      row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `${row.rank}.`;
    const deltaTag = row.is_new_entry
      ? ' (Mới)'
      : typeof row.rank_delta === 'number' && row.rank_delta > 0
        ? ` (▲+${row.rank_delta})`
        : typeof row.rank_delta === 'number' && row.rank_delta < 0
          ? ` (▼${row.rank_delta})`
          : '';
    const region = row.club_or_region ? ` • ${row.club_or_region}` : '';
    const scoreStr = formatExternalRankingScore(row.score_value, meta.metricType);
    lines.push(`${medal} ${row.player_name}${region} — ${scoreStr}${deltaTag}`);
  }

  lines.push('');
  lines.push(`🔎 Tra cứu & xem chi tiết tại: ${meta.url || 'https://www.pickgo.live/rankings'}`);
  return lines.join('\n');
}
