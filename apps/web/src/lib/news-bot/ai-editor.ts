import { detectDaNangLocation, refineRegionScope } from './rss-fetcher';
import type {
  AiEditedNewsPayload,
  NewsCategory,
  NewsEventMeta,
  NewsRegionScope,
} from './types';

export interface EditorialInput {
  rawTitle: string;
  rawExcerpt: string;
  sourceName: string;
  sourceUrl?: string | null;
  defaultRegion: NewsRegionScope;
  precomputedEventMeta?: NewsEventMeta;
}

const VALID_CATEGORIES = new Set<NewsCategory>([
  'hot',
  'tournament',
  'registration',
  'tips',
]);

const VALID_REGIONS = new Set<NewsRegionScope>([
  'danang',
  'vietnam',
  'international',
]);

function clampTitle(raw: string, maxChars = 80): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function clampBulletWords(raw: string, maxWords = 22): string {
  const cleaned = raw
    .replace(/^[-•*▪\d.)\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length <= maxWords) return cleaned;
  return `${words.slice(0, maxWords).join(' ')}…`;
}

function extractCleanVenueName(combinedText: string): string | null {
  const match = combinedText.match(
    /(?:[Cc]ụm sân|[Nn]hà thi đấu|[Cc]ung thể thao|[Ss]ân [Pp]ickleball)\s+([A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂĐĨŨƠƯẠ-Ỹ0-9][^\n,.;:!?()]{1,42})/,
  );
  if (!match) return null;

  const full = match[0].replace(/\s+/g, ' ').trim();
  const capturedTail = match[1] ?? '';

  // Reject prose/headline clauses wrongly captured right after "sân pickleball ..."
  if (
    /^(?:Người|VĐV|Tay|Giải|Các|Những|Sau|Khi|Tại|Ở|Cộng|Phong|Và|Hoặc)\b/.test(
      capturedTail,
    ) ||
    /(?:nhập viện|vô địch|khởi tranh|tạo ra|chia sẻ|thống trị|cú ngã)/i.test(
      capturedTail,
    )
  ) {
    return null;
  }

  if (full.length <= 36) return full;
  const sliced = full.slice(0, 36);
  const lastSpace = sliced.lastIndexOf(' ');
  return lastSpace >= 12 ? sliced.slice(0, lastSpace).trim() : null;
}

/**
 * Extracts structured tournament/event clues (date, venue, location, fee, skill level)
 * via lightweight Vietnamese/English regex rules for fallback and enrichment.
 */
export function extractRuleBasedEventMeta(
  combinedText: string,
  region: NewsRegionScope,
  seed?: NewsEventMeta,
): NewsEventMeta {
  const dateMatch =
    combinedText.match(
      /\b(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?(?:\s*[-–đến]+\s*\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)?)\b/i,
    )?.[1] ??
    combinedText.match(/\b(tháng\s*\d{1,2}\/\d{4})\b/i)?.[1] ??
    null;

  const rawFeeToken =
    combinedText.match(
      /(?:lệ phí|phí tham gia|phí đăng ký|entry fee)[:\s]*([^\n,.;]{3,32})/i,
    )?.[1] ??
    combinedText.match(
      /\b(\d+(?:[.,]\d{3})*(?:\s*(?:k|nghìn|ngàn|triệu|vnđ|vnd)|đ)(?:\s*\/\s*(?:người|vđv|đôi|cặp))?)(?=$|[\s,.;:)\]/!?-])/i,
    )?.[1] ??
    null;

  const feeMatch =
    rawFeeToken && !/^(?:19|20)\d{2}\s*đ$/i.test(rawFeeToken.trim())
      ? rawFeeToken.trim()
      : null;

  const venueMatch = extractCleanVenueName(combinedText);

  const skillMatch =
    combinedText.match(
      /\b((?:DUPR|trình|hạng|nội dung)\s*\d\.\d(?:\s*[-–+]\s*\d\.\d)?|Newbie|Open|Pro)\b/i,
    )?.[1] ?? null;

  const inferredLocation =
    seed?.location ??
    (detectDaNangLocation(combinedText)
      ? 'Đà Nẵng'
      : region === 'vietnam'
        ? 'Việt Nam'
        : null);

  return {
    event_date: seed?.event_date ?? (dateMatch ? dateMatch.trim() : null),
    location: inferredLocation,
    venue_name: seed?.venue_name ?? venueMatch,
    fee: seed?.fee ?? feeMatch,
    registration_url: seed?.registration_url ?? null,
    skill_requirement: seed?.skill_requirement ?? (skillMatch ? skillMatch.trim() : null),
  };
}

export function classifyCategoryByRules(text: string): NewsCategory {
  const lower = text.toLowerCase();
  if (
    /mở đăng ký|đăng ký ngay|hạn đăng ký|link đăng ký|nhận đơn|lệ phí|registration open|sign up/.test(
      lower,
    )
  ) {
    return 'registration';
  }
  if (
    /kỹ thuật|chiến thuật|hướng dẫn|mẹo|cách đánh|luật|drill|tips|how to|strategy|third shot|dink|kitchen/.test(
      lower,
    ) &&
    !/vô địch giải|khởi tranh giải/.test(lower)
  ) {
    return 'tips';
  }
  if (
    /giải|tournament|cup|open|championship|ppa tour|major league pickleball|\bmlp\b|pvna|vòng loại|chung kết/.test(
      lower,
    )
  ) {
    return 'tournament';
  }
  return 'hot';
}

/**
 * Deterministic copyright-safe fallback briefing builder (used when `GEMINI_API_KEY`
 * is unconfigured or unreachable so PickGo News Bot NEVER crashes).
 */
export function buildFallbackNewsBrief(input: EditorialInput): AiEditedNewsPayload {
  const combined = `${input.rawTitle} ${input.rawExcerpt}`.trim();
  const region_scope = refineRegionScope(input.defaultRegion, combined);
  const category = classifyCategoryByRules(combined);
  const event_meta = extractRuleBasedEventMeta(
    combined,
    region_scope,
    input.precomputedEventMeta,
  );

  const isInternational = region_scope === 'international';
  const hasAsciiOnlyTitle = /^[\x00-\x7F]+$/.test(input.rawTitle);

  let title = clampTitle(input.rawTitle, 80);
  if (isInternational && hasAsciiOnlyTitle) {
    const tag =
      /ppa/i.test(combined)
        ? 'PPA Tour'
        : /mlp|major league/i.test(combined)
          ? 'MLP'
          : /dupr/i.test(combined)
            ? 'DUPR'
            : 'Quốc tế';
    title = clampTitle(`[${tag}] ${input.rawTitle}`, 80);
  }

  let bullets: [string, string, string];

  if (isInternational && hasAsciiOnlyTitle) {
    const termsFound = [
      'PPA Tour',
      'MLP',
      'DUPR',
      'Dink',
      'Kitchen',
      'Side-out',
      'Wildcard',
    ].filter((term) => new RegExp(term, 'i').test(combined));

    bullets = [
      clampBulletWords(
        `Cập nhật nổi bật từ làng Pickleball quốc tế do ${input.sourceName} đăng tải.`,
      ),
      clampBulletWords(
        event_meta.event_date
          ? `Lịch sự kiện ghi nhận: ${event_meta.event_date}${event_meta.location ? ` (${event_meta.location})` : ''}.`
          : 'Diễn biến mới nhất thu hút sự quan tâm của cộng đồng VĐV chuyên nghiệp.',
      ),
      clampBulletWords(
        termsFound.length > 0
          ? `Tâm điểm xoay quanh ${termsFound.slice(0, 3).join(', ')}; bấm đọc bài gốc để xem chi tiết.`
          : 'Bấm "Đọc bài gốc" để xem trọn vẹn phân tích và thông số từ nguồn quốc tế.',
      ),
    ];
  } else {
    const sentences = input.rawExcerpt
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 16);

    const b1 = clampBulletWords(
      sentences[0] || `Thông tin mới từ ${input.sourceName}: ${input.rawTitle}.`,
    );
    const b2 = clampBulletWords(
      event_meta.event_date || event_meta.venue_name || event_meta.location
        ? `Thời gian & địa điểm: ${[event_meta.event_date, event_meta.venue_name, event_meta.location].filter(Boolean).join(' • ')}.`
        : sentences[1] ||
            `Khu vực trọng tâm: ${region_scope === 'danang' ? 'Cộng đồng Pickleball Đà Nẵng' : 'Phong trào Pickleball Việt Nam'}.`,
    );
    const b3 = clampBulletWords(
      event_meta.fee || event_meta.skill_requirement
        ? `Thông tin VĐV: ${[event_meta.fee ? `Lệ phí ${event_meta.fee}` : null, event_meta.skill_requirement ? `Trình độ ${event_meta.skill_requirement}` : null].filter(Boolean).join(' • ')}.`
        : sentences[2] || `Nguồn tin tổng hợp từ ${input.sourceName}, xem chi tiết tại bài gốc.`,
    );

    bullets = [
      b1 || 'Cập nhật tin tức Pickleball mới nhất trên PickGo.',
      b2 || `Nguồn công bố: ${input.sourceName}.`,
      b3 || 'Nhấn "Đọc bài gốc" để theo dõi đầy đủ nội dung chi tiết.',
    ];
  }

  let hot_score = 58;
  if (region_scope === 'danang') hot_score += 18;
  if (category === 'registration') hot_score += 16;
  else if (category === 'tournament') hot_score += 10;
  if (/ppa tour|pvna|open|vô địch/i.test(combined)) hot_score += 8;
  hot_score = Math.min(98, Math.max(25, hot_score));

  return {
    title,
    summary_bullets: bullets,
    category,
    region_scope,
    hot_score,
    event_meta,
    used_ai: false,
  };
}

const GEMINI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Tiêu đề tiếng Việt gọn sắc, hấp dẫn, tối đa 80 ký tự.',
    },
    summary_bullets: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Đúng 3 gạch đầu dòng tiếng Việt ngắn gọn (mỗi ý tối đa 22 từ): 1) Sự kiện gì, 2) Ở đâu / khi nào, 3) Điểm đáng chú ý nhất.',
    },
    category: {
      type: 'string',
      enum: ['hot', 'tournament', 'registration', 'tips'],
    },
    region_scope: {
      type: 'string',
      enum: ['danang', 'vietnam', 'international'],
    },
    hot_score: {
      type: 'integer',
      description: 'Điểm độ nóng từ 1 đến 100 (>=80 cho giải mở đăng ký hoặc giải lớn Đà Nẵng/PPA).',
    },
    event_meta: {
      type: 'object',
      properties: {
        event_date: { type: 'string' },
        location: { type: 'string' },
        venue_name: { type: 'string' },
        fee: { type: 'string' },
        registration_url: { type: 'string' },
        skill_requirement: { type: 'string' },
      },
    },
  },
  required: ['title', 'summary_bullets', 'category', 'region_scope', 'hot_score'],
};

function extractInteractionOutputText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  // Check Interactions API `steps` array (`type: "model_output"`)
  if (Array.isArray(obj.steps)) {
    for (let i = obj.steps.length - 1; i >= 0; i--) {
      const step = obj.steps[i] as Record<string, unknown> | null;
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const texts = step.content
          .map((c) =>
            c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string'
              ? (c as { text: string }).text
              : '',
          )
          .filter(Boolean);
        if (texts.length > 0) return texts.join('\n').trim();
      }
    }
  }
  // Also handle `outputs` if present
  if (Array.isArray(obj.outputs)) {
    for (let i = obj.outputs.length - 1; i >= 0; i--) {
      const out = obj.outputs[i] as { text?: unknown } | null;
      if (typeof out?.text === 'string' && out.text.trim()) {
        return out.text.trim();
      }
    }
  }
  return null;
}

function extractGenerateContentText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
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

type RawAiEditorialJson = Partial<{
  title: string;
  summary_bullets: string[];
  category: NewsCategory;
  region_scope: NewsRegionScope;
  hot_score: number;
  event_meta: NewsEventMeta;
}>;

function normalizeAiEditorialResponse(
  rawJsonText: string,
  input: EditorialInput,
): AiEditedNewsPayload {
  const parsed = JSON.parse(rawJsonText) as RawAiEditorialJson;
  const fallback = buildFallbackNewsBrief(input);
  const combinedText = `${input.rawTitle} ${input.rawExcerpt} ${parsed.title ?? ''}`;

  const rawBullets = Array.isArray(parsed.summary_bullets)
    ? parsed.summary_bullets
        .map((b) => (typeof b === 'string' ? clampBulletWords(b, 22) : ''))
        .filter(Boolean)
    : [];

  const finalBullets: [string, string, string] = [
    rawBullets[0] || fallback.summary_bullets[0],
    rawBullets[1] || fallback.summary_bullets[1],
    rawBullets[2] || fallback.summary_bullets[2],
  ];

  const parsedRegion =
    parsed.region_scope && VALID_REGIONS.has(parsed.region_scope)
      ? parsed.region_scope
      : fallback.region_scope;
  const finalRegion = refineRegionScope(parsedRegion, combinedText);

  const finalCategory =
    parsed.category && VALID_CATEGORIES.has(parsed.category)
      ? parsed.category
      : fallback.category;

  const rawScore = Number(parsed.hot_score);
  const finalScore = Number.isFinite(rawScore)
    ? Math.min(100, Math.max(1, Math.round(rawScore)))
    : fallback.hot_score;

  const aiMeta = parsed.event_meta ?? {};
  const mergedMeta: NewsEventMeta = {
    event_date: aiMeta.event_date?.trim() || fallback.event_meta.event_date || null,
    location: aiMeta.location?.trim() || fallback.event_meta.location || null,
    venue_name: aiMeta.venue_name?.trim() || fallback.event_meta.venue_name || null,
    fee: aiMeta.fee?.trim() || fallback.event_meta.fee || null,
    registration_url:
      aiMeta.registration_url?.trim() || fallback.event_meta.registration_url || null,
    skill_requirement:
      aiMeta.skill_requirement?.trim() || fallback.event_meta.skill_requirement || null,
  };

  return {
    title: parsed.title?.trim() ? clampTitle(parsed.title, 80) : fallback.title,
    summary_bullets: finalBullets,
    category: finalCategory,
    region_scope: finalRegion,
    hot_score: finalScore,
    event_meta: mergedMeta,
    used_ai: true,
    ai_error: null,
  };
}

/**
 * Summarizes, classifies, and translates Pickleball news into a 15-second 3-bullet
 * Vietnamese briefing using Gemini Interactions API (`gemini-3.5-flash-lite`) with automatic
 * fallback to `gemini-2.5-flash:generateContent`, then deterministic extraction if offline.
 */
export async function summarizeNewsWithAiEditor(
  input: EditorialInput,
): Promise<AiEditedNewsPayload> {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      ...buildFallbackNewsBrief(input),
      ai_error: 'GEMINI_API_KEY chưa được cấu hình',
    };
  }

  const prompt = [
    'Bạn là Biên tập viên Thể thao Pickleball của nền tảng PickGo (Việt Nam).',
    'NHIỆM VỤ: Tóm tắt bản tin dưới đây thành JSON chuẩn tiếng Việt tự nhiên, súc tích để VĐV đọc xong trong 15 giây.',
    'NGUYÊN TẮC BẢN QUYỀN & CHUYÊN MÔN:',
    '- TUYỆT ĐỐI KHÔNG chép nguyên văn câu dài từ bài báo gốc; hãy diễn đạt lại cô đọng.',
    '- `title`: Tiêu đề tiếng Việt gọn, sắc nét, tối đa 80 ký tự.',
    '- `summary_bullets`: Mảng ĐÚNG 3 câu ngắn (mỗi câu tối đa 22 từ) trả lời: (1) Sự kiện/tin tức gì, (2) Diễn ra ở đâu & khi nào, (3) Điểm đáng chú ý nhất.',
    '- Nếu nguồn tiếng Anh (Quốc tế): dịch mượt sang tiếng Việt nhưng GIỮ NGUYÊN các thuật ngữ chuẩn Pickleball: PPA Tour, MLP, DUPR, Dink, Kitchen, Side-out, Wildcard.',
    '- `region_scope`: "danang" | "vietnam" | "international". Nếu tin Việt Nam nhắc tới Đà Nẵng (Hải Châu, Sơn Trà, Liên Chiểu, Ngũ Hành Sơn, Cẩm Lệ, Thanh Khê, Hòa Vang, Tuyên Sơn...) thì BẮT BUỘC chọn "danang".',
    '- `category`: "hot" | "tournament" | "registration" | "tips".',
    '- `hot_score`: 1..100 (giải sắp mở đăng ký hoặc giải lớn tại Đà Nẵng / PPA Tour đạt >= 80).',
    '- `event_meta`: Bóc tách event_date, location, venue_name, fee, registration_url, skill_requirement nếu có.',
    '',
    `Khu vực gốc của nguồn: ${input.defaultRegion}`,
    `Tên nguồn: ${input.sourceName}`,
    input.sourceUrl ? `URL nguồn: ${input.sourceUrl}` : '',
    `Tiêu đề thô: ${input.rawTitle}`,
    `Nội dung/mô tả thô: ${input.rawExcerpt.slice(0, 1500)}`,
  ]
    .filter(Boolean)
    .join('\n');

  let lastError = '';

  // 1. Primary: Gemini Interactions API (gemini-3.5-flash-lite, header auth)
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: 'gemini-3.5-flash-lite',
        store: false,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: GEMINI_RESPONSE_SCHEMA,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (res.ok) {
      const rawJson = (await res.json()) as unknown;
      const textOut = extractInteractionOutputText(rawJson);
      if (textOut) {
        return normalizeAiEditorialResponse(textOut, input);
      }
      lastError = 'Interactions API trả về output rỗng';
    } else {
      const errBody = await res.text().catch(() => '');
      lastError = `Interactions HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Lỗi gọi Interactions API';
  }

  console.warn('[news-bot/ai-editor] Interactions API fallback:', lastError);

  // 2. Fallback: Gemini generateContent API (gemini-2.5-flash)
  try {
    const genRes = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: GEMINI_RESPONSE_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (genRes.ok) {
      const genJson = (await genRes.json()) as unknown;
      const genText = extractGenerateContentText(genJson);
      if (genText) {
        return normalizeAiEditorialResponse(genText, input);
      }
      lastError = 'generateContent trả về output rỗng';
    } else {
      const errBody = await genRes.text().catch(() => '');
      lastError = `generateContent HTTP ${genRes.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Lỗi gọi generateContent API';
  }

  console.error('[news-bot/ai-editor] Gemini summarization failed:', lastError);
  return {
    ...buildFallbackNewsBrief(input),
    ai_error: lastError,
  };
}
