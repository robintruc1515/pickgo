import {
  mergeRankingEntryPages,
  normalizeRankingPlayerName,
  parseRawRankingTable,
  type ExternalRankingCategoryKey,
  type ExternalRankingEntryInput,
  type ExternalRankingMetricType,
} from '@tournament-os/engine';

export interface AiRankingExtractInput {
  rawContent: string;
  sourceName: string;
  categoryKey: ExternalRankingCategoryKey | string;
  metricType: ExternalRankingMetricType;
  defaultCountry: string;
  sourceUrl?: string;
  targetTopN?: number;
}

export interface AiRankingExtractResult {
  asOfDate: string | null;
  entries: Array<
    ExternalRankingEntryInput & {
      player_name_normalized: string;
      country_code: string;
    }
  >;
  usedAi: boolean;
  aiError: string | null;
  warnings: string[];
}

function extractGeminiInteractionsText(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const outputs = (data as { outputs?: unknown }).outputs;
  if (!Array.isArray(outputs)) return null;
  const texts = outputs
    .map((item) =>
      item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string'
        ? (item as { text: string }).text
        : '',
    )
    .filter(Boolean);
  return texts.length > 0 ? texts.join('\n').trim() : null;
}

function extractGenerateContentText(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const first = candidates[0] as { content?: { parts?: unknown } } | null;
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const texts = parts
    .map((p) =>
      p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string'
        ? (p as { text: string }).text
        : '',
    )
    .filter(Boolean);
  return texts.length > 0 ? texts.join('\n').trim() : null;
}

interface RawGeminiRankingPayload {
  as_of_date?: string | null;
  entries?: Array<{
    rank?: number | string;
    player_name?: string;
    country_code?: string | null;
    club_or_region?: string | null;
    score_value?: number | string;
    profile_url?: string | null;
    avatar_url?: string | null;
  }>;
}

function normalizeGeminiPayload(
  rawJsonText: string,
  metricType: ExternalRankingMetricType,
  defaultCountry: string,
): {
  asOfDate: string | null;
  entries: Array<
    ExternalRankingEntryInput & {
      player_name_normalized: string;
      country_code: string;
    }
  >;
} {
  const cleanedJson = rawJsonText
    .replace(/^```json\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const parsed = JSON.parse(cleanedJson) as RawGeminiRankingPayload;
  const rawList = Array.isArray(parsed.entries) ? parsed.entries : [];

  const entries: Array<
    ExternalRankingEntryInput & {
      player_name_normalized: string;
      country_code: string;
    }
  > = [];

  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i]!;
    const playerName = typeof row.player_name === 'string' ? row.player_name.trim() : '';
    const rankNum = Number(row.rank ?? i + 1);
    const rawScoreStr = String(row.score_value ?? '')
      .replace(/,/g, metricType === 'rating' ? '.' : '')
      .trim();
    const scoreNum = Number(rawScoreStr);
    if (!playerName || !Number.isInteger(rankNum) || rankNum < 1 || !Number.isFinite(scoreNum)) {
      continue;
    }
    const countryCode =
      typeof row.country_code === 'string' && /^[A-Za-z]{2}$/.test(row.country_code.trim())
        ? row.country_code.trim().toUpperCase()
        : defaultCountry.toUpperCase();

    entries.push({
      rank: rankNum,
      player_name: playerName,
      player_name_normalized: normalizeRankingPlayerName(playerName),
      country_code: countryCode,
      club_or_region:
        typeof row.club_or_region === 'string' && row.club_or_region.trim()
          ? row.club_or_region.trim()
          : null,
      score_value: metricType === 'rating' ? Math.round(scoreNum * 1000) / 1000 : Math.round(scoreNum),
      profile_url:
        typeof row.profile_url === 'string' && /^https?:\/\//i.test(row.profile_url.trim())
          ? row.profile_url.trim()
          : null,
      avatar_url:
        typeof row.avatar_url === 'string' && /^https:\/\//i.test(row.avatar_url.trim())
          ? row.avatar_url.trim()
          : null,
    });
  }

  const rawDate = typeof parsed.as_of_date === 'string' ? parsed.as_of_date.trim() : '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;

  return { asOfDate: validDate, entries };
}

function cleanContentForGemini(raw: string): string {
  const looksHtml = /<[a-z][\s\S]*>/i.test(raw);
  if (!looksHtml) return raw.trim();
  return raw
    .replace(/<(script|style|svg|nav|footer|header|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitContentIntoBalancedChunks(text: string, maxChunkChars = 25000): string[] {
  if (text.length <= maxChunkChars) return [text];
  const midpoint = Math.floor(text.length / 2);
  const splitIdx = text.indexOf('\n', midpoint);
  const cut = splitIdx > 0 && splitIdx < text.length - 200 ? splitIdx : midpoint;
  return [text.slice(0, cut).trim(), text.slice(cut).trim()].filter(Boolean);
}

async function runSingleGeminiChunkExtraction(
  chunkText: string,
  input: AiRankingExtractInput,
  apiKey: string,
  targetTopN: number,
): Promise<{
  asOfDate: string | null;
  entries: Array<
    ExternalRankingEntryInput & {
      player_name_normalized: string;
      country_code: string;
    }
  >;
  usedAi: boolean;
  error: string | null;
}> {
  const prompt = [
    'Bạn là trình trích xuất dữ liệu Bảng xếp hạng Pickleball chuẩn xác.',
    `Nguồn: ${input.sourceName} (${input.sourceUrl || 'manual'})`,
    `Nội dung: ${input.categoryKey}`,
    `Kiểu điểm: ${input.metricType === 'rating' ? 'Chỉ số DUPR (số thập phân 2.000–8.000)' : 'Điểm tích lũy (số nguyên >= 0)'}`,
    `Trích xuất ĐẦY ĐỦ từ hạng 1 đến hạng ${targetTopN} (không rút gọn, không bỏ qua dòng giữa).`,
    'Trả về JSON THUẦN đúng schema:',
    '{"as_of_date":"YYYY-MM-DD hoặc null","entries":[{"rank":1,"player_name":"...","country_code":"VN","club_or_region":"... hoặc null","score_value":6.32,"profile_url":"... hoặc null","avatar_url":"... hoặc null"}]}',
    'TUYỆT ĐỐI không bịa thêm VĐV không có trong văn bản gốc.',
    '',
    chunkText.slice(0, 26000),
  ].join('\n');

  let lastError = '';

  // 1. Primary: Gemini Interactions API (gemini-3.5-flash-lite)
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model: 'gemini-3.5-flash-lite',
        input: prompt,
        generation_config: {
          temperature: 0.1,
          max_output_tokens: 8192,
          response_mime_type: 'application/json',
        },
      }),
    });

    if (res.ok) {
      const json = await res.json();
      const text = extractGeminiInteractionsText(json);
      if (text) {
        const normalized = normalizeGeminiPayload(
          text,
          input.metricType,
          input.defaultCountry,
        );
        if (normalized.entries.length >= 1) {
          return { ...normalized, usedAi: true, error: null };
        }
      }
    } else {
      lastError = `Interactions HTTP ${res.status}`;
    }
  } catch (err: unknown) {
    lastError = err instanceof Error ? err.message : 'Interactions error';
  }

  // 2. Fallback: gemini-2.5-flash generateContent
  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
          },
        }),
      },
    );

    if (res.ok) {
      const json = await res.json();
      const text = extractGenerateContentText(json);
      if (text) {
        const normalized = normalizeGeminiPayload(
          text,
          input.metricType,
          input.defaultCountry,
        );
        if (normalized.entries.length >= 1) {
          return { ...normalized, usedAi: true, error: null };
        }
      }
    } else {
      lastError = `${lastError ? `${lastError}; ` : ''}generateContent HTTP ${res.status}`;
    }
  } catch (err: unknown) {
    lastError = `${lastError ? `${lastError}; ` : ''}${err instanceof Error ? err.message : 'AI fallback error'}`;
  }

  return { asOfDate: null, entries: [], usedAi: false, error: lastError || null };
}

/**
 * Extracts structured ranking entries from copied text or stripped web HTML using Gemini Flash,
 * supporting long Top 50 payloads via parallel 2-chunk splitting and never truncating below
 * a valid deterministic parse.
 */
export async function extractRankingsWithGemini(
  input: AiRankingExtractInput,
): Promise<AiRankingExtractResult> {
  const targetTopN = Math.max(10, Math.min(input.targetTopN ?? 50, 200));
  const deterministic = parseRawRankingTable(
    input.rawContent,
    input.metricType,
    input.defaultCountry,
  );
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();

  if (!apiKey) {
    return {
      asOfDate: null,
      entries: deterministic.entries,
      usedAi: false,
      aiError: null,
      warnings: deterministic.warnings,
    };
  }

  const cleanedText = cleanContentForGemini(input.rawContent);
  const chunks = splitContentIntoBalancedChunks(cleanedText, 25000);
  const chunkResults = await Promise.all(
    chunks.map((chunk) => runSingleGeminiChunkExtraction(chunk, input, apiKey, targetTopN)),
  );

  let aiEntries: Array<
    ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
  > = [];
  let asOfDate: string | null = null;
  let usedAi = false;
  const errors: string[] = [];

  for (const res of chunkResults) {
    if (res.usedAi && res.entries.length > 0) {
      usedAi = true;
      aiEntries = mergeRankingEntryPages(aiEntries, res.entries, targetTopN);
      if (!asOfDate && res.asOfDate) asOfDate = res.asOfDate;
    } else if (res.error) {
      errors.push(res.error);
    }
  }

  // Never lose valid deterministic rows when deterministic parser already extracted >= 10
  if (deterministic.entries.length >= 10 && aiEntries.length < deterministic.entries.length) {
    const merged = mergeRankingEntryPages(aiEntries, deterministic.entries, targetTopN);
    return {
      asOfDate,
      entries: merged,
      usedAi,
      aiError: errors.length > 0 ? errors.join('; ') : null,
      warnings: deterministic.warnings,
    };
  }

  if (aiEntries.length >= 3) {
    return {
      asOfDate,
      entries: aiEntries,
      usedAi: true,
      aiError: null,
      warnings: [],
    };
  }

  return {
    asOfDate: null,
    entries: deterministic.entries,
    usedAi: false,
    aiError: errors.join('; ') || 'Không trích xuất được dữ liệu qua AI',
    warnings: deterministic.warnings,
  };
}
