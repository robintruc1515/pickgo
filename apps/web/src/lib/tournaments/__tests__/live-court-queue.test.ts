import { describe, expect, it } from 'vitest';
import {
  compareScheduleSlotCode,
  formatScheduleSlotBadge,
  selectCourtLiveQueue,
  type CourtQueueCandidate,
} from '../live-court-queue';

interface MockMatchItem {
  id: string;
  label: string;
}

function makeCandidate(
  overrides: Partial<CourtQueueCandidate<MockMatchItem>> & { id: string; label?: string },
): CourtQueueCandidate<MockMatchItem> {
  return {
    item: { id: overrides.id, label: overrides.label ?? overrides.id },
    courtId: overrides.courtId ?? 'court-1',
    status: overrides.status ?? 'scheduled',
    hasBothTeams: overrides.hasBothTeams ?? true,
    scheduledAt: overrides.scheduledAt ?? null,
    scheduleSlotCode: overrides.scheduleSlotCode ?? null,
    isGroupStage: overrides.isGroupStage ?? true,
    slotOrder: overrides.slotOrder ?? 1,
    round: overrides.round ?? 1,
    matchIndex: overrides.matchIndex ?? 1,
    hasDraft: overrides.hasDraft ?? false,
    queuePriority: overrides.queuePriority ?? null,
  };
}

describe('selectCourtLiveQueue', () => {
  it('fixes Sân 1 regression: K01 comes first and K02 comes second instead of BK1 Chờ xếp cặp', () => {
    const candidates = [
      makeCandidate({
        id: 'bk1',
        courtId: 'court-1',
        status: 'scheduled',
        hasBothTeams: false,
        scheduledAt: '2026-12-20T02:25:00Z',
        scheduleSlotCode: 'BK1',
        isGroupStage: false,
      }),
      makeCandidate({
        id: 'k10',
        courtId: 'court-1',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-20T00:40:00Z',
        scheduleSlotCode: 'K10',
        isGroupStage: true,
      }),
      makeCandidate({
        id: 'k02',
        courtId: 'court-1',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
        isGroupStage: true,
      }),
      makeCandidate({
        id: 'k01',
        courtId: 'court-1',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-19T22:25:00Z',
        scheduleSlotCode: 'K01',
        isGroupStage: true,
      }),
    ];

    const queue = selectCourtLiveQueue(candidates, 'court-1');
    expect(queue.map((q) => q.id)).toEqual(['k01', 'k02', 'k10', 'bk1']);
  });

  it('fixes Sân 2 regression: K01 (WIN vs Team 532) precedes K02 and K10 (A4 vs A5)', () => {
    const candidates = [
      makeCandidate({
        id: 'k10-a4-a5',
        courtId: 'court-2',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-20T00:40:00Z',
        scheduleSlotCode: 'K10',
      }),
      makeCandidate({
        id: 'k01-win-532',
        courtId: 'court-2',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-19T22:25:00Z',
        scheduleSlotCode: 'K01',
      }),
      makeCandidate({
        id: 'k02-gtt-532',
        courtId: 'court-2',
        status: 'scheduled',
        hasBothTeams: true,
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
      }),
    ];

    const queue = selectCourtLiveQueue(candidates, 'court-2');
    expect(queue.map((q) => q.id)).toEqual(['k01-win-532', 'k02-gtt-532', 'k10-a4-a5']);
  });

  it('enforces status priority in_progress > calling > submitted > scheduled', () => {
    const candidates = [
      makeCandidate({
        id: 'k01-scheduled',
        status: 'scheduled',
        scheduledAt: '2026-12-19T22:25:00Z',
        scheduleSlotCode: 'K01',
      }),
      makeCandidate({
        id: 'k02-submitted',
        status: 'submitted',
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
      }),
      makeCandidate({
        id: 'k03-calling',
        status: 'calling',
        scheduledAt: '2026-12-19T22:55:00Z',
        scheduleSlotCode: 'K03',
      }),
      makeCandidate({
        id: 'k04-live',
        status: 'in_progress',
        scheduledAt: '2026-12-19T23:10:00Z',
        scheduleSlotCode: 'K04',
      }),
    ];

    const queue = selectCourtLiveQueue(candidates, 'court-1');
    expect(queue.map((q) => q.id)).toEqual([
      'k04-live',
      'k03-calling',
      'k02-submitted',
      'k01-scheduled',
    ]);
  });

  it('excludes terminal statuses so finishing K01 promotes K02 to current and K03 to next', () => {
    const candidates = [
      makeCandidate({
        id: 'k01-confirmed',
        status: 'confirmed',
        scheduledAt: '2026-12-19T22:25:00Z',
        scheduleSlotCode: 'K01',
      }),
      makeCandidate({
        id: 'k01b-cancelled',
        status: 'cancelled',
        scheduledAt: '2026-12-19T22:25:00Z',
        scheduleSlotCode: 'K01',
      }),
      makeCandidate({
        id: 'k01c-walkover',
        status: 'walkover',
        scheduledAt: '2026-12-19T22:30:00Z',
        scheduleSlotCode: 'K01',
      }),
      makeCandidate({
        id: 'k02-next',
        status: 'scheduled',
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
      }),
      makeCandidate({
        id: 'k03-on-deck',
        status: 'scheduled',
        scheduledAt: '2026-12-19T22:55:00Z',
        scheduleSlotCode: 'K03',
      }),
    ];

    const queue = selectCourtLiveQueue(candidates, 'court-1');
    expect(queue[0]?.id).toBe('k02-next');
    expect(queue[1]?.id).toBe('k03-on-deck');
  });

  it('orders slot codes naturally when scheduledAt is null', () => {
    const slots = ['KO-FINAL', 'K10', 'BK1', 'K02', 'KO-3RD', 'K15', 'K01'];
    const sorted = [...slots].sort(compareScheduleSlotCode);
    expect(sorted).toEqual(['K01', 'K02', 'K10', 'K15', 'BK1', 'KO-3RD', 'KO-FINAL']);
  });

  it('formats Vietnam HH:MM and slot code badge cleanly', () => {
    expect(formatScheduleSlotBadge('2026-12-19T22:25:00Z', 'K01')).toBe('05:25 • K01');
    expect(formatScheduleSlotBadge(null, 'K01')).toBe('K01');
    expect(formatScheduleSlotBadge('2026-12-19T22:25:00Z', null)).toBe('05:25');
  });

  it('promotes K04 ahead of K02/K03 via queuePriority and restores K02 when reset to null', () => {
    const promoted = [
      makeCandidate({
        id: 'k02',
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
        queuePriority: null,
      }),
      makeCandidate({
        id: 'k03',
        scheduledAt: '2026-12-19T22:55:00Z',
        scheduleSlotCode: 'K03',
        queuePriority: null,
      }),
      makeCandidate({
        id: 'k04',
        scheduledAt: '2026-12-19T23:10:00Z',
        scheduleSlotCode: 'K04',
        queuePriority: -10,
      }),
    ];

    expect(selectCourtLiveQueue(promoted, 'court-1').map((q) => q.id)).toEqual([
      'k04',
      'k02',
      'k03',
    ]);

    const restored = promoted.map((c) =>
      c.item.id === 'k04' ? { ...c, queuePriority: null } : c,
    );
    expect(selectCourtLiveQueue(restored, 'court-1').map((q) => q.id)).toEqual([
      'k02',
      'k03',
      'k04',
    ]);
  });

  it('orders draft matches ahead of scheduled matches and below calling', () => {
    const candidates = [
      makeCandidate({
        id: 'k02-sched',
        status: 'scheduled',
        scheduledAt: '2026-12-19T22:40:00Z',
        scheduleSlotCode: 'K02',
      }),
      makeCandidate({
        id: 'k03-draft',
        status: 'scheduled',
        hasDraft: true,
        scheduledAt: '2026-12-19T22:55:00Z',
        scheduleSlotCode: 'K03',
      }),
      makeCandidate({
        id: 'k04-calling',
        status: 'calling',
        scheduledAt: '2026-12-19T23:10:00Z',
        scheduleSlotCode: 'K04',
      }),
    ];

    expect(selectCourtLiveQueue(candidates, 'court-1').map((q) => q.id)).toEqual([
      'k04-calling',
      'k03-draft',
      'k02-sched',
    ]);
  });
});
