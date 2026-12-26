import { NextResponse } from 'next/server';
import {
  cleanZaloDisplayName,
  parseZaloPollTextInput,
  type ParsedZaloPollResult,
  type ZaloPollOptionParsed,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

const GEMINI_ZALO_POLL_SCHEMA = {
  type: 'object',
  properties: {
    suggestedTitle: { type: 'string', nullable: true },
    suggestedDate: { type: 'string', nullable: true },
    suggestedStartTime: { type: 'string', nullable: true },
    suggestedEndTime: { type: 'string', nullable: true },
    isOverviewOnlyWithoutVoterNames: { type: 'boolean' },
    options: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          voteCountShown: { type: 'integer', nullable: true },
          voters: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['label', 'voters'],
      },
    },
  },
  required: ['options', 'isOverviewOnlyWithoutVoterNames'],
};

function extractInteractionOutputText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const obj = payload as Record<string, unknown>;
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  const outputs = Array.isArray(obj.outputs) ? obj.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i -= 1) {
    const item = outputs[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text === 'string' && rec.text.trim()) {
      return rec.text.trim();
    }
    const content = Array.isArray(rec.content) ? rec.content : [];
    for (const part of content) {
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
        const txt = String((part as { text: string }).text).trim();
        if (txt) return txt;
      }
    }
  }
  return '';
}

function extractGenerateContentText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = Array.isArray((payload as { candidates?: unknown }).candidates)
    ? ((payload as { candidates: Array<Record<string, unknown>> }).candidates)
    : [];
  const first = candidates[0];
  const content = first?.content as { parts?: Array<{ text?: string }> } | undefined;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function sanitizeParsedPoll(raw: unknown): ParsedZaloPollResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const options: ZaloPollOptionParsed[] = [];

  for (const item of rawOptions) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = String(rec.label ?? '').trim() || 'Danh sách Zalo';
    const rawVoters = Array.isArray(rec.voters) ? rec.voters : [];
    const voters = rawVoters
      .map((v) => cleanZaloDisplayName(String(v ?? '')))
      .filter((v) => v.length >= 2);
    const voteCountShown =
      typeof rec.voteCountShown === 'number' && Number.isFinite(rec.voteCountShown)
        ? Math.max(0, Math.round(rec.voteCountShown))
        : null;

    options.push({ label, voteCountShown, voters });
  }

  const totalVoters = options.reduce((sum, o) => sum + o.voters.length, 0);
  const totalCountShown = options.reduce((sum, o) => sum + (o.voteCountShown ?? 0), 0);
  const flag =
    Boolean(obj.isOverviewOnlyWithoutVoterNames) ||
    (totalVoters === 0 && (totalCountShown > 0 || options.length > 0));

  const strOrNull = (val: unknown): string | null => {
    const s = typeof val === 'string' ? val.trim() : '';
    return s && s.toLowerCase() !== 'null' ? s : null;
  };

  return {
    suggestedTitle: strOrNull(obj.suggestedTitle),
    suggestedDate: strOrNull(obj.suggestedDate),
    suggestedStartTime: strOrNull(obj.suggestedStartTime),
    suggestedEndTime: strOrNull(obj.suggestedEndTime),
    options,
    isOverviewOnlyWithoutVoterNames: flag,
  };
}

function safeParseJson(text: string): unknown {
  const cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiVisionForZaloPoll(
  images: Array<{ base64: string; mimeType: string }>,
): Promise<{ result: ParsedZaloPollResult; modelUsed: string }> {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }

  const todayYear = new Date().getFullYear();
  const promptText = [
    'Bạn là hệ thống OCR & bóc tách ảnh chụp Bình chọn Zalo (Zalo Poll) cho PickGo.',
    `Năm mặc định nếu tiêu đề chỉ ghi ngày/tháng (vd 26/12): ${todayYear}.`,
    '',
    'NHIỆM VỤ: Đọc TẤT CẢ ảnh chụp màn hình Zalo Poll được gửi kèm (có thể gồm ảnh khung Poll tổng quát và/hoặc ảnh danh sách tên người bình chọn của từng phương án) và trả về DUY NHẤT JSON đúng schema.',
    'QUY TẮC BẮT BUỘC:',
    '1. `suggestedTitle`: Tiêu đề Poll (bỏ dấu chấm than thừa ở cuối, vd "Social 365 chiều 26/12"). Nếu không thấy để null.',
    '2. `suggestedDate`: Chuẩn "YYYY-MM-DD" (vd "2026-12-26"). Nếu không thấy để null.',
    '3. `suggestedStartTime`, `suggestedEndTime`: Chuẩn "HH:mm" (vd "12h-15h" -> "12:00", "15:00"). Nếu không thấy để null.',
    '4. `options`: Mảng các phương án bình chọn. Nếu nhiều ảnh thuộc cùng 1 phương án, GỘP chung tên `voters` và không làm mất tên nào.',
    '5. `voters`: CHỈ giữ tên hiển thị Zalo của người chơi (loại bỏ giờ vote kiểu 10:25, chữ "Đã bình chọn", nhãn số thứ tự). KHÔNG bịa tên nếu ảnh chỉ hiện thanh số lượng "4 người bình chọn / 10 người bình chọn".',
    '6. `isOverviewOnlyWithoutVoterNames`: Đặt `true` nếu ảnh chỉ là khung Poll tổng quát ngoài màn hình chat (chỉ thấy số người vote, KHÔNG thấy danh sách tên cụ thể của từng người).',
  ].join('\n');

  const attempts: string[] = [];

  // 1. Primary: Gemini Interactions API
  const interactionInput: Array<Record<string, unknown>> = [{ type: 'text', text: promptText }];
  for (const img of images) {
    interactionInput.push({
      type: 'image',
      data: img.base64,
      mime_type: img.mimeType,
    });
  }

  for (const model of ['gemini-3.8-flash', 'gemini-3.5-flash-lite']) {
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify({
          model,
          store: false,
          input: interactionInput,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: GEMINI_ZALO_POLL_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!res.ok) {
        attempts.push(`${model}: HTTP ${res.status}`);
        continue;
      }

      const payload = (await res.json()) as unknown;
      const jsonText = extractInteractionOutputText(payload);
      if (!jsonText) {
        attempts.push(`${model}: empty`);
        continue;
      }
      return {
        result: sanitizeParsedPoll(safeParseJson(jsonText)),
        modelUsed: model,
      };
    } catch (err) {
      attempts.push(`${model}: ${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
    }
  }

  // 2. Fallback: Gemini generateContent API
  const parts: Array<Record<string, unknown>> = [{ text: promptText }];
  for (const img of images) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    });
  }

  for (const model of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
              responseSchema: GEMINI_ZALO_POLL_SCHEMA,
            },
          }),
          signal: AbortSignal.timeout(25_000),
        },
      );

      if (!res.ok) {
        attempts.push(`${model}: HTTP ${res.status}`);
        continue;
      }

      const payload = (await res.json()) as unknown;
      const jsonText = extractGenerateContentText(payload);
      if (!jsonText) {
        attempts.push(`${model}: empty`);
        continue;
      }
      return {
        result: sanitizeParsedPoll(safeParseJson(jsonText)),
        modelUsed: model,
      };
    } catch (err) {
      attempts.push(`${model}: ${err instanceof Error ? err.message.slice(0, 60) : 'err'}`);
    }
  }

  throw new Error(`GEMINI_FAILED:${attempts.join(' | ')}`);
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ ok: false, error: 'UNAUTHORIZED' }, { status: 401 });
    }

    const formData = await request.formData();
    const clubId = String(formData.get('club_id') ?? '').trim();
    if (!UUID_RE.test(clubId)) {
      return NextResponse.json({ ok: false, error: 'INVALID_CLUB_ID' }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const [{ data: isStaff }, { data: isHost }, { data: isAdmin }, { data: hasVenueFeature }] = await Promise.all([
      db.rpc('is_club_staff', { p_club_id: clubId }),
      db.rpc('is_club_venue_host', { p_club_id: clubId }),
      db.rpc('is_platform_admin'),
      db.rpc('has_club_feature', { p_club_id: clubId, p_feature_key: 'venue_court_management' }),
    ]);

    if (!isStaff && !isHost && !isAdmin) {
      return NextResponse.json(
        { ok: false, error: 'FORBIDDEN_CLUB_STAFF_ONLY' },
        { status: 403 },
      );
    }

    if (hasVenueFeature !== true) {
      return NextResponse.json(
        {
          ok: false,
          code: 'FEATURE_REQUIRES_PRO',
          error: 'FEATURE_REQUIRES_PRO',
          message: 'Tính năng Cụm Sân & Điều Hành Xé Vé chỉ dành cho CLB Trả phí (Pro).',
        },
        { status: 403 },
      );
    }

    // Text paste mode (zero AI cost)
    const rawText = String(formData.get('raw_text') ?? '').trim();
    if (rawText) {
      const parsed = parseZaloPollTextInput(rawText);
      return NextResponse.json({
        ok: true,
        source: 'text',
        ...parsed,
        notice: parsed.isOverviewOnlyWithoutVoterNames
          ? "Đã đọc được khung giờ & nhóm trình của ca! Hãy bấm vào dòng 'X người bình chọn' trên Zalo, chụp ảnh danh sách tên rồi tải thêm để nhập đủ người chơi."
          : null,
      });
    }

    // Image OCR Vision mode
    const rawFiles = formData.getAll('images').filter((v): v is File => v instanceof File && v.size > 0);
    if (rawFiles.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Vui lòng tải ít nhất 1 ảnh chụp Poll Zalo hoặc dán danh sách chữ.' },
        { status: 400 },
      );
    }
    if (rawFiles.length > MAX_IMAGES) {
      return NextResponse.json(
        { ok: false, error: `Chỉ hỗ trợ tối đa ${MAX_IMAGES} ảnh mỗi lần quét.` },
        { status: 400 },
      );
    }

    if (!(process.env.GEMINI_API_KEY ?? '').trim()) {
      return NextResponse.json({
        ok: false,
        code: 'AI_UNAVAILABLE',
        fallbackToPaste: true,
        error:
          'Hệ thống AI đọc ảnh chưa được cấu hình (GEMINI_API_KEY). Bạn có thể chuyển sang tab "Dán chữ từ Zalo PC" để nhập ngay.',
      });
    }

    const encodedImages: Array<{ base64: string; mimeType: string }> = [];
    for (const file of rawFiles) {
      if (!file.type.startsWith('image/')) {
        return NextResponse.json(
          { ok: false, error: 'Chỉ chấp nhận tệp hình ảnh (PNG, JPG, WebP).' },
          { status: 400 },
        );
      }
      if (file.size > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Mỗi ảnh không được vượt quá 4 MB.' },
          { status: 400 },
        );
      }
      const buf = Buffer.from(await file.arrayBuffer());
      encodedImages.push({
        base64: buf.toString('base64'),
        mimeType: file.type || 'image/webp',
      });
    }

    const { result, modelUsed } = await callGeminiVisionForZaloPoll(encodedImages);

    return NextResponse.json({
      ok: true,
      source: 'vision',
      modelUsed,
      ...result,
      notice: result.isOverviewOnlyWithoutVoterNames
        ? "Đã đọc được khung giờ & nhóm trình của ca! Hãy bấm vào dòng 'X người bình chọn' trên Zalo, chụp ảnh danh sách tên rồi tải thêm để nhập đủ người chơi."
        : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PARSE_ERROR';
    console.error('[api/social/parse-zalo-poll] failed:', msg);
    if (msg === 'GEMINI_API_KEY_MISSING') {
      return NextResponse.json({
        ok: false,
        code: 'AI_UNAVAILABLE',
        fallbackToPaste: true,
        error:
          'Hệ thống AI đọc ảnh chưa sẵn sàng. Bạn vui lòng dùng tab "Dán chữ từ Zalo PC" để nhập nhanh.',
      });
    }
    return NextResponse.json(
      {
        ok: false,
        fallbackToPaste: true,
        error: 'Chưa đọc được ảnh Poll Zalo. Hãy thử chụp rõ nét hơn hoặc dùng tab "Dán chữ từ Zalo PC".',
      },
      { status: 500 },
    );
  }
}
