import { NextResponse } from 'next/server';
import type { CeremonyControlAction, CeremonyState } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';

const VALID_ACTIONS = new Set<CeremonyControlAction>([
  'pause',
  'resume',
  'trigger_spin_now',
  'next_team_now',
  'reveal_all_now',
]);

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
      drawId?: string;
      action?: CeremonyControlAction;
    };

    const drawId = typeof body.drawId === 'string' ? body.drawId.trim() : '';
    const action = body.action;
    if (!drawId || !action || !VALID_ACTIONS.has(action)) {
      return NextResponse.json({ error: 'Yêu cầu điều khiển lễ bốc thăm không hợp lệ.' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`ceremony-control:${user.id}`, 60, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: isPlatAdmin } = await (supabase as any).rpc('is_platform_admin');
    if (!isPlatAdmin) {
      return NextResponse.json(
        { error: 'FORBIDDEN_PLATFORM_ADMIN_ONLY' },
        { status: 403 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcErr } = await (supabase as any).rpc(
      'admin_control_ceremony_draw',
      {
        p_draw_id: drawId,
        p_action: action,
      },
    );

    if (rpcErr || !data) {
      const msg = String(rpcErr?.message ?? 'Không thể điều khiển lễ bốc thăm.');
      const status = msg.includes('FORBIDDEN_PLATFORM_ADMIN_ONLY') ? 403 : 400;
      return NextResponse.json({ error: msg }, { status });
    }

    const res = data as {
      draw_id: string;
      action: CeremonyControlAction;
      ceremony_state: CeremonyState;
      server_now: string;
    };

    return NextResponse.json({
      drawId: res.draw_id,
      action: res.action,
      ceremonyState: res.ceremony_state,
      serverNow: res.server_now,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Lỗi máy chủ khi điều khiển lễ bốc thăm.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
