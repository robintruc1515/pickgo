import crypto from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseAdminClient,
  sendPushToUsers,
  type LockScreenPushPayload,
} from './web-push';

export const PUSH_ELIGIBLE_TYPES = new Set([
  'court_call',
  'tournament_invite',
  'mention',
  'club_announcement',
]);

export const WebhookPayloadSchema = z.object({
  type: z.literal('INSERT'),
  table: z.literal('user_notifications'),
  record: z.object({
    id: z.string().uuid(),
    recipient_user_id: z.string().uuid(),
    club_id: z.string().uuid().nullable().optional(),
    type: z.string().min(1),
    title: z.string().min(1),
    body: z.string().nullable().optional(),
    target_url: z.string().nullable().optional(),
    is_read: z.boolean().optional().default(false),
    push_dispatched_at: z.string().nullable().optional(),
    entity_id: z.string().uuid().nullable().optional(),
  }),
});

export function verifyWebhookSecret(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface DispatchDeps {
  webhookSecret?: string;
  adminClient?: SupabaseClient | null;
  sendPush?: (
    userIds: string[],
    payload: LockScreenPushPayload,
  ) => Promise<{ success: boolean; sentCount: number; deactivatedCount: number; total: number; error?: string }>;
}

export async function dispatchNotificationWebhook(
  rawBody: unknown,
  providedSecret: string | null,
  deps?: DispatchDeps,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const expectedSecret = deps?.webhookSecret ?? process.env.PUSH_WEBHOOK_SECRET;
  if (!verifyWebhookSecret(providedSecret, expectedSecret)) {
    return { status: 401, body: { error: 'Unauthorized' } };
  }

  const parsed = WebhookPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid webhook payload', details: parsed.error.flatten() },
    };
  }

  const { record } = parsed.data;

  if (!PUSH_ELIGIBLE_TYPES.has(record.type)) {
    return { status: 200, body: { skipped: true, reason: 'type_not_push_eligible' } };
  }

  if (record.is_read === true || record.push_dispatched_at != null) {
    return { status: 200, body: { skipped: true, reason: 'already_handled' } };
  }

  const admin = deps?.adminClient !== undefined ? deps.adminClient : getSupabaseAdminClient();
  if (!admin) {
    return { status: 500, body: { error: 'Supabase admin client not configured' } };
  }

  if (record.type === 'club_announcement' && record.club_id != null) {
    const { data: membership } = await admin
      .from('club_members')
      .select('is_muted')
      .eq('club_id', record.club_id)
      .eq('user_id', record.recipient_user_id)
      .maybeSingle();

    if (membership?.is_muted === true) {
      return { status: 200, body: { skipped: true, reason: 'club_muted' } };
    }
  }

  const isCourtCall = record.type === 'court_call';
  const payload: LockScreenPushPayload = {
    title: record.title,
    body: record.body || 'Mở PickGo để xem chi tiết.',
    url: record.target_url || '/notifications',
    tag: isCourtCall
      ? `court-call-${record.entity_id ?? record.id}`
      : `${record.type}-${record.id}`,
    priority: isCourtCall ? 'urgent' : 'normal',
    renotify: isCourtCall,
  };

  const sendFn = deps?.sendPush ?? ((ids, p) => sendPushToUsers(ids, p, { adminClient: admin }));
  const pushResult = await sendFn([record.recipient_user_id], payload);

  await admin
    .from('user_notifications')
    .update({ push_dispatched_at: new Date().toISOString() })
    .eq('id', record.id);

  return {
    status: 200,
    body: {
      dispatched: true,
      notificationId: record.id,
      type: record.type,
      pushResult,
    },
  };
}
