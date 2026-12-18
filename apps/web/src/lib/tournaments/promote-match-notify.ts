import type { LockScreenPushPayload } from '@/lib/server/web-push';

export interface PromotePushRpcResult {
  target_id: string;
  tournament_id: string;
  tournament_slug?: string | null;
  court_label?: string | null;
  slot_code?: string | null;
  team_a_name?: string | null;
  team_b_name?: string | null;
  reason?: string | null;
  notify_player_user_ids?: unknown;
  notify_organizer_user_ids?: unknown;
  unlinked_players_count?: number | null;
}

export interface BuiltPromotePushBatches {
  playerBatch: {
    userIds: string[];
    payload: LockScreenPushPayload;
  };
  organizerBatch: {
    userIds: string[];
    payload: LockScreenPushPayload;
  };
  unlinkedPlayersCount: number;
}

function normalizeUuidList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function buildPromotePushPayloads(
  rpcResult: PromotePushRpcResult,
): BuiltPromotePushBatches {
  const courtLabel = rpcResult.court_label?.trim() || 'Sân thi đấu';
  const slotCode = rpcResult.slot_code?.trim() || '';
  const slotPrefix = slotCode ? `[${slotCode}] ` : '';
  const teamA = rpcResult.team_a_name?.trim() || 'Đội A';
  const teamB = rpcResult.team_b_name?.trim() || 'Đội B';
  const reason = rpcResult.reason?.trim() || 'Đẩy trận lên do sự cố sân';
  const slug = rpcResult.tournament_slug?.trim() || rpcResult.tournament_id;

  const playerIds = normalizeUuidList(rpcResult.notify_player_user_ids);
  const playerSet = new Set(playerIds);
  const organizerIds = normalizeUuidList(rpcResult.notify_organizer_user_ids).filter(
    (uid) => !playerSet.has(uid),
  );

  return {
    playerBatch: {
      userIds: playerIds,
      payload: {
        title: `⚡ Đẩy lịch sớm — Ra ${courtLabel} ngay!`,
        body: `${slotPrefix}${teamA} vs ${teamB} vừa được đôn lên đánh sớm (${reason}). Vui lòng vào sân ngay!`,
        url: `/live/${slug}?mine=1`,
        tag: `promote-${rpcResult.target_id}`,
        priority: 'urgent',
        renotify: true,
      },
    },
    organizerBatch: {
      userIds: organizerIds,
      payload: {
        title: `⬆️ ${courtLabel} đẩy trận lên trước`,
        body: `${slotPrefix}${teamA} vs ${teamB} được đôn lên đầu hàng đợi • Lý do: ${reason}`,
        url: `/tournaments/${rpcResult.tournament_id}?tab=schedule`,
        tag: `promote-btc-${rpcResult.target_id}`,
        priority: 'normal',
        renotify: false,
      },
    },
    unlinkedPlayersCount: Math.max(0, Number(rpcResult.unlinked_players_count ?? 0) || 0),
  };
}

export function formatPromoteSuccessToast(input: {
  notifiedPlayersCount: number;
  notifiedOrganizersCount: number;
  unlinkedPlayersCount: number;
}): string {
  const players = Math.max(0, input.notifiedPlayersCount || 0);
  const unlinked = Math.max(0, input.unlinkedPlayersCount || 0);
  if (unlinked > 0) {
    return `✓ Đã đẩy lên & báo BTC (+${players} VĐV có app). Lưu ý gọi loa thêm vì còn ${unlinked} VĐV chưa cài app!`;
  }
  return `✓ Đã đẩy lên đầu sân & báo Push tới ${players} VĐV + BTC`;
}
