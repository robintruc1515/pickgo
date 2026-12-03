'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Link2, Loader2, Search, Trash2, X } from 'lucide-react';
import { normalizeVietnameseForMatch } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import type { ClaimCandidateRow } from '@/components/live/tournament-player-claim-sheet';

interface ActiveLinkRow {
  id: string;
  roster_id: string | null;
  player_id: string | null;
  player_name: string;
  token: string;
}

interface TournamentPlayerClaimLinksSheetProps {
  open: boolean;
  tournamentId: string;
  tournamentName: string;
  onClose: () => void;
}

export function TournamentPlayerClaimLinksSheet({
  open,
  tournamentId,
  tournamentName,
  onClose,
}: TournamentPlayerClaimLinksSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [candidates, setCandidates] = useState<ClaimCandidateRow[]>([]);
  const [activeLinks, setActiveLinks] = useState<ActiveLinkRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: candData }, { data: linksData }] = await Promise.all([
        supabase.rpc('get_tournament_claim_candidates', { p_tournament_id: tournamentId }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase as any)
          .from('tournament_player_claim_links')
          .select('id, roster_id, player_id, player_name, token')
          .eq('tournament_id', tournamentId)
          .eq('status', 'active'),
      ]);
      if (Array.isArray(candData)) {
        setCandidates((candData as unknown as ClaimCandidateRow[]).filter((c) => !c.is_linked));
      }
      if (Array.isArray(linksData)) {
        setActiveLinks(linksData as ActiveLinkRow[]);
      }
    } finally {
      setLoading(false);
    }
  }, [supabase, tournamentId]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    void loadData();
  }, [open, loadData]);

  const linkByRosterId = useMemo(() => {
    const map = new Map<string, ActiveLinkRow>();
    for (const l of activeLinks) {
      if (l.roster_id) map.set(l.roster_id, l);
    }
    return map;
  }, [activeLinks]);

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

  const handleCopyOrCreateLink = async (row: ClaimCandidateRow, withZaloText: boolean) => {
    if (busyKey) return;
    setBusyKey(row.roster_id);
    setErrorMsg(null);
    try {
      let token = linkByRosterId.get(row.roster_id)?.token;
      if (!token) {
        const { data, error } = await supabase.rpc('create_tournament_player_claim_link', {
          p_tournament_id: tournamentId,
          p_team_id: row.team_id,
          p_roster_id: row.roster_id,
          p_player_id: row.player_id ?? undefined,
        });
        if (error) {
          setErrorMsg(`Lỗi: ${error.message}`);
          return;
        }
        token = (data as unknown as { token?: string })?.token;
        await loadData();
      }
      if (!token) return;
      const url = `${window.location.origin}/claim-player/${token}`;
      const text = withZaloText
        ? `Chào ${row.player_name}, bấm link này để xác nhận tên trong giải "${tournamentName}" & xem lịch thi đấu của bạn: ${url}`
        : url;
      await navigator.clipboard.writeText(text).catch(() => {});
      setCopiedKey(`${row.roster_id}-${withZaloText ? 'zalo' : 'url'}`);
      setTimeout(() => setCopiedKey(null), 2200);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevoke = async (linkId: string) => {
    if (busyKey) return;
    setBusyKey(linkId);
    try {
      await supabase.rpc('revoke_tournament_player_claim_link', { p_link_id: linkId });
      await loadData();
    } finally {
      setBusyKey(null);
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
        aria-label="Link nhận tên riêng cho từng VĐV"
        className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                Gửi link nhận tên cho VĐV
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {candidates.length} VĐV chưa liên kết tài khoản PickGo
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
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên VĐV chưa có tài khoản..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm"
            />
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center text-slate-500 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Đang tải danh sách VĐV...
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              {candidates.length === 0
                ? 'Tất cả VĐV trong giải đã liên kết tài khoản PickGo!'
                : 'Không tìm thấy VĐV phù hợp.'}
            </p>
          ) : (
            <div className="space-y-2">
              {filtered.map((row) => {
                const existingLink = linkByRosterId.get(row.roster_id);
                const isCopiedUrl = copiedKey === `${row.roster_id}-url`;
                const isCopiedZalo = copiedKey === `${row.roster_id}-zalo`;
                return (
                  <div
                    key={row.roster_id}
                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {row.player_name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {row.category_name} • Đội: {row.team_name}
                        </p>
                      </div>
                      {existingLink && (
                        <button
                          type="button"
                          title="Thu hồi link"
                          disabled={busyKey === existingLink.id}
                          onClick={() => void handleRevoke(existingLink.id)}
                          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busyKey === row.roster_id}
                        onClick={() => void handleCopyOrCreateLink(row, false)}
                        className="min-h-[38px] rounded-xl text-xs font-semibold"
                      >
                        {isCopiedUrl ? (
                          <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 mr-1" />
                        )}
                        {isCopiedUrl ? 'Đã chép link' : 'Chép link'}
                      </Button>
                      <Button
                        type="button"
                        disabled={busyKey === row.roster_id}
                        onClick={() => void handleCopyOrCreateLink(row, true)}
                        className="min-h-[38px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold"
                      >
                        {isCopiedZalo ? (
                          <Check className="w-3.5 h-3.5 mr-1" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5 mr-1" />
                        )}
                        {isCopiedZalo ? 'Đã chép Zalo' : 'Gửi qua Zalo'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
