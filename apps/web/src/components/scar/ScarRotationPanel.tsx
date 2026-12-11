'use client';

import { useMemo, useState } from 'react';
import {
  Bandage,
  CalendarClock,
  CheckCircle2,
  Coffee,
  Dices,
  Loader2,
  Play,
  RefreshCw,
  Settings,
  Shield,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_ROTATING_TIEBREAK_NOTE,
  extractRotatingRankingConfig,
  getScarRotationPreviewMeta,
  getScarRotationSlotCodes,
  parseScarRotationConfig,
  rankRotatingPartnerTotals,
  ROTATING_RANKING_MODE_META,
  type RotatingRankingMode,
  type RotationSlotCode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { RankingModeSelector } from '@/components/tournaments/ranking-mode-selector';
import type {
  ScarMatchView,
  ScarParticipantView,
  ScarSessionRow,
} from '@/lib/scar/types';

export interface ScarRotationPanelProps {
  session: ScarSessionRow;
  participants: ScarParticipantView[];
  matches: ScarMatchView[];
  isHost: boolean;
  currentUserId: string;
  onOpenReferee: (matchId: string) => void;
  onOpenShare: () => void;
  onReload: () => Promise<void>;
}

function makeSeed(): string {
  return `scar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function orderSideParticipantsBySlots(
  sideParticipants: ScarMatchView['participants'],
  slotLabels: string[] | undefined,
  slotByPlayerId: Map<string, RotationSlotCode>,
) {
  if (!Array.isArray(slotLabels) || slotLabels.length === 0) {
    return sideParticipants;
  }
  const rank = new Map<string, number>();
  slotLabels.forEach((lbl, idx) => rank.set(lbl, idx));
  return [...sideParticipants].sort((a, b) => {
    const sA = slotByPlayerId.get(a.player_id);
    const sB = slotByPlayerId.get(b.player_id);
    const rA = sA !== undefined ? (rank.get(sA) ?? 99) : 99;
    const rB = sB !== undefined ? (rank.get(sB) ?? 99) : 99;
    return rA - rB;
  });
}

export function ScarRotationPanel({
  session,
  participants,
  matches,
  isHost,
  currentUserId,
  onOpenReferee,
  onOpenShare,
  onReload,
}: ScarRotationPanelProps) {
  const supabase = useMemo(() => createClient(), []);
  const rotConfig = useMemo(
    () => parseScarRotationConfig(session.rotation_config),
    [session.rotation_config],
  );

  const eligibleParticipants = useMemo(
    () => participants.filter((p) => p.rsvp_status !== 'declined'),
    [participants],
  );

  const rotationMatches = useMemo(
    () =>
      [...matches]
        .filter((m) => m.status !== 'cancelled' && (m.round_number ?? 0) > 0)
        .sort(
          (a, b) =>
            (a.round_number ?? 999) - (b.round_number ?? 999) ||
            (a.court_number ?? 99) - (b.court_number ?? 99) ||
            a.match_number - b.match_number,
        ),
    [matches],
  );

  const [subTab, setSubTab] = useState<'schedule' | 'slots' | 'scars' | 'board'>(
    rotationMatches.length > 0 ? 'schedule' : 'slots',
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [quickGuestName, setQuickGuestName] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);

  const [quickMatchId, setQuickMatchId] = useState<string | null>(null);
  const [quickA, setQuickA] = useState('');
  const [quickB, setQuickB] = useState('');
  const [savingQuickId, setSavingQuickId] = useState<string | null>(null);
  const [confirmingMatchId, setConfirmingMatchId] = useState<string | null>(null);

  // Mid-session injury replacement modal state
  const [injuryModalOpen, setInjuryModalOpen] = useState(false);
  const [injurySlot, setInjurySlot] = useState<RotationSlotCode>('A');
  const [injuryGuestName, setInjuryGuestName] = useState('');
  const [injuryReason, setInjuryReason] = useState('Chấn thương / Về sớm');
  const [replacingInjury, setReplacingInjury] = useState(false);

  // Ranking mode modal state
  const [rankingModalOpen, setRankingModalOpen] = useState(false);
  const [draftRankingMode, setDraftRankingMode] = useState<RotatingRankingMode>('hybrid_mixer');
  const [draftTieBreakNote, setDraftTieBreakNote] = useState(DEFAULT_ROTATING_TIEBREAK_NOTE);
  const [draftRankingReason, setDraftRankingReason] = useState('');
  const [savingRankingMode, setSavingRankingMode] = useState(false);
  const [rankingModalError, setRankingModalError] = useState('');

  const startedOrCompletedCount = useMemo(
    () =>
      matches.filter((m) =>
        ['playing', 'pending_confirm', 'completed'].includes(m.status),
      ).length,
    [matches],
  );
  const completedCount = useMemo(
    () => rotationMatches.filter((m) => m.status === 'completed').length,
    [rotationMatches],
  );
  const canModifyRotation =
    isHost &&
    startedOrCompletedCount === 0 &&
    session.status !== 'completed' &&
    session.status !== 'cancelled';

  const eligibleCount = eligibleParticipants.length;

  const shortCycleFor10 = Boolean(
    rotConfig?.short_cycle_for_10 ??
      (session.rotation_config &&
        typeof session.rotation_config === 'object' &&
        (session.rotation_config as { short_cycle_for_10?: boolean }).short_cycle_for_10),
  );

  const slotCodes = useMemo(
    () => getScarRotationSlotCodes(rotConfig?.player_count ?? eligibleCount),
    [eligibleCount, rotConfig?.player_count],
  );

  const lastSlotLetter = slotCodes[slotCodes.length - 1] ?? 'H';
  const court1Label = rotConfig?.court_names?.[0] ?? 'Sân 1';
  const court2Label = rotConfig?.court_names?.[1] ?? 'Sân 2';

  const slotByPlayerId = useMemo(() => {
    const map = new Map<string, RotationSlotCode>();
    for (const rep of rotConfig?.replaced_players ?? []) {
      if (rep.old_player_id && !map.has(rep.old_player_id)) {
        map.set(rep.old_player_id, rep.slot_code);
      }
    }
    if (rotConfig?.slots) {
      for (const [code, pl] of Object.entries(rotConfig.slots)) {
        if (pl?.player_id) map.set(pl.player_id, code as RotationSlotCode);
      }
    }
    return map;
  }, [rotConfig]);

  const replacedOldPlayerIds = useMemo(() => {
    const set = new Set<string>();
    for (const rep of rotConfig?.replaced_players ?? []) {
      if (rep.old_player_id) set.add(rep.old_player_id);
    }
    return set;
  }, [rotConfig]);

  const activeRosterCount = useMemo(
    () => eligibleParticipants.filter((p) => !replacedOldPlayerIds.has(p.player_id)).length,
    [eligibleParticipants, replacedOldPlayerIds],
  );

  const activeCount =
    rotConfig && (rotationMatches.length > 0 || replacedOldPlayerIds.size > 0 || completedCount > 0)
      ? rotConfig.player_count
      : activeRosterCount >= 6 && activeRosterCount <= 10
        ? activeRosterCount
        : (rotConfig?.player_count ?? activeRosterCount);

  const previewMeta = useMemo(
    () => getScarRotationPreviewMeta(activeCount, shortCycleFor10),
    [activeCount, shortCycleFor10],
  );

  const rosterChangedSinceSchedule = useMemo(() => {
    if (eligibleCount < 6 || eligibleCount > 10) return false;
    if (!rotConfig || rotationMatches.length === 0) return true;
    const unreplacedEligible = eligibleParticipants.filter(
      (p) => !replacedOldPlayerIds.has(p.player_id),
    );
    if (rotConfig.player_count !== unreplacedEligible.length) return true;
    const slottedIds = new Set(Object.values(rotConfig.slots).map((s) => s.player_id));
    return unreplacedEligible.some((p) => !slottedIds.has(p.player_id));
  }, [eligibleCount, eligibleParticipants, replacedOldPlayerIds, rotConfig, rotationMatches.length]);

  const roundsGrouped = useMemo(() => {
    const map = new Map<number, ScarMatchView[]>();
    for (const m of rotationMatches) {
      const r = m.round_number ?? 1;
      const list = map.get(r) ?? [];
      list.push(m);
      map.set(r, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [rotationMatches]);

  const rankingConfig = useMemo(
    () => extractRotatingRankingConfig(null, session.rotation_config),
    [session.rotation_config],
  );
  const activeRankingMode = rankingConfig.mode;
  const activeTieBreakNote = rankingConfig.customTieBreakNote;
  const rankingMeta = ROTATING_RANKING_MODE_META[activeRankingMode];

  // Individual leaderboard driven by shared rotating ranking engine
  const leaderboardRows = useMemo(() => {
    const participantMap = new Map(eligibleParticipants.map((p) => [p.player_id, p]));
    const ranked = rankRotatingPartnerTotals(
      eligibleParticipants.map((p) => ({
        playerId: p.player_id,
        displayName: p.name,
        slotCode: slotByPlayerId.get(p.player_id) ?? null,
        isReplaced: replacedOldPlayerIds.has(p.player_id),
        played: p.matches_played,
        wins: p.matches_won,
        losses: p.matches_lost,
        pointsFor: p.points_for,
        pointsAgainst: p.points_against,
        totalScars: p.total_scars,
      })),
      {
        mode: activeRankingMode,
        customTieBreakNote: activeTieBreakNote,
      },
    );
    return ranked.map((r) => {
      const p = participantMap.get(r.playerId)!;
      return {
        ...p,
        rank: r.rank,
        slotCode: r.slotCode,
        isReplaced: r.isReplaced,
        needsPlayoffOrDraw: r.needsPlayoffOrDraw,
        tieBreakNote: r.tieBreakNote,
      };
    });
  }, [
    activeRankingMode,
    activeTieBreakNote,
    eligibleParticipants,
    replacedOldPlayerIds,
    slotByPlayerId,
  ]);

  // Scar Ledger sorted by fewest scars ASC -> Wins DESC
  const scarLedgerRows = useMemo(() => {
    return [...eligibleParticipants].sort((a, b) => {
      if (a.total_scars !== b.total_scars) return a.total_scars - b.total_scars;
      if (b.matches_won !== a.matches_won) return b.matches_won - a.matches_won;
      return b.point_diff - a.point_diff;
    });
  }, [eligibleParticipants]);

  const undefeatedScarRows = useMemo(
    () =>
      scarLedgerRows.filter(
        (p) => p.total_scars === 0 && (p.matches_played > 0 || p.rsvp_status === 'checked_in'),
      ),
    [scarLedgerRows],
  );
  const scarredLedgerRows = useMemo(
    () => scarLedgerRows.filter((p) => p.total_scars > 0),
    [scarLedgerRows],
  );

  const runGenerateRpc = async (params: {
    mode: 'random_draw' | 'manual';
    manualSlots?: Record<string, string> | null;
    rngSeed?: string | null;
    shortCycle?: boolean;
    successMessage: string;
    switchToSchedule?: boolean;
  }) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('assign_and_generate_scar_rotation', {
      p_session_id: session.id,
      p_mode: params.mode,
      p_manual_slots: params.manualSlots ?? null,
      p_rng_seed: params.rngSeed ?? null,
      p_short_cycle: params.shortCycle ?? shortCycleFor10,
      p_court_names: [court1Label, court2Label],
      p_ranking_mode: activeRankingMode,
      p_custom_tiebreak_note: activeTieBreakNote,
    });

    setBusy(false);
    if (error) {
      const msg = String(error.message || '');
      if (msg.includes('PLAYER_COUNT_MUST_BE_6_TO_10')) {
        setErrorMsg('Chế độ xoay vòng yêu cầu đúng 6–10 người tham gia.');
      } else if (msg.includes('ROTATION_LOCKED_MATCHES_STARTED')) {
        setErrorMsg('Đã có trận bắt đầu/hoàn thành nên không thể chia lại lịch.');
      } else {
        setErrorMsg(msg || 'Không thể cập nhật lịch xoay vòng.');
      }
      return;
    }

    setNotice(params.successMessage);
    await onReload();
    if (params.switchToSchedule) setSubTab('schedule');
  };

  const handleOpenRankingModal = () => {
    setDraftRankingMode(activeRankingMode);
    setDraftTieBreakNote(activeTieBreakNote);
    setDraftRankingReason('');
    setRankingModalError('');
    setRankingModalOpen(true);
  };

  const handleSaveRankingMode = async () => {
    if (!isHost || savingRankingMode) return;
    if (completedCount > 0 && !draftRankingReason.trim()) {
      setRankingModalError(
        'Đã có trận hoàn thành. Vui lòng nhập lý do thay đổi để ghi nhận lịch sử.',
      );
      return;
    }

    setSavingRankingMode(true);
    setRankingModalError('');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('update_rotating_ranking_mode', {
      p_target_type: 'scar_session',
      p_target_id: session.id,
      p_ranking_mode: draftRankingMode,
      p_reason: draftRankingReason.trim() || null,
      p_custom_tiebreak_note: draftTieBreakNote.trim() || null,
    });
    setSavingRankingMode(false);

    if (error) {
      if (error.message.includes('REASON_REQUIRED_AFTER_MATCHES_STARTED')) {
        setRankingModalError('Đã có trận hoàn thành. Vui lòng nhập lý do thay đổi trước khi lưu.');
      } else {
        setRankingModalError(error.message);
      }
      return;
    }

    const nextMeta = ROTATING_RANKING_MODE_META[draftRankingMode];
    setRankingModalOpen(false);
    setErrorMsg(null);
    setNotice(
      `✓ Đã chuyển luật BXH sang ${nextMeta.emoji} ${nextMeta.shortTitle} (${nextMeta.shortRule}).`,
    );
    await onReload();
  };

  const handleManualSwap = async (targetSlot: RotationSlotCode, newPlayerId: string) => {
    if (!canModifyRotation || busy || !newPlayerId || !rotConfig?.slots) return;
    if (rotConfig.slots[targetSlot]?.player_id === newPlayerId) return;

    const currentMap: Record<string, string> = {};
    for (const code of slotCodes) {
      const pid = rotConfig.slots[code]?.player_id;
      if (pid) currentMap[code] = pid;
    }

    const oldOwnerSlot = slotCodes.find((c) => currentMap[c] === newPlayerId);
    const prevPlayerId = currentMap[targetSlot];
    currentMap[targetSlot] = newPlayerId;
    if (oldOwnerSlot && prevPlayerId) {
      currentMap[oldOwnerSlot] = prevPlayerId;
    }

    await runGenerateRpc({
      mode: 'manual',
      manualSlots: currentMap,
      rngSeed: rotConfig.rng_seed ?? makeSeed(),
      shortCycle: shortCycleFor10,
      successMessage: `Đã đổi vị trí [${targetSlot}]${oldOwnerSlot ? ` ↔ [${oldOwnerSlot}]` : ''} & cập nhật lịch.`,
    });
  };

  const handleQuickAddGuestInline = async () => {
    const clean = quickGuestName.trim();
    if (!clean || addingGuest || !isHost) return;
    setAddingGuest(true);
    setErrorMsg(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('add_scar_session_participants', {
      p_session_id: session.id,
      p_user_ids: [],
      p_player_ids: [],
      p_guest_names: [clean],
      p_source: 'guest',
    });
    setAddingGuest(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setQuickGuestName('');
    setNotice(`Đã thêm "${clean}". Bấm "Cập nhật quân số & Chia lại lịch" để áp dụng.`);
    await onReload();
  };

  const handleReplaceInjurySubmit = async () => {
    const cleanName = injuryGuestName.trim();
    if (!cleanName || replacingInjury || !isHost) return;
    setReplacingInjury(true);
    setErrorMsg(null);
    setNotice(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('replace_scar_rotation_player', {
      p_session_id: session.id,
      p_slot_code: injurySlot,
      p_new_player_id: null,
      p_reason: injuryReason.trim() || 'Chấn thương / Về sớm',
      p_new_guest_name: cleanName,
    });

    setReplacingInjury(false);
    if (error) {
      setErrorMsg(error.message || 'Không thể thay người chấn thương.');
      return;
    }

    const updatedCount = Number((data as { updated_matches_count?: number } | null)?.updated_matches_count ?? 0);
    setInjuryModalOpen(false);
    setInjuryGuestName('');
    setNotice(
      `Đã đổi vị trí [${injurySlot}] → ${cleanName} (${Math.max(0, Math.round(updatedCount / 1))} lượt đấu chưa đánh đã cập nhật; các trận đã xong giữ nguyên kết quả & sẹo người cũ).`,
    );
    await onReload();
  };

  const handleQuickScoreSave = async (m: ScarMatchView) => {
    if (savingQuickId) return;
    const sA = Math.max(0, Math.round(Number(quickA) || 0));
    const sB = Math.max(0, Math.round(Number(quickB) || 0));
    if (sA === sB || (sA === 0 && sB === 0)) {
      setErrorMsg('Nhập tỷ số hợp lệ và không hòa.');
      return;
    }
    const winnerSide: 'a' | 'b' = sA > sB ? 'a' : 'b';
    setSavingQuickId(m.id);
    setErrorMsg(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('confirm_scar_match_score', {
      p_match_id: m.id,
      p_expected_version: m.version,
      p_sets: [{ set_number: 1, score_a: sA, score_b: sB }],
      p_winner_side: winnerSide,
      p_action: isHost ? 'confirm' : 'submit',
      p_live_state: null,
    });

    setSavingQuickId(null);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setQuickMatchId(null);
    await onReload();
  };

  const handleConfirmMatch = async (m: ScarMatchView) => {
    if (confirmingMatchId) return;
    setConfirmingMatchId(m.id);
    setErrorMsg(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('confirm_scar_match_score', {
      p_match_id: m.id,
      p_expected_version: m.version,
      p_sets: m.sets,
      p_winner_side: m.winner_side ?? 'a',
      p_action: 'confirm',
      p_live_state: null,
    });
    setConfirmingMatchId(null);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await onReload();
  };

  return (
    <div className="space-y-3.5" data-testid="scar-rotation-panel">
      {/* Info & Progress Banner */}
      <div className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/70 px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold text-[#0F3D2E]">
            🔄 {previewMeta.summaryText}
          </div>
          {rotConfig?.rng_seed && (
            <span
              data-testid="scar-rotation-seed"
              className="rounded-full bg-white border border-emerald-200 px-2 py-0.5 text-[10px] font-mono text-slate-600"
            >
              {rotConfig.rng_seed}
            </span>
          )}
        </div>

        {canModifyRotation && rosterChangedSinceSchedule && eligibleCount >= 6 && eligibleCount <= 10 && (
          <button
            type="button"
            disabled={busy}
            data-testid="scar-regen-rotation-btn"
            onClick={() =>
              void runGenerateRpc({
                mode: 'random_draw',
                rngSeed: makeSeed(),
                shortCycle: eligibleCount === 10 ? shortCycleFor10 : false,
                successMessage: `Đã cập nhật quân số ${eligibleCount} người & chia lại lịch mới.`,
                switchToSchedule: true,
              })
            }
            className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4 text-[#F4D77B]" />}
            <span>🔄 Cập nhật quân số &amp; Chia lại lịch ({eligibleCount} người)</span>
          </button>
        )}

        {isHost && rotationMatches.length === 0 && (eligibleCount < 6 || eligibleCount > 10) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>
              {eligibleCount < 6
                ? `Hiện có ${eligibleCount}/6 người. Thêm đủ 6–10 người để sinh lịch xoay vòng.`
                : `Hiện có ${eligibleCount} người (>10). Chế độ xoay vòng hỗ trợ 6–10 người.`}
            </span>
            <button
              type="button"
              onClick={onOpenShare}
              className="shrink-0 min-h-[34px] px-2.5 rounded-lg bg-[#0F3D2E] text-white text-[11px] font-bold"
            >
              Mời / Thêm
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F3D2E] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#165B43]" />
          <span>{notice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-[#C81E3A]">
          {errorMsg}
        </div>
      )}

      {/* 4 Compact Mobile Sub-tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-xs">
        <button
          type="button"
          data-testid="scar-rot-tab-schedule"
          onClick={() => setSubTab('schedule')}
          className={`min-h-[44px] rounded-xl px-1 text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'schedule'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
          <span>Lịch ({rotationMatches.length})</span>
        </button>

        <button
          type="button"
          data-testid="scar-rot-tab-slots"
          onClick={() => setSubTab('slots')}
          className={`min-h-[44px] rounded-xl px-1 text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'slots'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Vị trí</span>
        </button>

        <button
          type="button"
          data-testid="scar-rot-tab-scars"
          onClick={() => setSubTab('scars')}
          className={`min-h-[44px] rounded-xl px-1 text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'scars'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Shield className="w-3.5 h-3.5 shrink-0" />
          <span>Sổ Sẹo</span>
        </button>

        <button
          type="button"
          data-testid="scar-rot-tab-board"
          onClick={() => setSubTab('board')}
          className={`min-h-[44px] rounded-xl px-1 text-[11px] sm:text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'board'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 shrink-0" />
          <span>BXH</span>
        </button>
      </div>

      {/* TAB 1: SCHEDULE */}
      {subTab === 'schedule' && (
        <div className="space-y-3" data-testid="scar-rotation-schedule">
          {rotationMatches.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
              <span className="font-extrabold text-[#0F172A] tabular-nums">
                Đã xong {completedCount}/{rotationMatches.length} trận • {court1Label}
                {(rotConfig?.court_count ?? 1) >= 2 ? ` & ${court2Label}` : ''}
              </span>
              {isHost && session.status !== 'completed' && session.status !== 'cancelled' && (
                <button
                  type="button"
                  data-testid="scar-injury-open-btn"
                  onClick={() => {
                    setInjurySlot(slotCodes[0] ?? 'A');
                    setInjuryModalOpen(true);
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-extrabold text-amber-900 inline-flex items-center gap-1"
                >
                  <Bandage className="w-3.5 h-3.5" />
                  <span>Đổi người chấn thương</span>
                </button>
              )}
            </div>
          )}

          {roundsGrouped.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2.5">
              <CalendarClock className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">Chưa sinh lịch xoay vòng</p>
              <p className="text-xs text-slate-500">
                Vào tab <strong>Vị trí</strong> (A–{lastSlotLetter}) hoặc bấm cập nhật quân số khi đủ 6–10 người.
              </p>
            </div>
          ) : (
            roundsGrouped.map(([roundNum, roundMatches]) => {
              const roundByes = rotConfig?.round_byes?.[String(roundNum)] ?? [];
              return (
                <section
                  key={roundNum}
                  data-testid={`scar-round-section-${roundNum}`}
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
                      Vòng {roundNum}/{rotConfig?.total_rounds ?? roundsGrouped.length}
                    </h3>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      {roundMatches.filter((m) => m.status === 'completed').length}/{roundMatches.length} trận xong
                    </span>
                  </div>

                  {roundByes.length > 0 && (
                    <div
                      data-testid={`scar-round-bye-${roundNum}`}
                      className="rounded-xl border border-slate-200/80 bg-slate-100/80 px-3 py-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-700"
                    >
                      <span className="inline-flex items-center gap-1 font-bold text-slate-600">
                        <Coffee className="w-3.5 h-3.5 text-slate-500" />
                        ☕ Nghỉ lượt này:
                      </span>
                      {roundByes.map((b) => (
                        <span
                          key={`${roundNum}-${b.slot_code}-${b.player_id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700"
                        >
                          <span className="text-[#0F3D2E] font-black">[{b.slot_code}]</span>
                          <span>{b.display_name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {roundMatches.map((m) => {
                      const courtNum = m.court_number ?? 1;
                      const testKey = `r${roundNum}-c${courtNum}`;
                      const courtTitle =
                        courtNum === 1 ? court1Label : courtNum === 2 ? court2Label : `Sân ${courtNum}`;
                      const sideA = orderSideParticipantsBySlots(
                        m.participants.filter((p) => p.side === 'a'),
                        m.team_a_slot_labels,
                        slotByPlayerId,
                      );
                      const sideB = orderSideParticipantsBySlots(
                        m.participants.filter((p) => p.side === 'b'),
                        m.team_b_slot_labels,
                        slotByPlayerId,
                      );

                      const scoreA = m.sets[0]?.score_a ?? 0;
                      const scoreB = m.sets[0]?.score_b ?? 0;

                      const loserSide =
                        m.winner_side === 'a' ? 'b' : m.winner_side === 'b' ? 'a' : null;
                      const isCurrentUserLoser = Boolean(
                        loserSide &&
                          m.participants.some(
                            (p) => p.side === loserSide && p.user_id === currentUserId,
                          ),
                      );
                      const canConfirm =
                        m.status === 'pending_confirm' && (isCurrentUserLoser || isHost);

                      const formatPair = (
                        list: ScarMatchView['participants'],
                        slots: string[] | undefined,
                      ) =>
                        list
                          .map((p, idx) => {
                            const lbl = slots?.[idx] ?? slotByPlayerId.get(p.player_id);
                            return lbl ? `[${lbl}] ${p.name}` : p.name;
                          })
                          .join(' + ');

                      return (
                        <div
                          key={m.id}
                          data-testid={`scar-rot-match-${testKey}`}
                          className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="rounded-md bg-[#0F3D2E]/10 px-2 py-0.5 font-extrabold text-[#0F3D2E]">
                              {courtTitle}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                m.status === 'completed'
                                  ? 'bg-emerald-50 text-[#0F3D2E]'
                                  : m.status === 'pending_confirm'
                                    ? 'bg-amber-50 text-[#B45309]'
                                    : m.status === 'playing'
                                      ? 'bg-blue-50 text-blue-700'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {m.status === 'completed'
                                ? `✓ Đã xong (+${m.scar_value} 🩹)`
                                : m.status === 'pending_confirm'
                                  ? '⏳ Chờ xác nhận'
                                  : m.status === 'playing'
                                    ? '🏓 Đang đấu'
                                    : 'Chờ đấu'}
                            </span>
                          </div>

                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                            <div
                              className={`rounded-xl p-2 text-xs font-bold ${
                                m.winner_side === 'a'
                                  ? 'bg-emerald-50 text-[#0F3D2E] border border-emerald-200'
                                  : m.status === 'completed'
                                    ? 'bg-red-50/70 text-[#C81E3A] border border-red-200/70'
                                    : 'bg-slate-50 text-slate-800'
                              }`}
                            >
                              {formatPair(sideA, m.team_a_slot_labels)}
                            </div>

                            <div className="text-center px-1.5">
                              <span className="text-base font-black text-[#0F172A] tabular-nums">
                                {scoreA}–{scoreB}
                              </span>
                            </div>

                            <div
                              className={`rounded-xl p-2 text-xs font-bold text-right ${
                                m.winner_side === 'b'
                                  ? 'bg-emerald-50 text-[#0F3D2E] border border-emerald-200'
                                  : m.status === 'completed'
                                    ? 'bg-red-50/70 text-[#C81E3A] border border-red-200/70'
                                    : 'bg-slate-50 text-slate-800'
                              }`}
                            >
                              {formatPair(sideB, m.team_b_slot_labels)}
                            </div>
                          </div>

                          {(m.status === 'scheduled' || m.status === 'playing' || canConfirm) && (
                            <div className="pt-1.5 border-t border-slate-100 space-y-2">
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                {(m.status === 'scheduled' || m.status === 'playing') && (
                                  <>
                                    <button
                                      type="button"
                                      data-testid={`scar-rot-referee-${testKey}`}
                                      onClick={() => onOpenReferee(m.id)}
                                      className="min-h-[40px] px-3 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1"
                                    >
                                      <Play className="w-3.5 h-3.5 text-[#F4D77B]" />
                                      <span>Bắt trận (Sân Ngang)</span>
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`scar-rot-quick-btn-${testKey}`}
                                      onClick={() => {
                                        if (quickMatchId === m.id) {
                                          setQuickMatchId(null);
                                        } else {
                                          setQuickMatchId(m.id);
                                          setQuickA(String(scoreA || ''));
                                          setQuickB(String(scoreB || ''));
                                        }
                                      }}
                                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
                                    >
                                      ⚡ Nhập tỷ số
                                    </button>
                                  </>
                                )}
                                {canConfirm && (
                                  <button
                                    type="button"
                                    disabled={confirmingMatchId === m.id}
                                    onClick={() => void handleConfirmMatch(m)}
                                    className="min-h-[40px] px-3 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#F4D77B]" />
                                    <span>✓ Xác nhận tỷ số</span>
                                  </button>
                                )}
                              </div>

                              {quickMatchId === m.id && (
                                <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-2">
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    value={quickA}
                                    onChange={(e) => setQuickA(e.target.value)}
                                    placeholder="Đội A"
                                    data-testid={`scar-quick-a-${testKey}`}
                                    className="h-11 w-20 rounded-xl border border-slate-300 bg-white px-2 text-center text-base font-bold tabular-nums"
                                  />
                                  <span className="font-bold text-slate-500">–</span>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    value={quickB}
                                    onChange={(e) => setQuickB(e.target.value)}
                                    placeholder="Đội B"
                                    data-testid={`scar-quick-b-${testKey}`}
                                    className="h-11 w-20 rounded-xl border border-slate-300 bg-white px-2 text-center text-base font-bold tabular-nums"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingQuickId === m.id}
                                    data-testid={`scar-quick-save-${testKey}`}
                                    onClick={() => void handleQuickScoreSave(m)}
                                    className="ml-auto min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-extrabold"
                                  >
                                    {savingQuickId === m.id ? '...' : 'Lưu'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: SLOTS A..F..J */}
      {subTab === 'slots' && (
        <div className="space-y-3" data-testid="scar-rotation-slots">
          {canModifyRotation && eligibleCount >= 6 && eligibleCount <= 10 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  data-testid="scar-random-slots-btn"
                  onClick={() =>
                    void runGenerateRpc({
                      mode: 'random_draw',
                      rngSeed: makeSeed(),
                      shortCycle: eligibleCount === 10 ? shortCycleFor10 : false,
                      successMessage: `Đã quay random vị trí A–${lastSlotLetter} & tạo lịch mới!`,
                    })
                  }
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Dices className="w-4 h-4 text-[#F4D77B]" />}
                  <span>🎲 Quay Random &amp; Chia lịch</span>
                </button>
              </div>

              {eligibleCount === 10 && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="scar-detail-10p-full"
                    onClick={() => {
                      const currentSlots: Record<string, string> = {};
                      slotCodes.forEach((c) => {
                        const pid = rotConfig?.slots[c]?.player_id;
                        if (pid) currentSlots[c] = pid;
                      });
                      void runGenerateRpc({
                        mode: Object.keys(currentSlots).length === 10 ? 'manual' : 'random_draw',
                        manualSlots: Object.keys(currentSlots).length === 10 ? currentSlots : null,
                        rngSeed: rotConfig?.rng_seed ?? makeSeed(),
                        shortCycle: false,
                        successMessage: 'Đã chuyển sang 10 vòng đầy đủ (20 trận).',
                      });
                    }}
                    className={`min-h-[40px] rounded-xl px-2 text-xs font-extrabold border transition ${
                      !shortCycleFor10
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    10 vòng (20 trận)
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="scar-detail-10p-short"
                    onClick={() => {
                      const currentSlots: Record<string, string> = {};
                      slotCodes.forEach((c) => {
                        const pid = rotConfig?.slots[c]?.player_id;
                        if (pid) currentSlots[c] = pid;
                      });
                      void runGenerateRpc({
                        mode: Object.keys(currentSlots).length === 10 ? 'manual' : 'random_draw',
                        manualSlots: Object.keys(currentSlots).length === 10 ? currentSlots : null,
                        rngSeed: rotConfig?.rng_seed ?? makeSeed(),
                        shortCycle: true,
                        successMessage: 'Đã chuyển sang 5 vòng nhanh (10 trận).',
                      });
                    }}
                    className={`min-h-[40px] rounded-xl px-2 text-xs font-extrabold border transition ${
                      shortCycleFor10
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    5 vòng nhanh (10 trận)
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2" data-testid="scar-slots-grid">
            {slotCodes.map((code) => {
              const slotPlayer = rotConfig?.slots?.[code];
              return (
                <div
                  key={code}
                  data-testid={`scar-slot-card-${code}`}
                  className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs space-y-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[#0F3D2E] text-[#F4D77B] text-xs font-black flex items-center justify-center shrink-0">
                      {code}
                    </span>
                    <span className="text-xs font-extrabold text-[#0F172A] truncate">
                      {slotPlayer?.display_name ?? 'Chưa gán'}
                    </span>
                  </div>

                  {canModifyRotation && eligibleCount >= 6 && eligibleCount <= 10 && slotPlayer && (
                    <select
                      value={slotPlayer.player_id}
                      disabled={busy}
                      data-testid={`scar-slot-select-${code}`}
                      onChange={(e) => void handleManualSwap(code, e.target.value)}
                      className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700"
                    >
                      {eligibleParticipants.map((p) => (
                        <option key={p.player_id} value={p.player_id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>

          {canModifyRotation && eligibleCount < 10 && (
            <div className="rounded-2xl border border-dashed border-[#0F3D2E]/30 bg-white p-3.5 space-y-2">
              <p className="text-xs font-extrabold text-[#0F3D2E]">
                + Thêm người đến thêm ({eligibleCount}/10)
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={quickGuestName}
                  onChange={(e) => setQuickGuestName(e.target.value)}
                  placeholder="Tên khách vãng lai..."
                  data-testid="scar-slots-add-guest-input"
                  className="flex-1 h-11 rounded-xl border border-slate-200 px-3 text-base"
                />
                <button
                  type="button"
                  disabled={addingGuest || !quickGuestName.trim()}
                  data-testid="scar-slots-add-guest-btn"
                  onClick={() => void handleQuickAddGuestInline()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-45"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Thêm</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DEDICATED SCAR LEDGER (SỔ SẸO) */}
      {subTab === 'scars' && (
        <div className="space-y-4" data-testid="scar-rotation-scars-tab">
          {undefeatedScarRows.length > 0 && (
            <section className="space-y-2" data-testid="scar-undefeated-group">
              <h3 className="px-1 text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-[#0F3D2E]" />
                <span>🛡️ 0 SẸO (BẤT BẠI • {undefeatedScarRows.length})</span>
              </h3>
              <div className="space-y-2">
                {undefeatedScarRows.map((p) => {
                  const slotCode = slotByPlayerId.get(p.player_id);
                  const isReplaced = replacedOldPlayerIds.has(p.player_id);
                  return (
                    <div
                      key={p.player_id}
                      data-testid={`scar-ledger-row-${slotCode ?? p.player_id}`}
                      className="rounded-2xl border border-emerald-200/80 bg-white px-3.5 py-3 shadow-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {slotCode && (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#0F3D2E] text-[#FDE68A] text-[10px] font-black shrink-0">
                              {slotCode}
                            </span>
                          )}
                          <span className="text-sm font-bold text-[#0F172A] truncate">{p.name}</span>
                          {isReplaced && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">
                              Rút
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {p.matches_won}T–{p.matches_lost}B • HS {p.point_diff > 0 ? `+${p.point_diff}` : p.point_diff}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {session.total_cost_vnd > 0 && (
                          <span className="text-xs font-extrabold text-[#16A34A] tabular-nums">
                            {p.amount_due_vnd === 0 ? '0đ' : `${Math.round(p.amount_due_vnd).toLocaleString('vi-VN')}đ`}
                          </span>
                        )}
                        <span className="rounded-full bg-[#ECFDF5] border border-emerald-200 px-2.5 py-1 text-xs font-extrabold text-[#0F3D2E]">
                          0 sẹo
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="space-y-2" data-testid="scar-scarred-group">
            <h3 className="px-1 text-xs font-extrabold uppercase tracking-wider text-[#C81E3A]">
              🩹 DANH SÁCH TÍCH SẸO ({scarredLedgerRows.length})
            </h3>
            {scarredLedgerRows.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
                Chưa có ai dính sẹo. Bấm <strong>Bắt trận</strong> hoặc <strong>⚡ Nhập tỷ số</strong> trên tab Lịch!
              </div>
            ) : (
              <div className="space-y-2">
                {scarredLedgerRows.map((p) => {
                  const slotCode = slotByPlayerId.get(p.player_id);
                  const isReplaced = replacedOldPlayerIds.has(p.player_id);
                  return (
                    <div
                      key={p.player_id}
                      data-testid={`scar-ledger-row-${slotCode ?? p.player_id}`}
                      className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {slotCode && (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#0F3D2E] text-[#FDE68A] text-[10px] font-black shrink-0">
                              {slotCode}
                            </span>
                          )}
                          <span className="text-sm font-bold text-[#0F172A] truncate">{p.name}</span>
                          {isReplaced && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">
                              Rút
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {p.matches_won}T–{p.matches_lost}B • HS {p.point_diff > 0 ? `+${p.point_diff}` : p.point_diff}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {session.total_cost_vnd > 0 && (
                          <span className="text-xs font-extrabold text-[#0F3D2E] tabular-nums">
                            {p.amount_due_vnd === 0 ? '0đ' : `${Math.round(p.amount_due_vnd).toLocaleString('vi-VN')}đ`}
                          </span>
                        )}
                        <span className="rounded-full bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-extrabold text-[#C81E3A]">
                          {p.total_scars} 🩹
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: INDIVIDUAL LEADERBOARD (BXH CÁ NHÂN) */}
      {subTab === 'board' && (
        <div className="space-y-3" data-testid="scar-rotation-board">
          <div
            data-testid="scar-ranking-mode-pill"
            className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-2 flex items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-1.5 font-extrabold text-[#0F3D2E] min-w-0">
              <span>{rankingMeta.emoji}</span>
              <span>{rankingMeta.shortTitle}</span>
              <span className="text-slate-400 font-normal">•</span>
              <span className="font-semibold text-[#165B43] truncate">
                {rankingMeta.shortRule}
              </span>
            </div>
            {isHost && session.status !== 'cancelled' && (
              <button
                type="button"
                onClick={handleOpenRankingModal}
                data-testid="scar-change-ranking-mode-btn"
                className="min-h-[34px] shrink-0 rounded-lg border border-[#0F3D2E]/25 bg-white px-2.5 text-[11px] font-extrabold text-[#0F3D2E] hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Settings className="w-3 h-3" />
                <span>Đổi luật</span>
              </button>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <table
              className="w-full text-left border-collapse"
              data-testid="scar-rotation-leaderboard"
            >
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  <th className="py-2.5 px-1 text-center w-7">#</th>
                  <th className="py-2.5 px-1">VĐV</th>
                  <th
                    className={`py-2.5 px-1 text-center ${
                      rankingMeta.decisiveMetric === 'wins'
                        ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                        : ''
                    }`}
                  >
                    T–B
                  </th>
                  <th
                    className={`py-2.5 px-1 text-center ${
                      rankingMeta.decisiveMetric === 'pointsFor'
                        ? 'bg-[#0F3D2E]/10 text-[#0F3D2E]'
                        : ''
                    }`}
                  >
                    Điểm
                  </th>
                  <th className="py-2.5 px-1 text-center">HS</th>
                  <th className="py-2.5 px-1 text-right">Sẹo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                {leaderboardRows.map((p) => {
                  const slotCode = p.slotCode;
                  const isReplaced = p.isReplaced;
                  return (
                    <tr
                      key={p.player_id}
                      data-testid={`scar-lb-row-${slotCode ?? p.player_id}`}
                      className={p.rank === 1 && p.matches_played > 0 ? 'bg-amber-50/40' : 'bg-white'}
                    >
                      <td className="py-2 px-1 text-center font-black whitespace-nowrap">
                        {p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : `#${p.rank}`}
                      </td>
                      <td className="py-2 px-1 font-extrabold text-[#0F172A]">
                        <div className="flex items-center gap-1 min-w-0">
                          {slotCode && (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#0F3D2E] text-[#FDE68A] text-[10px] font-black shrink-0">
                              {slotCode}
                            </span>
                          )}
                          <span className="truncate max-w-[78px] sm:max-w-none">{p.name}</span>
                          {isReplaced && (
                            <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-500 shrink-0">
                              Rút
                            </span>
                          )}
                        </div>
                        {p.tieBreakNote && p.matches_played > 0 && (
                          <div
                            data-testid={`scar-tiebreak-note-${slotCode ?? p.player_id}`}
                            className="text-[9.5px] font-semibold text-amber-800 leading-tight mt-0.5 max-w-[116px] sm:max-w-none truncate"
                            title={p.tieBreakNote}
                          >
                            ⓘ {p.tieBreakNote}
                          </div>
                        )}
                        {session.total_cost_vnd > 0 && (
                          <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                            {p.amount_due_vnd === 0
                              ? '0đ'
                              : `${Math.round(p.amount_due_vnd).toLocaleString('vi-VN')}đ`}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-1 text-center whitespace-nowrap">
                        {rankingMeta.decisiveMetric === 'wins' ? (
                          <span
                            data-testid="scar-decisive-wins"
                            className="inline-flex items-center justify-center rounded-md bg-[#0F3D2E] text-[#FDE68A] px-1.5 py-0.5 text-[11px] font-black"
                          >
                            {p.matches_won}–{p.matches_lost}
                          </span>
                        ) : (
                          <span className="font-bold text-slate-700">
                            {p.matches_won}–{p.matches_lost}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-1 text-center whitespace-nowrap">
                        {rankingMeta.decisiveMetric === 'pointsFor' ? (
                          <span className="inline-flex items-center gap-0.5">
                            <span
                              data-testid="scar-decisive-points"
                              className="inline-flex items-center justify-center rounded-md bg-[#0F3D2E] text-[#FDE68A] px-1.5 py-0.5 text-[11px] font-black"
                            >
                              {p.points_for}
                            </span>
                            <span className="text-[10px] font-semibold text-slate-400">
                              –{p.points_against}
                            </span>
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-700">
                            {p.points_for}–{p.points_against}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2 px-1 text-center font-bold whitespace-nowrap ${
                          p.point_diff >= 0 ? 'text-[#0F3D2E]' : 'text-[#C81E3A]'
                        }`}
                      >
                        {p.point_diff > 0 ? `+${p.point_diff}` : p.point_diff}
                      </td>
                      <td className="py-2 px-1 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10.5px] font-extrabold ${
                            p.total_scars === 0
                              ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
                              : 'bg-red-50 text-[#C81E3A] border border-red-200'
                          }`}
                        >
                          {p.total_scars === 0 ? '0🩹' : `${p.total_scars}🩹`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {leaderboardRows.some((r) => r.needsPlayoffOrDraw) && (
            <div
              data-testid="scar-tiebreak-alert"
              className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
            >
              ℹ️ Có VĐV đồng hạng theo luật <strong>{rankingMeta.shortTitle}</strong>:{' '}
              {activeTieBreakNote}
            </div>
          )}

          <div className="rounded-xl border border-emerald-200/70 bg-[#ECFDF5]/60 px-3 py-2 text-[11px] font-semibold text-[#0F3D2E] flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
            <span>
              BXH {rankingMeta.shortTitle} xếp theo: {rankingMeta.shortRule}.
            </span>
          </div>
        </div>
      )}

      {/* RANKING MODE MODAL */}
      {rankingModalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
          data-testid="scar-ranking-mode-modal"
          onClick={() => !savingRankingMode && setRankingModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">
                  ⚙️ Đổi luật tính điểm BXH
                </h3>
                <p className="text-[11px] text-slate-500">
                  Tính lại thứ hạng BXH ngay lập tức; giữ nguyên Sổ Sẹo &amp; chia tiền sân.
                </p>
              </div>
              <button
                type="button"
                disabled={savingRankingMode}
                onClick={() => setRankingModalOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {completedCount > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                ⚠️ Đã có <strong>{completedCount}</strong> trận hoàn thành. Bắt buộc nhập lý do thay đổi để ghi nhận lịch sử.
              </div>
            )}

            <RankingModeSelector
              testIdPrefix="scar-modal-ranking-mode"
              value={draftRankingMode}
              onChange={setDraftRankingMode}
              tieBreakNote={draftTieBreakNote}
              onTieBreakNoteChange={setDraftTieBreakNote}
              showTieBreakNoteInput
              disabled={savingRankingMode}
            />

            {completedCount > 0 && (
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">
                  Lý do thay đổi luật *
                </label>
                <input
                  type="text"
                  value={draftRankingReason}
                  disabled={savingRankingMode}
                  onChange={(e) => {
                    setDraftRankingReason(e.target.value);
                    if (rankingModalError) setRankingModalError('');
                  }}
                  placeholder="VD: Đổi sang Americano tích lũy điểm"
                  data-testid="scar-ranking-reason-input"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>
            )}

            {rankingModalError && (
              <div
                data-testid="scar-ranking-mode-error"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]"
              >
                {rankingModalError}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={savingRankingMode}
                onClick={() => setRankingModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingRankingMode}
                data-testid="scar-ranking-mode-save-btn"
                onClick={() => void handleSaveRankingMode()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
              >
                {savingRankingMode && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Lưu luật BXH</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INJURY REPLACEMENT MODAL */}
      {injuryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
          data-testid="scar-injury-modal"
          onClick={() => setInjuryModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800">
                  <Bandage className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#0F172A]">
                    Đổi người chấn thương / về sớm
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Giữ nguyên trận đã đấu &amp; sẹo của người cũ; chỉ cập nhật các trận chưa đánh.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInjuryModalOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Chọn vị trí cần thay
                </label>
                <select
                  value={injurySlot}
                  onChange={(e) => setInjurySlot(e.target.value as RotationSlotCode)}
                  data-testid="scar-injury-slot-select"
                  className="w-full h-11 rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-[#0F172A]"
                >
                  {slotCodes.map((code) => (
                    <option key={code} value={code}>
                      [{code}] {rotConfig?.slots?.[code]?.display_name ?? `Vị trí ${code}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Tên người vào thay (Ghost Player) *
                </label>
                <input
                  type="text"
                  value={injuryGuestName}
                  onChange={(e) => setInjuryGuestName(e.target.value)}
                  data-testid="scar-injury-guest-input"
                  placeholder="VD: Hùng Thay Thế"
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-base"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Lý do (tùy chọn)
                </label>
                <input
                  type="text"
                  value={injuryReason}
                  onChange={(e) => setInjuryReason(e.target.value)}
                  data-testid="scar-injury-reason-input"
                  placeholder="Chấn thương / Về sớm"
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-base"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInjuryModalOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={replacingInjury || !injuryGuestName.trim()}
                data-testid="scar-injury-confirm-btn"
                onClick={() => void handleReplaceInjurySubmit()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
              >
                {replacingInjury && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>✓ Xác nhận thay vị trí [{injurySlot}]</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
