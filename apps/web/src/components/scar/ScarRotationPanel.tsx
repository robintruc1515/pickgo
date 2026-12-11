'use client';

import { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Coffee,
  Dices,
  Loader2,
  Play,
  RefreshCw,
  Shield,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  getScarRotationPreviewMeta,
  getScarRotationSlotCodes,
  parseScarRotationConfig,
  type RotationSlotCode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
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

  const [subTab, setSubTab] = useState<'schedule' | 'slots' | 'board'>(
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

  const startedOrCompletedCount = useMemo(
    () =>
      matches.filter((m) =>
        ['playing', 'pending_confirm', 'completed'].includes(m.status),
      ).length,
    [matches],
  );
  const canModifyRotation =
    isHost &&
    startedOrCompletedCount === 0 &&
    session.status !== 'completed' &&
    session.status !== 'cancelled';

  const eligibleCount = eligibleParticipants.length;
  const activeCount =
    eligibleCount >= 6 && eligibleCount <= 10
      ? eligibleCount
      : (rotConfig?.player_count ?? eligibleCount);

  const shortCycleFor10 = Boolean(
    rotConfig?.short_cycle_for_10 ??
      (session.rotation_config &&
        typeof session.rotation_config === 'object' &&
        (session.rotation_config as { short_cycle_for_10?: boolean }).short_cycle_for_10),
  );

  const previewMeta = useMemo(
    () => getScarRotationPreviewMeta(activeCount, shortCycleFor10),
    [activeCount, shortCycleFor10],
  );

  const slotCodes = useMemo(
    () => getScarRotationSlotCodes(activeCount),
    [activeCount],
  );

  const lastSlotLetter = slotCodes[slotCodes.length - 1] ?? 'H';

  const slotByPlayerId = useMemo(() => {
    const map = new Map<string, RotationSlotCode>();
    if (rotConfig?.slots) {
      for (const [code, pl] of Object.entries(rotConfig.slots)) {
        if (pl?.player_id) map.set(pl.player_id, code as RotationSlotCode);
      }
    }
    return map;
  }, [rotConfig]);

  const rosterChangedSinceSchedule = useMemo(() => {
    if (eligibleCount < 6 || eligibleCount > 10) return false;
    if (!rotConfig || rotationMatches.length === 0) return true;
    if (rotConfig.player_count !== eligibleCount) return true;
    const slottedIds = new Set(Object.values(rotConfig.slots).map((s) => s.player_id));
    return eligibleParticipants.some((p) => !slottedIds.has(p.player_id));
  }, [eligibleCount, eligibleParticipants, rotConfig, rotationMatches.length]);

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

  const leaderboardRows = useMemo(() => {
    return [...eligibleParticipants].sort((a, b) => {
      if (a.total_scars !== b.total_scars) return a.total_scars - b.total_scars;
      if (b.matches_won !== a.matches_won) return b.matches_won - a.matches_won;
      if (b.point_diff !== a.point_diff) return b.point_diff - a.point_diff;
      if (b.points_for !== a.points_for) return b.points_for - a.points_for;
      return b.matches_played - a.matches_played;
    });
  }, [eligibleParticipants]);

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
      {/* Info / Roster Change Prompt */}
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

        {isHost && (eligibleCount < 6 || eligibleCount > 10) && (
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

      {/* 3 Compact Mobile Sub-tabs */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
        <button
          type="button"
          data-testid="scar-rot-tab-schedule"
          onClick={() => setSubTab('schedule')}
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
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
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'slots'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Vị trí A–{lastSlotLetter}</span>
        </button>

        <button
          type="button"
          data-testid="scar-rot-tab-board"
          onClick={() => setSubTab('board')}
          className={`min-h-[44px] rounded-xl px-1.5 text-xs font-extrabold transition flex items-center justify-center gap-1 whitespace-nowrap ${
            subTab === 'board'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 shrink-0" />
          <span>BXH &amp; Sẹo</span>
        </button>
      </div>

      {/* TAB 1: SCHEDULE */}
      {subTab === 'schedule' && (
        <div className="space-y-3" data-testid="scar-rotation-schedule">
          {roundsGrouped.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2.5">
              <CalendarClock className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">Chưa sinh lịch xoay vòng</p>
              <p className="text-xs text-slate-500">
                Vào tab <strong>Vị trí A–{lastSlotLetter}</strong> hoặc bấm nút cập nhật quân số khi đủ 6–10 người.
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
                      {roundByes.map((b, idx) => (
                        <span
                          key={`${roundNum}-${b.slot_code}-${b.player_id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700"
                        >
                          <span className="text-[#0F3D2E] font-black">[{b.slot_code}]</span>
                          <span>{b.display_name}</span>
                          {idx < roundByes.length - 1 ? '' : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {roundMatches.map((m) => {
                      const courtNum = m.court_number ?? 1;
                      const testKey = `r${roundNum}-c${courtNum}`;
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
                              Sân {courtNum}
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
                                      <span>Bàn Trọng Tài</span>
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
                                      ⚡ Nhập điểm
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

          {/* Adaptive 2-col Slot Grid A..F..J */}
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

          {/* Quick add guest player before locking */}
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

      {/* TAB 3: INDIVIDUAL LEADERBOARD & SCARS */}
      {subTab === 'board' && (
        <div className="space-y-3" data-testid="scar-rotation-board">
          <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <table
              className="w-full text-left border-collapse"
              data-testid="scar-rotation-leaderboard"
            >
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  <th className="py-2.5 px-1.5 text-center w-8">#</th>
                  <th className="py-2.5 px-1.5">VĐV</th>
                  <th className="py-2.5 px-1 text-center">Tr</th>
                  <th className="py-2.5 px-1 text-center">T–B</th>
                  <th className="py-2.5 px-1 text-center">HS</th>
                  <th className="py-2.5 px-1.5 text-right">Sẹo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                {leaderboardRows.map((p, idx) => {
                  const slotCode = slotByPlayerId.get(p.player_id);
                  return (
                    <tr
                      key={p.player_id}
                      data-testid={`scar-lb-row-${slotCode ?? p.player_id}`}
                      className={idx === 0 && p.matches_played > 0 ? 'bg-amber-50/40' : 'bg-white'}
                    >
                      <td className="py-2.5 px-1.5 text-center font-black whitespace-nowrap">
                        {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                      </td>
                      <td className="py-2.5 px-1.5 font-extrabold text-[#0F172A]">
                        <div className="flex items-center gap-1 min-w-0">
                          {slotCode && (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#0F3D2E] text-[#FDE68A] text-[10px] font-black shrink-0">
                              {slotCode}
                            </span>
                          )}
                          <span className="truncate max-w-[100px] sm:max-w-none">{p.name}</span>
                        </div>
                        {session.total_cost_vnd > 0 && (
                          <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                            {p.amount_due_vnd === 0
                              ? '0đ'
                              : `${Math.round(p.amount_due_vnd).toLocaleString('vi-VN')}đ`}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-1 text-center font-bold text-slate-600 whitespace-nowrap">
                        {p.matches_played}
                      </td>
                      <td className="py-2.5 px-1 text-center font-extrabold text-[#0F3D2E] whitespace-nowrap">
                        {p.matches_won}–{p.matches_lost}
                      </td>
                      <td
                        className={`py-2.5 px-1 text-center font-bold whitespace-nowrap ${
                          p.point_diff >= 0 ? 'text-[#0F3D2E]' : 'text-[#C81E3A]'
                        }`}
                      >
                        {p.point_diff > 0 ? `+${p.point_diff}` : p.point_diff}
                      </td>
                      <td className="py-2.5 px-1.5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                            p.total_scars === 0
                              ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
                              : 'bg-red-50 text-[#C81E3A] border border-red-200'
                          }`}
                        >
                          {p.total_scars === 0 ? '0 🩹' : `${p.total_scars} 🩹`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-emerald-200/70 bg-[#ECFDF5]/60 px-3 py-2 text-[11px] font-semibold text-[#0F3D2E] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span>
              Thứ hạng ưu tiên: Ít sẹo nhất → Trận thắng → Hiệu số điểm (`HS`).
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
