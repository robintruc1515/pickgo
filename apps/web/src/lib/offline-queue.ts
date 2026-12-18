// ============================================================================
// Offline Score Queue (IndexedDB via Dexie)
// ============================================================================
// Lưu trữ điểm số do trọng tài nhập khi mất 4G/Wi-Fi tại sân.
// Mỗi thao tác lưu đi kèm 1 idempotencyKey (UUID) để RPC submit_match_score
// đảm bảo không ghi đè hoặc nhân đôi dữ liệu khi đồng bộ lại.
// ============================================================================

import Dexie, { type Table } from 'dexie';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from './supabase/database.types';

export interface OfflineGameScore {
  game_number: number;
  team1_score: number;
  team2_score: number;
}

export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface QueuedScoreUpdate {
  id?: number;
  idempotencyKey: string;
  matchId: string;
  kind?: 'score' | 'draft';
  targetType?: 'team_sub_match' | 'match';
  draftNote?: string | null;
  scores: OfflineGameScore[];
  winnerId: string | null;
  status: 'in_progress' | 'completed';
  expectedVersion: number;
  refereeToken?: string | null;
  refereePin?: string | null;
  syncStatus: SyncStatus;
  retries: number;
  lastError: string | null;
  createdAt: string;
}

class TournamentOfflineDB extends Dexie {
  scoreQueue!: Table<QueuedScoreUpdate, number>;

  constructor() {
    super('tournament_os_offline');
    this.version(1).stores({
      scoreQueue: '++id, idempotencyKey, matchId, syncStatus, createdAt',
    });
  }
}

let dbInstance: TournamentOfflineDB | null = null;

export function getOfflineDb(): TournamentOfflineDB {
  if (!dbInstance) {
    dbInstance = new TournamentOfflineDB();
  }
  return dbInstance;
}

/** Đưa 1 cập nhật tỷ số vào hàng đợi IndexedDB */
export async function enqueueScoreUpdate(input: {
  matchId: string;
  scores: OfflineGameScore[];
  winnerId: string | null;
  status: 'in_progress' | 'completed';
  expectedVersion: number;
  refereeToken?: string | null;
  refereePin?: string | null;
}): Promise<QueuedScoreUpdate> {
  const db = getOfflineDb();
  const item: QueuedScoreUpdate = {
    idempotencyKey: crypto.randomUUID(),
    matchId: input.matchId,
    scores: input.scores,
    winnerId: input.winnerId,
    status: input.status,
    expectedVersion: input.expectedVersion,
    refereeToken: input.refereeToken ?? null,
    refereePin: input.refereePin ?? null,
    syncStatus: 'pending',
    retries: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
  };

  const id = await db.scoreQueue.add(item);
  return { ...item, id };
}

/** Đưa 1 cập nhật điểm nháp vào hàng đợi IndexedDB khi mất mạng */
export async function enqueueDraftScoreUpdate(input: {
  targetType: 'team_sub_match' | 'match';
  targetId: string;
  scoreA: number;
  scoreB: number;
  note?: string | null;
  scores?: OfflineGameScore[];
  refereeToken?: string | null;
  refereePin?: string | null;
}): Promise<QueuedScoreUpdate> {
  const db = getOfflineDb();
  const item: QueuedScoreUpdate = {
    idempotencyKey: crypto.randomUUID(),
    matchId: input.targetId,
    kind: 'draft',
    targetType: input.targetType,
    draftNote: input.note ?? null,
    scores: input.scores ?? [{ game_number: 1, team1_score: input.scoreA, team2_score: input.scoreB }],
    winnerId: null,
    status: 'in_progress',
    expectedVersion: 1,
    refereeToken: input.refereeToken ?? null,
    refereePin: input.refereePin ?? null,
    syncStatus: 'pending',
    retries: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
  };

  const id = await db.scoreQueue.add(item);
  return { ...item, id };
}

/** Lấy số lượng bản ghi đang chờ đồng bộ */
export async function getPendingCount(): Promise<number> {
  const db = getOfflineDb();
  return db.scoreQueue
    .where('syncStatus')
    .anyOf(['pending', 'failed'])
    .count();
}

/** Lấy danh sách bản ghi đang chờ / lỗi */
export async function getPendingItems(): Promise<QueuedScoreUpdate[]> {
  const db = getOfflineDb();
  return db.scoreQueue
    .where('syncStatus')
    .anyOf(['pending', 'failed'])
    .sortBy('createdAt');
}

export interface SyncResult {
  synced: number;
  failed: number;
  errors: string[];
}

/**
 * Đồng bộ toàn bộ hàng đợi lên Supabase theo thứ tự thời gian (FIFO).
 * Dùng RPC `submit_match_score` với `p_idempotency_key` để đảm bảo an toàn.
 */
export async function syncPendingScores(
  supabase: SupabaseClient<Database>,
): Promise<SyncResult> {
  const db = getOfflineDb();
  const pending = await getPendingItems();

  let synced = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const item of pending) {
    if (!item.id) continue;

    await db.scoreQueue.update(item.id, { syncStatus: 'syncing' });

    try {
      let rpcErr: { message: string } | null = null;
      if (item.kind === 'draft' && item.targetType) {
        const s1 = item.scores[0]?.team1_score ?? 0;
        const s2 = item.scores[0]?.team2_score ?? 0;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await (supabase as any).rpc('referee_save_draft_score', {
          p_target_type: item.targetType,
          p_target_id: item.matchId,
          p_score_a: s1,
          p_score_b: s2,
          p_draft_sets: item.targetType === 'match' ? item.scores : null,
          p_note: item.draftNote ?? null,
          p_token: item.refereeToken ?? null,
          p_pin: item.refereePin ?? null,
        });
        rpcErr = res.error;
      } else {
        const { error } = await supabase.rpc('submit_match_score', {
          p_idempotency_key: item.idempotencyKey,
          p_match_id: item.matchId,
          p_scores: item.scores as unknown as Json,
          p_winner_id: item.winnerId ?? undefined,
          p_status: item.status,
          p_expected_version: item.expectedVersion ?? 1,
          p_referee_token: item.refereeToken ?? null,
          p_referee_pin: item.refereePin ?? null,
        });
        rpcErr = error;
      }

      if (rpcErr) {
        const isConflict = rpcErr.message.includes('VERSION_CONFLICT');
        const friendlyMsg = isConflict
          ? 'VERSION_CONFLICT: Trận đấu vừa được người khác cập nhật, đang tải lại dữ liệu mới nhất...'
          : rpcErr.message;
        await db.scoreQueue.update(item.id, {
          syncStatus: 'failed',
          retries: item.retries + 1,
          lastError: friendlyMsg,
        });
        failed++;
        errors.push(`Trận ${item.matchId}: ${friendlyMsg}`);
      } else {
        await db.scoreQueue.update(item.id, {
          syncStatus: 'synced',
          lastError: null,
        });
        synced++;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi mạng khi đồng bộ';
      await db.scoreQueue.update(item.id, {
        syncStatus: 'failed',
        retries: item.retries + 1,
        lastError: msg,
      });
      failed++;
      errors.push(msg);
    }
  }

  return { synced, failed, errors };
}

/** Xóa các bản ghi đã đồng bộ thành công để giữ IndexedDB gọn nhẹ */
export async function clearSyncedItems(): Promise<number> {
  const db = getOfflineDb();
  return db.scoreQueue.where('syncStatus').equals('synced').delete();
}
