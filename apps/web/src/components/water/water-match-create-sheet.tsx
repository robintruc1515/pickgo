'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Shuffle,
  UserPlus,
  X,
  Play,
  Zap,
  Loader2,
  Scale,
  Check,
  Search,
} from 'lucide-react';
import {
  calculateWaterDrinkCount,
  formatWaterScoringRuleBadge,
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
  const [refConflictHint, setRefConflictHint] = useState<string | null>(null);
  const [activeSlot, setActiveSlot] = useState<'teamA' | 'teamB' | 'referee'>('teamA');
  const [drinkLabel, setDrinkLabel] = useState<string>('Nước tự chọn');
  const [customDrink, setCustomDrink] = useState<string>('');
  const [courtLabel, setCourtLabel] = useState<string>('Sân 1');
  const [activityId, setActivityId] = useState<string>(defaultActivityId ?? '');
  const [scoringMode, setScoringMode] = useState<WaterScoringMode>('side_out');
  const [targetScore, setTargetScore] = useState<11 | 15>(11);
  const [winByTwo, setWinByTwo] = useState<boolean>(false);
  const [capScore, setCapScore] = useState<number | null>(null);
  const [bestOfSets, setBestOfSets] = useState<1 | 3>(1);

  const [quickMode, setQuickMode] = useState<boolean>(false);
  const [quickScoreA, setQuickScoreA] = useState<string>('11');
  const [quickScoreB, setQuickScoreB] = useState<string>('8');

  const [playerQuery, setPlayerQuery] = useState('');
  const [showGhostForm, setShowGhostForm] = useState(false);
  const [ghostName, setGhostName] = useState('');
  const [ghostGender, setGhostGender] = useState<'male' | 'female' | ''>('');
  const [addingGhost, setAddingGhost] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync defaults when opening fresh vs rematch ("Gỡ kèo")
  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setPlayerQuery('');
    setShowGhostForm(false);
    setGhostName('');

    if (rematchFrom) {
      const a = rematchFrom.participants
        .filter((p) => p.role === 'team_a')
        .map((p) => p.player_id);
      const b = rematchFrom.participants
        .filter((p) => p.role === 'team_b')
        .map((p) => p.player_id);
      const refFromPrev = rematchFrom.participants.find((p) => p.role === 'referee')?.player_id ?? null;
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
      setRefConflictHint(null);
      setActiveSlot('teamA');
      setDrinkLabel(rematchFrom.drink_rule?.item_label || 'Nước tự chọn');
      setCourtLabel(rematchFrom.court_label || 'Sân 1');
      setActivityId(rematchFrom.activity_id || defaultActivityId || '');
      const normRules = normalizeWaterScoringRules(rematchFrom.scoring_rules);
      setScoringMode(normRules.scoring_mode);
      setTargetScore(normRules.target_score === 15 ? 15 : 11);
      setWinByTwo(normRules.win_by_two);
      setCapScore(normRules.cap_score);
      setBestOfSets(normRules.best_of_sets === 3 ? 3 : 1);
      setQuickMode(false);
      setQuickScoreA(String(normRules.target_score));
      setQuickScoreB(String(Math.max(0, normRules.target_score - 3)));
    } else {
      setFormat('doubles');
      setTeamAIds([]);
      setTeamBIds([]);
      setRefereeId(currentPlayerId);
      setUseCreatorAsRef(Boolean(currentPlayerId));
      setRefConflictHint(null);
      setActiveSlot('teamA');
      setDrinkLabel('Nước tự chọn');
      setCustomDrink('');
      setCourtLabel('Sân 1');
      setActivityId(defaultActivityId ?? '');
      setScoringMode('side_out');
      setTargetScore(11);
      setWinByTwo(false);
      setCapScore(null);
      setBestOfSets(1);
      setQuickMode(false);
      setQuickScoreA('11');
      setQuickScoreB('8');
    }
  }, [open, rematchFrom, defaultActivityId]);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players],
  );

  const usedIds = useMemo(() => {
    const s = new Set<string>([...teamAIds, ...teamBIds]);
    if (refereeId && (activeSlot === 'referee' || refereeId !== currentPlayerId)) {
      s.add(refereeId);
    }
    return s;
  }, [activeSlot, currentPlayerId, refereeId, teamAIds, teamBIds]);

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => p.displayName.toLowerCase().includes(q));
  }, [players, playerQuery]);

  if (!open) return null;

  const teamLimit = format === 'doubles' ? 2 : 1;
  const isReady = teamAIds.length === teamLimit && teamBIds.length === teamLimit;
  const effectiveDrinkLabel = customDrink.trim() || drinkLabel || 'Nước tự chọn';
  const drinkCount = calculateWaterDrinkCount(format, Boolean(refereeId));

  const handleSetFormat = (nextFmt: WaterMatchFormat) => {
    setFormat(nextFmt);
    const limit = nextFmt === 'doubles' ? 2 : 1;
    setTeamAIds((prev) => prev.slice(0, limit));
    setTeamBIds((prev) => prev.slice(0, limit));
  };

  const handlePickPlayer = (playerId: string) => {
    if (usedIds.has(playerId)) return;
    if (activeSlot === 'teamA') {
      if (teamAIds.length < teamLimit) {
        if (refereeId === playerId) {
          setRefereeId(null);
          setUseCreatorAsRef(false);
          if (playerId === currentPlayerId) {
            setRefConflictHint('Bạn đang thi đấu — có thể chọn Trọng tài khác hoặc để trống');
          }
        }
        const next = [...teamAIds, playerId];
        setTeamAIds(next);
        if (next.length === teamLimit && teamBIds.length < teamLimit) {
          setActiveSlot('teamB');
        }
      }
    } else if (activeSlot === 'teamB') {
      if (teamBIds.length < teamLimit) {
        if (refereeId === playerId) {
          setRefereeId(null);
          setUseCreatorAsRef(false);
          if (playerId === currentPlayerId) {
            setRefConflictHint('Bạn đang thi đấu — có thể chọn Trọng tài khác hoặc để trống');
          }
        }
        const next = [...teamBIds, playerId];
        setTeamBIds(next);
        if (next.length === teamLimit && !refereeId && playerId !== currentPlayerId) {
          setActiveSlot('referee');
        }
      }
    } else {
      setRefereeId(playerId);
      setUseCreatorAsRef(playerId === currentPlayerId);
      setRefConflictHint(null);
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
    const clean = ghostName.trim();
    if (!clean) return;
    setAddingGhost(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('create_water_guest_player', {
        p_club_id: clubId,
        p_name: clean,
        p_gender: ghostGender || null,
      });
      if (error) {
        setErrorMsg(error.message || 'Không thể thêm khách tại sân.');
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
      setGhostName('');
      setShowGhostForm(false);
    } finally {
      setAddingGhost(false);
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
          loser_pays_for: ['winner', 'referee'],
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

  const renderSlotBox = (
    slotId: 'teamA' | 'teamB' | 'referee',
    title: string,
    memberIds: string[],
    limit: number,
  ) => {
    const active = activeSlot === slotId;
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setActiveSlot(slotId)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setActiveSlot(slotId);
          }
        }}
        className={`rounded-2xl border-2 p-2.5 text-left transition cursor-pointer ${
          active
            ? 'border-[#0F3D2E] bg-[#ECFDF5]/60'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
          <span className={active ? 'text-[#0F3D2E]' : 'text-slate-600'}>{title}</span>
          <span className="text-slate-400">
            {memberIds.length}/{limit}
          </span>
        </div>
        <div className="flex min-h-[30px] flex-wrap gap-1.5">
          {memberIds.length > 0 ? (
            memberIds.map((id) => {
              const p = playerMap.get(id);
              return (
                <span
                  key={id}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemovePlayer(slotId, id);
                  }}
                  className="inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-lg bg-[#0F3D2E] px-2.5 py-1 text-xs font-bold text-white"
                >
                  <span>{p?.displayName ?? 'VĐV'}</span>
                  <X className="h-3 w-3 opacity-80" />
                </span>
              );
            })
          ) : (
            <span className="text-xs italic text-slate-400">Chạm chọn tên bên dưới...</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={rematchFrom ? 'Gỡ kèo nước mới' : 'Tạo Kèo Nước mới'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Sheet Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3.5">
          <div>
            <h2 className="text-base font-extrabold text-[#0F3D2E]">
              {rematchFrom
                ? `🔄 Gỡ kèo • Ván ${existingSessionGameCount + 1}`
                : '🥤 Tạo Kèo Nước (< 15s)'}
            </h2>
            <p className="text-xs text-slate-500">
              Đội thua mời <strong>{drinkCount} phần</strong> {effectiveDrinkLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
          {/* Format + 1-tap Shuffle */}
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => handleSetFormat('doubles')}
                className={`min-h-[40px] rounded-lg text-xs font-bold transition ${
                  format === 'doubles'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Đôi 2v2
              </button>
              <button
                type="button"
                onClick={() => handleSetFormat('singles')}
                className={`min-h-[40px] rounded-lg text-xs font-bold transition ${
                  format === 'singles'
                    ? 'bg-white text-[#0F3D2E] shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Đơn 1v1
              </button>
            </div>
            {format === 'doubles' && isReady && (
              <button
                type="button"
                onClick={handleShufflePairs}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[#C9A227]/50 bg-[#FEF3C7] px-3 text-xs font-extrabold text-amber-950 active:scale-95"
              >
                <Shuffle className="h-3.5 w-3.5" />
                Đảo cặp
              </button>
            )}
          </div>

          {/* 3 Slots: Team A, Team B, Referee */}
          <div className="grid grid-cols-2 gap-2.5">
            {renderSlotBox('teamA', 'Đội A', teamAIds, teamLimit)}
            {renderSlotBox('teamB', 'Đội B', teamBIds, teamLimit)}
          </div>
          <div className="space-y-1.5">
            {renderSlotBox(
              'referee',
              refereeId && refereeId === currentPlayerId
                ? '⚖️ Trọng tài (Mặc định • Bạn)'
                : '⚖️ Trọng tài (Tùy chọn — được mời nước)',
              refereeId ? [refereeId] : [],
              1,
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              {refConflictHint ? (
                <p className="text-[11px] font-medium text-amber-700">{refConflictHint}</p>
              ) : (
                <span className="text-[11px] text-slate-500">
                  {refereeId ? 'Trọng tài chốt điểm trực tiếp' : 'Đánh không trọng tài (đội đối thủ duyệt)'}
                </span>
              )}
              {refereeId && (
                <button
                  type="button"
                  onClick={() => {
                    setRefereeId(null);
                    setUseCreatorAsRef(false);
                  }}
                  className="text-[11px] font-bold text-slate-600 hover:text-[#C81E3A]"
                >
                  ✕ Bỏ trọng tài
                </button>
              )}
            </div>
          </div>

          {/* Player Roster & Quick Ghost Player */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                Chạm chọn VĐV ({players.length})
              </span>
              <button
                type="button"
                onClick={() => setShowGhostForm((v) => !v)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
              >
                <UserPlus className="h-3.5 w-3.5" />
                + Thêm khách (Ghost)
              </button>
            </div>

            {showGhostForm && (
              <div className="space-y-2 rounded-2xl border border-emerald-200 bg-[#ECFDF5]/60 p-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={ghostName}
                    onChange={(e) => setGhostName(e.target.value)}
                    placeholder="Tên khách vãng lai tại sân..."
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={addingGhost || !ghostName.trim()}
                    onClick={() => void handleCreateGuest()}
                    className="min-h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white disabled:opacity-50"
                  >
                    {addingGhost ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Thêm'}
                  </button>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-600">Giới tính (tuỳ chọn):</span>
                  {[
                    { val: '', label: 'Chưa rõ' },
                    { val: 'male', label: 'Nam' },
                    { val: 'female', label: 'Nữ' },
                  ].map((g) => (
                    <button
                      key={g.label}
                      type="button"
                      onClick={() => setGhostGender(g.val as 'male' | 'female' | '')}
                      className={`rounded-lg border px-2.5 py-1 font-semibold ${
                        ghostGender === g.val
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {players.length > 10 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={playerQuery}
                  onChange={(e) => setPlayerQuery(e.target.value)}
                  placeholder="Tìm nhanh tên VĐV..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto py-0.5">
              {filteredPlayers.map((p) => {
                const used = usedIds.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={used}
                    onClick={() => handlePickPlayer(p.id)}
                    className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                      used
                        ? 'cursor-not-allowed border-slate-100 bg-slate-100 text-slate-300 line-through'
                        : 'border-slate-200 bg-white text-slate-800 hover:border-[#0F3D2E] hover:text-[#0F3D2E] active:scale-95'
                    }`}
                  >
                    {p.displayName}
                    {p.isGhost && (
                      <span className="ml-1 text-[10px] text-slate-400">(Khách)</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Drink Rule Card */}
          <div className="space-y-2.5 rounded-2xl border border-[#C9A227]/40 bg-[#FEF3C7]/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-amber-950">
                🎁 Phiếu mời nước tự động
              </span>
              <span className="rounded-lg border border-[#C9A227]/40 bg-white px-2.5 py-0.5 text-xs font-extrabold text-[#0F3D2E]">
                {drinkCount} phần
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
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
                    className={`min-h-[40px] rounded-xl border px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                      active
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-amber-200 bg-white text-slate-800 hover:bg-amber-50'
                    }`}
                  >
                    {opt.emoji} {opt.label}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={customDrink}
              onChange={(e) => setCustomDrink(e.target.value)}
              placeholder="Hoặc nhập món nước khác (VD: Trà đá + chanh muối)..."
              className="min-h-[42px] w-full rounded-xl border border-amber-200 bg-white px-3 text-base text-slate-800 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          {/* Court Selection */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Chọn Sân
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {COURT_CHOICES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCourtLabel(c)}
                  className={`min-h-[38px] rounded-xl border text-xs font-bold transition ${
                    courtLabel === c
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {/* 3-Part Scoring Rules: Chế độ (Rally/Quốc tế) • Mốc điểm (11/15) • Chạm ăn / Cách 2 + Cap */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Luật đấu Kèo Nước
              </span>
              <span className="rounded-lg bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                {formatWaterScoringRuleBadge({
                  scoring_mode: scoringMode,
                  rally_scoring: scoringMode === 'rally',
                  target_score: targetScore,
                  win_by_two: winByTwo,
                  cap_score: winByTwo ? capScore : null,
                  best_of_sets: bestOfSets,
                })}
              </span>
            </div>

            {/* 1. Scoring Mode */}
            <div className="space-y-1">
              <span className="block text-[11px] font-semibold text-slate-500">
                1. Chế độ tính điểm
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setScoringMode('side_out')}
                  className={`flex min-h-[46px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition ${
                    scoringMode === 'side_out'
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <span className="text-xs font-extrabold leading-tight">
                    Quốc tế (Side-out)
                  </span>
                  <span
                    className={`text-[10px] ${
                      scoringMode === 'side_out' ? 'text-emerald-100' : 'text-slate-500'
                    }`}
                  >
                    Giao bóng mới ăn điểm
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setScoringMode('rally')}
                  className={`flex min-h-[46px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition ${
                    scoringMode === 'rally'
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <span className="text-xs font-extrabold leading-tight">
                    Rally (Bóng sống)
                  </span>
                  <span
                    className={`text-[10px] ${
                      scoringMode === 'rally' ? 'text-emerald-100' : 'text-slate-500'
                    }`}
                  >
                    Thắng pha bóng = +1 điểm
                  </span>
                </button>
              </div>
            </div>

            {/* 2. Target Score & Best-of-Sets */}
            <div className="space-y-1">
              <span className="block text-[11px] font-semibold text-slate-500">
                2. Mốc điểm &amp; Số ván
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {([11, 15] as const).map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => {
                      setTargetScore(pts);
                      if (capScore !== null && capScore <= pts) {
                        setCapScore(null);
                      }
                      if (!quickMode) {
                        setQuickScoreA(String(pts));
                        setQuickScoreB(String(Math.max(0, pts - 3)));
                      }
                    }}
                    className={`min-h-[38px] rounded-xl border text-xs font-extrabold transition ${
                      targetScore === pts
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    Chạm {pts}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setBestOfSets((s) => (s === 1 ? 3 : 1))}
                  className={`min-h-[38px] rounded-xl border px-2 text-xs font-bold transition ${
                    bestOfSets === 3
                      ? 'border-[#C9A227] bg-[#FEF3C7] text-amber-950'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {bestOfSets === 3 ? '3 Ván (Bo3)' : '1 Ván (Bo1)'}
                </button>
              </div>
            </div>

            {/* 3. End Rule: Chạm là ăn vs Cách 2 (+ Cap Score) */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-slate-500">
                3. Luật kết thúc ván
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setWinByTwo(false);
                    setCapScore(null);
                  }}
                  className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-extrabold transition ${
                    !winByTwo
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  Chạm {targetScore} là ăn
                </button>
                <button
                  type="button"
                  onClick={() => setWinByTwo(true)}
                  className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-extrabold transition ${
                    winByTwo
                      ? 'border-amber-500 bg-amber-100 text-amber-950'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  Cách 2 điểm (Deuce)
                </button>
              </div>

              {winByTwo && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Điểm trần:
                  </span>
                  {getWaterCapOptions(targetScore).map((capOpt) => {
                    const active = capScore === capOpt;
                    return (
                      <button
                        key={capOpt ?? 'none'}
                        type="button"
                        onClick={() => setCapScore(capOpt)}
                        className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-bold transition ${
                          active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {capOpt === null ? 'Không trần (∞)' : `Trần ${capOpt}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Optional Activity Link */}
          {activities.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="water-activity-select"
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-500"
              >
                Gắn buổi sinh hoạt CLB (Tùy chọn)
              </label>
              <select
                id="water-activity-select"
                value={activityId}
                onChange={(e) => setActivityId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-800 focus:border-[#0F3D2E] focus:outline-none"
              >
                <option value="">Đánh tự do ngoài lịch</option>
                {activities.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({new Date(a.start_at).toLocaleDateString('vi-VN')})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Quick Score Entry */}
          {quickMode && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[#0F3D2E]">
                  ⚡ Nhập nhanh tỷ số cuối trận
                </span>
                {!refereeId && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                    <Scale className="h-3 w-3" />
                    Không TT → chờ đối thủ duyệt
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Điểm Đội A
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={quickScoreA}
                    onChange={(e) => setQuickScoreA(e.target.value)}
                    className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white text-center text-xl font-extrabold tabular-nums text-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Điểm Đội B
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={quickScoreB}
                    onChange={(e) => setQuickScoreB(e.target.value)}
                    className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white text-center text-xl font-extrabold tabular-nums text-slate-800"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={!isReady || submitting}
                onClick={() => void handleSubmit(true)}
                className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-4 text-sm font-extrabold text-[#0F3D2E] shadow-sm disabled:opacity-40"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Lưu nhanh kết quả
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="grid shrink-0 grid-cols-2 gap-2.5 border-t border-slate-100 bg-white px-4 pb-[max(0.9rem,env(safe-area-inset-bottom))] pt-3">
          <button
            type="button"
            disabled={!isReady || submitting}
            onClick={() => void handleSubmit(false)}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-40"
          >
            {submitting && !quickMode ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4 fill-current" />
            )}
            Vào sân bấm điểm
          </button>

          <button
            type="button"
            disabled={!isReady || submitting}
            onClick={() => setQuickMode((v) => !v)}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-extrabold text-slate-800 hover:bg-slate-200 disabled:opacity-40"
          >
            <Zap className="h-4 w-4 text-[#C9A227]" />
            {quickMode ? 'Ẩn nhập nhanh' : 'Nhập nhanh tỷ số'}
          </button>
        </div>
      </div>
    </div>
  );
}
