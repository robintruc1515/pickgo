'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, Loader2, Search, UserCheck, X } from 'lucide-react';
import { normalizeVietnameseForMatch } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

export interface ClaimCandidateRow {
  roster_id: string;
  player_id: string | null;
  player_name: string;
  team_id: string;
  team_name: string;
  category_id: string;
  category_name: string;
  is_linked: boolean;
  is_mine: boolean;
  my_pending_claim_id: string | null;
  has_other_pending_claim: boolean;
}

interface TournamentPlayerClaimSheetProps {
  open: boolean;
  tournamentId: string;
  tournamentSlug: string;
  currentUserId: string | null;
  onClose: () => void;
  onClaimChanged?: () => void;
}

export function TournamentPlayerClaimSheet({
  open,
  tournamentId,
  tournamentSlug,
  currentUserId,
  onClose,
  onClaimChanged,
}: TournamentPlayerClaimSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [candidates, setCandidates] = useState<ClaimCandidateRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadCandidates = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_tournament_claim_candidates', {
        p_tournament_id: tournamentId,
      });
      if (!error && Array.isArray(data)) {
        setCandidates(data as unknown as ClaimCandidateRow[]);
      }
    } finally {
      setLoading(false);
    }
  }, [supabase, tournamentId]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    void loadCandidates();
  }, [open, loadCandidates]);

  const filtered = useMemo(() => {
    const q = normalizeVietnameseForMatch(search.trim());
    return candidates.filter((c) => {
      if (!q) return true;
      return (
        normalizeVietnameseForMatch(c.player_name).includes(q) ||
        normalizeVietnameseForMatch(c.team_name).includes(q)
      );
    });
  }, [candidates, search]);

  const handleRequestClaim = async (row: ClaimCandidateRow) => {
    if (busyId) return;
    setBusyId(row.roster_id);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('request_tournament_player_claim', {
        p_tournament_id: tournamentId,
        p_team_id: row.team_id,
        p_target_roster_id: row.roster_id,
        p_target_player_id: row.player_id ?? undefined,
      });
      if (error) {
        const m = error.message;
        setFeedback({
          type: 'err',
          text: m.includes('PLAYER_ALREADY_CLAIMED')
            ? 'Tên VĐV này đã được liên kết tài khoản rồi.'
            : m.includes('duplicate key')
              ? 'Bạn đang có yêu cầu chờ duyệt ở nội dung này hoặc tên này đã có người nhận.'
              : `Lỗi: ${m}`,
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Đã gửi yêu cầu xác nhận tên "${row.player_name}". Vui lòng chờ BTC duyệt 1 chạm!`,
      });
      await loadCandidates();
      onClaimChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelClaim = async (claimId: string) => {
    if (busyId) return;
    setBusyId(claimId);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('cancel_tournament_player_claim', {
        p_claim_id: claimId,
      });
      if (error) {
        setFeedback({ type: 'err', text: `Lỗi: ${error.message}` });
        return;
      }
      setFeedback({ type: 'ok', text: 'Đã hủy yêu cầu xác nhận.' });
      await loadCandidates();
      onClaimChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Xác nhận tên VĐV trong giải"
        className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                Xác nhận tên của bạn trong giải
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Mở khóa ⭐ Trận của tôi &amp; lưu kết quả vào hồ sơ
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          {!currentUserId ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center space-y-3">
              <p className="text-xs text-amber-900 font-medium leading-relaxed">
                Bạn cần đăng nhập tài khoản PickGo để xác nhận tên trên danh sách và lưu lịch sử
                thi đấu vào hồ sơ cá nhân.
              </p>
              <Link href={`/login?next=${encodeURIComponent(`/live/${tournamentSlug}`)}`}>
                <Button className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold">
                  Đăng nhập PickGo ngay
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên của bạn hoặc tên cặp..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm"
                />
              </div>

              {feedback && (
                <div
                  className={`rounded-xl px-3 py-2.5 text-xs font-medium border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {loading ? (
                <div className="py-10 flex items-center justify-center text-slate-500 text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang tải danh sách VĐV...
                </div>
              ) : filtered.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Không tìm thấy VĐV phù hợp trong danh sách giải.
                </p>
              ) : (
                <div className="space-y-2">
                  {filtered.map((row) => (
                    <div
                      key={row.roster_id}
                      className="rounded-xl border border-slate-200 bg-white p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {row.player_name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {row.category_name} • Đội: {row.team_name}
                        </p>
                      </div>

                      {row.is_mine ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E] shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Là bạn
                        </span>
                      ) : row.is_linked ? (
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-500 shrink-0">
                          Đã liên kết
                        </span>
                      ) : row.my_pending_claim_id ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busyId === row.my_pending_claim_id}
                          onClick={() => void handleCancelClaim(row.my_pending_claim_id!)}
                          className="min-h-[38px] rounded-xl border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-semibold shrink-0"
                        >
                          <Clock className="w-3.5 h-3.5 mr-1" />
                          Chờ duyệt (Hủy)
                        </Button>
                      ) : row.has_other_pending_claim ? (
                        <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-semibold text-amber-800 shrink-0">
                          Có người chờ duyệt
                        </span>
                      ) : (
                        <Button
                          type="button"
                          disabled={busyId === row.roster_id}
                          onClick={() => void handleRequestClaim(row)}
                          className="min-h-[38px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold shrink-0"
                        >
                          {busyId === row.roster_id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                          )}
                          Đây là tôi
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
