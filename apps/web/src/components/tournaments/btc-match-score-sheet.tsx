'use client';

import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_SCORING_RULES,
  validateMatchScore,
  type ScoringRules,
} from '@tournament-os/engine';
import {
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';

export interface BtcScoreMatch {
  id: string;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  status: string;
  version?: number;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

interface ScoreRevisionRow {
  id: string;
  version: number;
  previous_scores: Array<{ game_number?: number; team1_score?: number; team2_score?: number }> | null;
  new_scores: Array<{ game_number?: number; team1_score?: number; team2_score?: number }> | null;
  reason: string | null;
  revised_by: string | null;
  created_at: string;
}

interface BtcMatchScoreSheetProps {
  match: BtcScoreMatch;
  team1Name: string;
  team2Name: string;
  scoringRules?: Partial<ScoringRules> | null;
  onSuccess: (message: string) => void;
}

const EDIT_REASON_CHIPS = [
  'Nhập nhầm điểm',
  'Ngược bên thắng',
  'Cập nhật theo trọng tài',
] as const;

const RESET_REASON_CHIPS = [
  'Nhập nhầm trận',
  'Chưa thi đấu',
  'Hủy kết quả để đánh lại',
] as const;

function buildRules(partial?: Partial<ScoringRules> | null): ScoringRules {
  return {
    ...DEFAULT_SCORING_RULES,
    pointsToWin:
      typeof partial?.pointsToWin === 'number' && partial.pointsToWin > 0
        ? partial.pointsToWin
        : DEFAULT_SCORING_RULES.pointsToWin,
    mustWinByTwo:
      typeof partial?.mustWinByTwo === 'boolean'
        ? partial.mustWinByTwo
        : DEFAULT_SCORING_RULES.mustWinByTwo,
    maxPoints:
      typeof partial?.maxPoints === 'number'
        ? partial.maxPoints
        : DEFAULT_SCORING_RULES.maxPoints,
    gamesPerMatch:
      partial?.gamesPerMatch === 1 || partial?.gamesPerMatch === 3 || partial?.gamesPerMatch === 5
        ? partial.gamesPerMatch
        : 1,
    winPoints:
      typeof partial?.winPoints === 'number'
        ? partial.winPoints
        : DEFAULT_SCORING_RULES.winPoints,
    lossPoints:
      typeof partial?.lossPoints === 'number'
        ? partial.lossPoints
        : DEFAULT_SCORING_RULES.lossPoints,
    walkoverPolicy: partial?.walkoverPolicy ?? DEFAULT_SCORING_RULES.walkoverPolicy,
    walkoverScore: partial?.walkoverScore ?? DEFAULT_SCORING_RULES.walkoverScore,
    tieBreakers: partial?.tieBreakers ?? DEFAULT_SCORING_RULES.tieBreakers,
  };
}

function mapRpcErrorVi(rawMsg: string): string {
  if (rawMsg.includes('NEXT_MATCH_LOCKED')) {
    return 'Không thể xóa/sửa điểm vì trận kế tiếp ở nhánh Knockout đã có kết quả. Hãy xóa kết quả trận sau trước.';
  }
  if (rawMsg.includes('VERSION_CONFLICT')) {
    return 'Dữ liệu trận đấu vừa được người khác cập nhật. Hệ thống đang tải lại phiên bản mới nhất.';
  }
  if (rawMsg.includes('FORBIDDEN')) {
    return 'Bạn không có quyền chỉnh sửa điểm trận đấu này.';
  }
  if (rawMsg.includes('REASON_REQUIRED')) {
    return 'Vui lòng chọn hoặc nhập lý do trước khi lưu.';
  }
  return `Lỗi: ${rawMsg}`;
}

function formatScoresInline(
  scores: Array<{ game_number?: number; team1_score?: number; team2_score?: number }> | null,
): string {
  if (!scores || scores.length === 0) return 'Chưa có điểm';
  return scores.map((s) => `${s.team1_score ?? 0}-${s.team2_score ?? 0}`).join(', ');
}

export function BtcMatchScoreSheet({
  match,
  team1Name,
  team2Name,
  scoringRules,
  onSuccess,
}: BtcMatchScoreSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const rules = useMemo(() => buildRules(scoringRules), [scoringRules]);
  const isCompletedMode = ['completed', 'confirmed', 'walkover'].includes(match.status);

  const [sets, setSets] = useState<Array<{ team1: number; team2: number }>>(() =>
    match.scores.length > 0
      ? match.scores.map((s) => ({ team1: s.team1_score, team2: s.team2_score }))
      : [{ team1: 0, team2: 0 }],
  );
  const [editReason, setEditReason] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetReason, setResetReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [revisions, setRevisions] = useState<ScoreRevisionRow[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    setSets(
      match.scores.length > 0
        ? match.scores.map((s) => ({ team1: s.team1_score, team2: s.team2_score }))
        : [{ team1: 0, team2: 0 }],
    );
    setEditReason('');
    setShowResetConfirm(false);
    setResetReason('');
    setErrorMsg('');
  }, [match.id, match.version, match.status, match.scores]);

  useEffect(() => {
    let cancelled = false;
    async function loadRevisions() {
      const { data } = await supabase
        .from('match_score_revisions')
        .select('id, version, previous_scores, new_scores, reason, revised_by, created_at')
        .eq('match_id', match.id)
        .order('created_at', { ascending: false })
        .limit(10);
      if (!cancelled && data) {
        setRevisions(data as ScoreRevisionRow[]);
      }
    }
    void loadRevisions();
    return () => {
      cancelled = true;
    };
  }, [match.id, match.version, supabase]);

  const updateSetScore = (idx: number, side: 'team1' | 'team2', nextVal: number) => {
    const clamped = Math.max(0, Math.min(99, Number.isFinite(nextVal) ? nextVal : 0));
    setSets((prev) => prev.map((s, i) => (i === idx ? { ...s, [side]: clamped } : s)));
  };

  const winnerPreview = useMemo(() => {
    let t1Wins = 0;
    let t2Wins = 0;
    for (const s of sets) {
      if (s.team1 > s.team2) t1Wins += 1;
      else if (s.team2 > s.team1) t2Wins += 1;
    }
    if (t1Wins > t2Wins && match.team1_id) return { id: match.team1_id, name: team1Name };
    if (t2Wins > t1Wins && match.team2_id) return { id: match.team2_id, name: team2Name };
    return null;
  }, [sets, match.team1_id, match.team2_id, team1Name, team2Name]);

  const handleSaveScore = async () => {
    if (saving) return;
    setErrorMsg('');

    if (!match.team1_id || !match.team2_id) {
      setErrorMsg('Trận đấu chưa đủ 2 đội nên chưa thể nhập điểm.');
      return;
    }

    const engineScores = sets.map((s, idx) => ({
      game: idx + 1,
      team1Score: s.team1,
      team2Score: s.team2,
    }));

    const validation = validateMatchScore(engineScores, rules);
    if (!validation.valid) {
      setErrorMsg(validation.errors[0] ?? 'Tỷ số chưa hợp lệ.');
      return;
    }

    if (!winnerPreview) {
      setErrorMsg('Chưa phân định được đội thắng (tổng số set thắng đang bằng nhau).');
      return;
    }

    if (isCompletedMode && !editReason.trim()) {
      setErrorMsg('Vui lòng chọn hoặc nhập lý do khi sửa điểm đã chốt.');
      return;
    }

    setSaving(true);
    try {
      const rpcScores = sets.map((s, idx) => ({
        game_number: idx + 1,
        team1_score: s.team1,
        team2_score: s.team2,
      }));

      const { error } = await supabase.rpc('submit_match_score', {
        p_idempotency_key: `btc-${match.id}-${Date.now()}`,
        p_match_id: match.id,
        p_scores: rpcScores,
        p_winner_id: winnerPreview.id,
        p_status: 'completed',
        p_expected_version: match.version ?? 1,
        p_referee_token: undefined,
        p_referee_pin: undefined,
        p_reason: isCompletedMode ? editReason.trim() : undefined,
      });

      if (error) {
        setErrorMsg(mapRpcErrorVi(error.message));
        if (error.message.includes('VERSION_CONFLICT')) {
          onSuccess('Đã tải lại dữ liệu mới nhất.');
        }
        return;
      }

      onSuccess(isCompletedMode ? 'Đã cập nhật tỷ số mới & lưu nhật ký.' : 'Đã lưu & chốt tỷ số trận đấu.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetScore = async () => {
    if (saving) return;
    setErrorMsg('');

    if (!resetReason.trim()) {
      setErrorMsg('Vui lòng chọn hoặc nhập lý do xóa điểm.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.rpc('reset_match_score', {
        p_match_id: match.id,
        p_expected_version: match.version ?? 1,
        p_reason: resetReason.trim(),
      });

      if (error) {
        setErrorMsg(mapRpcErrorVi(error.message));
        if (error.message.includes('VERSION_CONFLICT')) {
          onSuccess('Đã tải lại dữ liệu mới nhất.');
        }
        return;
      }

      setShowResetConfirm(false);
      onSuccess('Đã xóa điểm & đặt lại trận về Chờ đấu.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-700 uppercase">
          {isCompletedMode ? 'Sửa / Đặt lại điểm trận đấu' : 'Nhập & Chốt tỷ số trận đấu'}
        </p>
        {rules.gamesPerMatch > 1 && sets.length < rules.gamesPerMatch && (
          <button
            type="button"
            onClick={() => setSets((prev) => [...prev, { team1: 0, team2: 0 }])}
            className="text-xs font-semibold text-[#0F3D2E] hover:underline px-2 py-1"
          >
            + Thêm set
          </button>
        )}
      </div>

      {/* Sets editor with 44px touch targets */}
      <div className="space-y-2.5">
        {sets.map((s, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
          >
            {sets.length > 1 && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase">Set {idx + 1}</span>
                {idx > 0 && (
                  <button
                    type="button"
                    onClick={() => setSets((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-[11px] font-semibold text-rose-600 hover:underline"
                  >
                    Xóa set
                  </button>
                )}
              </div>
            )}

            {/* Team 1 row */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 flex-1 leading-snug">
                {team1Name}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-label="Giảm điểm đội 1"
                  onClick={() => updateSetScore(idx, 'team1', s.team1 - 1)}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={s.team1}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value.replace(/\D/g, '') || '0', 10);
                    updateSetScore(idx, 'team1', parsed);
                  }}
                  className="w-14 min-h-[44px] rounded-xl border border-slate-200 bg-white text-center text-xl font-black tabular-nums text-slate-900"
                />
                <button
                  type="button"
                  aria-label="Tăng điểm đội 1"
                  onClick={() => updateSetScore(idx, 'team1', s.team1 + 1)}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Team 2 row */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 flex-1 leading-snug">
                {team2Name}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-label="Giảm điểm đội 2"
                  onClick={() => updateSetScore(idx, 'team2', s.team2 - 1)}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={s.team2}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value.replace(/\D/g, '') || '0', 10);
                    updateSetScore(idx, 'team2', parsed);
                  }}
                  className="w-14 min-h-[44px] rounded-xl border border-slate-200 bg-white text-center text-xl font-black tabular-nums text-slate-900"
                />
                <button
                  type="button"
                  aria-label="Tăng điểm đội 2"
                  onClick={() => updateSetScore(idx, 'team2', s.team2 + 1)}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 active:bg-slate-100"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Live winner preview */}
      <div className="flex items-center justify-between rounded-xl bg-emerald-50/80 border border-emerald-200 px-3 py-2 text-xs">
        <span className="text-slate-600 font-medium">Đội thắng dự kiến:</span>
        <span className="font-bold text-[#0F3D2E]">
          {winnerPreview ? winnerPreview.name : 'Chưa phân thắng bại'}
        </span>
      </div>

      {/* Mode B: Required reason chips & input for Edit */}
      {isCompletedMode && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700">Lý do sửa điểm (bắt buộc):</p>
          <div className="flex flex-wrap gap-1.5">
            {EDIT_REASON_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setEditReason(chip)}
                className={`min-h-[36px] px-3 rounded-full text-xs font-semibold border transition-colors ${
                  editReason === chip
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={editReason}
            onChange={(e) => setEditReason(e.target.value)}
            placeholder="Hoặc nhập lý do sửa điểm..."
            className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm"
          />
        </div>
      )}

      {errorMsg && (
        <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
          {errorMsg}
        </p>
      )}

      {/* Primary Save / Update Button */}
      <Button
        type="button"
        disabled={saving}
        onClick={() => void handleSaveScore()}
        className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold text-sm"
      >
        {saving && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
        {isCompletedMode ? '✓ Cập nhật tỷ số mới' : '✓ Lưu & Chốt điểm'}
      </Button>

      {/* Mode B: Reset Score to Scheduled */}
      {isCompletedMode && (
        <div className="pt-1">
          {!showResetConfirm ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setShowResetConfirm(true);
                setErrorMsg('');
              }}
              className="w-full min-h-[44px] rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-[#C81E3A] font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa điểm & Đặt lại trận chưa đấu</span>
            </button>
          ) : (
            <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3 space-y-2.5">
              <div className="flex items-start gap-2">
                <RotateCcw className="w-4 h-4 text-[#C81E3A] shrink-0 mt-0.5" />
                <p className="text-xs text-rose-900 leading-relaxed">
                  Trận đấu sẽ trở về trạng thái <strong>Chờ đấu</strong>, toàn bộ điểm bị xóa và
                  BXH sẽ tự động cập nhật lại.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {RESET_REASON_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setResetReason(chip)}
                    className={`min-h-[36px] px-3 rounded-full text-xs font-semibold border transition-colors ${
                      resetReason === chip
                        ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                        : 'bg-white text-rose-800 border-rose-200 hover:bg-rose-100/50'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="Nhập lý do xóa điểm (bắt buộc)..."
                className="w-full min-h-[44px] rounded-xl border border-rose-200 bg-white px-3 text-sm"
              />

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setShowResetConfirm(false)}
                  className="min-h-[44px] rounded-xl text-xs font-semibold bg-white"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleResetScore()}
                  className="min-h-[44px] rounded-xl bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-semibold"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
                  Xác nhận xóa điểm
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible match_score_revisions audit mini-view */}
      {revisions.length > 0 && (
        <div className="border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="w-full min-h-[44px] flex items-center justify-between px-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            <span className="flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-[#0F3D2E]" />
              <span>Đã điều chỉnh {revisions.length} lần — Xem lịch sử</span>
            </span>
            {showHistory ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showHistory && (
            <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto">
              {revisions.map((rev) => (
                <div
                  key={rev.id}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="font-semibold text-slate-700">
                      {formatScoresInline(rev.previous_scores)} → {formatScoresInline(rev.new_scores)}
                    </span>
                    <span className="tabular-nums text-[11px]">
                      {new Date(rev.created_at).toLocaleString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </span>
                  </div>
                  {rev.reason && (
                    <p className="text-slate-600">Lý do: {rev.reason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
