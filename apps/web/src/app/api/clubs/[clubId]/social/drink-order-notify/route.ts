import { NextResponse } from 'next/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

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

    const body = (await request.json().catch(() => ({}))) as {
      orderId?: string;
      shiftId?: string;
      mode?: 'new_order' | 'water_match_delivered' | 'shift_handover';
    };
    const mode =
      body.mode === 'water_match_delivered'
        ? 'water_match_delivered'
        : body.mode === 'shift_handover'
          ? 'shift_handover'
          : 'new_order';
    const orderId = String(body.orderId ?? '').trim();
    const shiftId = String(body.shiftId ?? '').trim();
    if (mode === 'shift_handover') {
      if (!UUID_RE.test(shiftId)) {
        return NextResponse.json({ error: 'INVALID_SHIFT_ID' }, { status: 400 });
      }
    } else if (!UUID_RE.test(orderId)) {
      return NextResponse.json({ error: 'INVALID_ORDER_ID' }, { status: 400 });
    }

    // Anti-spam rate limiting (IP + club, and target + mode)
    const clientIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const ipLimit = checkRateLimit(`drink-notify-ip:${clubId}:${clientIp}`, 20, 60_000);
    if (!ipLimit.allowed) {
      return rateLimitExceededResponse(ipLimit.retryAfterSec);
    }
    const targetKey = mode === 'shift_handover' ? shiftId : orderId;
    const orderLimit = checkRateLimit(`drink-notify-target:${targetKey}:${mode}`, 3, 60_000);
    if (!orderLimit.allowed) {
      return rateLimitExceededResponse(orderLimit.retryAfterSec);
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: false, skipped: 'ADMIN_CLIENT_UNAVAILABLE' });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: hasVenueFeature } = await (admin as any).rpc('has_club_feature', {
      p_club_id: clubId,
      p_feature_key: 'venue_court_management',
    });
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

    if (mode === 'shift_handover') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: shift } = await (admin as any)
        .from('venue_staff_shifts')
        .select('id, club_id, user_id, status, clock_out_at, counted_cash_vnd, cash_variance_vnd')
        .eq('id', shiftId)
        .eq('club_id', clubId)
        .maybeSingle();

      if (!shift || shift.status !== 'closed') {
        return NextResponse.json({ ok: true, skipped: 'SHIFT_NOT_CLOSED' });
      }
      const closedAgeMs = Date.now() - Date.parse(String(shift.clock_out_at ?? ''));
      if (Number.isFinite(closedAgeMs) && closedAgeMs > 5 * 60_000) {
        return NextResponse.json({ ok: true, skipped: 'SHIFT_TOO_OLD' });
      }

      const [{ data: staffProf }, { data: ownerRows }, { data: mgrRows }] = await Promise.all([
        admin
          .from('profiles')
          .select('display_name, name')
          .eq('id', shift.user_id)
          .maybeSingle(),
        admin
          .from('club_members')
          .select('user_id')
          .eq('club_id', clubId)
          .eq('status', 'active')
          .in('role', ['owner', 'admin']),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (admin as any)
          .from('venue_staff')
          .select('user_id')
          .eq('club_id', clubId)
          .eq('status', 'active')
          .eq('staff_role', 'venue_manager'),
      ]);

      const managerIds = Array.from(
        new Set(
          [
            ...((ownerRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id),
            ...((mgrRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id),
          ].filter((uid) => uid && uid !== shift.user_id),
        ),
      );
      if (managerIds.length === 0) {
        return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
      }

      const staffName = staffProf?.display_name || staffProf?.name || 'Nhân viên';
      const variance = Math.round(Number(shift.cash_variance_vnd ?? 0));
      const varianceText =
        variance === 0
          ? 'Khớp két 0đ'
          : variance < 0
            ? `Thiếu ${formatVnd(Math.abs(variance))}`
            : `Thừa +${formatVnd(variance)}`;

      const pushRes = await sendPushToUsers(
        managerIds,
        {
          title: `💰 Bàn giao ca chờ duyệt — ${staffName}`,
          body: `Thực đếm: ${formatVnd(Number(shift.counted_cash_vnd ?? 0))} • ${varianceText}`,
          url: `/clubs/${clubId}`,
          tag: `shift-handover-${shift.id}`,
          priority: 'urgent',
          renotify: true,
        },
        { adminClient: admin },
      );

      return NextResponse.json({
        ok: true,
        mode,
        sentCount: pushRes.sentCount,
        deactivatedCount: pushRes.deactivatedCount,
        total: pushRes.total,
      });
    }

    const { data: order, error: orderErr } = await admin
      .from('social_drink_orders')
      .select(
        'id, club_id, session_id, water_match_id, order_source, status, ordered_by_user_id, customer_name, delivery_location_label, total_amount_vnd, created_at, delivered_at, updated_at, staff_notified_at, delivered_notified_at',
      )
      .eq('id', orderId)
      .eq('club_id', clubId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'ORDER_NOT_FOUND' }, { status: 404 });
    }

    if (mode === 'water_match_delivered') {
      if (!order.water_match_id || order.status !== 'delivered') {
        return NextResponse.json({ ok: true, skipped: 'NOT_DELIVERED_WATER_MATCH' });
      }

      const deliveredRef = String(order.delivered_at ?? order.updated_at ?? '');
      const deliveredAgeMs = Date.now() - Date.parse(deliveredRef);
      if (Number.isFinite(deliveredAgeMs) && deliveredAgeMs > 10 * 60_000) {
        return NextResponse.json({ ok: true, skipped: 'ORDER_TOO_OLD' });
      }

      // Atomic idempotency claim before sending push
      if (order.delivered_notified_at) {
        return NextResponse.json({ ok: true, skipped: 'ALREADY_NOTIFIED' });
      }
      const { data: claimed } = await admin
        .from('social_drink_orders')
        .update({ delivered_notified_at: new Date().toISOString() })
        .eq('id', orderId)
        .eq('club_id', clubId)
        .is('delivered_notified_at', null)
        .select('id')
        .maybeSingle();
      if (!claimed) {
        return NextResponse.json({ ok: true, skipped: 'ALREADY_NOTIFIED' });
      }

      const { data: partRows } = await admin
        .from('water_match_participants')
        .select('player_id')
        .eq('water_match_id', order.water_match_id);

      const playerIds = Array.from(
        new Set(((partRows ?? []) as Array<{ player_id: string }>).map((r) => r.player_id).filter(Boolean)),
      );

      if (playerIds.length === 0) {
        return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
      }

      const { data: playerRows } = await admin
        .from('players')
        .select('profile_id')
        .in('id', playerIds)
        .not('profile_id', 'is', null);

      const participantUserIds = Array.from(
        new Set(
          ((playerRows ?? []) as Array<{ profile_id: string | null }>)
            .map((p) => p.profile_id)
            .filter((uid): uid is string => Boolean(uid)),
        ),
      );

      if (participantUserIds.length === 0) {
        return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
      }

      const pushRes = await sendPushToUsers(
        participantUserIds,
        {
          title: '🥤 Nước Kèo Nước đã ra sân!',
          body: `Quầy đã giao tại ${order.delivery_location_label} và tự động chốt sổ Kèo Nước.`,
          url: `/clubs/${clubId}/water-matches?matchId=${order.water_match_id}`,
          tag: `water-match-delivered-${order.id}`,
          priority: 'urgent',
          renotify: true,
        },
        { adminClient: admin },
      );

      return NextResponse.json({
        ok: true,
        mode,
        sentCount: pushRes.sentCount,
        deactivatedCount: pushRes.deactivatedCount,
        total: pushRes.total,
      });
    }

    // Prevent replay spam for old orders (> 5 minutes old)
    const ageMs = Date.now() - Date.parse(String(order.created_at));
    if (Number.isFinite(ageMs) && ageMs > 5 * 60_000) {
      return NextResponse.json({ ok: true, skipped: 'ORDER_TOO_OLD' });
    }

    // Atomic idempotency claim before sending push
    if (order.staff_notified_at) {
      return NextResponse.json({ ok: true, skipped: 'ALREADY_NOTIFIED' });
    }
    const { data: claimedStaff } = await admin
      .from('social_drink_orders')
      .update({ staff_notified_at: new Date().toISOString() })
      .eq('id', orderId)
      .eq('club_id', clubId)
      .is('staff_notified_at', null)
      .select('id')
      .maybeSingle();
    if (!claimedStaff) {
      return NextResponse.json({ ok: true, skipped: 'ALREADY_NOTIFIED' });
    }

    const [{ data: items }, { data: recipientIdsRaw }] = await Promise.all([
      admin
        .from('social_drink_order_items')
        .select('item_name_snapshot, quantity')
        .eq('order_id', orderId),
      // Prioritize on-shift venue_staff with serve_orders, fallback to all serve_orders staff + owner/admin
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (admin as any).rpc('get_venue_staff_alert_recipients', {
        p_club_id: clubId,
        p_permission: 'serve_orders',
      }),
    ]);

    const staffUserIds = Array.from(
      new Set(
        ((Array.isArray(recipientIdsRaw) ? recipientIdsRaw : []) as string[]).filter(
          (uid) => typeof uid === 'string' && uid.length > 0 && uid !== order.ordered_by_user_id,
        ),
      ),
    );

    if (staffUserIds.length === 0) {
      return NextResponse.json({ ok: true, sentCount: 0, total: 0 });
    }

    const itemsText = ((items ?? []) as Array<{ item_name_snapshot: string; quantity: number }>)
      .map((i) => `${i.quantity}× ${i.item_name_snapshot}`)
      .join(', ')
      .slice(0, 120);

    const isWaterMatch = order.order_source === 'water_match';
    const pushRes = await sendPushToUsers(
      staffUserIds,
      {
        title: isWaterMatch
          ? `🥤 Kèo Nước mới — ${order.delivery_location_label}`
          : `🥤 Đơn nước mới — ${order.delivery_location_label}`,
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
      mode,
      sentCount: pushRes.sentCount,
      deactivatedCount: pushRes.deactivatedCount,
      total: pushRes.total,
    });
  } catch (err) {
    console.error('[api/clubs/social/drink-order-notify] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'PUSH_FAILED' }, { status: 500 });
  }
}
