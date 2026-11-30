import {
  DEFAULT_CELEBRATION_CONFIG,
  type CelebrationConfigSpec,
  type CelebrationEventRecord,
} from './types.js';

/**
 * Pure FIFO + Priority CelebrationQueue:
 * - Priority: CHAMPION_MOMENT (1) > TROPHY_AWARDED (2) > TITLE_UNLOCKED (3) > FRAME_UNLOCKED (4) > ACHIEVEMENT_APPROVED (5)
 * - Deduplicates by idempotency_key
 * - Never re-queues acknowledged or skipped events (reload-safe)
 */
export class CelebrationQueue {
  private items: CelebrationEventRecord[] = [];
  private seenKeys = new Set<string>();
  private config: CelebrationConfigSpec;

  constructor(config: CelebrationConfigSpec = DEFAULT_CELEBRATION_CONFIG) {
    this.config = config;
  }

  public enqueue(events: CelebrationEventRecord[]): number {
    let added = 0;
    for (const ev of events) {
      if (ev.status !== 'pending' && ev.status !== 'delivered') continue;
      if (this.seenKeys.has(ev.idempotency_key)) continue;
      this.seenKeys.add(ev.idempotency_key);
      this.items.push(ev);
      added += 1;
    }
    this.sortQueue();
    return added;
  }

  private sortQueue(): void {
    const priorities = this.config.event_priorities;
    this.items.sort((a, b) => {
      const pa = priorities[a.event_type] ?? 99;
      const pb = priorities[b.event_type] ?? 99;
      if (pa !== pb) return pa - pb;
      return Date.parse(a.created_at) - Date.parse(b.created_at);
    });
  }

  public peek(): CelebrationEventRecord | null {
    return this.items[0] ?? null;
  }

  public completeCurrent(status: 'acknowledged' | 'skipped' = 'acknowledged'): CelebrationEventRecord | null {
    const current = this.items.shift() ?? null;
    if (current) {
      current.status = status;
    }
    return current;
  }

  public clear(): void {
    this.items = [];
  }

  public size(): number {
    return this.items.length;
  }

  public getAll(): CelebrationEventRecord[] {
    return [...this.items];
  }
}
