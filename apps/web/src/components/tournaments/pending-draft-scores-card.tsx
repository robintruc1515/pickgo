'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Clock, Loader2, RefreshCw, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface PendingDraftMatchItem {
  id: string;
  category_id: string;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  status: string;
  submitted_by_name?: string | null;
  submitted_by_side?: string | null;
  submitted_at?: string | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
}

interface PendingDraftScoresCardProps {
  tournamentId: string;
  eventId?: string | null;
  draftMatches: PendingDraftMatchItem[];
  teamMap: Map<string, string>;
  categoryMap?: Map<string, string>;
  onReviewed?: () => void;
}

function formatDraftTimeHHmm(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDraftScoresText(
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>,
): string {
  if (!scores || scores.length === 0) return 'Chưa có tỷ số';
  const sorted = [...scores].sort((a, b) => a.game_number - b.game_number);
  if (sorted.length === 1) {
    return `${sorted[0]!.team1_score} – ${sorted[0]!.team2_score}`;
  }
  return sorted.map((s) => `${s.team1_score}–${s.team2_score}`).join(', ');
}

function mapDraftErrorVi(rawMsg: string): { text: string; isTimeout: boolean } {
  const lower = rawMsg.toLowerCase();
  if (lower.includes('statement timeout') || lower.includes('canceling statement') || lower.includes('timeout')) {
    return {
      text: 'Danh sách đang tải chậm, vui lòng thử lại hoặc lọc theo từng vòng.',
      isTimeout: true,
    };
  }
  return {
    text: rawMsg,
    isTimeout: false,
  };
}

export function PendingDraftScoresCard({
  tournamentId,
  eventId = null,
  draftMatches,
  teamMap,
  categoryMap,
  onReviewed,
}: PendingDraftScoresCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [selectedRound, setSelectedRound] = useState<'all' | number>('all');
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);
  const [rejectingMatchId, setRejectingMatchId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [lastRetryAction, setLastRetryAction] = useState<(() => Promise<void>) | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    canRetry?: boolean;
  } | null>(null);

  const roundOptions = useMemo(
    () => Array.from(new Set(draftMatches.map((m) => m.round))).sort((a, b) => a - b),
    [draftMatches],
  );

  const effectiveRound =
    selectedRound !== 'all' && roundOptions.includes(selectedRound) ? selectedRound : 'all';

  const visibleDraftMatches = useMemo(
    () =>
      effectiveRound === 'all'
        ? draftMatches
        : draftMatches.filter((m) => m.round === effectiveRound),
    [draftMatches, effectiveRound],
  );

  if (draftMatches.length === 0) {
    return null;
  }

  const handleBatchApprove = async () => {
    if (batchBusy) return;
    setBatchBusy(true);
    setFeedback(null);
    setLastRetryAction(null);
    try {
      const { data, error } = await supabase.rpc('batch_approve_submitted_matches', {
        p_tournament_id: tournamentId,
        p_event_id: eventId ?? null,
      });
      if (error) throw new Error(error.message);

      const res = data as {
        approved_count?: number;
        skipped_match_ids?: string[];
      } | null;

      const approvedCount = res?.approved_count ?? 0;
      const skippedCount = res?.skipped_match_ids?.length ?? 0;
      setConfirmBatch(false);
      setFeedback({
        type: 'ok',
        text:
          skippedCount > 0
            ? `Đã duyệt ${approvedCount} trận nháp (${skippedCount} trận thiếu dữ liệu bị bỏ qua).`
            : `Đã duyệt tất cả ${approvedCount} trận nháp và cập nhật Bảng xếp hạng!`,
      });
      onReviewed?.();
      router.refresh();
    } catch (err) {
      const mapped = mapDraftErrorVi(
        err instanceof Error ? err.message : 'Không thể duyệt hàng loạt điểm nháp.',
      );
      setLastRetryAction(() => () => handleBatchApprove());
      setFeedback({
        type: 'err',
        text: mapped.text,
        canRetry: true,
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const handleSingleReview = async (
    matchId: string,
    decision: 'confirm' | 'reject',
    reasonText?: string,
  ) => {
    if (busyMatchId) return;
    setBusyMatchId(matchId);
    setFeedback(null);
    setLastRetryAction(null);
    try {
      const { error } = await supabase.rpc('review_player_draft_score', {
        p_match_id: matchId,
        p_decision: decision,
        p_rejection_reason:
          decision === 'reject'
            ? reasonText?.trim() || 'BTC yêu cầu VĐV kiểm tra & nhập lại tỷ số'
            : null,
      });
      if (error) throw new Error(error.message);

      if (decision === 'reject') {
        setRejectingMatchId(null);
        setRejectReason('');
      }
      setFeedback({
        type: 'ok',
        text:
          decision === 'confirm'
            ? 'Đã duyệt tỷ số trận đấu & cập nhật Bảng xếp hạng!'
            : 'Đã báo sai và trả trận đấu về cho VĐV nhập lại.',
      });
      onReviewed?.();
      router.refresh();
    } catch (err) {
      const mapped = mapDraftErrorVi(
        err instanceof Error ? err.message : 'Không thể xử lý điểm nháp.',
      );
      setLastRetryAction(() => () => handleSingleReview(matchId, decision, reasonText));
      setFeedback({
        type: 'err',
        text: mapped.text,
        canRetry: true,
      });
    } finally {
      setBusyMatchId(null);
    }
  };

  return (
    <section
      data-testid="pending-draft-scores-card"
      className="rounded-2xl bg-amber-50 border border-amber-300 p-3.5 shadow-2xs space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-1 text-xs font-extrabold text-amber-900">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums">Chờ duyệt nháp ({draftMatches.length} trận)</span>
        </div>

        {!confirmBatch ? (
          <Button
            type="button"
            disabled={batchBusy || Boolean(busyMatchId)}
            onClick={() => {
              setConfirmBatch(true);
              setFeedback(null);
            }}
            data-testid="batch-approve-drafts-trigger"
            className="min-h-[36px] h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold rounded-xl px-3"
          >
            <Check className="w-3.5 h-3.5 mr-1" />
            Duyệt tất cả
          </Button>
        ) : (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              disabled={batchBusy}
              onClick={() => void handleBatchApprove()}
              data-testid="batch-approve-drafts-confirm"
              className="min-h-[36px] h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-bold rounded-xl px-3"
            >
              {batchBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
              ) : (
                <Check className="w-3.5 h-3.5 mr-1" />
              )}
              Xác nhận ({draftMatches.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={batchBusy}
              onClick={() => setConfirmBatch(false)}
              className="min-h-[36px] h-9 rounded-xl text-[12px] px-2.5 bg-white"
            >
              Hủy
            </Button>
          </div>
        )}
      </div>

      <p className="text-[11px] text-amber-900/90 leading-relaxed">
        Tỷ số VĐV tự gửi ở trạng thái nháp <strong>chưa cộng vào BXH &amp; PickGo Rank</strong> cho
        đến khi BTC bấm duyệt.
      </p>

      {roundOptions.length >= 2 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedRound('all')}
            className={cn(
              'min-h-[32px] px-2.5 rounded-full text-[11px] font-bold border whitespace-nowrap shrink-0 transition',
              effectiveRound === 'all'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/60',
            )}
          >
            Tất cả ({draftMatches.length})
          </button>
          {roundOptions.map((rnd) => {
            const countInRound = draftMatches.filter((m) => m.round === rnd).length;
            const active = effectiveRound === rnd;
            return (
              <button
                key={rnd}
                type="button"
                onClick={() => setSelectedRound(rnd)}
                className={cn(
                  'min-h-[32px] px-2.5 rounded-full text-[11px] font-bold border whitespace-nowrap shrink-0 transition tabular-nums',
                  active
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100/60',
                )}
              >
                Vòng {rnd} ({countInRound})
              </button>
            );
          })}
        </div>
      )}

      {feedback && (
        <div
          className={cn(
            'rounded-xl px-3 py-2 text-xs font-medium border flex flex-wrap items-center justify-between gap-2',
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
              : 'bg-rose-50 border-rose-200 text-rose-700',
          )}
        >
          <span>{feedback.text}</span>
          {feedback.type === 'err' && feedback.canRetry && lastRetryAction && (
            <button
              type="button"
              disabled={batchBusy || Boolean(busyMatchId)}
              onClick={() => {
                void lastRetryAction();
              }}
              className="min-h-[32px] px-2.5 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold text-[11px] inline-flex items-center gap-1 hover:bg-rose-100 shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Thử lại
            </button>
          )}
        </div>
      )}

      {/* Draft Match Items */}
      <div className="space-y-2">
        {visibleDraftMatches.map((m) => {
          const team1Name = m.team1_id ? (teamMap.get(m.team1_id) ?? 'Đội 1') : 'Đội 1';
          const team2Name = m.team2_id ? (teamMap.get(m.team2_id) ?? 'Đội 2') : 'Đội 2';
          const catName = categoryMap?.get(m.category_id);
          const submitterFallback =
            m.submitted_by_side === 'a'
              ? team1Name
              : m.submitted_by_side === 'b'
                ? team2Name
                : 'VĐV';
          const submitterLabel = m.submitted_by_name?.trim() || submitterFallback;
          const timeLabel = formatDraftTimeHHmm(m.submitted_at);
          const scoreText = formatDraftScoresText(m.scores);
          const isMatchBusy = busyMatchId === m.id || batchBusy;
          const isRejecting = rejectingMatchId === m.id;

          return (
            <div
              key={m.id}
              data-testid={`pending-draft-row-${m.id}`}
              className="rounded-xl border border-amber-200 bg-white p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
                <span className="font-bold text-slate-700">
                  V{m.round} • Trận #{m.match_index + 1}
                  {catName ? ` • ${catName}` : ''}
                </span>
                <span>
                  Do <strong className="text-slate-700">{submitterLabel}</strong> gửi
                  {timeLabel ? ` lúc ${timeLabel}` : ''}
                </span>
              </div>

              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs">
                <span
                  className={cn(
                    'text-right leading-snug break-words',
                    m.winner_id && m.winner_id === m.team1_id
                      ? 'font-extrabold text-[#0F3D2E]'
                      : 'font-semibold text-slate-700',
                  )}
                >
                  {team1Name}
                </span>

                <span className="px-2.5 py-1 rounded-lg bg-amber-100/80 border border-amber-200 text-amber-950 font-extrabold text-xs tabular-nums whitespace-nowrap">
                  {scoreText}
                </span>

                <span
                  className={cn(
                    'text-left leading-snug break-words',
                    m.winner_id && m.winner_id === m.team2_id
                      ? 'font-extrabold text-[#0F3D2E]'
                      : 'font-semibold text-slate-700',
                  )}
                >
                  {team2Name}
                </span>
              </div>

              {!isRejecting ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    disabled={isMatchBusy}
                    onClick={() => void handleSingleReview(m.id, 'confirm')}
                    data-testid={`approve-draft-btn-${m.id}`}
                    className="min-h-[38px] h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    {busyMatchId === m.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                    ) : (
                      <Check className="w-3.5 h-3.5 mr-1" />
                    )}
                    Duyệt
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isMatchBusy}
                    onClick={() => {
                      setRejectingMatchId(m.id);
                      setRejectReason('');
                    }}
                    data-testid={`reject-draft-btn-${m.id}`}
                    className="min-h-[38px] h-9 rounded-xl border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold"
                  >
                    <X className="w-3.5 h-3.5 mr-1" />
                    Báo sai
                  </Button>
                </div>
              ) : (
                <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/50 p-2.5">
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Nhập lý do báo sai (VD: Sai tỷ số ván 1)..."
                    className="w-full min-h-[38px] rounded-lg border border-rose-200 bg-white px-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-300"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      disabled={isMatchBusy}
                      onClick={() => void handleSingleReview(m.id, 'reject', rejectReason)}
                      className="flex-1 min-h-[38px] h-9 rounded-lg bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-bold"
                    >
                      {busyMatchId === m.id && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                      Gửi báo sai
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isMatchBusy}
                      onClick={() => {
                        setRejectingMatchId(null);
                        setRejectReason('');
                      }}
                      className="min-h-[38px] h-9 rounded-lg bg-white text-xs"
                    >
                      Hủy
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
