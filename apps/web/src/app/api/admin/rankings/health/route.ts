import { NextResponse } from 'next/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_FIX_TYPES = new Set([
  'shared_avatars',
  'non_vn_geo',
  'duplicate_published',
  'cross_gender',
  'false_merges',
  'bad_scores',
]);

async function requirePlatformAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: 'Vui lòng đăng nhập Super Admin.' },
        { status: 401 },
      ),
    };
  }

  const { data: isAdmin } = await (
    supabase as unknown as { rpc: (fn: string) => Promise<{ data: unknown }> }
  ).rpc('is_platform_admin');

  if (isAdmin !== true) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: 'Chỉ Super Admin mới được phép kiểm tra & sửa dữ liệu BXH.' },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true as const,
    user,
    supabase,
    client: getSupabaseAdminClient() ?? supabase,
  };
}

export async function GET() {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (auth.client as any).rpc(
      'admin_scan_external_ranking_anomalies',
    );
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, report: data });
  } catch (err) {
    console.error('[admin/rankings/health] GET error:', err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Lỗi quét dữ liệu BXH.' },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;

    const body = (await request.json().catch(() => ({}))) as {
      action?: 'autofix' | 'split_profile' | 'clear_avatar';
      fix_types?: string[];
      pro_player_id?: string;
      player_name_normalized?: string | null;
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = auth.client as any;

    if (body.action === 'autofix') {
      const requested = Array.isArray(body.fix_types)
        ? body.fix_types.filter((t) => typeof t === 'string' && ALLOWED_FIX_TYPES.has(t))
        : Array.from(ALLOWED_FIX_TYPES);
      const fixTypes = requested.length > 0 ? requested : Array.from(ALLOWED_FIX_TYPES);

      const { data, error } = await db.rpc('admin_autofix_external_ranking_anomalies', {
        p_fix_types: fixTypes,
      });
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      safeRevalidateTag(RANKINGS_CACHE_TAG);
      return NextResponse.json({ ok: true, result: data });
    }

    if (body.action === 'split_profile') {
      const proId = (body.pro_player_id ?? '').trim();
      if (!UUID_REGEX.test(proId)) {
        return NextResponse.json(
          { ok: false, error: 'ID hồ sơ VĐV không hợp lệ.' },
          { status: 400 },
        );
      }
      const { data, error } = await db.rpc('admin_split_external_pro_player', {
        p_pro_player_id: proId,
        p_player_name_normalized: body.player_name_normalized?.trim() || null,
      });
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      safeRevalidateTag(RANKINGS_CACHE_TAG);
      return NextResponse.json({ ok: true, result: data });
    }

    if (body.action === 'clear_avatar') {
      const proId = (body.pro_player_id ?? '').trim();
      if (!UUID_REGEX.test(proId)) {
        return NextResponse.json(
          { ok: false, error: 'ID hồ sơ VĐV không hợp lệ.' },
          { status: 400 },
        );
      }
      const nowIso = new Date().toISOString();
      const { error: updErr } = await db
        .from('external_pro_players')
        .update({
          avatar_url: null,
          avatar_storage_path: null,
          avatar_source: null,
          avatar_discovery_status: 'pending',
          avatar_candidates: [],
          updated_at: nowIso,
        })
        .eq('id', proId);
      if (updErr) {
        return NextResponse.json({ ok: false, error: updErr.message }, { status: 400 });
      }
      await db.from('external_ranking_entries').update({ avatar_url: null }).eq('pro_player_id', proId);
      await db.from('audit_logs').insert({
        club_id: null,
        tournament_id: null,
        actor_id: auth.user.id,
        action: 'clear_external_pro_avatar',
        entity_type: 'external_ranking_health',
        entity_id: proId,
        details: { cleared_at: nowIso },
      });
      safeRevalidateTag(RANKINGS_CACHE_TAG);
      return NextResponse.json({ ok: true, cleared: true });
    }

    return NextResponse.json(
      { ok: false, error: 'Hành động không hợp lệ.' },
      { status: 400 },
    );
  } catch (err) {
    console.error('[admin/rankings/health] POST error:', err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Lỗi xử lý sửa dữ liệu BXH.' },
      { status: 500 },
    );
  }
}
