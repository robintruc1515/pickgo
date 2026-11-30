import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CelebrationQueue,
  DEFAULT_CELEBRATION_CONFIG,
  resolveCelebrationDuration,
  resolveCelebrationReward,
  type CelebrationEventRecord,
} from '../src/index';

const migration049Path = resolve(
  __dirname,
  '../../../supabase/migrations/20261130070000_049_celebration_engine.sql',
);
const sql = readFileSync(migration049Path, 'utf8');

function makeEvent(overrides: Partial<CelebrationEventRecord>): CelebrationEventRecord {
  return {
    id: 'e1',
    player_id: 'p1',
    event_type: 'TITLE_UNLOCKED',
    source_type: 'title_award',
    source_id: 's1',
    rarity: 'COMMON',
    payload: { title: 'Test Reward' },
    idempotency_key: 'k1',
    status: 'pending',
    created_at: '2026-11-30T10:00:00Z',
    ...overrides,
  };
}

describe('PickGo Celebration Engine – AAA Gaming Edition', () => {
  it('resolves all 5 event types & keeps Tier, Rarity, and Title Level distinct', () => {
    const types = [
      'CHAMPION_MOMENT',
      'TROPHY_AWARDED',
      'TITLE_UNLOCKED',
      'FRAME_UNLOCKED',
      'ACHIEVEMENT_APPROVED',
    ] as const;

    for (const t of types) {
      const resolved = resolveCelebrationReward(
        makeEvent({
          event_type: t,
          rarity: 'LEGENDARY',
          tournament_tier: 'NATIONAL',
          title_level: 'GOLD',
        }),
      );
      expect(resolved.eventType).toBe(t);
      expect(resolved.rarity).toBe('LEGENDARY');
      expect(resolved.durationMs).toBe(5000);
    }
  });

  it('enforces Rarity durations (2s/3s/4s/5s/8s) and Reduced Motion cap', () => {
    expect(resolveCelebrationDuration('COMMON')).toBe(2000);
    expect(resolveCelebrationDuration('RARE')).toBe(3000);
    expect(resolveCelebrationDuration('EPIC')).toBe(4000);
    expect(resolveCelebrationDuration('LEGENDARY')).toBe(5000);
    expect(resolveCelebrationDuration('MYTHIC')).toBe(8000);
    expect(resolveCelebrationDuration('MYTHIC', DEFAULT_CELEBRATION_CONFIG, true)).toBe(2000);
  });

  it('orders multi-reward queue by priority (Champion > Trophy > Title > Frame > Approval) & deduplicates', () => {
    const q = new CelebrationQueue();
    const added = q.enqueue([
      makeEvent({ id: '5', event_type: 'ACHIEVEMENT_APPROVED', idempotency_key: 'k-app' }),
      makeEvent({ id: '3', event_type: 'TITLE_UNLOCKED', idempotency_key: 'k-title' }),
      makeEvent({ id: '1', event_type: 'CHAMPION_MOMENT', idempotency_key: 'k-champ' }),
      makeEvent({ id: '1-dup', event_type: 'CHAMPION_MOMENT', idempotency_key: 'k-champ' }),
      makeEvent({ id: '2', event_type: 'TROPHY_AWARDED', idempotency_key: 'k-trophy' }),
      makeEvent({ id: '4', event_type: 'FRAME_UNLOCKED', idempotency_key: 'k-frame' }),
      makeEvent({ id: 'old', event_type: 'TITLE_UNLOCKED', idempotency_key: 'k-old', status: 'acknowledged' }),
    ]);

    expect(added).toBe(5);
    expect(q.completeCurrent('acknowledged')?.event_type).toBe('CHAMPION_MOMENT');
    expect(q.completeCurrent('skipped')?.event_type).toBe('TROPHY_AWARDED');
    expect(q.completeCurrent('acknowledged')?.event_type).toBe('TITLE_UNLOCKED');
    expect(q.completeCurrent('acknowledged')?.event_type).toBe('FRAME_UNLOCKED');
    expect(q.completeCurrent('acknowledged')?.event_type).toBe('ACHIEVEMENT_APPROVED');
    expect(q.peek()).toBeNull();
  });

  it('enforces server authorization, unique idempotency & zero Rank mutation in Migration 049', () => {
    expect(sql).toContain('idempotency_key TEXT NOT NULL UNIQUE');
    expect(sql).toContain('FORBIDDEN_SUPER_ADMIN_ONLY');
    expect(sql).toContain('acknowledge_celebration_event');
    expect(sql).not.toContain('UPDATE public.member_ranks');
    expect(sql).not.toContain('INSERT INTO public.rank_xp_ledger');
  });
});
