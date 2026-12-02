'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  Scale,
  Search,
  Shuffle,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import {
  calculateWaterDrinkCount,
  getWaterCapOptions,
  normalizeWaterScoringRules,
  shuffleDoublesPairIds,
  type WaterMatchFormat,
  type WaterScoringMode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  WATER_DRINK_PRESETS,
  type ClubWaterPlayerOption,
  type WaterActivityOption,
  type WaterMatchView,
} from '@/lib/water/types';

export interface WaterMatchCreateSheetProps {
  open: boolean;
  onClose: () => void;
  clubId: string;
  clubName: string;
  currentUserId?: string | null;
  players: ClubWaterPlayerOption[];
  activities: WaterActivityOption[];
  defaultActivityId?: string | null;
  rematchFrom?: WaterMatchView | null;
  existingSessionGameCount?: number;
  onGuestAdded: (player: ClubWaterPlayerOption) => void;
  onCreated: (created: {
    id: string;
    status: string;
    openScoreboard: boolean;
    courtLabel: string;
    summaryText: string;
  }) => void;
}

const COURT_CHOICES = ['Sân 1', 'Sân 2', 'Sân 3', 'Sân 4'];

export function WaterMatchCreateSheet({
  open,
  onClose,
  clubId,
  currentUserId = null,
  players,
  activities,
  defaultActivityId = null,
  rematchFrom = null,
  existingSessionGameCount = 1,
  onGuestAdded,
  onCreated,
}: WaterMatchCreateSheetProps) {
  const supabase = useMemo(() => createClient(), []);

  const currentPlayerId = useMemo(
    () => (currentUserId ? players.find((p) => p.userId === currentUserId)?.id ?? null : null),
    [currentUserId, players],
  );

  const [format, setFormat] = useState<WaterMatchFormat>('doubles');
  const [teamAIds, setTeamAIds] = useState<string[]>([]);
  const [teamBIds, setTeamBIds] = useState<string[]>([]);
  const [refereeId, setRefereeId] = useState<string | null>(null);
  const [useCreatorAsRef, setUseCreatorAsRef] = useState<boolean>(true);
  const [activeSlot, setActiveSlot] = useState<'teamA' | 'teamB' | 'referee'>('teamA');

  const [drinkLabel, setDrinkLabel] = useState<string>('Nước tự chọn');
  const [customDrink, setCustomDrink] = useState<string>('');
  const [includeRefInTreat, setIncludeRefInTreat] = useState<boolean>(true);
  const [courtLabel, setCourtLabel] = useState<string>('Sân 1');
  const [activityId, setActivityId] = useState<string>(defaultActivityId ?? '');

  const [scoringMode, setScoringMode] = useState<WaterScoringMode>('side_out');
  const [targetScore, setTargetScore] = useState<11 | 15>(11);
  const [winByTwo, setWinByTwo] = useState<boolean>(false);
  const [capScore, setCapScore] = useState<number | null>(null);
  const [bestOfSets, setBestOfSets] = useState<1 | 3>(1);

  const [customOpen, setCustomOpen] = useState<boolean>(false);
  const [quickScoreOpen, setQuickScoreOpen] = useState<boolean>(false);
  const [quickScoreA, setQuickScoreA] = useState<string>('11');
  const [quickScoreB, setQuickScoreB] = useState<string>('8');

  const [playerQuery, setPlayerQuery] = useState('');
  const [showNewPlayerForm, setShowNewPlayerForm] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setPlayerQuery('');
    setShowNewPlayerForm(false);
    setNewPlayerName('');
    setCustomOpen(false);
    setQuickScoreOpen(false);

    if (rematchFrom) {
      const a = rematchFrom.participants
        .filter((p) => p.role === 'team_a')
        .map((p) => p.player_id);
      const b = rematchFrom.participants
        .filter((p) => p.role === 'team_b')
        .map((p) => p.player_id);
      const refFromPrev =
        rematchFrom.participants.find((p) => p.role === 'referee')?.player_id ?? null;
      const suggestedRef =
        refFromPrev ??
        (currentPlayerId && !a.includes(currentPlayerId) && !b.includes(currentPlayerId)
          ? currentPlayerId
          : null);

      setFormat(rematchFrom.match_format);
      setTeamAIds(a);
      setTeamBIds(b);
      setRefereeId(suggestedRef);
      setUseCreatorAsRef(Boolean(suggestedRef && suggestedRef === currentPlayerId));
      setActiveSlot('teamA');
      setDrinkLabel(rematchFrom.drink_rule?.item_label || 'Nước tự chọn');
      setCustomDrink('');
      setIncludeRefInTreat(
        rematchFrom.drink_rule?.loser_pays_for?.includes('referee') ?? true,
      );
      setCourtLabel(rematchFrom.court_label || 'Sân 1');
      setActivityId(rematchFrom.activity_id || defaultActivityId || '');
      const normRules = normalizeWaterScoringRules(rematchFrom.scoring_rules);
      setScoringMode(normRules.scoring_mode);
      setTargetScore(normRules.target_score === 15 ? 15 : 11);
      setWinByTwo(normRules.win_by_two);
      setCapScore(normRules.cap_score);
      setBestOfSets(normRules.best_of_sets === 3 ? 3 : 1);
      setQuickScoreA(String(normRules.target_score));
      setQuickScoreB(String(Math.max(0, normRules.target_score - 3)));
    } else {
      setFormat('doubles');
      setTeamAIds([]);
      setTeamBIds([]);
      setRefereeId(currentPlayerId);
      setUseCreatorAsRef(Boolean(currentPlayerId));
      setActiveSlot('teamA');
      setDrinkLabel('Nước tự chọn');
      setCustomDrink('');
      setIncludeRefInTreat(true);
      setCourtLabel('Sân 1');
      setActivityId(defaultActivityId ?? '');
      setScoringMode('side_out');
      setTargetScore(11);
      setWinByTwo(false);
      setCapScore(null);
      setBestOfSets(1);
      setQuickScoreA('11');
      setQuickScoreB('8');
    }
  }, [open, rematchFrom, defaultActivityId, currentPlayerId]);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players],
  );

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => p.displayName.toLowerCase().includes(q));
  }, [players, playerQuery]);

  if (!open) return null;

  const teamLimit = format === 'doubles' ? 2 : 1;
  const isReady = teamAIds.length === teamLimit && teamBIds.length === teamLimit;
  const missingCount = Math.max(0, teamLimit * 2 - (teamAIds.length + teamBIds.length));
  const effectiveDrinkLabel = customDrink.trim() || drinkLabel || 'Nước tự chọn';
  const baseDrinkCount = calculateWaterDrinkCount(format, Boolean(refereeId));
  const drinkCount =
    !includeRefInTreat && refereeId ? Math.max(1, baseDrinkCount - 1) : baseDrinkCount;
  const capOptions = getWaterCapOptions(targetScore);

  const handleSetFormat = (nextFmt: WaterMatchFormat) => {
    setFormat(nextFmt);
    const limit = nextFmt === 'doubles' ? 2 : 1;
    setTeamAIds((prev) => prev.slice(0, limit));
    setTeamBIds((prev) => prev.slice(0, limit));
  };

  const getAssignedRoleTag = (playerId: string): 'A' | 'B' | 'TT' | null => {
    if (teamAIds.includes(playerId)) return 'A';
    if (teamBIds.includes(playerId)) return 'B';
    if (refereeId === playerId) return 'TT';
    return null;
  };

  const handlePickPlayer = (playerId: string) => {
    const roleTag = getAssignedRoleTag(playerId);

    // If clicking someone already in Team A / B, remove them from that team cleanly
    if (roleTag === 'A') {
      setTeamAIds((prev) => prev.filter((id) => id !== playerId));
      setActiveSlot('teamA');
      return;
    }
    if (roleTag === 'B') {
      setTeamBIds((prev) => prev.filter((id) => id !== playerId));
      setActiveSlot('teamB');
      return;
    }

    if (activeSlot === 'teamA') {
      if (teamAIds.length < teamLimit) {
        if (refereeId === playerId) {
          setRefereeId(null);
          setUseCreatorAsRef(false);
        }
        const next = [...teamAIds, playerId];
        setTeamAIds(next);
        // Auto-advance to Team B once Team A is full
        if (next.length === teamLimit && teamBIds.length < teamLimit) {
          setActiveSlot('teamB');
        }
      }
    } else if (activeSlot === 'teamB') {
      if (teamBIds.length < teamLimit) {
        if (refereeId === playerId) {
          setRefereeId(null);
          setUseCreatorAsRef(false);
        }
        const next = [...teamBIds, playerId];
        setTeamBIds(next);
      }
    } else {
      setRefereeId(playerId);
      setUseCreatorAsRef(playerId === currentPlayerId);
      setActiveSlot(teamAIds.length < teamLimit ? 'teamA' : 'teamB');
    }
  };

  const handleRemovePlayer = (slot: 'teamA' | 'teamB' | 'referee', playerId: string) => {
    if (slot === 'teamA') setTeamAIds((prev) => prev.filter((id) => id !== playerId));
    if (slot === 'teamB') setTeamBIds((prev) => prev.filter((id) => id !== playerId));
    if (slot === 'referee') {
      setRefereeId(null);
      setUseCreatorAsRef(false);
    }
    setActiveSlot(slot);
  };

  const handleShufflePairs = () => {
    if (format !== 'doubles' || !isReady) return;
    const swapped = shuffleDoublesPairIds(teamAIds, teamBIds);
    setTeamAIds(swapped.teamAIds);
    setTeamBIds(swapped.teamBIds);
  };

  const handleCreateGuest = async () => {
    const clean = newPlayerName.trim();
    if (!clean) return;
    setAddingGuest(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('create_water_guest_player', {
        p_club_id: clubId,
        p_name: clean,
        p_gender: null,
      });
      if (error) {
        setErrorMsg(error.message || 'Không thể thêm VĐV mới.');
        return;
      }
      const created: ClubWaterPlayerOption = {
        id: data.id,
        userId: null,
        displayName: data.name,
        gender: data.gender ?? null,
        avatarUrl: null,
        activeFrameKey: null,
        isGhost: true,
      };
      onGuestAdded(created);
      handlePickPlayer(created.id);
      setNewPlayerName('');
      setShowNewPlayerForm(false);
    } finally {
      setAddingGuest(false);
    }
  };

  const handleSubmit = async (isQuickFinish: boolean) => {
    if (!isReady) return;
    setErrorMsg(null);

    const scoreA = Math.max(0, Number.parseInt(quickScoreA, 10) || 0);
    const scoreB = Math.max(0, Number.parseInt(quickScoreB, 10) || 0);
    if (isQuickFinish && scoreA === scoreB) {
      setErrorMsg('Tỷ số không được hòa, vui lòng kiểm tra lại.');
      return;
    }

    setSubmitting(true);
    try {
      const initialSets = isQuickFinish
        ? [{ set_number: 1, score_a: scoreA, score_b: scoreB }]
        : [{ set_number: 1, score_a: 0, score_b: 0 }];

      const loserPaysFor = includeRefInTreat ? ['winner', 'referee'] : ['winner'];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('create_water_match', {
        p_club_id: clubId,
        p_team_a_player_ids: teamAIds,
        p_team_b_player_ids: teamBIds,
        p_referee_player_id: refereeId,
        p_activity_id: activityId || null,
        p_parent_match_id: rematchFrom?.id ?? null,
        p_match_format: format,
        p_court_label: courtLabel,
        p_scoring_rules: {
          scoring_mode: scoringMode,
          rally_scoring: scoringMode === 'rally',
          best_of_sets: bestOfSets,
          target_score: targetScore,
          win_by_two: winByTwo,
          cap_score: winByTwo ? capScore : null,
        },
        p_drink_rule: {
          loser_pays_for: loserPaysFor,
          item_label: effectiveDrinkLabel,
          drink_count: drinkCount,
          estimated_cost_vnd: 0,
        },
        p_initial_sets: initialSets,
        p_quick_finish: isQuickFinish,
        p_note: null,
        p_use_creator_as_referee: useCreatorAsRef,
      });

      if (error || !data?.id) {
        setErrorMsg(error?.message || 'Không thể tạo kèo nước.');
        return;
      }

      const teamANames = teamAIds.map((id) => playerMap.get(id)?.displayName ?? 'VĐV').join(' – ');
      const teamBNames = teamBIds.map((id) => playerMap.get(id)?.displayName ?? 'VĐV').join(' – ');
      const summaryText = `${teamANames} vs ${teamBNames} • ${drinkCount} phần ${effectiveDrinkLabel}`;

      onCreated({
        id: data.id,
        status: data.status,
        openScoreboard: !isQuickFinish,
        courtLabel,
        summaryText,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const refPlayer = refereeId ? playerMap.get(refereeId) : null;
  const summaryLine = `🌍 ${scoringMode === 'rally' ? 'Rally' : 'Quốc tế'} • ${
    winByTwo ? `Cách 2 (${targetScore})` : `Chạm ${targetScore}`
  } • 🥤 ${drinkCount} phần (${effectiveDrinkLabel})`;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={rematchFrom ? 'Gỡ kèo nước' : 'Tạo Kèo Nước'}
      onClick={onClose}
    >
      <div
        className="flex h-[90dvh] max-h-[820px] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-auto sm:max-h-[88vh] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TẦNG 1A: Header 1 hàng gọn */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 shrink-0">
          <h3 className="text-[17px] font-bold text-slate-900 truncate">
            {rematchFrom ? `Gỡ kèo • Ván ${existingSessionGameCount + 1}` : 'Tạo Kèo Nước'}
          </h3>
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex h-8 items-center rounded-lg bg-[#F3F4F6] p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => handleSetFormat('doubles')}
                className={`h-7 rounded-md px-2.5 transition ${
                  format === 'doubles'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                2v2
              </button>
              <button
                type="button"
                onClick={() => handleSetFormat('singles')}
                className={`h-7 rounded-md px-2.5 transition ${
                  format === 'singles'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                1v1
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* TẦNG 1B: Thẻ Trận Đấu Hợp Nhất */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="grid grid-cols-2 divide-x divide-slate-200">
              {/* Đội A */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActiveSlot('teamA')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveSlot('teamA');
                  }
                }}
                className={`cursor-pointer p-3 transition ${
                  activeSlot === 'teamA' ? 'bg-[#ECFDF5]/60' : 'bg-white'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
                  <span className={activeSlot === 'teamA' ? 'text-[#0F3D2E]' : 'text-slate-500'}>
                    ĐỘI A
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {teamAIds.length}/{teamLimit}
                  </span>
                </div>
                <div className="flex min-h-[32px] flex-wrap gap-1.5">
                  {teamAIds.length > 0 ? (
                    teamAIds.map((id) => (
                      <span
                        key={id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemovePlayer('teamA', id);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-[#0F3D2E] px-2.5 py-1 text-xs font-bold text-white"
                      >
                        <span className="max-w-[92px] truncate">
                          {playerMap.get(id)?.displayName ?? 'VĐV'}
                        </span>
                        <X className="h-3 w-3 opacity-80" />
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">+ Chọn VĐV</span>
                  )}
                </div>
              </div>

              {/* Đội B */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActiveSlot('teamB')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveSlot('teamB');
                  }
                }}
                className={`cursor-pointer p-3 transition ${
                  activeSlot === 'teamB' ? 'bg-[#ECFDF5]/60' : 'bg-white'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
                  <span className={activeSlot === 'teamB' ? 'text-[#0F3D2E]' : 'text-slate-500'}>
                    ĐỘI B
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {teamBIds.length}/{teamLimit}
                  </span>
                </div>
                <div className="flex min-h-[32px] flex-wrap gap-1.5">
                  {teamBIds.length > 0 ? (
                    teamBIds.map((id) => (
                      <span
                        key={id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemovePlayer('teamB', id);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-[#0F3D2E] px-2.5 py-1 text-xs font-bold text-white"
                      >
                        <span className="max-w-[92px] truncate">
                          {playerMap.get(id)?.displayName ?? 'VĐV'}
                        </span>
                        <X className="h-3 w-3 opacity-80" />
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">+ Chọn VĐV</span>
                  )}
                </div>
              </div>
            </div>

            {/* VS pill center */}
            <div className="pointer-events-none absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2">
              {format === 'doubles' && isReady ? (
                <button
                  type="button"
                  onClick={handleShufflePairs}
                  title="Đảo cặp"
                  className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-[#0F3D2E] shadow-xs hover:bg-slate-50"
                >
                  <Shuffle className="h-3 w-3" />
                </button>
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-[9px] font-black text-slate-400">
                  VS
                </span>
              )}
            </div>

            {/* Dải Trọng tài 1 dòng ở đáy thẻ */}
            <div className="flex min-h-[42px] items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-3 text-xs">
              <div className="flex min-w-0 items-center gap-1.5">
                <Scale className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
                {refPlayer ? (
                  <p className="truncate text-slate-700">
                    Trọng tài:{' '}
                    <strong className="text-slate-900">{refPlayer.displayName}</strong>
                  </p>
                ) : (
                  <p className="truncate text-slate-500">Không trọng tài</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3 font-bold">
                {refPlayer ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveSlot('referee')}
                      className={`${
                        activeSlot === 'referee' ? 'text-[#C9A227]' : 'text-[#0F3D2E]'
                      }`}
                    >
                      Đổi
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRefereeId(null);
                        setUseCreatorAsRef(false);
                      }}
                      className="text-slate-500 hover:text-[#C81E3A]"
                    >
                      Bỏ
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveSlot('referee')}
                    className="text-[#0F3D2E]"
                  >
                    + Chọn
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* TẦNG 2: Khu vực Chọn VĐV Thoáng Mắt (cuộn độc lập) */}
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-2 space-y-2.5">
          {/* Hàng tìm kiếm & + Thêm mới cùng 1 dòng */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder="Tìm nhanh VĐV..."
                className="h-10 w-full rounded-xl border-0 bg-slate-100 pl-9 pr-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:bg-slate-50 focus:ring-2 focus:ring-[#0F3D2E]/25 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowNewPlayerForm((v) => !v)}
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full bg-slate-100 px-3.5 text-xs font-bold text-[#0F3D2E] hover:bg-slate-200"
            >
              <UserPlus className="h-3.5 w-3.5" />
              + Thêm mới
            </button>
          </div>

          {showNewPlayerForm && (
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-2 shrink-0">
              <input
                type="text"
                value={newPlayerName}
                onChange={(e) => setNewPlayerName(e.target.value)}
                placeholder="Nhập tên VĐV mới..."
                className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
              />
              <button
                type="button"
                disabled={addingGuest || !newPlayerName.trim()}
                onClick={() => void handleCreateGuest()}
                className="h-9 rounded-lg bg-[#0F3D2E] px-3 text-xs font-bold text-white disabled:opacity-50"
              >
                {addingGuest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Thêm'}
              </button>
            </div>
          )}

          {/* Lưới Chip tên VĐV phẳng & thoáng */}
          <div className="min-h-0 flex-1 overflow-y-auto py-0.5">
            <div className="flex flex-wrap gap-2">
              {filteredPlayers.map((p) => {
                const roleTag = getAssignedRoleTag(p.id);
                const selected = roleTag !== null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handlePickPlayer(p.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border-0 px-3.5 py-2 text-[14px] font-medium transition active:scale-95 ${
                      selected
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                    }`}
                  >
                    {p.isGhost && !selected && (
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                    )}
                    <span>{p.displayName}</span>
                    {roleTag && (
                      <span className="rounded-full bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-extrabold text-[#071D15]">
                        {roleTag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* TẦNG 3: Dòng Cấu Hình Thu Gọn + Ngăn Tùy Chỉnh + Sticky Footer */}
        <div className="shrink-0">
          {errorMsg && (
            <p className="mx-4 mb-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </p>
          )}

          {/* Ngăn Tùy chỉnh mở rộng khi bấm "Tùy chỉnh ⌄" */}
          {customOpen && (
            <div className="max-h-56 overflow-y-auto border-t border-slate-100 bg-slate-50/90 px-4 py-3 space-y-3 text-xs">
              {/* 1. Chế độ chơi & Mốc điểm */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <span className="font-bold text-slate-600">Chế độ chơi</span>
                  <div className="grid grid-cols-2 rounded-xl bg-slate-200/70 p-0.5 font-bold">
                    <button
                      type="button"
                      onClick={() => setScoringMode('side_out')}
                      className={`h-8 rounded-lg ${
                        scoringMode === 'side_out' ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Quốc tế
                    </button>
                    <button
                      type="button"
                      onClick={() => setScoringMode('rally')}
                      className={`h-8 rounded-lg ${
                        scoringMode === 'rally' ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Rally
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="font-bold text-slate-600">Mốc điểm</span>
                  <div className="grid grid-cols-2 rounded-xl bg-slate-200/70 p-0.5 font-bold">
                    <button
                      type="button"
                      onClick={() => {
                        setTargetScore(11);
                        setCapScore(null);
                      }}
                      className={`h-8 rounded-lg ${
                        targetScore === 11 ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      11 điểm
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetScore(15);
                        setCapScore(null);
                      }}
                      className={`h-8 rounded-lg ${
                        targetScore === 15 ? 'bg-white text-[#0F3D2E] shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      15 điểm
                    </button>
                  </div>
                </div>
              </div>

              {/* 2. Luật kết thúc & Chạm/Cách 2 */}
              <div className="space-y-1.5">
                <span className="font-bold text-slate-600">Luật kết thúc</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setWinByTwo(false);
                      setCapScore(null);
                    }}
                    className={`h-8 rounded-xl font-bold border ${
                      !winByTwo
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    Chạm điểm
                  </button>
                  <button
                    type="button"
                    onClick={() => setWinByTwo(true)}
                    className={`h-8 rounded-xl font-bold border ${
                      winByTwo
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    Cách 2 điểm
                  </button>
                </div>
                {winByTwo && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {capOptions.map((c) => (
                      <button
                        key={c ?? 'none'}
                        type="button"
                        onClick={() => setCapScore(c)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
                          capScore === c
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {c === null ? 'Không giới hạn' : `Chạm tối đa ${c}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Món nước mời & Sân */}
              <div className="space-y-1.5">
                <span className="font-bold text-slate-600">Món nước mời</span>
                <div className="flex flex-wrap gap-1.5">
                  {WATER_DRINK_PRESETS.map((opt) => {
                    const active = !customDrink.trim() && drinkLabel === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setDrinkLabel(opt.id);
                          setCustomDrink('');
                        }}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold border ${
                          active
                            ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeRefInTreat}
                      onChange={(e) => setIncludeRefInTreat(e.target.checked)}
                      className="h-4 w-4 accent-[#0F3D2E]"
                    />
                    Mời kèm Trọng tài
                  </label>
                  <select
                    value={courtLabel}
                    onChange={(e) => setCourtLabel(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
                  >
                    {COURT_CHOICES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {activities.length > 0 && (
                  <select
                    value={activityId}
                    onChange={(e) => setActivityId(e.target.value)}
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
                  >
                    <option value="">Không gắn buổi sinh hoạt</option>
                    {activities.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}

          {/* Ngăn Nhập nhanh tỷ số khi bấm ⚡ Nhập tỷ số */}
          {quickScoreOpen && (
            <div className="border-t border-slate-100 bg-slate-50 px-4 py-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                <span>Nhập tỷ số cuối (Đội A – Đội B)</span>
                <button
                  type="button"
                  onClick={() => setQuickScoreOpen(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  Đóng
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={quickScoreA}
                  onChange={(e) => setQuickScoreA(e.target.value)}
                  className="h-11 flex-1 rounded-xl border border-slate-200 bg-white text-center text-lg font-black tabular-nums"
                />
                <span className="font-black text-slate-400">–</span>
                <input
                  type="number"
                  min={0}
                  value={quickScoreB}
                  onChange={(e) => setQuickScoreB(e.target.value)}
                  className="h-11 flex-1 rounded-xl border border-slate-200 bg-white text-center text-lg font-black tabular-nums"
                />
                <button
                  type="button"
                  disabled={!isReady || submitting}
                  onClick={() => void handleSubmit(true)}
                  className="h-11 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Lưu tỷ số'}
                </button>
              </div>
            </div>
          )}

          {/* Dòng tóm tắt cấu hình 1 dòng */}
          <button
            type="button"
            onClick={() => setCustomOpen((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-2 text-left"
          >
            <span className="truncate text-xs font-medium text-slate-700">
              {summaryLine}
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-[#0F3D2E]">
              Tùy chỉnh
              {customOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>

          {/* Sticky CTA Footer */}
          <div className="grid grid-cols-[1.5fr_1fr] gap-2.5 border-t border-slate-100 bg-white px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              disabled={!isReady || submitting}
              onClick={() => void handleSubmit(false)}
              className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl px-3 text-sm font-extrabold transition ${
                isReady
                  ? 'bg-[#0F3D2E] text-white hover:bg-[#165B43]'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              }`}
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isReady ? (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  Vào sân bấm điểm
                </>
              ) : (
                `Chọn thêm ${missingCount} người`
              )}
            </button>

            <button
              type="button"
              disabled={!isReady || submitting}
              onClick={() => setQuickScoreOpen((v) => !v)}
              className={`flex min-h-[48px] items-center justify-center gap-1 rounded-2xl border px-3 text-xs font-extrabold transition ${
                isReady
                  ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Zap className="h-3.5 w-3.5 text-[#C9A227]" />
              Nhập tỷ số
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
