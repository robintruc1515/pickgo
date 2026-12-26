import type { SupabaseClient } from '@supabase/supabase-js';
import { sendPushToUsers } from '@/lib/server/web-push';

export interface ProExpiryReminderResult {
  checked_count: number;
  reminded_7d_clubs: number;
  reminded_3d_clubs: number;
  notifications_created: number;
  push_sent: number;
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
      'club_id, expires_at, expiry_notified_7d_at, expiry_notified_3d_at, clubs!inner(id, name, slug, deleted_at, status)',
    )
    .eq('plan_code', 'pro')
    .eq('status', 'active')
    .not('expires_at', 'is', null)
    .gt('expires_at', nowIso)
    .lte('expires_at', in7Days);

  if (error || !Array.isArray(rows) || rows.length === 0) {
    return {
      checked_count: 0,
      reminded_7d_clubs: 0,
      reminded_3d_clubs: 0,
      notifications_created: 0,
      push_sent: 0,
    };
  }

  let reminded7d = 0;
  let reminded3d = 0;
  let notifCreated = 0;
  let pushSent = 0;

  for (const row of rows) {
    const club = row.clubs;
    if (!club || club.deleted_at || club.status === 'archived') continue;

    const expMs = Date.parse(String(row.expires_at));
    if (!Number.isFinite(expMs)) continue;
    const daysLeft = Math.max(1, Math.ceil((expMs - now.getTime()) / 86_400_000));

    let bucket: '3d' | '7d' | null = null;
    if (daysLeft <= 3 && !row.expiry_notified_3d_at) {
      bucket = '3d';
    } else if (daysLeft > 3 && daysLeft <= 7 && !row.expiry_notified_7d_at) {
      bucket = '7d';
    }
    if (!bucket) continue;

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

    const title = `⏳ Gói CLB Pro của ${club.name} còn ${daysLeft} ngày`;
    const body =
      'Gia hạn nhanh để không gián đoạn Xé vé Social, Cụm sân & Giải đấu Pro.';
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
      metadata: { days_left: daysLeft, bucket, expires_at: row.expires_at },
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

    const patch =
      bucket === '3d'
        ? { expiry_notified_3d_at: nowIso }
        : { expiry_notified_7d_at: nowIso };
    await db.from('club_entitlements').update(patch).eq('club_id', club.id);

    if (bucket === '3d') reminded3d += 1;
    else reminded7d += 1;
  }

  return {
    checked_count: rows.length,
    reminded_7d_clubs: reminded7d,
    reminded_3d_clubs: reminded3d,
    notifications_created: notifCreated,
    push_sent: pushSent,
  };
}
