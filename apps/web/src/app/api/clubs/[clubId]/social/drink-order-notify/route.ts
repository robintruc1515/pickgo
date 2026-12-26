import { NextResponse } from 'next/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatVnd(n: number): string {
  return `${Math.round(Number(n ?? 0)).toLocaleString('vi-VN')}đ`;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ clubId: string }> },
) {
  try {
    const { clubId } = await context.params;
    if (!clubId || !UUID_RE.test(clubId)) {
      return NextResponse.json({ error: 'INVALID_CLUB_ID' }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as { orderId?: string };
    const orderId = String(body.orderId ?? '').trim();
    if (!UUID_RE.test(orderId)) {
      return NextResponse.json({ error: 'INVALID_ORDER_ID' }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: false, skipped: 'ADMIN_CLIENT_UNAVAILABLE' });
    }

    const { data: order, error: orderErr } = await admin
      .from('social_drink_orders')
      .select(
        'id, club_id, session_id, ordered_by_user_id, customer_name, delivery_location_label, total_amount_vnd, created_at',
      )
      .eq('id', orderId)
      .eq('club_id', clubId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'ORDER_NOT_FOUND' }, { status: 404 });
    }

    // Prevent replay spam for old orders (> 5 minutes old)
    const ageMs = Date.now() - Date.parse(String(order.created_at));
    if (Number.isFinite(ageMs) && ageMs > 5 * 60_000) {
      return NextResponse.json({ ok: true, skipped: 'ORDER_TOO_OLD' });
    }

    const [{ data: items }, { data: staffRows }] = await Promise.all([
      admin
        .from('social_drink_order_items')
        .select('item_name_snapshot, quantity')
        .eq('order_id', orderId),
      admin
        .from('club_members')
        .select('user_id, role')
        .eq('club_id', clubId)
        .eq('status', 'active')
        .in('role', ['owner', 'admin', 'coordinator']),
    ]);

    const staffUserIds = Array.from(
      new Set(
        ((staffRows ?? []) as Array<{ user_id: string }>)
          .map((s) => s.user_id)
          .filter((uid) => uid && uid !== order.ordered_by_user_id),
      ),
    );

    if (staffUserIds.length === 0) {
      return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
    }

    const itemsText = ((items ?? []) as Array<{ item_name_snapshot: string; quantity: number }>)
      .map((i) => `${i.quantity}× ${i.item_name_snapshot}`)
      .join(', ')
      .slice(0, 120);

    const pushRes = await sendPushToUsers(
      staffUserIds,
      {
        title: `🥤 Đơn nước mới — ${order.delivery_location_label}`,
        body: `${order.customer_name}: ${itemsText} (${formatVnd(Number(order.total_amount_vnd ?? 0))})`,
        url: `/clubs/${clubId}/courts`,
        tag: `drink-order-${order.id}`,
        priority: 'urgent',
        renotify: true,
      },
      { adminClient: admin },
    );

    return NextResponse.json({
      ok: true,
      sentCount: pushRes.sentCount,
      deactivatedCount: pushRes.deactivatedCount,
      total: pushRes.total,
    });
  } catch (err) {
    console.error('[api/clubs/social/drink-order-notify] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'PUSH_FAILED' }, { status: 500 });
  }
}
