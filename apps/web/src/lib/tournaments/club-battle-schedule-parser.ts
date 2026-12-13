import * as XLSX from 'xlsx';
import {
  normalizeTimeHHMM,
  stripVietnameseDiacriticsLower,
  type ClubBattleImportRosterPlayer,
  type RawImportedClubBattleMatch,
} from '@tournament-os/engine';

export interface SpreadsheetParseOutcome {
  usedDeterministic: boolean;
  rawMatches: RawImportedClubBattleMatch[];
  markdownTable: string;
}

const GEMINI_SCHEDULE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          matchOrder: { type: 'integer' },
          category: { type: 'string', enum: ['MD', 'WD', 'XD', 'MS', 'WS'] },
          time: { type: 'string' },
          courtName: { type: 'string' },
          teamAPlayers: { type: 'array', items: { type: 'string' } },
          teamBPlayers: { type: 'array', items: { type: 'string' } },
          label: { type: 'string' },
        },
        required: ['category', 'time', 'courtName', 'teamAPlayers', 'teamBPlayers'],
      },
    },
  },
  required: ['matches'],
};

function cleanCellText(val: unknown): string {
  return String(val ?? '').replace(/\r\n/g, '\n').trim();
}

export function splitPairNames(raw: string): string[] {
  const cleaned = cleanCellText(raw)
    .replace(/\s*\+\s*/g, '|')
    .replace(/\s*\/\s*/g, '|')
    .replace(/\s*&\s*/g, '|')
    .replace(/\s*[,;]\s*/g, '|')
    .replace(/\s*[-–—]\s*/g, '|');
  return cleaned
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

function detectCategoryPrefix(text: string): { category: string | null; rest: string } {
  const trimmed = cleanCellText(text);
  const m =
    /^(?:\[?\s*)?(Đôi\s*nam\s*nữ|Đôi\s*nam\s*-\s*nữ|Nam\s*nữ|Hỗn\s*hợp|Đôi\s*nam|Đôi\s*nữ|Đơn\s*nam|Đơn\s*nữ|MD|WD|XD|MS|WS)(?:\s*\]?)\s*[:\-–•\n]\s*([\s\S]+)$/i.exec(
      trimmed,
    );
  if (m && m[1] && m[2]) {
    return { category: m[1].trim(), rest: m[2].trim() };
  }
  return { category: null, rest: trimmed };
}

function parseVersusCell(cellText: string): {
  category: string | null;
  left: string[];
  right: string[];
} | null {
  const cleaned = cleanCellText(cellText);
  if (!cleaned) return null;
  const norm = stripVietnameseDiacriticsLower(cleaned);
  if (norm.includes('team battle') || norm.includes('rally 75') || norm.includes('giai lao')) {
    return null;
  }

  const { category, rest } = detectCategoryPrefix(cleaned);
  const vsMatch = /^([\s\S]+?)(?:\s+|\n)(?:vs\.?|gặp|đối\s*đầu)(?:\s+|\n)([\s\S]+)$/i.exec(rest);
  if (!vsMatch || !vsMatch[1] || !vsMatch[2]) return null;

  const left = splitPairNames(vsMatch[1].replace(/\n+/g, ' '));
  const right = splitPairNames(vsMatch[2].replace(/\n+/g, ' '));
  if (left.length === 0 || right.length === 0) return null;
  return { category, left, right };
}

function toCompactMarkdownTable(rows: string[][], maxRows = 120): string {
  const nonEmpty = rows
    .filter((r) => r.some((cell) => cell.trim().length > 0))
    .slice(0, maxRows);
  if (nonEmpty.length === 0) return '';
  const maxCols = Math.min(
    14,
    nonEmpty.reduce((acc, r) => Math.max(acc, r.length), 0),
  );
  const lines = nonEmpty.map((r) => {
    const padded = Array.from({ length: maxCols }, (_, i) =>
      (r[i] ?? '').replace(/\|/g, '/').replace(/\n+/g, ' ; ').trim(),
    );
    return `| ${padded.join(' | ')} |`;
  });
  return lines.join('\n');
}

export function parseExcelOrCsvToClubBattleMatches(
  buffer: Buffer,
  _filename?: string,
): SpreadsheetParseOutcome {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const preferredSheetName =
    wb.SheetNames.find((s) => stripVietnameseDiacriticsLower(s).includes('lich')) ??
    wb.SheetNames.find((s) => !stripVietnameseDiacriticsLower(s).includes('danh_sach')) ??
    wb.SheetNames[0];

  if (!preferredSheetName) {
    return { usedDeterministic: false, rawMatches: [], markdownTable: '' };
  }

  const sheet = wb.Sheets[preferredSheetName];
  if (!sheet) {
    return { usedDeterministic: false, rawMatches: [], markdownTable: '' };
  }

  const rawGrid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });
  const grid = rawGrid.map((row) =>
    Array.isArray(row) ? row.map((c) => cleanCellText(c)) : [],
  );
  const markdownTable = toCompactMarkdownTable(grid);

  // Strategy A: Standard tabular row sheet (Nội dung / Sân / Giờ / Đội A / Đội B or Trận đấu)
  let headerRowIdx = -1;
  const colIdx = {
    order: -1,
    cat: -1,
    court: -1,
    time: -1,
    sideA: -1,
    sideB: -1,
    versus: -1,
  };

  for (let r = 0; r < Math.min(10, grid.length); r++) {
    const row = grid[r] ?? [];
    const normRow = row.map((cell) => stripVietnameseDiacriticsLower(cell));
    const hasTime = normRow.findIndex(
      (c) => c === 'gio' || c.includes('gio dau') || c.includes('khung gio') || c === 'time',
    );
    const hasSideA = normRow.findIndex(
      (c) =>
        c.includes('doi a') ||
        c.includes('doi 1') ||
        c.includes('clb a') ||
        c.includes('ben a') ||
        c.includes('team a') ||
        c.includes('nhat thuc'),
    );
    const hasSideB = normRow.findIndex(
      (c) =>
        c.includes('doi b') ||
        c.includes('doi 2') ||
        c.includes('clb b') ||
        c.includes('ben b') ||
        c.includes('team b') ||
        c.includes('cuong phong'),
    );
    const hasVersus = normRow.findIndex((c) => c === 'tran dau' || c === 'cap dau');
    const hasCourt = normRow.findIndex((c) => c === 'san' || c.includes('ten san') || c === 'court');

    if (hasTime >= 0 && ((hasSideA >= 0 && hasSideB >= 0) || (hasCourt >= 0 && hasVersus >= 0))) {
      headerRowIdx = r;
      colIdx.time = hasTime;
      colIdx.court = hasCourt;
      colIdx.sideA = hasSideA;
      colIdx.sideB = hasSideB;
      colIdx.versus = hasVersus;
      colIdx.cat = normRow.findIndex((c) => c.includes('noi dung') || c.includes('the loai') || c === 'category');
      colIdx.order = normRow.findIndex((c) => c === 'stt' || c === 'tran' || c === '#');
      break;
    }
  }

  if (headerRowIdx >= 0) {
    const parsed: RawImportedClubBattleMatch[] = [];
    for (let r = headerRowIdx + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      if (row.every((c) => !c)) continue;
      const fullNorm = stripVietnameseDiacriticsLower(row.join(' '));
      if (fullNorm.includes('team battle') || fullNorm.includes('rally 75')) continue;

      const time = normalizeTimeHHMM(colIdx.time >= 0 ? row[colIdx.time] : '');
      const courtName = colIdx.court >= 0 ? row[colIdx.court] ?? '' : '';
      let cat = colIdx.cat >= 0 ? row[colIdx.cat] ?? '' : '';
      let teamAPlayers: string[] = [];
      let teamBPlayers: string[] = [];

      if (colIdx.sideA >= 0 && colIdx.sideB >= 0) {
        teamAPlayers = splitPairNames(row[colIdx.sideA] ?? '');
        teamBPlayers = splitPairNames(row[colIdx.sideB] ?? '');
      } else if (colIdx.versus >= 0) {
        const vs = parseVersusCell(row[colIdx.versus] ?? '');
        if (vs) {
          if (!cat && vs.category) cat = vs.category;
          teamAPlayers = vs.left;
          teamBPlayers = vs.right;
        }
      }

      if (teamAPlayers.length === 0 || teamBPlayers.length === 0) continue;
      const rawOrder = colIdx.order >= 0 ? Number.parseInt(row[colIdx.order] ?? '', 10) : NaN;
      parsed.push({
        matchOrder: Number.isFinite(rawOrder) && rawOrder > 0 ? rawOrder : parsed.length + 1,
        category: cat || null,
        time,
        courtName,
        teamAPlayers,
        teamBPlayers,
      });
    }

    if (parsed.length > 0) {
      return { usedDeterministic: true, rawMatches: parsed, markdownTable };
    }
  }

  // Strategy B: Matrix sheet (`Giờ` column + `Sân 1`, `Sân 2`, `Sân 3`... columns)
  for (let r = 0; r < Math.min(10, grid.length); r++) {
    const row = grid[r] ?? [];
    const courtCols: Array<{ col: number; name: string }> = [];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c] ?? '';
      const norm = stripVietnameseDiacriticsLower(cell);
      if (/^(?:san|court)\s*\d+/.test(norm)) {
        courtCols.push({ col: c, name: cell.trim() });
      }
    }
    if (courtCols.length >= 2) {
      const timeCol = Math.max(
        0,
        row.findIndex((cell) => {
          const norm = stripVietnameseDiacriticsLower(cell);
          return norm.includes('gio') || norm.includes('luot') || norm === 'time';
        }),
      );
      const parsed: RawImportedClubBattleMatch[] = [];
      for (let rr = r + 1; rr < grid.length; rr++) {
        const dataRow = grid[rr] ?? [];
        const timeCell = dataRow[timeCol] ?? dataRow[0] ?? '';
        const time = normalizeTimeHHMM(timeCell);
        if (!time) continue;

        for (const cc of courtCols) {
          const cellVal = dataRow[cc.col] ?? '';
          const vs = parseVersusCell(cellVal);
          if (!vs) continue;
          parsed.push({
            matchOrder: parsed.length + 1,
            category: vs.category,
            time,
            courtName: cc.name,
            teamAPlayers: vs.left,
            teamBPlayers: vs.right,
          });
        }
      }
      if (parsed.length > 0) {
        return { usedDeterministic: true, rawMatches: parsed, markdownTable };
      }
    }
  }

  return { usedDeterministic: false, rawMatches: [], markdownTable };
}

function stripCodeFence(raw: string): string {
  const joined = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(joined);
  return fenced?.[1]?.trim() || joined;
}

function extractInteractionOutputText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return stripCodeFence(obj.output_text);
  }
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
        if (texts.length > 0) return stripCodeFence(texts.join('\n'));
      }
    }
  }
  if (Array.isArray(obj.outputs)) {
    for (let i = obj.outputs.length - 1; i >= 0; i--) {
      const out = obj.outputs[i] as { text?: unknown } | null;
      if (typeof out?.text === 'string' && out.text.trim()) {
        return stripCodeFence(out.text);
      }
    }
  }
  return null;
}

function extractGeminiJsonText(payload: unknown): string | null {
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
  if (texts.length === 0) return null;
  return stripCodeFence(texts.join('\n'));
}

function parseRawMatchesFromJsonText(jsonText: string): RawImportedClubBattleMatch[] {
  const parsed = JSON.parse(jsonText) as
    | { matches?: unknown[] }
    | Array<Record<string, unknown>>;
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.matches)
      ? parsed.matches
      : [];

  return rawList
    .map((item, idx) => {
      const obj = item as Record<string, unknown>;
      const aList = Array.isArray(obj.teamAPlayers)
        ? obj.teamAPlayers.map((x) => String(x ?? '').trim()).filter(Boolean)
        : typeof obj.teamAPlayers === 'string'
          ? splitPairNames(obj.teamAPlayers)
          : [];
      const bList = Array.isArray(obj.teamBPlayers)
        ? obj.teamBPlayers.map((x) => String(x ?? '').trim()).filter(Boolean)
        : typeof obj.teamBPlayers === 'string'
          ? splitPairNames(obj.teamBPlayers)
          : [];

      return {
        matchOrder: Number(obj.matchOrder) > 0 ? Number(obj.matchOrder) : idx + 1,
        category: typeof obj.category === 'string' ? obj.category : 'MD',
        time: typeof obj.time === 'string' ? obj.time : '',
        courtName: typeof obj.courtName === 'string' ? obj.courtName : '',
        teamAPlayers: aList,
        teamBPlayers: bList,
        label: typeof obj.label === 'string' ? obj.label : null,
      };
    })
    .filter((m) => (m.teamAPlayers?.length ?? 0) > 0 && (m.teamBPlayers?.length ?? 0) > 0);
}

export async function extractClubBattleScheduleWithGemini(params: {
  imageBase64?: string;
  mimeType?: string;
  spreadsheetMarkdown?: string;
  teamAName: string;
  teamBName: string;
  rosterA: ClubBattleImportRosterPlayer[];
  rosterB: ClubBattleImportRosterPlayer[];
  courts: Array<{ id: string; name: string }>;
  tournamentDate: string;
}): Promise<{
  rawMatches: RawImportedClubBattleMatch[];
  modelUsed: string;
}> {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY chưa được cấu hình trên server để đọc ảnh/AI.');
  }

  const rosterAText = params.rosterA.map((p) => p.name).join(', ') || '(chưa có roster)';
  const rosterBText = params.rosterB.map((p) => p.name).join(', ') || '(chưa có roster)';
  const courtsText = params.courts.map((c) => c.name).join(', ') || 'Sân 1, Sân 2, Sân 3';

  const systemPrompt = [
    'Bạn là hệ thống OCR & bóc tách Lịch thi đấu Pickleball chuẩn xác cho PickGo.',
    `Giải đấu Giao lưu 2 CLB: "${params.teamAName}" vs "${params.teamBName}" (Ngày: ${params.tournamentDate}).`,
    `Danh sách VĐV đội "${params.teamAName}": ${rosterAText}`,
    `Danh sách VĐV đội "${params.teamBName}": ${rosterBText}`,
    `Danh sách sân hiện có: ${courtsText}`,
    '',
    'NHIỆM VỤ: Đọc ảnh bảng lịch (dạng ma trận Giờ × Sân hoặc dạng danh sách từng dòng) / dữ liệu bảng và trích xuất TOÀN BỘ các trận Phần 1 (Đôi/Đơn) theo thứ tự thời gian & sân thành JSON `{ "matches": [...] }`.',
    'QUY TẮC BẮT BUỘC:',
    '1. `category` CHỈ chọn một trong 5 mã: `"MD"` (Đôi nam), `"WD"` (Đôi nữ), `"XD"` (Đôi nam nữ / Hỗn hợp), `"MS"` (Đơn nam), `"WS"` (Đơn nữ).',
    '2. `time`: Chuẩn hóa về `"HH:mm"` (ví dụ `"05:30"`, `"07:15"`). Nếu bảng ghi khoảng `"05:30 - 05:45"` hoặc `"05h30"`, lấy giờ bắt đầu `"05:30"`.',
    '3. `courtName`: Tên sân (ví dụ `"Sân 1"`, `"Sân 2"`, `"Sân 3"`). Với bảng ma trận, lấy tên sân từ tiêu đề cột tương ứng với ô trận đấu!',
    '4. `teamAPlayers` và `teamBPlayers`: Mảng tên từng VĐV của bên trái và bên phải dấu `"vs"`. Không gộp 2 VĐV thành 1 chuỗi (ví dụ `"Trúc – Tú"` phải tách thành `["Trúc", "Tú"]`). Giữ nguyên dấu tiếng Việt và biệt danh nếu có (vd `"Hằng Power"`, `"Tào"`, `"Tao"`, `"A Hiển"`).',
    '5. KHÔNG tự ý bỏ sót trận nào ở Phần 1; nhưng KHÔNG đưa dòng tiêu đề, giờ nghỉ hay trận `"Team Battle Rally 75 điểm"` (Phần 2) vào mảng `matches`.',
    '6. `matchOrder`: Đánh số nguyên liên tiếp `1, 2, 3...` theo đúng thứ tự trên lịch.',
  ].join('\n');

  const combinedPromptText = params.spreadsheetMarkdown
    ? `${systemPrompt}\n\nDỮ LIỆU BẢNG CẦN PHÂN TÍCH:\n${params.spreadsheetMarkdown.slice(0, 24000)}`
    : systemPrompt;

  const attempts: string[] = [];
  let hasInvalidKeyError = false;
  let hasRateLimitError = false;

  // 1. Primary: Gemini Interactions API (`gemini-3.8-flash` -> `gemini-3.5-flash-lite`)
  const interactionInput: Array<Record<string, unknown>> = [
    { type: 'text', text: combinedPromptText },
  ];
  if (params.imageBase64 && params.mimeType) {
    interactionInput.push({
      type: 'image',
      data: params.imageBase64,
      mime_type: params.mimeType,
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
            schema: GEMINI_SCHEDULE_RESPONSE_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (errBody.includes('API_KEY_INVALID') || errBody.includes('API key not valid')) {
          hasInvalidKeyError = true;
        }
        if (res.status === 429) hasRateLimitError = true;
        attempts.push(`${model}: HTTP ${res.status}`);
        continue;
      }

      const payload = (await res.json()) as unknown;
      const jsonText = extractInteractionOutputText(payload);
      if (!jsonText) {
        attempts.push(`${model}: empty output`);
        continue;
      }

      const cleaned = parseRawMatchesFromJsonText(jsonText);
      if (cleaned.length > 0) {
        return { rawMatches: cleaned, modelUsed: model };
      }
      attempts.push(`${model}: 0 matches`);
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 80) : 'request error';
      attempts.push(`${model}: ${msg}`);
    }
  }

  // 2. Fallback: Gemini generateContent API (`gemini-2.5-flash` -> `gemini-2.5-flash-lite`)
  const parts: Array<Record<string, unknown>> = [{ text: combinedPromptText }];
  if (params.imageBase64 && params.mimeType) {
    parts.push({
      inlineData: {
        mimeType: params.mimeType,
        data: params.imageBase64,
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
              responseSchema: GEMINI_SCHEDULE_RESPONSE_SCHEMA,
            },
          }),
          signal: AbortSignal.timeout(25_000),
        },
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (errBody.includes('API_KEY_INVALID') || errBody.includes('API key not valid')) {
          hasInvalidKeyError = true;
        }
        if (res.status === 429) hasRateLimitError = true;
        attempts.push(`${model}: HTTP ${res.status}`);
        continue;
      }

      const payload = (await res.json()) as unknown;
      const jsonText = extractGeminiJsonText(payload);
      if (!jsonText) {
        attempts.push(`${model}: empty output`);
        continue;
      }

      const cleaned = parseRawMatchesFromJsonText(jsonText);
      if (cleaned.length > 0) {
        return { rawMatches: cleaned, modelUsed: model };
      }
      attempts.push(`${model}: 0 matches`);
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 80) : 'request error';
      attempts.push(`${model}: ${msg}`);
    }
  }

  console.error('[club-battle-schedule-parser] Gemini attempts failed:', attempts.join(' | '));

  if (hasInvalidKeyError) {
    throw new Error(
      'GEMINI_API_KEY trên server không hợp lệ hoặc chưa kích hoạt. Vui lòng kiểm tra lại cấu hình biến môi trường.',
    );
  }
  if (hasRateLimitError) {
    throw new Error(
      'Hệ thống AI đang quá tải (HTTP 429). Vui lòng thử lại sau vài giây hoặc dùng file Excel.',
    );
  }
  throw new Error(
    `AI tạm thời lỗi (${attempts.join(', ')}). Vui lòng thử lại hoặc nhập qua file Excel.`,
  );
}
