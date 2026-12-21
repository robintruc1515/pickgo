import { NextResponse } from 'next/server';
import {
  getVietnamProvinceByCode,
  resolveVietnamProvince,
} from '@tournament-os/engine';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const preferredRegion = 'sin1';

const GEMINI_GEO_TIMEOUT_MS = 10_000;

async function inferVnProvinceWithGemini(
  playerName: string,
  apiKey: string,
): Promise<string | null> {
  if (!apiKey) return null;
  const prompt = `Tay vợt Pickleball Việt Nam "${playerName}" hiện sinh sống hoặc thi đấu đại diện cho tỉnh/thành phố nào của Việt Nam? Chỉ trả lời đúng tên 1 tỉnh/thành phố (ví dụ: "Hà Nội", "TP. Hồ Chí Minh", "Đà Nẵng", "Tây Ninh"). Nếu không chắc chắn, trả lời "UNKNOWN".`;

  for (const model of ['gemini-2.5-flash', 'gemini-2.0-flash']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: AbortSignal.timeout(GEMINI_GEO_TIMEOUT_MS),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }],
            generationConfig: { temperature: 0.0, maxOutputTokens: 64 },
          }),
        },
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? '')
        .join(' ')
        .trim();
      if (!text || /unknown/i.test(text)) return null;
      return text;
    } catch {
      // Fallback next model
    }
  }
  return null;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { ok: false, code: 'UNAUTHORIZED', error: 'Vui lòng đăng nhập Super Admin.' },
        { status: 401 },
      );
    }

    const { data: isAdmin } = await (
      supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown }>;
      }
    ).rpc('is_platform_admin');

    if (isAdmin !== true) {
      return NextResponse.json(
        {
          ok: false,
          code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY',
          error: 'Chỉ Super Admin mới được phép gắn tỉnh/miền VĐV Việt Nam.',
        },
        { status: 403 },
      );
    }

    const client = getSupabaseAdminClient() ?? supabase;
    const body = (await request.json().catch(() => ({}))) as {
      pro_player_id?: string;
      vn_province_code?: string | null;
      lock?: boolean;
      batch_size?: number;
      use_ai?: boolean;
    };

    // Single-player manual province override (strictly VN nationality only)
    if (body.pro_player_id) {
      const targetId = body.pro_player_id.trim();
      const rawProvCode = body.vn_province_code?.trim() || null;
      const prov = rawProvCode ? getVietnamProvinceByCode(rawProvCode) : null;
      if (rawProvCode && !prov) {
        return NextResponse.json(
          { ok: false, error: 'Mã tỉnh/thành không hợp lệ (34 tỉnh/thành chuẩn).' },
          { status: 400 },
        );
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: proMeta } = await (client as any)
        .from('external_pro_players')
        .select('id, country_code')
        .eq('id', targetId)
        .maybeSingle();

      if (!proMeta) {
        return NextResponse.json({ ok: false, error: 'Không tìm thấy hồ sơ VĐV.' }, { status: 404 });
      }
      const isVn = String((proMeta as { country_code?: string }).country_code ?? '').toUpperCase() === 'VN';
      if (prov && !isVn) {
        return NextResponse.json(
          { ok: false, error: 'Chỉ áp dụng gắn tỉnh/thành Việt Nam cho VĐV mang quốc tịch VN.' },
          { status: 400 },
        );
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: updErr } = await (client as any)
        .from('external_pro_players')
        .update({
          vn_province_code: isVn ? (prov?.code ?? null) : null,
          vn_region_code: isVn ? (prov?.regionCode ?? null) : null,
          location_locked: isVn ? body.lock !== false : false,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetId);

      if (updErr) {
        return NextResponse.json({ ok: false, error: updErr.message }, { status: 400 });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (client as any)
        .from('external_ranking_entries')
        .update({
          vn_province_code: isVn ? (prov?.code ?? null) : null,
          vn_region_code: isVn ? (prov?.regionCode ?? null) : null,
        })
        .eq('pro_player_id', targetId)
        .eq('country_code', 'VN');

      safeRevalidateTag(RANKINGS_CACHE_TAG);
      return NextResponse.json({
        ok: true,
        pro_player_id: targetId,
        vn_province_code: isVn ? (prov?.code ?? null) : null,
        vn_region_code: isVn ? (prov?.regionCode ?? null) : null,
        vn_province_name: isVn ? (prov?.name ?? null) : null,
        location_locked: isVn ? body.lock !== false : false,
      });
    }

    // Batch auto-tagging mode (default 20, max 30)
    const batchSize = Math.max(1, Math.min(body.batch_size ?? 20, 30));
    const useAi = body.use_ai !== false;
    const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: candidates, error: qErr } = await (client as any)
      .from('external_pro_players')
      .select('id, canonical_name, aliases, country_code')
      .eq('country_code', 'VN')
      .is('vn_province_code', null)
      .eq('location_locked', false)
      .order('updated_at', { ascending: false })
      .limit(batchSize);

    if (qErr) {
      return NextResponse.json({ ok: false, error: qErr.message }, { status: 500 });
    }

    const rows = (Array.isArray(candidates) ? candidates : []) as Array<{
      id: string;
      canonical_name: string;
      aliases?: string[] | null;
      country_code: string;
    }>;

    // Fetch latest club_or_region hints for all candidates in one query
    const candidateIds = rows.map((r) => r.id);
    const hintMap = new Map<string, string[]>();
    if (candidateIds.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: entryHints } = await (client as any)
        .from('external_ranking_entries')
        .select('pro_player_id, club_or_region')
        .in('pro_player_id', candidateIds)
        .not('club_or_region', 'is', null)
        .limit(300);

      for (const h of (entryHints ?? []) as Array<{
        pro_player_id: string;
        club_or_region: string;
      }>) {
        if (!h.club_or_region || /^vi[eệ]t\s*nam$/i.test(h.club_or_region.trim())) continue;
        const list = hintMap.get(h.pro_player_id) ?? [];
        list.push(h.club_or_region);
        hintMap.set(h.pro_player_id, list);
      }
    }

    let tagged = 0;
    let unresolved = 0;
    const details: Array<{
      pro_player_id: string;
      canonical_name: string;
      vn_province_code: string | null;
      vn_province_name: string | null;
      method: 'text' | 'ai' | 'none';
    }> = [];

    for (const player of rows) {
      let resolved = null;
      let method: 'text' | 'ai' | 'none' = 'none';

      // Step 1: Deterministic resolution from club_or_region hints
      for (const hint of hintMap.get(player.id) ?? []) {
        const hit = resolveVietnamProvince(hint);
        if (hit) {
          resolved = hit;
          method = 'text';
          break;
        }
      }

      // Step 2: Gemini Search Grounding fallback when enabled & key present
      if (!resolved && useAi && apiKey) {
        const inferred = await inferVnProvinceWithGemini(player.canonical_name, apiKey);
        if (inferred) {
          const hit = resolveVietnamProvince(inferred);
          if (hit) {
            resolved = hit;
            method = 'ai';
          }
        }
      }

      if (resolved) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (client as any)
          .from('external_pro_players')
          .update({
            vn_province_code: resolved.provinceCode,
            vn_region_code: resolved.regionCode,
            updated_at: new Date().toISOString(),
          })
          .eq('id', player.id)
          .eq('location_locked', false);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (client as any)
          .from('external_ranking_entries')
          .update({
            vn_province_code: resolved.provinceCode,
            vn_region_code: resolved.regionCode,
          })
          .eq('pro_player_id', player.id);

        tagged += 1;
        details.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          vn_province_code: resolved.provinceCode,
          vn_province_name: resolved.provinceName,
          method,
        });
      } else {
        unresolved += 1;
        details.push({
          pro_player_id: player.id,
          canonical_name: player.canonical_name,
          vn_province_code: null,
          vn_province_name: null,
          method: 'none',
        });
      }
    }

    // Count remaining untagged VN players
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { count: remainingCount } = await (client as any)
      .from('external_pro_players')
      .select('id', { count: 'exact', head: true })
      .eq('country_code', 'VN')
      .is('vn_province_code', null)
      .eq('location_locked', false);

    if (tagged > 0) {
      safeRevalidateTag(RANKINGS_CACHE_TAG);
    }
    return NextResponse.json({
      ok: true,
      processed: rows.length,
      tagged,
      unresolved,
      remaining_untagged: remainingCount ?? 0,
      has_more: (remainingCount ?? 0) > 0 && tagged > 0,
      details,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi khi tự động gắn tỉnh/miền.',
      },
      { status: 500 },
    );
  }
}
