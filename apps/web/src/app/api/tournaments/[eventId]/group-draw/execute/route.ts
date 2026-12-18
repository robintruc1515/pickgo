import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdminClient } from '@supabase/supabase-js';
import type { CeremonyOrderMode, GroupDrawRevealPace, GroupDrawRule } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import {
  ExecuteGroupDrawError,
  executeGroupDrawOnServer,
} from '@/lib/draw/execute-group-draw-server';

export const runtime = 'nodejs';
export const preferredRegion = 'sin1';

function getServerAdminClient(
  ssrClient: Awaited<ReturnType<typeof createClient>>,
) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && serviceKey) {
    return createSupabaseAdminClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return ssrClient;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId } = await context.params;
    if (!eventId) {
      return NextResponse.json({ error: 'Thiếu mã nội dung thi đấu.' }, { status: 400 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      rule?: GroupDrawRule;
      revealPace?: GroupDrawRevealPace;
      groupCount?: number;
      advancePerGroup?: number;
      hasThirdPlace?: boolean;
      seededTeamIds?: string[];
      reason?: string | null;
      ceremonyOrderMode?: CeremonyOrderMode;
      ceremonyDurationSeconds?: number;
    };

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`group-draw-exec:${user.id}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const { data: cat, error: catErr } = await supabase
      .from('categories')
      .select('id, tournament_id, tournaments(club_id)')
      .eq('id', eventId)
      .single();

    if (catErr || !cat) {
      return NextResponse.json({ error: 'Không tìm thấy nội dung thi đấu.' }, { status: 404 });
    }

    const tournament = cat.tournaments as unknown as { club_id: string | null } | null;
    const clubId = tournament?.club_id ?? null;

    // Verify Super Admin explicitly from profiles + RPC on server
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [{ data: isPlatAdmin }, { data: profileRow }] = await Promise.all([
      (supabase as any).rpc('is_platform_admin'),
      supabase.from('profiles').select('is_platform_admin').eq('id', user.id).maybeSingle(),
    ]);
    const isSuperAdmin = Boolean(isPlatAdmin) || Boolean(profileRow?.is_platform_admin);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: canManage } = await (supabase as any).rpc('is_tournament_manager', {
      p_tournament_id: cat.tournament_id,
    });
    let isAuthorized = Boolean(canManage) || isSuperAdmin;
    if (!isAuthorized && clubId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: isStaff } = await (supabase as any).rpc('is_club_staff', {
        p_club_id: clubId,
      });
      isAuthorized = Boolean(isStaff);
    }
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const supabaseAdmin = getServerAdminClient(supabase);
    const result = await executeGroupDrawOnServer({
      supabaseAdmin,
      supabaseUserClient: supabase,
      eventId,
      actorUserId: user.id,
      isPlatformAdmin: isSuperAdmin,
      config: body,
      isAutoTriggered: false,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ExecuteGroupDrawError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : 'Lỗi máy chủ khi quay chia bảng.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
