import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/web-push', () => ({
  sendPushToUsers: vi.fn(),
}));

import { classifyProExpiryReminderBucket } from '../pro-expiry-reminders';

describe('classifyProExpiryReminderBucket', () => {
  const now = Date.parse('2026-12-28T07:00:00Z');
  const h = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

  it('classifies paid Pro reminders at 7d and 3d without duplicate firing', () => {
    expect(classifyProExpiryReminderBucket({ expires_at: h(24 * 6), is_trial: false }, now)).toBe('paid_7d');
    expect(
      classifyProExpiryReminderBucket(
        { expires_at: h(24 * 6), is_trial: false, expiry_notified_7d_at: new Date(now).toISOString() },
        now,
      ),
    ).toBeNull();
    expect(classifyProExpiryReminderBucket({ expires_at: h(24 * 2), is_trial: false }, now)).toBe('paid_3d');
    expect(
      classifyProExpiryReminderBucket(
        { expires_at: h(24 * 2), is_trial: false, expiry_notified_3d_at: new Date(now).toISOString() },
        now,
      ),
    ).toBeNull();
  });

  it('classifies trial reminders strictly at <=48h and <=24h', () => {
    expect(classifyProExpiryReminderBucket({ expires_at: h(72), is_trial: true }, now)).toBeNull();
    expect(classifyProExpiryReminderBucket({ expires_at: h(40), is_trial: true }, now)).toBe('trial_2d');
    expect(
      classifyProExpiryReminderBucket(
        { expires_at: h(40), is_trial: true, trial_notified_2d_at: new Date(now).toISOString() },
        now,
      ),
    ).toBeNull();
    expect(classifyProExpiryReminderBucket({ expires_at: h(18), is_trial: true }, now)).toBe('trial_1d');
    expect(
      classifyProExpiryReminderBucket(
        { expires_at: h(18), is_trial: true, trial_notified_1d_at: new Date(now).toISOString() },
        now,
      ),
    ).toBeNull();
    expect(classifyProExpiryReminderBucket({ expires_at: h(-1), is_trial: true }, now)).toBeNull();
  });
});
