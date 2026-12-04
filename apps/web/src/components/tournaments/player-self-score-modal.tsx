'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Minus, Plus, RotateCcw, Send, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export interface SelfScoreMatchInfo {
  id: string;
  team1Id: string;
  team2Id: string;
  team1Name: string;
  team2Name: string;
  status: string;
  submittedBySide?: 'a' | 'b' | 'staff' | null;
  rejectionReason?: string | null;
  score1?: number;
  score2?: number;
}

export function PlayerSelfScoreModal({
  open,
  onClose,
  match,
  canReviewDraft,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  match: SelfScoreMatchInfo | null;
  canReviewDraft: boolean;
  onSuccess: () => void;
}) {
  const [s1, setS1] = useState<number>(match?.score1 ?? 11);
  const [s2, setS2] = useState<number>(match?.score2 ?? 7);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setS1(match?.score1 ?? 11);
    setS2(match?.score2 ?? 7);
    setRejectReason('');
    setRejectOpen(false);
    setErr(null);
  }, [match?.id, match?.score1, match?.score2]);

  if (!open || !match) return null;

  const isSubmitted = match.status === 'submitted';
  const winnerId = s1 >= s2 ? match.team1Id : match.team2Id;

  async function handleSubmitDraft() {
    if (!match || s1 === s2) {
      setErr('Tỷ số hai đội không được hòa nhau.');
      return;
    }
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.rpc('submit_player_draft_score', {
      p_match_id: match.id,
      p_scores: [{ game_number: 1, team1_score: s1, team2_score: s2 }],
      p_winner_id: winnerId,
    });
    setBusy(false);
    if (error) {
      setErr(error.message);
      return;
    }
    onSuccess();
    onClose();
  }

  async function handleReview(decision: 'confirm' | 'reject') {
    if (!match) return;
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.rpc('review_player_draft_score', {
      p_match_id: match.id,
      p_decision: decision,
      p_rejection_reason: decision === 'reject' ? rejectReason.trim() || null : null,
    });
    setBusy(false);
    if (error) {
      setErr(error.message);
      return;
    }
    onSuccess();
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isSubmitted ? 'Xác nhận tỷ số nháp' : 'VĐV tự nhập điểm nháp'}
            </h3>
            <p className="text-xs text-slate-500">
              {isSubmitted
                ? 'Cần đối thủ hoặc Ban Tổ Chức xác nhận trước khi cập nhật BXH.'
                : 'Gửi tỷ số nháp để đối thủ hoặc BTC xác nhận chính thức.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {match.rejectionReason && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Lý do trả lại trước đó: {match.rejectionReason}
          </div>
        )}

        {err && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {err}
          </div>
        )}

        {/* Touch Stepper Score Inputs (No keyboard required) */}
        <div className="space-y-3">
          {[
            { name: match.team1Name, val: s1, setVal: setS1 },
            { name: match.team2Name, val: s2, setVal: setS2 },
          ].map((side) => (
            <div
              key={side.name}
              className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
            >
              <span className="min-w-0 truncate text-sm font-bold text-slate-900">
                {side.name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy || isSubmitted}
                  onClick={() => side.setVal((v) => Math.max(0, v - 1))}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-800 disabled:opacity-40"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-9 text-center text-xl font-black text-[#0F3D2E] tabular-nums">
                  {side.val}
                </span>
                <button
                  type="button"
                  disabled={busy || isSubmitted}
                  onClick={() => side.setVal((v) => v + 1)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-800 disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {isSubmitted ? (
          canReviewDraft ? (
            <div className="space-y-2.5">
              {rejectOpen && (
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Nhập lý do yêu cầu sửa lại tỷ số..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (!rejectOpen) setRejectOpen(true);
                    else void handleReview('reject');
                  }}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  {rejectOpen ? 'Gửi yêu cầu sửa' : 'Từ chối / Nhập lại'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleReview('confirm')}
                  className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43]"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Xác nhận tỷ số
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-slate-100 px-3 py-3 text-center text-xs font-semibold text-slate-600">
              ⏳ Đang chờ đối thủ hoặc Ban Tổ Chức xác nhận tỷ số này.
            </div>
          )
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmitDraft()}
            className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-4 text-sm font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            Gửi tỷ số nháp chờ xác nhận
          </button>
        )}
      </div>
    </div>
  );
}
