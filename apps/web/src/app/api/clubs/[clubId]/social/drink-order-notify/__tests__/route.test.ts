import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/rate-limit', async () => {
  const actual = await import('../../../../../../../lib/server/rate-limit');
  return {
    checkRateLimit: actual.checkRateLimit,
    rateLimitExceededResponse: actual.rateLimitExceededResponse,
  };
});

const CLUB_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID = '33333333-3333-4333-8333-333333333333';

const mockState = vi.hoisted(() => ({
  hasVenueFeature: true,
  order: null as Record<string, unknown> | null,
  claimReturnsRow: true,
  staffRows: [{ user_id: '33333333-3333-4333-8333-333333333333', role: 'owner' }],
  items: [{ item_name_snapshot: 'Revive', quantity: 2 }],
  sendPushToUsers: vi.fn(),
  resetOrderNotifications: () => {},
}));

vi.mock('@/lib/server/web-push', () => {
  const admin = {
    rpc: vi.fn(async (fn: string) => {
      if (fn === 'has_club_feature') {
        return { data: mockState.hasVenueFeature, error: null };
      }
      if (fn === 'get_venue_staff_alert_recipients') {
        return { data: mockState.staffRows.map((s) => s.user_id), error: null };
      }
      return { data: null, error: null };
    }),
    from: vi.fn((table: string) => {
      if (table === 'social_drink_orders') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: mockState.order,
                  error: mockState.order ? null : { message: 'not found' },
                }),
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: () => ({
              eq: () => ({
                is: (col: string) => ({
                  select: () => ({
                    maybeSingle: async () => {
                      if (!mockState.claimReturnsRow || !mockState.order || mockState.order[col]) {
                        return { data: null, error: null };
                      }
                      mockState.order = { ...mockState.order, ...patch };
                      return { data: { id: ORDER_ID }, error: null };
                    },
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'social_drink_order_items') {
        return {
          select: () => ({
            eq: async () => ({ data: mockState.items, error: null }),
          }),
        };
      }
      if (table === 'club_members') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ data: mockState.staffRows, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: async () => ({ data: [], error: null }),
        }),
      };
    }),
  };

  return {
    getSupabaseAdminClient: () => admin,
    sendPushToUsers: mockState.sendPushToUsers,
  };
});

import { POST } from '../route';

function makeReq(ip: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/clubs/${CLUB_ID}/social/drink-order-notify`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/clubs/[clubId]/social/drink-order-notify', () => {
  beforeEach(() => {
    mockState.hasVenueFeature = true;
    mockState.claimReturnsRow = true;
    mockState.sendPushToUsers.mockReset();
    mockState.sendPushToUsers.mockResolvedValue({
      sentCount: 1,
      deactivatedCount: 0,
      total: 1,
    });
    mockState.order = {
      id: ORDER_ID,
      club_id: CLUB_ID,
      session_id: null,
      water_match_id: null,
      order_source: 'social',
      status: 'pending',
      ordered_by_user_id: null,
      customer_name: 'Khách test',
      delivery_location_label: 'Sân 1',
      total_amount_vnd: 40000,
      created_at: new Date().toISOString(),
      delivered_at: null,
      updated_at: new Date().toISOString(),
      staff_notified_at: null,
      delivered_notified_at: null,
    };
  });

  it('rejects non-Pro clubs with 403 FEATURE_REQUIRES_PRO', async () => {
    mockState.hasVenueFeature = false;
    const res = await POST(makeReq('10.0.0.1', { orderId: ORDER_ID, mode: 'new_order' }), {
      params: Promise.resolve({ clubId: CLUB_ID }),
    });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe('FEATURE_REQUIRES_PRO');
    expect(mockState.sendPushToUsers).not.toHaveBeenCalled();
  });

  it('sends push once and skips duplicate calls with ALREADY_NOTIFIED', async () => {
    const firstOrderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    mockState.order = { ...mockState.order, id: firstOrderId };

    const res1 = await POST(makeReq('10.0.0.2', { orderId: firstOrderId, mode: 'new_order' }), {
      params: Promise.resolve({ clubId: CLUB_ID }),
    });
    expect(res1.status).toBe(200);
    expect(mockState.sendPushToUsers).toHaveBeenCalledTimes(1);
    expect(mockState.sendPushToUsers.mock.calls[0]?.[0]).toEqual([STAFF_ID]);

    const res2 = await POST(makeReq('10.0.0.2', { orderId: firstOrderId, mode: 'new_order' }), {
      params: Promise.resolve({ clubId: CLUB_ID }),
    });
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.skipped).toBe('ALREADY_NOTIFIED');
    expect(mockState.sendPushToUsers).toHaveBeenCalledTimes(1);
  });

  it('returns 429 when exceeding per-order rate limit', async () => {
    const spamOrderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    mockState.order = {
      ...mockState.order,
      id: spamOrderId,
      staff_notified_at: new Date().toISOString(),
    };

    for (let i = 0; i < 3; i++) {
      const r = await POST(makeReq('10.0.0.3', { orderId: spamOrderId, mode: 'new_order' }), {
        params: Promise.resolve({ clubId: CLUB_ID }),
      });
      expect(r.status).toBe(200);
    }

    const blocked = await POST(makeReq('10.0.0.3', { orderId: spamOrderId, mode: 'new_order' }), {
      params: Promise.resolve({ clubId: CLUB_ID }),
    });
    expect(blocked.status).toBe(429);
    expect(mockState.sendPushToUsers).not.toHaveBeenCalled();
  });
});
