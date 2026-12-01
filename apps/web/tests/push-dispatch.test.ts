import { describe, expect, it, vi } from 'vitest';
import { dispatchNotificationWebhook } from '../src/lib/server/push-dispatch';
import { sendPushToUsers } from '../src/lib/server/web-push';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CLUB_ID = '22222222-2222-4222-8222-222222222222';
const NOTIF_ID = '33333333-3333-4333-8333-333333333333';
const MATCH_ID = '44444444-4444-4444-8444-444444444444';

function makeMockAdmin(options?: { isMuted?: boolean; subscriptions?: Array<{ id: string; user_id: string; endpoint: string; p256dh: string; auth: string }> }) {
  const updates: Array<{ table: string; values: Record<string, unknown>; eqCol: string; eqVal: unknown }> = [];

  const admin = {
    from(table: string) {
      return {
        select() {
          const chain: Record<string, unknown> = {
            eq() {
              return chain;
            },
            in() {
              return chain;
            },
            maybeSingle: async () => ({
              data: table === 'club_members' ? { is_muted: options?.isMuted ?? false } : null,
              error: null,
            }),
            then(resolve: (val: unknown) => void) {
              resolve({
                data: table === 'push_subscriptions' ? options?.subscriptions ?? [] : [],
                error: null,
              });
            },
          };
          return chain;
        },
        update(values: Record<string, unknown>) {
          return {
            async eq(eqCol: string, eqVal: unknown) {
              updates.push({ table, values, eqCol, eqVal });
              return { data: null, error: null };
            },
          };
        },
      };
    },
  };

  return { admin: admin as unknown as NonNullable<Parameters<typeof dispatchNotificationWebhook>[2]>['adminClient'], updates };
}

function makeWebhookBody(overrides: Record<string, unknown> = {}) {
  return {
    type: 'INSERT',
    table: 'user_notifications',
    record: {
      id: NOTIF_ID,
      recipient_user_id: USER_ID,
      club_id: CLUB_ID,
      type: 'court_call',
      title: '📢 Gọi vào Sân 2 — Trận của bạn sắp bắt đầu',
      body: 'Mời bạn di chuyển ra sân ngay.',
      target_url: '/live/gay-som-m7',
      is_read: false,
      push_dispatched_at: null,
      entity_id: MATCH_ID,
      ...overrides,
    },
  };
}

describe('/api/push/dispatch', () => {
  it('returns 401 when x-webhook-secret is missing or invalid', async () => {
    const resMissing = await dispatchNotificationWebhook(makeWebhookBody(), null, {
      webhookSecret: 'super-secret',
    });
    expect(resMissing.status).toBe(401);

    const resWrong = await dispatchNotificationWebhook(makeWebhookBody(), 'wrong-secret', {
      webhookSecret: 'super-secret',
    });
    expect(resWrong.status).toBe(401);
  });

  it('skips non-push-eligible types like post_reaction and post_comment', async () => {
    const sendPush = vi.fn();
    const { admin } = makeMockAdmin();

    for (const type of ['post_reaction', 'post_comment']) {
      const res = await dispatchNotificationWebhook(makeWebhookBody({ type }), 'secret', {
        webhookSecret: 'secret',
        adminClient: admin,
        sendPush,
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ skipped: true, reason: 'type_not_push_eligible' });
    }
    expect(sendPush).not.toHaveBeenCalled();
  });

  it('skips when is_read is true or push_dispatched_at is already set', async () => {
    const sendPush = vi.fn();
    const { admin } = makeMockAdmin();

    const r1 = await dispatchNotificationWebhook(makeWebhookBody({ is_read: true }), 'secret', {
      webhookSecret: 'secret',
      adminClient: admin,
      sendPush,
    });
    expect(r1.body).toEqual({ skipped: true, reason: 'already_handled' });

    const r2 = await dispatchNotificationWebhook(
      makeWebhookBody({ push_dispatched_at: '2026-12-01T12:00:00Z' }),
      'secret',
      {
        webhookSecret: 'secret',
        adminClient: admin,
        sendPush,
      },
    );
    expect(r2.body).toEqual({ skipped: true, reason: 'already_handled' });
    expect(sendPush).not.toHaveBeenCalled();
  });

  it('skips club_announcement when is_muted=true, but still sends court_call and mention', async () => {
    const sendPush = vi.fn().mockResolvedValue({ success: true, sentCount: 1, deactivatedCount: 0, total: 1 });
    const { admin } = makeMockAdmin({ isMuted: true });

    const rMuted = await dispatchNotificationWebhook(
      makeWebhookBody({ type: 'club_announcement' }),
      'secret',
      { webhookSecret: 'secret', adminClient: admin, sendPush },
    );
    expect(rMuted.body).toEqual({ skipped: true, reason: 'club_muted' });
    expect(sendPush).not.toHaveBeenCalled();

    const rCourt = await dispatchNotificationWebhook(makeWebhookBody({ type: 'court_call' }), 'secret', {
      webhookSecret: 'secret',
      adminClient: admin,
      sendPush,
    });
    expect(rCourt.body.dispatched).toBe(true);

    const rMention = await dispatchNotificationWebhook(makeWebhookBody({ type: 'mention' }), 'secret', {
      webhookSecret: 'secret',
      adminClient: admin,
      sendPush,
    });
    expect(rMention.body.dispatched).toBe(true);
    expect(sendPush).toHaveBeenCalledTimes(2);
  });

  it('formats urgent court_call, tournament_invite, mention and updates push_dispatched_at', async () => {
    const sendPush = vi.fn().mockResolvedValue({ success: true, sentCount: 1, deactivatedCount: 0, total: 1 });
    const { admin, updates } = makeMockAdmin();

    const rCourt = await dispatchNotificationWebhook(makeWebhookBody({ type: 'court_call' }), 'secret', {
      webhookSecret: 'secret',
      adminClient: admin,
      sendPush,
    });
    expect(rCourt.status).toBe(200);
    expect(sendPush).toHaveBeenLastCalledWith([USER_ID], {
      title: '📢 Gọi vào Sân 2 — Trận của bạn sắp bắt đầu',
      body: 'Mời bạn di chuyển ra sân ngay.',
      url: '/live/gay-som-m7',
      tag: `court-call-${MATCH_ID}`,
      priority: 'urgent',
      renotify: true,
    });

    await dispatchNotificationWebhook(makeWebhookBody({ type: 'tournament_invite' }), 'secret', {
      webhookSecret: 'secret',
      adminClient: admin,
      sendPush,
    });
    expect(sendPush).toHaveBeenLastCalledWith([USER_ID], expect.objectContaining({
      tag: `tournament_invite-${NOTIF_ID}`,
      priority: 'normal',
      renotify: false,
    }));

    expect(updates.filter((u) => u.table === 'user_notifications')).toHaveLength(2);
  });

  it('marks push_subscriptions.is_active=false when endpoint responds with 410 Gone', async () => {
    const { admin, updates } = makeMockAdmin({
      subscriptions: [
        {
          id: 'sub-410',
          user_id: USER_ID,
          endpoint: 'https://push.example/expired',
          p256dh: 'k1',
          auth: 'a1',
        },
      ],
    });

    const result = await sendPushToUsers(
      [USER_ID],
      { title: 'Test', body: 'Body', url: '/notifications' },
      {
        adminClient: admin as unknown as NonNullable<Parameters<typeof sendPushToUsers>[2]>['adminClient'],
        isVapidReady: () => true,
        sendFn: async () => {
          const err = new Error('Gone') as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        },
      },
    );

    expect(result.deactivatedCount).toBe(1);
    expect(result.sentCount).toBe(0);
    expect(updates).toContainEqual({
      table: 'push_subscriptions',
      values: expect.objectContaining({ is_active: false }),
      eqCol: 'id',
      eqVal: 'sub-410',
    });
  });
});
