import type { SupabaseClient } from '@supabase/supabase-js';
import { sendPushToUsers } from '@/lib/server/web-push';

export interface ProExpiryReminderResult {
  checked_count: number;
  reminded_7d_clubs: number;
  reminded_3d_clubs: number;
  reminded_trial_2d_clubs: number;
  reminded_trial_1d_clubs: number;
  notifications_created: number;
  push_sent: number;
}

export type ExpiryReminderBucket = 'paid_7d' | 'paid_3d' | 'trial_2d' | 'trial_1d' | null;

export interface EntitlementReminderRowLike {
  expires_at: string | null;
  is_trial?: boolean | null;
  expiry_notified_7d_at?: string | null;
  expiry_notified_3d_at?: string | null;
  trial_notified_2d_at?: string | null;
  trial_notified_1d_at?: string | null;
}

export function classifyProExpiryReminderBucket(
  row: EntitlementReminderRowLike,
  nowMs: number,
): ExpiryReminderBucket {
  if (!row.expires_at) return null;
  const expMs = Date.parse(String(row.expires_at));
  if (!Number.isFinite(expMs) || expMs <= nowMs) return null;

  const hoursLeft = (expMs - nowMs) / 3_600_000;
  const daysLeft = Math.max(1, Math.ceil(hoursLeft / 24));

  if (row.is_trial === true) {
    if (hoursLeft <= 24 && !row.trial_notified_1d_at) return 'trial_1d';
    if (hoursLeft > 24 && hoursLeft <= 48 && !row.trial_notified_2d_at) return 'trial_2d';
    return null;
  }

  if (daysLeft <= 3 && !row.expiry_notified_3d_at) return 'paid_3d';
  if (daysLeft > 3 && daysLeft <= 7 && !row.expiry_notified_7d_at) return 'paid_7d';
  return null;
}

export async function runClubProExpiryReminderSweep(
  adminClient: SupabaseClient,
): Promise<ProExpiryReminderResult> {
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const nowIso = now.toISOString();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = adminClient as any;
  const { data: rows, error } = await db
    .from('club_entitlements')
    .select(
      'club_id, expires_at, is_trial, expiry_notified_7d_at, expiry_notified_3d_at, trial_notified_2d_at, trial_notified_1d_at, clubs!inner(id, name, slug, deleted_at, status)',
    )
    .eq('plan_code', 'pro')
    .in('status', ['active', 'trial'])
    .not('expires_at', 'is', null)
    .gt('expires_at', nowIso)
    .lte('expires_at', in7Days);

  if (error || !Array.isArray(rows) || rows.length === 0) {
    return {
      checked_count: 0,
      reminded_7d_clubs: 0,
      reminded_3d_clubs: 0,
      reminded_trial_2d_clubs: 0,
      reminded_trial_1d_clubs: 0,
      notifications_created: 0,
      push_sent: 0,
    };
  }

  let reminded7d = 0;
  let reminded3d = 0;
  let remindedTrial2d = 0;
  let remindedTrial1d = 0;
  let notifCreated = 0;
  let pushSent = 0;

  for (const row of rows) {
    const club = row.clubs;
    if (!club || club.deleted_at || club.status === 'archived') continue;

    const bucket = classifyProExpiryReminderBucket(row, now.getTime());
    if (!bucket) continue;

    const expMs = Date.parse(String(row.expires_at));
    const daysLeft = Math.max(1, Math.ceil((expMs - now.getTime()) / 86_400_000));

    const { data: staffRows } = await db
      .from('club_members')
      .select('user_id')
      .eq('club_id', club.id)
      .eq('status', 'active')
      .in('role', ['owner', 'admin']);

    const recipientIds: string[] = Array.from(
      new Set(
        ((staffRows ?? []) as Array<{ user_id: string }>)
          .map((s) => s.user_id)
          .filter(Boolean),
      ),
    );
    if (recipientIds.length === 0) continue;

    let title: string;
    let body: string;
    let patch: Record<string, string>;

    if (bucket === 'trial_2d') {
      title = `⏳ Dùng thử CLB Pro của ${club.name} còn 2 ngày`;
      body = `Gói dùng thử CLB Pro của ${club.name} chỉ còn 2 ngày! Nâng cấp để không gián đoạn Xé vé & Quầy nước.`;
      patch = { trial_notified_2d_at: nowIso };
    } else if (bucket === 'trial_1d') {
      title = `🔔 Ngày cuối dùng thử CLB Pro cho ${club.name}`;
      body = `Ngày cuối dùng thử CLB Pro cho ${club.name} — dữ liệu của bạn vẫn được giữ nguyên an toàn.`;
      patch = { trial_notified_1d_at: nowIso };
    } else {
      title = `⏳ Gói CLB Pro của ${club.name} còn ${daysLeft} ngày`;
      body = 'Gia hạn nhanh để không gián đoạn Xé vé Social, Cụm sân & Giải đấu Pro.';
      patch =
        bucket === 'paid_3d'
          ? { expiry_notified_3d_at: nowIso }
          : { expiry_notified_7d_at: nowIso };
    }

    const targetUrl = `/clubs/${club.id}/settings?upgrade=1#club-plan-card`;

    const inserts = recipientIds.map((uid) => ({
      recipient_user_id: uid,
      club_id: club.id,
      type: 'system',
      category: 'club',
      entity_type: 'club_entitlement',
      entity_id: club.id,
      title,
      body,
      target_url: targetUrl,
      metadata: { days_left: daysLeft, bucket, is_trial: Boolean(row.is_trial), expires_at: row.expires_at },
    }));

    const { error: insertErr } = await db.from('user_notifications').insert(inserts);
    if (!insertErr) {
      notifCreated += inserts.length;
    }

    const pushRes = await sendPushToUsers(
      recipientIds,
      {
        title,
        body,
        url: targetUrl,
        tag: `club-pro-expiry-${club.id}-${bucket}`,
        priority: 'normal',
      },
      { adminClient },
    );
    pushSent += pushRes.sentCount;

    await db.from('club_entitlements').update(patch).eq('club_id', club.id);

    if (bucket === 'paid_3d') reminded3d += 1;
    else if (bucket === 'paid_7d') reminded7d += 1;
    else if (bucket === 'trial_2d') remindedTrial2d += 1;
    else if (bucket === 'trial_1d') remindedTrial1d += 1;
  }

  return {
    checked_count: rows.length,
    reminded_7d_clubs: reminded7d,
    reminded_3d_clubs: reminded3d,
    reminded_trial_2d_clubs: remindedTrial2d,
    reminded_trial_1d_clubs: remindedTrial1d,
    notifications_created: notifCreated,
    push_sent: pushSent,
  };
}
