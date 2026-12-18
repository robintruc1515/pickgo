'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, FileEdit, Loader2, Minus, Plus, Trophy, X } from 'lucide-react';
import {
  determineMatchWinner,
  isMatchComplete,
  validateMatchScore,
  validateTeamBattleSubMatchScore,
  type GameScore,
  type ScoringRules,
} from '@tournament-os/engine';
import { Button } from '@/components/ui/button';

export interface QuickScoreSheetMatchInfo {
  targetType: 'team_sub_match' | 'match';
  targetId: string;
  team1Name: string;
  team2Name: string;
  team1PlayersLabel?: string;
  team2PlayersLabel?: string;
  subLabel?: string | null;
  timeSlotBadge?: string | null;
  courtName?: string | null;
  scoreA: number;
  scoreB: number;
  draftScoreA?: number | null;
  draftScoreB?: number | null;
  draftNote?: string | null;
  targetScore: number;
  winByTwo: boolean;
  capScore?: number | null;
  scoringRules: ScoringRules;
}

interface RefereeQuickScoreSheetProps {
  open: boolean;
  match: QuickScoreSheetMatchInfo | null;
  saving?: boolean;
  errorMsg?: string | null;
  onSaveDraft: (scoreA: number, scoreB: number, note: string) => Promise<void> | void;
  onFinalize: (scoreA: number, scoreB: number) => Promise<void> | void;
  onClose: () => void;
}

export function RefereeQuickScoreSheet({
  open,
  match,
  saving = false,
  errorMsg = null,
  onSaveDraft,
  onFinalize,
  onClose,
}: RefereeQuickScoreSheetProps) {
  const [scoreA, setScoreA] = useState<number>(0);
  const [scoreB, setScoreB] = useState<number>(0);
  const [note, setNote] = useState<string>('');
  const [focusedSide, setFocusedSide] = useState<'a' | 'b'>('a');
  const [confirmFinalize, setConfirmFinalize] = useState(false);

  useEffect(() => {
    if (!open || !match) return;
    const initA = match.draftScoreA ?? match.scoreA ?? 0;
    const initB = match.draftScoreB ?? match.scoreB ?? 0;
    setScoreA(Math.max(0, initA));
    setScoreB(Math.max(0, initB));
    setNote(match.draftNote ?? '');
    setFocusedSide('a');
    setConfirmFinalize(false);
  }, [open, match]);

  const target = Math.max(1, match?.targetScore ?? 11);
  const quickPadMax = target >= 15 ? 14 : 10;
  const quickNumbers = useMemo(
    () => Array.from({ length: quickPadMax + 1 }, (_, idx) => idx),
    [quickPadMax],
  );

  const finalizeValidation = useMemo(() => {
    if (!match) return { valid: false, message: '' };
    if (match.targetType === 'team_sub_match') {
      const check = validateTeamBattleSubMatchScore(scoreA, scoreB, {
        targetScore: match.targetScore,
        winByTwo: match.winByTwo,
        capScore: match.capScore ?? undefined,
      });
      return { valid: check.valid, message: check.error ?? '' };
    }
    const engineScores: GameScore[] = [{ game: 1, team1Score: scoreA, team2Score: scoreB }];
    const val = validateMatchScore(engineScores, match.scoringRules);
    if (!val.valid) {
      return { valid: false, message: val.errors.join(' • ') };
    }
    if (!isMatchComplete(engineScores, match.scoringRules)) {
      return {
        valid: false,
        message: `Cần chạm ${match.targetScore} điểm mới chốt được — bấm Lưu nháp nếu muốn tạm lưu`,
      };
    }
    const win = determineMatchWinner(engineScores, match.scoringRules);
    if (!win) {
      return {
        valid: false,
        message: `Cần chạm ${match.targetScore} điểm mới chốt được — bấm Lưu nháp nếu muốn tạm lưu`,
      };
    }
    return { valid: true, message: '' };
  }, [match, scoreA, scoreB]);

  if (!open || !match) return null;

  const handleWinnerPreset = (side: 'a' | 'b') => {
    setConfirmFinalize(false);
    if (side === 'a') {
      setScoreA(target);
      setFocusedSide('b');
    } else {
      setScoreB(target);
      setFocusedSide('a');
    }
  };

  const handleQuickNumberTap = (num: number) => {
    setConfirmFinalize(false);
    if (focusedSide === 'a') {
      setScoreA(num);
    } else {
      setScoreB(num);
    }
  };

  const winnerName = scoreA > scoreB ? match.team1Name : match.team2Name;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="referee-quick-score-sheet"
      className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white text-[#0F172A] shadow-2xl border border-slate-200 max-h-[92dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#0F3D2E] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-black uppercase tracking-wider text-[#FDE68A]">
                ⚡ Nhập điểm nhanh
              </span>
              {match.timeSlotBadge && (
                <span className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-bold tabular-nums">
                  {match.timeSlotBadge}
                </span>
              )}
              {match.subLabel && (
                <span className="rounded bg-[#C9A227] px-1.5 py-0.5 text-[11px] font-black text-[#0F3D2E]">
                  {match.subLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-emerald-100/90 truncate mt-0.5">
              {match.courtName ? `${match.courtName} • ` : ''}Luật chạm {target}
              {match.winByTwo ? ' (cách 2)' : ' (không cách 2)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng nhập điểm nhanh"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* 2 Big Score Inputs */}
          <div className="grid grid-cols-2 gap-3">
            {/* Side A */}
            <div
              onClick={() => {
                setFocusedSide('a');
                setConfirmFinalize(false);
              }}
              data-testid="quick-score-box-a"
              className={`rounded-2xl border-2 p-2.5 space-y-2 transition cursor-pointer ${
                focusedSide === 'a'
                  ? 'border-[#0F3D2E] bg-emerald-50/50 ring-2 ring-[#0F3D2E]/20'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="min-w-0 text-center">
                <p className="text-xs font-extrabold text-[#0F172A] truncate">{match.team1Name}</p>
                {match.team1PlayersLabel && (
                  <p className="text-[11px] text-slate-500 truncate">{match.team1PlayersLabel}</p>
                )}
              </div>
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  data-testid="quick-minus-a"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmFinalize(false);
                    setScoreA((v) => Math.max(0, v - 1));
                  }}
                  aria-label="Giảm điểm Đội A"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-slate-300 flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={99}
                  data-testid="quick-input-a"
                  value={scoreA}
                  onFocus={() => setFocusedSide('a')}
                  onChange={(e) => {
                    setConfirmFinalize(false);
                    const val = Number.parseInt(e.target.value, 10);
                    setScoreA(Number.isFinite(val) ? Math.max(0, Math.min(99, val)) : 0);
                  }}
                  className="w-16 h-16 text-center text-[36px] font-black tabular-nums text-[#0F3D2E] bg-transparent outline-none"
                />
                <button
                  type="button"
                  data-testid="quick-plus-a"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmFinalize(false);
                    setScoreA((v) => v + 1);
                  }}
                  aria-label="Tăng điểm Đội A"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center active:bg-[#165B43]"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Side B */}
            <div
              onClick={() => {
                setFocusedSide('b');
                setConfirmFinalize(false);
              }}
              data-testid="quick-score-box-b"
              className={`rounded-2xl border-2 p-2.5 space-y-2 transition cursor-pointer ${
                focusedSide === 'b'
                  ? 'border-[#C9A227] bg-amber-50/50 ring-2 ring-[#C9A227]/25'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="min-w-0 text-center">
                <p className="text-xs font-extrabold text-[#0F172A] truncate">{match.team2Name}</p>
                {match.team2PlayersLabel && (
                  <p className="text-[11px] text-slate-500 truncate">{match.team2PlayersLabel}</p>
                )}
              </div>
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  data-testid="quick-minus-b"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmFinalize(false);
                    setScoreB((v) => Math.max(0, v - 1));
                  }}
                  aria-label="Giảm điểm Đội B"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-slate-300 flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={99}
                  data-testid="quick-input-b"
                  value={scoreB}
                  onFocus={() => setFocusedSide('b')}
                  onChange={(e) => {
                    setConfirmFinalize(false);
                    const val = Number.parseInt(e.target.value, 10);
                    setScoreB(Number.isFinite(val) ? Math.max(0, Math.min(99, val)) : 0);
                  }}
                  className="w-16 h-16 text-center text-[36px] font-black tabular-nums text-[#B45309] bg-transparent outline-none"
                />
                <button
                  type="button"
                  data-testid="quick-plus-b"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmFinalize(false);
                    setScoreB((v) => v + 1);
                  }}
                  aria-label="Tăng điểm Đội B"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-[#C9A227] text-[#0F172A] flex items-center justify-center active:brightness-95"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Row 1: 1-tap winner presets */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
              Chạm 1 — Chọn đội thắng ({target} điểm)
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="quick-win-a-btn"
                onClick={() => handleWinnerPreset('a')}
                className={`min-h-[46px] px-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                  scoreA === target
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-[#ECFDF5] text-[#0F3D2E] border-[#165B43]/30 hover:bg-emerald-100'
                }`}
              >
                <Trophy className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                <span className="truncate">{match.team1Name} thắng {target}</span>
              </button>
              <button
                type="button"
                data-testid="quick-win-b-btn"
                onClick={() => handleWinnerPreset('b')}
                className={`min-h-[46px] px-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                  scoreB === target
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-amber-50 text-[#0F3D2E] border-[#C9A227]/60 hover:bg-amber-100'
                }`}
              >
                <Trophy className="w-3.5 h-3.5 shrink-0 text-[#C9A227]" />
                <span className="truncate">{match.team2Name} thắng {target}</span>
              </button>
            </div>
          </div>

          {/* Row 2: 1-tap loser score grid */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span className="uppercase tracking-wide">
                Chạm 2 — Chọn điểm cho{' '}
                <strong className="text-[#0F3D2E]">
                  {focusedSide === 'a' ? match.team1Name : match.team2Name}
                </strong>
              </span>
              <span className="text-slate-400">0–{quickPadMax}</span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {quickNumbers.map((num) => {
                const isSelected = (focusedSide === 'a' ? scoreA : scoreB) === num;
                return (
                  <button
                    key={num}
                    type="button"
                    data-testid={`quick-pad-${num}`}
                    onClick={() => handleQuickNumberTap(num)}
                    className={`min-h-[42px] rounded-xl text-sm font-black tabular-nums border transition ${
                      isSelected
                        ? 'bg-[#0F3D2E] text-[#FDE68A] border-[#0F3D2E] shadow-xs'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {num}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Draft Note */}
          <div>
            <input
              type="text"
              data-testid="quick-draft-note-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú nháp (VD: Tạm dừng mưa, chờ xác nhận...)"
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          {!finalizeValidation.valid && finalizeValidation.message && (
            <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900">
              {finalizeValidation.message}
            </p>
          )}

          {errorMsg && (
            <p className="rounded-xl bg-rose-50 border border-rose-300 px-3 py-2 text-xs font-bold text-[#C81E3A]">
              {errorMsg}
            </p>
          )}

          {confirmFinalize && finalizeValidation.valid && (
            <div
              data-testid="quick-confirm-finalize-banner"
              className="rounded-xl border-2 border-[#16A34A] bg-emerald-50 p-3 space-y-2"
            >
              <p className="text-xs font-extrabold text-[#0F3D2E]">
                Xác nhận chốt chính thức: <span className="underline">{winnerName}</span> thắng{' '}
                <span className="tabular-nums font-black">
                  {scoreA}–{scoreB}
                </span>
                ?
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmFinalize(false)}
                  disabled={saving}
                  className="min-h-[44px] rounded-xl border-slate-300 text-xs font-bold"
                >
                  Kiểm tra lại
                </Button>
                <Button
                  type="button"
                  data-testid="quick-confirm-finalize-yes"
                  onClick={() => void onFinalize(scoreA, scoreB)}
                  disabled={saving}
                  className="min-h-[44px] rounded-xl bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-black"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                  Chốt ngay
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer Buttons */}
        <div className="p-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-slate-50 grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            data-testid="quick-save-draft-btn"
            disabled={saving || scoreA < 0 || scoreB < 0}
            onClick={() => void onSaveDraft(scoreA, scoreB, note)}
            className="min-h-[48px] px-3 rounded-xl border-2 border-amber-500 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileEdit className="w-4 h-4" />}
            <span>Lưu nháp</span>
          </button>
          <button
            type="button"
            data-testid="quick-finalize-btn"
            disabled={saving || !finalizeValidation.valid}
            onClick={() => setConfirmFinalize(true)}
            className="min-h-[48px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-45 transition"
          >
            <Check className="w-4 h-4" />
            <span>Chốt chính thức</span>
          </button>
        </div>
      </div>
    </div>
  );
}
