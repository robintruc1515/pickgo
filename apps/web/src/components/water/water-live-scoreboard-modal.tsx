'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Loader2,
  RotateCcw,
  AlertTriangle,
  Plus,
  Minus,
} from 'lucide-react';
import {
  determineWaterMatchWinner,
  evaluateWaterSetCompletion,
  formatWaterScoringRuleBadge,
  normalizeWaterScoringRules,
  type WaterSetScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { WaterMatchView } from '@/lib/water/types';

export interface WaterLiveScoreboardModalProps {
  open: boolean;
  match: WaterMatchView | null;
  onClose: () => void;
  onUpdated: () => void | Promise<void>;
  onSubmitted: (result: {
    matchId: string;
    status: string;
    courtLabel: string;
    summaryText: string;
  }) => void;
}

export function WaterLiveScoreboardModal({
  open,
  match,
  onClose,
  onUpdated,
  onSubmitted,
}: WaterLiveScoreboardModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [sets, setSets] = useState<WaterSetScore[]>([{ set_number: 1, score_a: 0, score_b: 0 }]);
  const [activeSetIdx, setActiveSetIdx] = useState(0);
  const [version, setVersion] = useState(1);
  const [history, setHistory] = useState<
    Array<{ sets: WaterSetScore[]; servingSide: 'a' | 'b'; serverNumber: 1 | 2 }>
  >([]);
  const [servingSide, setServingSide] = useState<'a' | 'b'>('a');
  const [serverNumber, setServerNumber] = useState<1 | 2>(2);
  const [swappedSides, setSwappedSides] = useState(false);
  const [showFinishConfirm, setShowFinishConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !match) return;
    const initial =
      Array.isArray(match.sets) && match.sets.length > 0
        ? match.sets
        : [{ set_number: 1, score_a: 0, score_b: 0 }];
    setSets(initial);
    setActiveSetIdx(Math.max(0, initial.length - 1));
    setVersion(match.version);
    setHistory([]);
    setServingSide('a');
    setServerNumber(match.match_format === 'doubles' ? 2 : 1);
    setSwappedSides(false);
    setShowFinishConfirm(false);
    setErrorMsg(null);
  }, [open, match?.id, match?.version, match?.sets, match?.match_format]);

  if (!open || !match) return null;

  const teamA = match.participants.filter((p) => p.role === 'team_a');
  const teamB = match.participants.filter((p) => p.role === 'team_b');
  const referee = match.participants.find((p) => p.role === 'referee') ?? null;

  const rules = normalizeWaterScoringRules(match.scoring_rules);
  const isDoubles = match.match_format === 'doubles';
  const isRallyMode = rules.rally_scoring;
  const ruleBadge = formatWaterScoringRuleBadge(rules);

  const currentSet = sets[activeSetIdx] ?? { set_number: activeSetIdx + 1, score_a: 0, score_b: 0 };
  const setEval = evaluateWaterSetCompletion(currentSet.score_a, currentSet.score_b, {
    target_score: rules.target_score,
    win_by_two: rules.win_by_two,
    cap_score: rules.cap_score,
  });

  const bestOf = rules.best_of_sets;
  const computedWinner = determineWaterMatchWinner(sets, bestOf);

  const servingScore = servingSide === 'a' ? currentSet.score_a : currentSet.score_b;
  const receivingScore = servingSide === 'a' ? currentSet.score_b : currentSet.score_a;

  const leftSide: 'a' | 'b' = swappedSides ? 'b' : 'a';
  const rightSide: 'a' | 'b' = swappedSides ? 'a' : 'b';
  const leftTeam = leftSide === 'a' ? teamA : teamB;
  const rightTeam = rightSide === 'a' ? teamA : teamB;
  const leftScore = leftSide === 'a' ? currentSet.score_a : currentSet.score_b;
  const rightScore = rightSide === 'a' ? currentSet.score_a : currentSet.score_b;

  const persistSets = async (nextSets: WaterSetScore[], expectedVer: number) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('update_water_match_score', {
        p_match_id: match.id,
        p_sets: nextSets,
        p_expected_version: expectedVer,
      });

      if (error) {
        if (error.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Điểm vừa được người khác cập nhật trên máy khác — đã đồng bộ lại mới nhất.');
          await onUpdated();
        } else {
          setErrorMsg(error.message || 'Không thể lưu điểm.');
        }
        return;
      }
      if (typeof data?.version === 'number') {
        setVersion(data.version);
      }
    } finally {
      setSaving(false);
    }
  };

  const pushHistory = () => {
    const snap = sets.map((s) => ({ ...s }));
    setHistory((prev) => [...prev.slice(-24), { sets: snap, servingSide, serverNumber }]);
  };

  const handleAdjustScore = async (side: 'a' | 'b', delta: number) => {
    const nextSets = sets.map((s, idx) => {
      if (idx !== activeSetIdx) return s;
      return {
        ...s,
        score_a: side === 'a' ? Math.max(0, s.score_a + delta) : s.score_a,
        score_b: side === 'b' ? Math.max(0, s.score_b + delta) : s.score_b,
      };
    });

    pushHistory();
    setSets(nextSets);
    await persistSets(nextSets, version);
  };

  const handleAdvanceServe = () => {
    pushHistory();
    if (isDoubles && serverNumber === 1) {
      setServerNumber(2);
    } else {
      setServingSide((prev) => (prev === 'a' ? 'b' : 'a'));
      setServerNumber(1);
    }
  };

  const handleUndo = async () => {
    if (history.length === 0) return;
    const prevSnapshot = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setSets(prevSnapshot.sets);
    setServingSide(prevSnapshot.servingSide);
    setServerNumber(prevSnapshot.serverNumber);
    await persistSets(prevSnapshot.sets, version);
  };

  const handleAddSet = async () => {
    if (sets.length >= 3) return;
    const nextSets = [
      ...sets,
      { set_number: sets.length + 1, score_a: 0, score_b: 0 },
    ];
    setSets(nextSets);
    setActiveSetIdx(nextSets.length - 1);
    await persistSets(nextSets, version);
  };

  const handleFlipFinishScore = async () => {
    const flipped = sets.map((s, idx) =>
      idx === activeSetIdx ? { ...s, score_a: s.score_b, score_b: s.score_a } : s,
    );
    setSets(flipped);
    await persistSets(flipped, version);
  };

  const handleFinalize = async () => {
    if (!computedWinner) {
      setErrorMsg('Tỷ số đang hòa, chưa thể chốt đội thắng!');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('submit_or_confirm_water_match', {
        p_match_id: match.id,
        p_action: 'submit',
        p_sets: sets,
        p_expected_version: version,
      });

      if (error) {
        if (error.message?.includes('VERSION_CONFLICT')) {
          setErrorMsg('Dữ liệu trận đã thay đổi trên thiết bị khác. Vui lòng thử lại.');
          await onUpdated();
        } else {
          setErrorMsg(error.message || 'Không thể chốt kết quả.');
        }
        return;
      }

      const teamANames = teamA.map((p) => p.display_name).join(' – ');
      const teamBNames = teamB.map((p) => p.display_name).join(' – ');
      const summaryText = `${teamANames} (${currentSet.score_a}–${currentSet.score_b}) ${teamBNames}`;

      onSubmitted({
        matchId: match.id,
        status: data?.status || (referee ? 'completed' : 'pending_confirm'),
        courtLabel: match.court_label || 'Sân CLB',
        summaryText,
      });
    } finally {
      setSaving(false);
    }
  };

  const winTeamNames =
    computedWinner === 'a'
      ? teamA.map((p) => p.display_name).join(' – ')
      : teamB.map((p) => p.display_name).join(' – ');
  const loseTeamNames =
    computedWinner === 'a'
      ? teamB.map((p) => p.display_name).join(' – ')
      : teamA.map((p) => p.display_name).join(' – ');

  return (
    <div
      className="fixed inset-0 z-[105] flex flex-col bg-[#F8FAFC]"
      role="dialog"
      aria-modal="true"
      aria-label="Bảng điểm Live Kèo Nước"
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 bg-[#0F3D2E] px-4 pb-3 pt-[max(0.85rem,env(safe-area-inset-top))] text-white">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-[#FDE68A]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span>BẢNG ĐIỂM LIVE • {match.court_label || 'Sân CLB'}</span>
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
              {isRallyMode ? 'RALLY' : 'QUỐC TẾ'}
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-emerald-100/90">
            {ruleBadge} • {referee ? `TT: ${referee.display_name}` : 'Tự bắt điểm'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void onUpdated();
            onClose();
          }}
          className="min-h-[40px] rounded-xl bg-white/15 px-3.5 text-xs font-bold text-white hover:bg-white/25"
        >
          Thu gọn
        </button>
      </header>

      {/* Multi-set selector for Bo3 */}
      {bestOf > 1 && (
        <div className="flex items-center justify-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
          {sets.map((s, idx) => (
            <button
              key={s.set_number}
              type="button"
              onClick={() => setActiveSetIdx(idx)}
              className={`min-h-[36px] rounded-xl px-3 text-xs font-bold ${
                activeSetIdx === idx
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              Ván {s.set_number} ({s.score_a}–{s.score_b})
            </button>
          ))}
          {sets.length < 3 && (
            <button
              type="button"
              onClick={() => void handleAddSet()}
              className="min-h-[36px] rounded-xl border border-dashed border-[#0F3D2E]/40 px-2.5 text-xs font-bold text-[#0F3D2E]"
            >
              + Ván {sets.length + 1}
            </button>
          )}
        </div>
      )}

      {/* Status Alert Banner */}
      <div className="space-y-2 px-4 pt-3">
        {setEval.winByTwoWarning ? (
          <div className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-100 px-3 py-2 text-center text-xs font-bold text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Đang bật Cách 2: Cần dẫn ít nhất 2 điểm để thắng!
              {rules.cap_score ? ` (Chạm trần ${rules.cap_score})` : ''}
            </span>
          </div>
        ) : setEval.canFinish ? (
          <div className="rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] px-3 py-2 text-center text-xs font-bold text-[#0F3D2E]">
            {setEval.cappedFinish
              ? `🎉 Đã chạm điểm trần ${rules.cap_score} (${currentSet.score_a} – ${currentSet.score_b})! Bấm nút bên dưới để chốt.`
              : `🎉 Đã đạt điểm chốt (${currentSet.score_a} – ${currentSet.score_b})! Bấm nút bên dưới để xác nhận.`}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-xs text-slate-600">
            🎁 Kèo{' '}
            <strong className="text-slate-900">
              {match.drink_rule.drink_count} phần {match.drink_rule.item_label}
            </strong>
            {' · '}
            <span>
              {isRallyMode
                ? 'Rally: Thắng pha bóng = +1 điểm'
                : 'Quốc tế: Đội giao thắng mới +1 điểm'}
            </span>
          </div>
        )}

        {!isRallyMode && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C9A227]/40 bg-[#FEF3C7]/70 px-3 py-1.5 text-xs">
            <span className="font-extrabold text-[#0F3D2E] tabular-nums">
              📢 Hô điểm: {servingScore} – {receivingScore}
              {isDoubles ? ` – ${serverNumber}` : ''}
            </span>
            <button
              type="button"
              onClick={handleAdvanceServe}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-50 active:scale-95"
            >
              {isDoubles && serverNumber === 1
                ? 'Mất giao → Lượt 2'
                : `Đổi giao → Đội ${servingSide === 'a' ? 'B' : 'A'}`}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-semibold text-red-700">
            {errorMsg}
          </div>
        )}
      </div>

      {/* High-Contrast Sunlight Scoreboard Grid */}
      <div className="mx-auto grid w-full max-w-2xl flex-1 grid-cols-2 items-center gap-3 px-4 py-3">
        {[
          { side: leftSide, team: leftTeam, score: leftScore, isPrimaryBg: true },
          { side: rightSide, team: rightTeam, score: rightScore, isPrimaryBg: false },
        ].map(({ side, team, score, isPrimaryBg }) => {
          const isServing = !isRallyMode && servingSide === side;
          return (
            <div
              key={side}
              className={`flex h-full max-h-[410px] flex-col items-center justify-between rounded-3xl border-2 bg-white p-3.5 shadow-sm transition ${
                isServing
                  ? 'border-[#C9A227] ring-2 ring-[#C9A227]/30'
                  : 'border-slate-200'
              }`}
            >
              <div className="text-center">
                <div className="flex flex-wrap items-center justify-center gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Đội {side.toUpperCase()}
                  </span>
                  {!isRallyMode && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        isServing
                          ? 'bg-[#FEF3C7] text-amber-950'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {isServing
                        ? isDoubles
                          ? `🏓 Giao · Lượt ${serverNumber}`
                          : '🏓 Đang giao'
                        : 'Đỡ giao'}
                    </span>
                  )}
                </div>
                <p className="mt-1 line-clamp-2 text-sm font-extrabold leading-tight text-slate-900">
                  {team.map((p) => p.display_name).join(' – ')}
                </p>
              </div>

              <div
                className={`my-2 text-7xl font-black leading-none tabular-nums sm:text-8xl ${
                  isPrimaryBg ? 'text-[#0F3D2E]' : 'text-slate-800'
                }`}
              >
                {score}
              </div>

              {isRallyMode || isServing ? (
                <div className="w-full space-y-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleAdjustScore(side, 1)}
                    className={`flex h-[64px] w-full items-center justify-center gap-1 rounded-2xl text-2xl font-black text-white shadow-md active:scale-95 disabled:opacity-70 ${
                      isPrimaryBg
                        ? 'bg-[#0F3D2E] hover:bg-[#165B43]'
                        : 'bg-slate-800 hover:bg-slate-900'
                    }`}
                  >
                    <Plus className="h-6 w-6" />1
                  </button>
                  <div className={!isRallyMode ? 'grid grid-cols-2 gap-1.5' : ''}>
                    {!isRallyMode && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleAdvanceServe}
                        className="flex h-[42px] w-full items-center justify-center rounded-xl bg-amber-100 px-2 text-xs font-extrabold text-amber-950 hover:bg-amber-200 active:scale-95 disabled:opacity-40"
                      >
                        Mất giao
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving || score <= 0}
                      onClick={() => void handleAdjustScore(side, -1)}
                      className="flex h-[42px] w-full items-center justify-center gap-1 rounded-xl bg-slate-100 text-sm font-bold text-slate-700 hover:bg-slate-200 active:scale-95 disabled:opacity-40"
                    >
                      <Minus className="h-4 w-4" />1
                    </button>
                  </div>
                </div>
              ) : (
                <div className="w-full space-y-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleAdvanceServe}
                    className="flex h-[64px] w-full items-center justify-center rounded-2xl border-2 border-[#0F3D2E]/30 bg-[#ECFDF5] px-2 text-center text-sm font-extrabold text-[#0F3D2E] shadow-xs hover:bg-[#D1FAE5] active:scale-95 disabled:opacity-70"
                  >
                    {isDoubles && serverNumber === 1
                      ? '🏓 Sang Lượt 2'
                      : '🏓 Đổi giao bóng'}
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleAdjustScore(side, 1)}
                      className="flex h-[42px] w-full items-center justify-center gap-0.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-700 hover:bg-slate-200 active:scale-95 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />1 tay
                    </button>
                    <button
                      type="button"
                      disabled={saving || score <= 0}
                      onClick={() => void handleAdjustScore(side, -1)}
                      className="flex h-[42px] w-full items-center justify-center gap-1 rounded-xl bg-slate-100 text-sm font-bold text-slate-700 hover:bg-slate-200 active:scale-95 disabled:opacity-40"
                    >
                      <Minus className="h-4 w-4" />1
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Toolbar */}
      <div className="mx-auto w-full max-w-2xl shrink-0 space-y-2.5 border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSwappedSides((v) => !v)}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
          >
            <ArrowLeftRight className="h-4 w-4" />
            Đảo bên sân
          </button>
          <button
            type="button"
            disabled={history.length === 0 || saving}
            onClick={() => void handleUndo()}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200 disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
            Hoàn tác (Undo)
          </button>
        </div>

        <button
          type="button"
          disabled={!computedWinner || saving}
          onClick={() => setShowFinishConfirm(true)}
          className={`flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-extrabold shadow-md active:scale-[0.98] disabled:opacity-40 ${
            setEval.canFinish
              ? 'bg-[#C9A227] text-[#0F3D2E]'
              : 'bg-[#0F3D2E] text-white'
          }`}
        >
          <Check className="h-4 w-4" />
          Chốt kết quả trận đấu
        </button>
      </div>

      {/* Anti-Fat-Finger Confirm Modal */}
      {showFinishConfirm && computedWinner && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-5 shadow-2xl">
            <div className="text-center">
              <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                Kiểm tra trước khi chốt
              </span>
              <h3 className="mt-2 text-lg font-extrabold text-[#0F3D2E]">
                Đội thắng: {winTeamNames}
              </h3>
              <div className="my-2 text-4xl font-black tabular-nums text-slate-900">
                {currentSet.score_a} – {currentSet.score_b}
              </div>
              <p className="text-xs text-slate-600">
                Đội thua: <strong>{loseTeamNames}</strong> mời{' '}
                <strong>
                  {match.drink_rule.drink_count} phần {match.drink_rule.item_label}
                </strong>
              </p>
              {!setEval.canFinish && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                  Tỷ số hiện tại chưa đạt mốc <strong>{ruleBadge}</strong> — bấm xác nhận nếu dừng trận sớm.
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleFlipFinishScore()}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 hover:bg-slate-200"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Đảo ngược tỷ số (Nếu bấm nhầm bên)
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowFinishConfirm(false)}
                className="min-h-[48px] rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleFinalize()}
                className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {referee ? 'Chốt & Sinh phiếu' : 'Gửi đối thủ duyệt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
