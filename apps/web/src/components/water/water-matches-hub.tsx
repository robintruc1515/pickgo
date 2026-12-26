'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Check,
  CupSoda,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Share2,
  Shield,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  computeClubWaterLeaderboard,
  computeWaterRecipients,
  formatWaterScoringRuleBadge,
  type CanteenItemLite,
  type DeliveryCourtLite,
} from '@tournament-os/engine';
import type { SocialDrinkOrderFull } from '@/components/venue/SocialCourtBoardClient';
import { formatVnd, type PaymentChannelInfo } from '@/components/venue/venue-types';

const WaterMatchDrinkOrderSheet = dynamic(
  () => import('./WaterMatchDrinkOrderSheet').then((m) => m.WaterMatchDrinkOrderSheet),
  { ssr: false },
);
import { createClient } from '@/lib/supabase/client';
import { resolveClubMediaDisplayUrlsBatch } from '@/lib/media/storage-adapter';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { Button } from '@/components/ui/button';
import {
  formatWaterTimeLabel,
  toWaterEngineInput,
  type ClubWaterPlayerOption,
  type WaterActivityOption,
  type WaterMatchView,
} from '@/lib/water/types';
import { WaterMatchCreateSheet } from './water-match-create-sheet';
import { WaterLiveScoreboardModal } from './water-live-scoreboard-modal';
import { WaterSettleModal, WaterShareModal } from './water-settle-and-share-modals';
import { WaterPlayerProfileSheet } from './water-player-profile-sheet';

export interface WaterMatchesHubProps {
  clubId: string;
  clubName: string;
  currentUserId: string;
  currentUserPlayerIds: string[];
  isStaff: boolean;
  initialPlayers: ClubWaterPlayerOption[];
  initialActivities: WaterActivityOption[];
  initialMatches: WaterMatchView[];
  initialActivityId?: string | null;
  initialOpenCreate?: boolean;
  initialHighlightMatchId?: string | null;
  isVenueOwner?: boolean;
  canteenItems?: CanteenItemLite[];
  clubCourts?: DeliveryCourtLite[];
  paymentChannel?: PaymentChannelInfo | null;
  hasActiveSocialSession?: boolean;
  initialWaterDrinkOrders?: SocialDrinkOrderFull[];
}

type MainTab = 'board' | 'history' | 'leaderboard';
type HistoryFilter = 'all' | 'pending' | 'settled' | 'mine';

export function WaterMatchesHub({
  clubId,
  clubName,
  currentUserId,
  currentUserPlayerIds,
  isStaff,
  initialPlayers,
  initialActivities,
  initialMatches,
  initialActivityId = null,
  initialOpenCreate = false,
  initialHighlightMatchId = null,
  isVenueOwner = false,
  canteenItems = [],
  clubCourts = [],
  paymentChannel = null,
  hasActiveSocialSession = false,
  initialWaterDrinkOrders = [],
}: WaterMatchesHubProps) {
  const supabase = useMemo(() => createClient(), []);
  const instanceId = useId().replace(/:/g, '');

  const [players, setPlayers] = useState<ClubWaterPlayerOption[]>(initialPlayers);
  const [matches, setMatches] = useState<WaterMatchView[]>(initialMatches);
  const [activeTab, setActiveTab] = useState<MainTab>('board');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [monthKey, setMonthKey] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  // Interactive modals / sheets
  const [createOpen, setCreateOpen] = useState<boolean>(initialOpenCreate);
  const [rematchFrom, setRematchFrom] = useState<WaterMatchView | null>(null);
  const [scoreboardMatchId, setScoreboardMatchId] = useState<string | null>(null);
  const [settleMatch, setSettleMatch] = useState<WaterMatchView | null>(null);
  const [shareMatch, setShareMatch] = useState<WaterMatchView | null>(null);
  const [profileTarget, setProfileTarget] = useState<{
    playerId: string;
    name: string;
  } | null>(null);

  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WaterMatchView | null>(null);
  const [deleteReason, setDeleteReason] = useState<string>('');
  const [deleteBusy, setDeleteBusy] = useState<boolean>(false);
  const [winnerBannerMatch, setWinnerBannerMatch] = useState<WaterMatchView | null>(null);
  const [waterDrinkOrders, setWaterDrinkOrders] =
    useState<SocialDrinkOrderFull[]>(initialWaterDrinkOrders);
  const [orderSheetMatch, setOrderSheetMatch] = useState<WaterMatchView | null>(null);

  const canOrderFromCanteen = useMemo(
    () => Boolean(isVenueOwner && canteenItems.some((item) => item.is_available)),
    [isVenueOwner, canteenItems],
  );

  const refreshWaterDrinkOrders = useCallback(async () => {
    if (!isVenueOwner) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const { data } = await db
      .from('social_drink_orders')
      .select(
        '*, items:social_drink_order_items(id, item_id, item_name_snapshot, unit_price_vnd, quantity, line_total_vnd)',
      )
      .eq('club_id', clubId)
      .not('water_match_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(150);
    if (Array.isArray(data)) {
      setWaterDrinkOrders(data as SocialDrinkOrderFull[]);
    }
  }, [clubId, isVenueOwner, supabase]);

  const activeOrderByMatchId = useMemo(() => {
    const map = new Map<string, SocialDrinkOrderFull>();
    for (const o of waterDrinkOrders) {
      if (!o.water_match_id || o.status === 'cancelled') continue;
      if (!map.has(o.water_match_id)) {
        map.set(o.water_match_id, o);
      }
    }
    return map;
  }, [waterDrinkOrders]);

  const deliveredOrderByMatchId = useMemo(() => {
    const map = new Map<string, SocialDrinkOrderFull>();
    for (const o of waterDrinkOrders) {
      if (!o.water_match_id || o.status !== 'delivered') continue;
      if (!map.has(o.water_match_id)) {
        map.set(o.water_match_id, o);
      }
    }
    return map;
  }, [waterDrinkOrders]);

  const handleCancelDrinkOrder = async (orderId: string) => {
    setBusyMatchId(`cancel-order:${orderId}`);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_social_drink_order_status', {
        p_order_id: orderId,
        p_status: 'cancelled',
        p_cancel_reason: 'Người đặt hủy đơn trước khi quầy pha',
      });
      if (error) {
        showToast(error.message || 'Không thể hủy đơn nước.');
        return;
      }
      await refreshWaterDrinkOrders();
      showToast('Đã hủy đơn nước — bạn có thể đặt lại đơn mới.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const refreshMatches = useCallback(async (): Promise<WaterMatchView[] | null> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const { data: matchRows } = await db
      .from('water_matches')
      .select(
        '*, water_match_participants(id, water_match_id, player_id, role, treat_received_at, treat_received_by)',
      )
      .eq('club_id', clubId)
      .is('deleted_at', null)
      .neq('status', 'cancelled')
      .order('played_at', { ascending: false })
      .limit(120);

    if (!Array.isArray(matchRows)) return null;

    // Fetch latest club players so Ghost Players added by teammates appear immediately
    const { data: playerRows } = await supabase
      .from('players')
      .select('id, name, gender, profile_id')
      .eq('club_id', clubId)
      .order('name', { ascending: true });

    const profileIds = Array.from(
      new Set(
        (playerRows ?? [])
          .map((p) => p.profile_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const [{ data: profRows }, { data: frameRows }] = await Promise.all([
      profileIds.length > 0
        ? supabase
            .from('profiles')
            .select('id, display_name, name, avatar_url')
            .in('id', profileIds)
        : Promise.resolve({ data: [] }),
      profileIds.length > 0
        ? supabase
            .from('player_active_frame')
            .select('user_id, asset_key')
            .in('user_id', profileIds)
        : Promise.resolve({ data: [] }),
    ]);

    const profMap = new Map(
      (profRows ?? []).map((pr) => [pr.id, pr]),
    );
    const frameMap = new Map(
      (frameRows ?? []).map((fr) => [fr.user_id, fr.asset_key]),
    );

    const hydratedPlayers: ClubWaterPlayerOption[] = (playerRows ?? []).map((p) => {
      const pr = p.profile_id ? profMap.get(p.profile_id) : null;
      return {
        id: p.id,
        userId: p.profile_id ?? null,
        displayName: pr?.display_name?.trim() || pr?.name?.trim() || p.name,
        gender: p.gender ?? null,
        avatarUrl: pr?.avatar_url ?? null,
        activeFrameKey: p.profile_id ? frameMap.get(p.profile_id) ?? null : null,
        isGhost: !p.profile_id,
      };
    });
    setPlayers(hydratedPlayers);

    const pLookup = new Map(hydratedPlayers.map((p) => [p.id, p]));
    const actLookup = new Map(initialActivities.map((a) => [a.id, a.title]));

    // Batch-sign proof images if present
    const proofPaths = matchRows
      .map((m) => m.treat_proof_path)
      .filter((p): p is string => typeof p === 'string' && p.length > 0);
    const signedProofMap =
      proofPaths.length > 0
        ? await resolveClubMediaDisplayUrlsBatch(supabase, proofPaths.slice(0, 20), 3600)
        : new Map<string, string>();

    const hydrated: WaterMatchView[] = matchRows.map((row) => ({
      ...row,
      activity_title: row.activity_id ? actLookup.get(row.activity_id) ?? null : null,
      treat_proof_signed_url: row.treat_proof_path
        ? signedProofMap.get(row.treat_proof_path) ?? null
        : null,
      participants: (
        (row.water_match_participants as Array<{
          id: string;
          water_match_id: string;
          player_id: string;
          role: 'team_a' | 'team_b' | 'referee';
          treat_received_at: string | null;
          treat_received_by: string | null;
        }>) ?? []
      ).map((pt) => {
        const info = pLookup.get(pt.player_id);
        return {
          ...pt,
          user_id: info?.userId ?? null,
          display_name: info?.displayName ?? 'VĐV CLB',
          avatar_url: info?.avatarUrl ?? null,
          active_frame_key: info?.activeFrameKey ?? null,
        };
      }),
    }));

    setMatches(hydrated);
    return hydrated;
  }, [clubId, initialActivities, supabase]);

  useRealtimeResync(
    `water-matches-${clubId}-${instanceId}`,
    () => {
      void refreshMatches();
      void refreshWaterDrinkOrders();
    },
    [
      { event: '*', table: 'water_matches', filter: `club_id=eq.${clubId}` },
      { event: '*', table: 'water_match_participants' },
      ...(isVenueOwner
        ? [{ event: '*' as const, table: 'social_drink_orders', filter: `club_id=eq.${clubId}` }]
        : []),
    ],
  );

  // If deep-linked with ?matchId=... that lives in settled history, switch tab gently
  useEffect(() => {
    if (!initialHighlightMatchId) return;
    const found = matches.find((m) => m.id === initialHighlightMatchId);
    if (found && found.status === 'completed' && found.treat_status !== 'pending') {
      setActiveTab('history');
    }
  }, [initialHighlightMatchId, matches]);

  const sendNotifyNonBlocking = (payload: {
    matchId: string;
    eventKind: 'created' | 'pending_confirm' | 'completed' | 'settled';
    courtLabel?: string;
    summaryText?: string;
  }) => {
    void fetch(`/api/clubs/${clubId}/water-matches/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  };

  const handleToggleRecipient = async (matchId: string, playerId: string, name: string) => {
    setBusyMatchId(matchId);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('toggle_water_recipient_received', {
        p_match_id: matchId,
        p_player_id: playerId,
      });
      if (error) {
        showToast(error.message || 'Không thể cập nhật.');
        return;
      }
      await refreshMatches();
      if (data?.treat_status === 'settled') {
        showToast('🎉 Đủ người nhận nước — Kèo đã hoàn tất!');
        sendNotifyNonBlocking({ matchId, eventKind: 'settled' });
      } else {
        showToast(`Đã cập nhật trạng thái nhận nước của ${name}`);
      }
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleConfirmOpponentScore = async (m: WaterMatchView) => {
    setBusyMatchId(m.id);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('submit_or_confirm_water_match', {
        p_match_id: m.id,
        p_action: 'confirm',
        p_sets: m.sets,
        p_expected_version: m.version,
      });
      if (error) {
        showToast(error.message || 'Không thể xác nhận tỷ số.');
        return;
      }
      await refreshMatches();
      showToast('✓ Đã xác nhận tỷ số! Phiếu mời nước đã mở.');
      sendNotifyNonBlocking({
        matchId: m.id,
        eventKind: 'completed',
        courtLabel: m.court_label || 'Sân CLB',
      });
    } finally {
      setBusyMatchId(null);
    }
  };

  const myPlayerIdSet = useMemo(() => new Set(currentUserPlayerIds), [currentUserPlayerIds]);

  const liveMatches = useMemo(
    () => matches.filter((m) => m.status === 'playing' || m.status === 'open'),
    [matches],
  );
  const confirmMatches = useMemo(
    () => matches.filter((m) => m.status === 'pending_confirm'),
    [matches],
  );
  const pendingTreats = useMemo(
    () => matches.filter((m) => m.status === 'completed' && m.treat_status === 'pending'),
    [matches],
  );
  const pendingBadgeCount = confirmMatches.length + pendingTreats.length;

  const filteredHistory = useMemo(() => {
    let list = [...matches];
    if (historyFilter === 'pending') {
      list = list.filter((m) => m.status === 'completed' && m.treat_status === 'pending');
    } else if (historyFilter === 'settled') {
      list = list.filter(
        (m) => m.status === 'completed' && (m.treat_status === 'settled' || m.treat_status === 'waived'),
      );
    } else if (historyFilter === 'mine') {
      list = list.filter((m) => m.participants.some((p) => myPlayerIdSet.has(p.player_id)));
    }

    const q = historySearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (m) =>
          (m.court_label || '').toLowerCase().includes(q) ||
          m.drink_rule.item_label.toLowerCase().includes(q) ||
          m.participants.some((p) => p.display_name.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [matches, historyFilter, historySearch, myPlayerIdSet]);

  // Group history items by session_id when >= 2 games belong to a rematch chain
  const historyGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of filteredHistory) {
      counts.set(m.session_id, (counts.get(m.session_id) ?? 0) + 1);
    }
    const seenSessions = new Set<string>();
    const blocks: Array<{
      type: 'chain' | 'single';
      key: string;
      matches: WaterMatchView[];
      totalDrinks: number;
    }> = [];

    for (const m of filteredHistory) {
      const count = counts.get(m.session_id) ?? 1;
      if (count > 1) {
        if (seenSessions.has(m.session_id)) continue;
        seenSessions.add(m.session_id);
        const chain = filteredHistory
          .filter((x) => x.session_id === m.session_id)
          .sort((a, b) => b.session_game_number - a.session_game_number);
        const totalDrinks = chain
          .filter((x) => x.status === 'completed')
          .reduce((acc, x) => acc + (x.drink_rule?.drink_count ?? 0), 0);
        blocks.push({ type: 'chain', key: m.session_id, matches: chain, totalDrinks });
      } else {
        blocks.push({ type: 'single', key: m.id, matches: [m], totalDrinks: m.drink_rule.drink_count });
      }
    }
    return blocks;
  }, [filteredHistory]);

  // Available months for Leaderboard selector
  const monthOptions = useMemo(() => {
    const set = new Set<string>([monthKey]);
    for (const m of matches) {
      if (m.status !== 'completed') continue;
      const d = new Date(m.played_at);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [matches, monthKey]);

  const monthlyLeaderboard = useMemo(() => {
    const monthMatches = matches.filter((m) => {
      if (m.status !== 'completed') return false;
      const d = new Date(m.played_at);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return k === monthKey;
    });
    return computeClubWaterLeaderboard(monthMatches.map(toWaterEngineInput));
  }, [matches, monthKey]);

  const activeScoreboardMatch = useMemo(
    () => matches.find((m) => m.id === scoreboardMatchId) ?? null,
    [matches, scoreboardMatchId],
  );

  const renderPlayerNameBtn = (playerId: string, name: string, bold = false) => (
    <button
      type="button"
      onClick={() => setProfileTarget({ playerId, name })}
      className={`text-left transition hover:text-[#0F3D2E] hover:underline ${
        bold ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
      }`}
    >
      {name}
    </button>
  );

  const renderMatchCard = (m: WaterMatchView) => {
    const isLive = m.status === 'playing' || m.status === 'open';
    const isPendingConfirm = m.status === 'pending_confirm';
    const isCompleted = m.status === 'completed';
    const isSettled = isCompleted && m.treat_status === 'settled';
    const isWaived = isCompleted && m.treat_status === 'waived';

    const teamA = m.participants.filter((p) => p.role === 'team_a');
    const teamB = m.participants.filter((p) => p.role === 'team_b');
    const referee = m.participants.find((p) => p.role === 'referee') ?? null;

    const lastSet = m.sets[m.sets.length - 1] ?? { score_a: 0, score_b: 0 };
    const winners = m.winner_side === 'a' ? teamA : m.winner_side === 'b' ? teamB : [];
    const losers = m.winner_side === 'a' ? teamB : m.winner_side === 'b' ? teamA : [];
    const recipients = computeWaterRecipients(toWaterEngineInput(m));

    const teamAWin = m.winner_side === 'a';
    const teamBWin = m.winner_side === 'b';
    const isHighlighted = initialHighlightMatchId === m.id;

    return (
      <article
        key={m.id}
        className={`overflow-hidden rounded-2xl border bg-white shadow-2xs transition ${
          isHighlighted
            ? 'border-[#C9A227] ring-2 ring-[#C9A227]/35'
            : 'border-slate-200'
        }`}
      >
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-3.5 pb-2 pt-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-extrabold text-[#0F3D2E]">🥤 KÈO NƯỚC</span>
              <span className="text-[11px] text-slate-400">•</span>
              <span className="text-xs font-semibold text-slate-600">
                {m.match_format === 'doubles' ? 'Đôi 2v2' : 'Đơn 1v1'}
              </span>
              {m.session_game_number > 1 && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                  Ván {m.session_game_number}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {formatWaterTimeLabel(m.played_at)} • {m.court_label || 'Sân CLB'} •{' '}
              {referee ? (
                <>
                  Trọng tài:{' '}
                  {renderPlayerNameBtn(referee.player_id, referee.display_name, false)}
                </>
              ) : (
                <span className="font-medium text-amber-700">Không trọng tài</span>
              )}
            </p>
            {!isLive && (
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {formatWaterScoringRuleBadge(m.scoring_rules)}
              </p>
            )}
          </div>

          <div className="shrink-0 flex items-center gap-1.5">
            {isLive ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0F3D2E]" />
                Đang đấu
              </span>
            ) : isPendingConfirm ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                ⏳ Chờ xác nhận
              </span>
            ) : isSettled ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                ✓ Đã mời nước
              </span>
            ) : isWaived ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
                🤝 Miễn mời
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/40 bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                ⏳ Chờ mời nước
              </span>
            )}
            {(isStaff ||
              (referee !== null && currentUserPlayerIds.includes(referee.player_id)) ||
              m.created_by === currentUserId) && (
              <button
                type="button"
                aria-label="Xóa kèo nước"
                onClick={() => {
                  setDeleteReason('');
                  setDeleteTarget(m);
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#C81E3A] transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Score Lines */}
        <div className="space-y-1.5 px-3.5 py-2.5">
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border-l-4 py-1 pl-2.5 pr-2 ${
              teamAWin
                ? 'border-[#0F3D2E] bg-[#ECFDF5]/45'
                : 'border-transparent'
            }`}
          >
            <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-1 text-sm leading-snug">
              {teamA.map((p, idx) => (
                <span key={p.id}>
                  {idx > 0 && <span className="text-slate-400"> – </span>}
                  {renderPlayerNameBtn(p.player_id, p.display_name, teamAWin)}
                </span>
              ))}
              {teamAWin && !isLive && (
                <span className="ml-1 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                  Thắng
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
              {m.sets.length > 1 ? (
                m.sets.map((s) => (
                  <span
                    key={s.set_number}
                    className={`min-w-[26px] text-right text-base font-extrabold ${
                      teamAWin ? 'text-[#0F3D2E]' : 'text-slate-600'
                    }`}
                  >
                    {s.score_a}
                  </span>
                ))
              ) : (
                <span
                  className={`min-w-[32px] text-right text-xl font-extrabold ${
                    teamAWin ? 'text-[#0F3D2E]' : 'text-slate-600'
                  }`}
                >
                  {lastSet.score_a}
                </span>
              )}
            </div>
          </div>

          <div
            className={`flex items-center justify-between gap-2 rounded-lg border-l-4 py-1 pl-2.5 pr-2 ${
              teamBWin
                ? 'border-[#0F3D2E] bg-[#ECFDF5]/45'
                : 'border-transparent'
            }`}
          >
            <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-1 text-sm leading-snug">
              {teamB.map((p, idx) => (
                <span key={p.id}>
                  {idx > 0 && <span className="text-slate-400"> – </span>}
                  {renderPlayerNameBtn(p.player_id, p.display_name, teamBWin)}
                </span>
              ))}
              {teamBWin && !isLive && (
                <span className="ml-1 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                  Thắng
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
              {m.sets.length > 1 ? (
                m.sets.map((s) => (
                  <span
                    key={s.set_number}
                    className={`min-w-[26px] text-right text-base font-extrabold ${
                      teamBWin ? 'text-[#0F3D2E]' : 'text-slate-600'
                    }`}
                  >
                    {s.score_b}
                  </span>
                ))
              ) : (
                <span
                  className={`min-w-[32px] text-right text-xl font-extrabold ${
                    teamBWin ? 'text-[#0F3D2E]' : 'text-slate-600'
                  }`}
                >
                  {lastSet.score_b}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Blocks */}
        <div className="space-y-2.5 px-3.5 pb-3.5">
          {isLive && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <span>
                  🎁 Kèo{' '}
                  <strong className="text-slate-900">
                    {m.drink_rule.drink_count} phần {m.drink_rule.item_label}
                  </strong>
                </span>
                <span className="text-[11px] font-semibold text-[#0F3D2E]">
                  {formatWaterScoringRuleBadge(m.scoring_rules)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScoreboardMatchId(m.id)}
                className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white shadow-xs hover:bg-[#165B43] active:scale-[0.98]"
              >
                <Scale className="h-4 w-4" />
                Vào sân bấm điểm Live
              </button>
            </>
          )}

          {isPendingConfirm && (
            <>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950">
                Trận không có Trọng tài. Cần thành viên đội{' '}
                <strong>{losers.map((l) => l.display_name).join(' – ')}</strong> xác nhận tỷ số để chốt Phiếu mời nước.
              </div>
              <button
                type="button"
                disabled={busyMatchId === m.id}
                onClick={() => void handleConfirmOpponentScore(m)}
                className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white hover:bg-[#165B43]"
              >
                {busyMatchId === m.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Đối thủ bấm xác nhận tỷ số
              </button>
            </>
          )}

          {isCompleted && m.treat_status === 'pending' && (
            <>
              <div className="space-y-2 rounded-xl border border-[#C9A227]/40 bg-[#FEF3C7]/75 p-2.5">
                <p className="text-xs leading-relaxed text-amber-950">
                  🎁 <strong>{losers.map((l) => l.display_name).join(' – ')}</strong> mời{' '}
                  <strong>
                    {m.drink_rule.drink_count} phần {m.drink_rule.item_label}
                  </strong>{' '}
                  cho <strong>{winners.map((w) => w.display_name).join(' – ')}</strong>
                  {referee ? (
                    <>
                      {' '}
                      + Trọng tài <strong>{referee.display_name}</strong>
                    </>
                  ) : null}
                  .
                </p>

                {/* 1-Tap Recipient Chips */}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {recipients.map((rec) => {
                    const received = Boolean(rec.treatReceivedAt);
                    const isRef = rec.role === 'referee';
                    return (
                      <button
                        key={rec.playerId}
                        type="button"
                        disabled={busyMatchId === m.id}
                        onClick={() =>
                          void handleToggleRecipient(m.id, rec.playerId, rec.displayName)
                        }
                        className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                          received
                            ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                            : 'border-amber-300 bg-white text-slate-700 hover:bg-amber-100/70'
                        }`}
                      >
                        <span>{received ? '✓' : '○'}</span>
                        <span>
                          {rec.displayName}
                          {isRef ? ' (TT)' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {(() => {
                  const linkedOrder = activeOrderByMatchId.get(m.id) ?? null;
                  if (linkedOrder) {
                    const isPendingOrder = linkedOrder.status === 'pending';
                    const isDeliveringOrder = linkedOrder.status === 'delivering';
                    const canCancelOrder =
                      isPendingOrder &&
                      (linkedOrder.ordered_by_user_id === currentUserId || isStaff);
                    const itemsText = (linkedOrder.items ?? [])
                      .map((it) => `${it.quantity}× ${it.item_name_snapshot}`)
                      .join(', ');
                    return (
                      <div
                        data-testid={`water-match-live-order-${m.id}`}
                        className="rounded-xl border border-[#C9A227]/60 bg-amber-50/90 p-2.5 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-extrabold text-[#0F3D2E]">
                              {isDeliveringOrder
                                ? `🏃 Nhân viên đang mang ra ${linkedOrder.delivery_location_label}...`
                                : isPendingOrder
                                  ? `⏳ Đã gửi đơn tới quầy — ${linkedOrder.delivery_location_label}`
                                  : `🥤 Quầy đang chuẩn bị — ${linkedOrder.delivery_location_label}`}
                            </p>
                            {itemsText && (
                              <p className="text-[11px] font-semibold text-slate-700 truncate">
                                {itemsText}
                              </p>
                            )}
                          </div>
                          <span className="shrink-0 text-xs font-extrabold tabular-nums text-[#0F3D2E]">
                            {formatVnd(linkedOrder.total_amount_vnd)}
                          </span>
                        </div>
                        {canCancelOrder && (
                          <button
                            type="button"
                            disabled={busyMatchId === `cancel-order:${linkedOrder.id}`}
                            onClick={() => void handleCancelDrinkOrder(linkedOrder.id)}
                            className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-bold text-[#C81E3A] hover:bg-rose-50 disabled:opacity-50"
                          >
                            {busyMatchId === `cancel-order:${linkedOrder.id}` ? 'Đang hủy...' : 'Hủy đơn'}
                          </button>
                        )}
                      </div>
                    );
                  }
                  if (canOrderFromCanteen) {
                    return (
                      <button
                        type="button"
                        data-testid={`water-match-order-btn-${m.id}`}
                        onClick={() => setOrderSheetMatch(m)}
                        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] text-xs font-extrabold text-[#071D15] shadow-xs hover:bg-[#b8921f] active:scale-[0.98]"
                      >
                        <CupSoda className="h-4 w-4" />
                        Đặt nước tại quầy ({m.drink_rule.drink_count} phần)
                      </button>
                    );
                  }
                  return null;
                })()}
                <button
                  type="button"
                  onClick={() => setSettleMatch(m)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white hover:bg-[#165B43]"
                >
                  <Check className="h-4 w-4 text-[#FDE68A]" />
                  Xác nhận đã mời đủ nước 🥤
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRematchFrom(m);
                      setCreateOpen(true);
                    }}
                    className="flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Gỡ kèo
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareMatch(m)}
                    className="flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Chia sẻ / Zalo
                  </button>
                </div>
              </div>
            </>
          )}

          {(isSettled || isWaived) && (
            <>
              <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-[#ECFDF5]/60 px-3 py-2 text-xs text-[#0F3D2E]">
                <p>
                  🎁 <strong>{losers.map((l) => l.display_name).join(' – ')}</strong>{' '}
                  {isWaived
                    ? 'được miễn mời (giao lưu vui vẻ).'
                    : `đã mời đủ ${m.drink_rule.drink_count} phần ${m.drink_rule.item_label}.`}
                </p>
                {isSettled && (() => {
                  const deliveredOrder = deliveredOrderByMatchId.get(m.id);
                  if (!deliveredOrder) return null;
                  return (
                    <p className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E] tabular-nums">
                      ✓ Đã giao nước tại sân &amp; Chốt sổ 🥤 • {formatVnd(deliveredOrder.total_amount_vnd)}
                    </p>
                  );
                })()}
                {m.note && <p className="text-[11px] font-medium text-emerald-800">{m.note}</p>}
                {m.treat_proof_signed_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={m.treat_proof_signed_url}
                    alt="Ảnh check-in Kèo Nước"
                    className="mt-1.5 max-h-36 w-full rounded-xl border border-emerald-200 object-cover"
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRematchFrom(m);
                    setCreateOpen(true);
                  }}
                  className="flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Gỡ kèo
                </button>
                <button
                  type="button"
                  onClick={() => setShareMatch(m)}
                  className="flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Chia sẻ / Zalo
                </button>
              </div>
            </>
          )}
        </div>
      </article>
    );
  };

  const formatMonthLabel = (key: string) => {
    const [yr, mo] = key.split('-');
    return `Tháng ${Number(mo)} / ${yr}`;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-[max(6.5rem,env(safe-area-inset-bottom))]">
      {/* 1-Tier Unified PickGo Page Header */}
      <UnifiedPageHeader
        title="Kèo Nước"
        subtitle={clubName}
        backHref={`/clubs/${clubId}/feed`}
        action={
          <Button
            type="button"
            onClick={() => {
              setRematchFrom(null);
              setCreateOpen(true);
            }}
            className="min-h-[44px] rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#0F3D2E] shadow-xs hover:bg-[#b8921e]"
          >
            <Plus className="h-4 w-4" />
            Mở kèo
          </Button>
        }
      />

      {/* 3-Tab Pill Navigation */}
      <div
        role="tablist"
        aria-label="Phân mục Kèo Nước"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs"
      >
        {(
          [
            { id: 'board', label: 'Sổ Kèo', icon: CupSoda, badge: pendingBadgeCount },
            { id: 'history', label: 'Lịch sử', icon: History, badge: 0 },
            { id: 'leaderboard', label: 'BXH Vui', icon: Trophy, badge: 0 },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(t.id)}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition ${
                active
                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{t.label}</span>
              {t.badge > 0 && (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#C81E3A] px-1 text-[10px] font-extrabold leading-none text-white">
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: SỔ KÈO & ĐANG ĐẤU ==================== */}
      {activeTab === 'board' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="text-xs leading-snug text-slate-600">
              <span className="font-extrabold text-[#0F3D2E]">Quy ước CLB:</span> Đội thua mời nước{' '}
              <strong className="text-slate-900">Đội thắng + Trọng tài</strong>. Tách riêng khỏi BXH Giải đấu.
            </div>
            <span className="shrink-0 rounded-lg bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E]">
              Vui là chính
            </span>
          </div>

          {liveMatches.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="flex items-center gap-1.5 px-0.5 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#0F3D2E]" />
                Đang đấu tại sân ({liveMatches.length})
              </h2>
              <div className="space-y-3">{liveMatches.map(renderMatchCard)}</div>
            </section>
          )}

          {confirmMatches.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="px-0.5 text-xs font-extrabold uppercase tracking-wider text-amber-800">
                ⏳ Chờ đối thủ xác nhận tỷ số ({confirmMatches.length})
              </h2>
              <div className="space-y-3">{confirmMatches.map(renderMatchCard)}</div>
            </section>
          )}

          <section className="space-y-2.5">
            <h2 className="px-0.5 text-xs font-extrabold uppercase tracking-wider text-slate-500">
              🥤 Phiếu mời nước đang chờ ({pendingTreats.length})
            </h2>
            {pendingTreats.length > 0 ? (
              <div className="space-y-3">{pendingTreats.map(renderMatchCard)}</div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
                <p className="text-2xl">🎉</p>
                <p className="mt-1 text-sm font-bold text-slate-800">
                  Không còn phiếu mời nước nào đang chờ!
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Bấm nút <strong>+ Mở kèo</strong> để ghép đội và bấm điểm giao lưu ngay tại sân.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRematchFrom(null);
                    setCreateOpen(true);
                  }}
                  className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
                >
                  <Plus className="h-4 w-4 text-[#FDE68A]" />
                  Tạo kèo nước (&lt; 15s)
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 2: LỊCH SỬ & CHUỖI GỠ KÈO ==================== */}
      {activeTab === 'history' && (
        <div className="space-y-3.5">
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Tìm tên VĐV, trọng tài hoặc sân..."
                className="min-h-[44px] w-full rounded-xl bg-slate-100 pl-9 pr-3 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'pending', label: '⏳ Chờ mời nước' },
                  { id: 'settled', label: '✓ Đã xong' },
                  { id: 'mine', label: '⭐ Của tôi' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setHistoryFilter(f.id)}
                  className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-bold transition ${
                    historyFilter === f.id
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {historyGroups.length > 0 ? (
            <div className="space-y-3">
              {historyGroups.map((block) =>
                block.type === 'chain' ? (
                  <div
                    key={block.key}
                    className="space-y-2.5 rounded-2xl border-2 border-[#0F3D2E]/20 bg-[#ECFDF5]/35 p-2.5"
                  >
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F3D2E]">
                        <RefreshCw className="h-3.5 w-3.5" />
                        Chuỗi Gỡ kèo ({block.matches.length} ván)
                      </span>
                      <span className="text-[11px] font-bold text-slate-600">
                        Tổng {block.totalDrinks} phần nước
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {block.matches.map(renderMatchCard)}
                    </div>
                  </div>
                ) : (
                  renderMatchCard(block.matches[0])
                ),
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-2xl">📜</p>
              <p className="mt-1 text-sm font-bold text-slate-700">Chưa có trận nào khớp bộ lọc</p>
              <p className="mt-1 text-xs text-slate-500">
                Thử đổi từ khóa tìm kiếm hoặc mở kèo giao lưu mới.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: BXH VUI HÀNG THÁNG ==================== */}
      {activeTab === 'leaderboard' && (
        <div className="space-y-3.5">
          <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] p-4 text-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
                {formatMonthLabel(monthKey)} • {clubName}
              </span>
              <select
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
                aria-label="Chọn tháng BXH Vui"
                className="min-h-[44px] rounded-xl border border-white/25 bg-white/15 px-3 text-base font-bold text-white"
              >
                {monthOptions.map((m) => (
                  <option key={m} value={m} className="text-slate-900">
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            <h2 className="mt-1 text-base font-extrabold">
              Bảng Vinh Danh Giao Lưu Kèo Nước
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-emerald-100/90">
              <Shield className="h-3.5 w-3.5 shrink-0 text-[#FDE68A]" />
              Tự động cập nhật sau mỗi trận chốt. Không ảnh hưởng BXH Giải đấu &amp; PickGo Rank.
            </p>
          </div>

          {[
            {
              title: '🏆 Vua Săn Nước',
              sub: 'Thắng kèo nước nhiều nhất tháng',
              items: monthlyLeaderboard.topHunters.slice(0, 5),
              valFn: (r: (typeof monthlyLeaderboard.allStats)[number]) => `${r.wins} trận thắng`,
              empty: 'Chưa có trận hoàn tất trong tháng',
              headerBg: 'bg-[#FEF3C7]/60',
            },
            {
              title: '🥤 Mạnh Thường Quân',
              sub: 'Tài trợ nhiều phần nước nhất cho anh em',
              items: monthlyLeaderboard.topSponsors.slice(0, 5),
              valFn: (r: (typeof monthlyLeaderboard.allStats)[number]) => `${r.drinksTreated} phần nước`,
              empty: 'Chưa có dữ liệu mời nước',
              headerBg: 'bg-[#ECFDF5]/65',
            },
            {
              title: '⚖️ Trọng Tài Quốc Dân',
              sub: 'Bắt chính nhiều kèo nước & nhận nhiều ly tri ân nhất',
              items: monthlyLeaderboard.topReferees.slice(0, 5),
              valFn: (r: (typeof monthlyLeaderboard.allStats)[number]) => `${r.refMatches} trận bắt`,
              empty: 'Chưa có trọng tài nào',
              headerBg: 'bg-slate-50',
            },
          ].map((box) => (
            <section
              key={box.title}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
            >
              <div className={`border-b border-slate-100 px-4 py-3 ${box.headerBg}`}>
                <h3 className="text-sm font-extrabold text-[#0F3D2E]">{box.title}</h3>
                <p className="mt-0.5 text-[11px] text-slate-600">{box.sub}</p>
              </div>
              <div className="divide-y divide-slate-100">
                {box.items.length > 0 ? (
                  box.items.map((item, idx) => (
                    <div
                      key={item.playerId}
                      className="flex items-center justify-between gap-2 px-4 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                            idx === 0
                              ? 'bg-[#C9A227] text-[#0F3D2E]'
                              : idx === 1
                                ? 'bg-slate-200 text-slate-700'
                                : idx === 2
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          {renderPlayerNameBtn(item.playerId, item.displayName, true)}
                          <p className="text-[11px] text-slate-400">
                            {item.played} trận kèo nước
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-extrabold tabular-nums text-[#0F3D2E]">
                        {box.valFn(item)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="p-5 text-center text-xs text-slate-400">{box.empty}</p>
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-6 left-1/2 z-[120] w-[90%] max-w-sm -translate-x-1/2 rounded-2xl bg-slate-900 px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl">
          {toastMsg}
        </div>
      )}

      {/* Modals & Bottom Sheets */}
      <WaterMatchCreateSheet
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setRematchFrom(null);
        }}
        clubId={clubId}
        clubName={clubName}
        currentUserId={currentUserId}
        players={players}
        activities={initialActivities}
        defaultActivityId={initialActivityId}
        rematchFrom={rematchFrom}
        existingSessionGameCount={
          rematchFrom
            ? matches.filter((m) => m.session_id === rematchFrom.session_id).length
            : 1
        }
        onGuestAdded={(guest) => {
          setPlayers((prev) =>
            prev.some((p) => p.id === guest.id) ? prev : [guest, ...prev],
          );
          showToast(`Đã thêm khách: ${guest.displayName}`);
        }}
        onCreated={async (res) => {
          setCreateOpen(false);
          setRematchFrom(null);
          const refreshed = await refreshMatches();
          setActiveTab('board');
          if (res.openScoreboard) {
            setScoreboardMatchId(res.id);
            sendNotifyNonBlocking({
              matchId: res.id,
              eventKind: 'created',
              courtLabel: res.courtLabel,
              summaryText: res.summaryText,
            });
          } else if (res.status === 'pending_confirm') {
            showToast('⏳ Đã gửi tỷ số — chờ đội đối thủ xác nhận!');
            sendNotifyNonBlocking({
              matchId: res.id,
              eventKind: 'pending_confirm',
              courtLabel: res.courtLabel,
              summaryText: res.summaryText,
            });
          } else {
            const done = refreshed?.find((item) => item.id === res.id) ?? null;
            if (done) setWinnerBannerMatch(done);
            showToast('✓ Đã chốt kèo & sinh Phiếu mời nước!');
            sendNotifyNonBlocking({
              matchId: res.id,
              eventKind: 'completed',
              courtLabel: res.courtLabel,
              summaryText: res.summaryText,
            });
          }
        }}
      />

      <WaterLiveScoreboardModal
        open={Boolean(activeScoreboardMatch)}
        match={activeScoreboardMatch}
        onClose={() => setScoreboardMatchId(null)}
        onUpdated={() => {
          void refreshMatches();
        }}
        onSubmitted={async (res) => {
          setScoreboardMatchId(null);
          const refreshed = await refreshMatches();
          setActiveTab('board');
          if (res.status === 'completed') {
            const done = refreshed?.find((item) => item.id === res.matchId) ?? null;
            if (done) setWinnerBannerMatch(done);
            showToast('🥤 Đã chốt trận & tạo Phiếu mời nước!');
            sendNotifyNonBlocking({
              matchId: res.matchId,
              eventKind: 'completed',
              courtLabel: res.courtLabel,
              summaryText: res.summaryText,
            });
          } else {
            showToast('⏳ Đã gửi tỷ số chờ đội đối thủ xác nhận!');
            sendNotifyNonBlocking({
              matchId: res.matchId,
              eventKind: 'pending_confirm',
              courtLabel: res.courtLabel,
              summaryText: res.summaryText,
            });
          }
        }}
      />

      <WaterSettleModal
        open={Boolean(settleMatch)}
        match={settleMatch}
        onClose={() => setSettleMatch(null)}
        onSettled={async (matchId, treatStatus) => {
          setSettleMatch(null);
          await refreshMatches();
          showToast(
            treatStatus === 'settled'
              ? '🎉 Đã chốt mời nước xong & cập nhật BXH Vui!'
              : '🤝 Đã cập nhật miễn mời kèo nước!',
          );
          if (treatStatus === 'settled') {
            sendNotifyNonBlocking({ matchId, eventKind: 'settled' });
          }
        }}
      />

      <WaterShareModal
        open={Boolean(shareMatch)}
        match={shareMatch}
        clubName={clubName}
        onClose={() => setShareMatch(null)}
        onShared={(msg) => showToast(msg)}
      />

      <WaterPlayerProfileSheet
        open={Boolean(profileTarget)}
        clubId={clubId}
        clubName={clubName}
        targetPlayerId={profileTarget?.playerId ?? null}
        targetNameHint={profileTarget?.name}
        onClose={() => setProfileTarget(null)}
      />

      {/* Bảng Thông Báo Đội Thắng */}
      {winnerBannerMatch && (() => {
        const wm = winnerBannerMatch;
        const tA = wm.participants.filter((p) => p.role === 'team_a');
        const tB = wm.participants.filter((p) => p.role === 'team_b');
        const ref = wm.participants.find((p) => p.role === 'referee') ?? null;
        const winPlayers = wm.winner_side === 'a' ? tA : tB;
        const losePlayers = wm.winner_side === 'a' ? tB : tA;
        const lastSet = wm.sets[wm.sets.length - 1] ?? { score_a: 0, score_b: 0 };
        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[105] flex items-center justify-center bg-black/65 p-4"
            onClick={() => setWinnerBannerMatch(null)}
          >
            <div
              className="max-h-[92vh] w-full max-w-sm overflow-y-auto rounded-3xl border-2 border-[#C9A227] bg-gradient-to-br from-[#0F3D2E] via-[#165B43] to-[#071D15] p-5 text-white shadow-2xl space-y-3.5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A227] px-3 py-1 text-xs font-black text-[#071D15]">
                  <Trophy className="h-3.5 w-3.5" />
                  ĐỘI THẮNG KÈO NƯỚC!
                </span>
                <button
                  type="button"
                  onClick={() => setWinnerBannerMatch(null)}
                  className="rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="rounded-2xl border border-[#C9A227]/40 bg-black/25 p-4 text-center space-y-2">
                <p className="text-lg font-black text-[#FDE68A]">
                  {winPlayers.map((p) => p.display_name).join(' – ')}
                </p>
                <p className="text-3xl font-black text-white tabular-nums">
                  {wm.winner_side === 'a' ? `${lastSet.score_a} – ${lastSet.score_b}` : `${lastSet.score_b} – ${lastSet.score_a}`}
                </p>
                <p className="text-xs text-emerald-100/90">
                  🎁 <strong>{losePlayers.map((p) => p.display_name).join(' – ')}</strong> mời{' '}
                  <strong>{wm.drink_rule.drink_count} phần {wm.drink_rule.item_label}</strong>
                  {ref ? ` (gồm Trọng tài ${ref.display_name})` : ''}
                </p>
              </div>

              {canOrderFromCanteen && wm.treat_status === 'pending' && !activeOrderByMatchId.has(wm.id) && (
                <button
                  type="button"
                  data-testid="winner-banner-order-drink-btn"
                  onClick={() => {
                    setWinnerBannerMatch(null);
                    setOrderSheetMatch(wm);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-xs font-extrabold text-[#071D15] shadow-md hover:bg-[#b8921f]"
                >
                  <CupSoda className="h-4 w-4" />
                  Đặt {wm.drink_rule.drink_count} phần nước tại quầy
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setWinnerBannerMatch(null);
                    setRematchFrom(wm);
                    setCreateOpen(true);
                  }}
                  className="min-h-[44px] rounded-xl border border-white/25 bg-white/10 text-xs font-extrabold text-white flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Gỡ kèo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWinnerBannerMatch(null);
                    setShareMatch(wm);
                  }}
                  className="min-h-[44px] rounded-xl border border-white/25 bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-1.5"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Chia sẻ Zalo
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {orderSheetMatch && (
        <WaterMatchDrinkOrderSheet
          open={Boolean(orderSheetMatch)}
          match={orderSheetMatch}
          clubId={clubId}
          clubName={clubName}
          menuItems={canteenItems}
          courts={clubCourts}
          paymentChannel={paymentChannel}
          hasActiveSocialSession={hasActiveSocialSession}
          onClose={() => setOrderSheetMatch(null)}
          onOrdered={async (res) => {
            setOrderSheetMatch(null);
            await refreshWaterDrinkOrders();
            showToast(
              `🥤 Đã gửi đơn tới quầy (${res.deliveryLocationLabel} • ${formatVnd(res.totalAmountVnd)})!`,
            );
          }}
        />
      )}

      {/* Modal Xác nhận Xóa Kèo Nước */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[105] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-base font-extrabold text-[#0F172A]">Xóa kèo nước này?</h4>
            <p className="text-xs text-slate-600">
              Kèo sẽ được ẩn khỏi danh sách và BXH vui (xóa mềm an toàn và ghi nhận Nhật ký CLB).
            </p>
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Lý do xóa (tùy chọn, VD: Bấm nhầm cặp)..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 px-3 text-base text-[#0F172A]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={async () => {
                  setDeleteBusy(true);
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const { error } = await (supabase as any).rpc('delete_water_match', {
                    p_match_id: deleteTarget.id,
                    p_reason: deleteReason.trim() || null,
                  });
                  setDeleteBusy(false);
                  if (error) {
                    showToast(`Không thể xóa: ${error.message}`);
                    return;
                  }
                  setDeleteTarget(null);
                  setDeleteReason('');
                  await refreshMatches();
                  showToast('🗑️ Đã xóa kèo nước.');
                }}
                className="min-h-[42px] flex-1 rounded-xl bg-[#C81E3A] text-xs font-extrabold text-white disabled:opacity-50"
              >
                {deleteBusy ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
