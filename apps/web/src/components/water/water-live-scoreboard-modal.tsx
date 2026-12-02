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
  const [history, setHistory] = useState<WaterSetScore[][]>([]);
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
    setSwappedSides(false);
    setShowFinishConfirm(false);
    setErrorMsg(null);
  }, [open, match?.id, match?.version, match?.sets]);

  if (!open || !match) return null;

  const teamA = match.participants.filter((p) => p.role === 'team_a');
  const teamB = match.participants.filter((p) => p.role === 'team_b');
  const referee = match.participants.find((p) => p.role === 'referee') ?? null;

  const currentSet = sets[activeSetIdx] ?? { set_number: activeSetIdx + 1, score_a: 0, score_b: 0 };
  const setEval = evaluateWaterSetCompletion(currentSet.score_a, currentSet.score_b, {
    target_score: match.scoring_rules?.target_score ?? 11,
    win_by_two: Boolean(match.scoring_rules?.win_by_two),
  });

  const bestOf = match.scoring_rules?.best_of_sets ?? 1;
  const computedWinner = determineWaterMatchWinner(sets, bestOf);

  const leftSide = swappedSides ? 'b' : 'a';
  const rightSide = swappedSides ? 'a' : 'b';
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

  const handleAdjustScore = async (side: 'a' | 'b', delta: number) => {
    const prevSnapshot = sets.map((s) => ({ ...s }));
    const nextSets = sets.map((s, idx) => {
      if (idx !== activeSetIdx) return s;
      return {
        ...s,
        score_a: side === 'a' ? Math.max(0, s.score_a + delta) : s.score_a,
        score_b: side === 'b' ? Math.max(0, s.score_b + delta) : s.score_b,
      };
    });

    setHistory((prev) => [...prev.slice(-24), prevSnapshot]);
    setSets(nextSets);
    await persistSets(nextSets, version);
  };

  const handleUndo = async () => {
    if (history.length === 0) return;
    const prevSnapshot = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setSets(prevSnapshot);
    await persistSets(prevSnapshot, version);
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
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#FDE68A]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span>BẢNG ĐIỂM LIVE • {match.court_label || 'Sân CLB'}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-emerald-100/90">
            Chạm {match.scoring_rules?.target_score ?? 11}
            {match.scoring_rules?.win_by_two ? ' (Cách 2)' : ''} •{' '}
            {referee ? `TT: ${referee.display_name}` : 'Tự bắt điểm'}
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
      <div className="px-4 pt-3">
        {setEval.winByTwoWarning ? (
          <div className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-100 px-3 py-2 text-center text-xs font-bold text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Đang bật Win-by-2: Cần cách biệt ít nhất 2 điểm để thắng!
          </div>
        ) : setEval.canFinish ? (
          <div className="rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] px-3 py-2 text-center text-xs font-bold text-[#0F3D2E]">
            🎉 Đã đạt điểm chốt ({currentSet.score_a} – {currentSet.score_b})! Bấm nút bên dưới để xác nhận.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-xs text-slate-600">
            🎁 Kèo <strong className="text-slate-900">{match.drink_rule.drink_count} phần {match.drink_rule.item_label}</strong>
          </div>
        )}
        {errorMsg && (
          <div className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-semibold text-red-700">
            {errorMsg}
          </div>
        )}
      </div>

      {/* High-Contrast Sunlight Scoreboard Grid */}
      <div className="mx-auto grid w-full max-w-2xl flex-1 grid-cols-2 items-center gap-3 px-4 py-4">
        {/* Left Box */}
        <div className="flex h-full max-h-[390px] flex-col items-center justify-between rounded-3xl border-2 border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="text-center">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Đội {leftSide.toUpperCase()}
            </span>
            <p className="mt-0.5 line-clamp-2 text-sm font-extrabold leading-tight text-slate-900">
              {leftTeam.map((p) => p.display_name).join(' – ')}
            </p>
          </div>

          <div className="my-2 text-7xl font-black leading-none tabular-nums text-[#0F3D2E] sm:text-8xl">
            {leftScore}
          </div>

          <div className="w-full space-y-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleAdjustScore(leftSide, 1)}
              className="flex h-[64px] w-full items-center justify-center gap-1 rounded-2xl bg-[#0F3D2E] text-2xl font-black text-white shadow-md hover:bg-[#165B43] active:scale-95 disabled:opacity-70"
            >
              <Plus className="h-6 w-6" />1
            </button>
            <button
              type="button"
              disabled={saving || leftScore <= 0}
              onClick={() => void handleAdjustScore(leftSide, -1)}
              className="flex h-[42px] w-full items-center justify-center gap-1 rounded-xl bg-slate-100 text-sm font-bold text-slate-700 hover:bg-slate-200 active:scale-95 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" />1
            </button>
          </div>
        </div>

        {/* Right Box */}
        <div className="flex h-full max-h-[390px] flex-col items-center justify-between rounded-3xl border-2 border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="text-center">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Đội {rightSide.toUpperCase()}
            </span>
            <p className="mt-0.5 line-clamp-2 text-sm font-extrabold leading-tight text-slate-900">
              {rightTeam.map((p) => p.display_name).join(' – ')}
            </p>
          </div>

          <div className="my-2 text-7xl font-black leading-none tabular-nums text-slate-800 sm:text-8xl">
            {rightScore}
          </div>

          <div className="w-full space-y-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleAdjustScore(rightSide, 1)}
              className="flex h-[64px] w-full items-center justify-center gap-1 rounded-2xl bg-slate-800 text-2xl font-black text-white shadow-md hover:bg-slate-900 active:scale-95 disabled:opacity-70"
            >
              <Plus className="h-6 w-6" />1
            </button>
            <button
              type="button"
              disabled={saving || rightScore <= 0}
              onClick={() => void handleAdjustScore(rightSide, -1)}
              className="flex h-[42px] w-full items-center justify-center gap-1 rounded-xl bg-slate-100 text-sm font-bold text-slate-700 hover:bg-slate-200 active:scale-95 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" />1
            </button>
          </div>
        </div>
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
