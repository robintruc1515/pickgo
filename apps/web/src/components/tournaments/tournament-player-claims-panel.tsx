'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, UserCheck, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface PendingClaimRow {
  id: string;
  team_id: string;
  target_player_name: string;
  claimant_user_id: string;
  created_at: string;
  profiles?: {
    display_name?: string | null;
    full_name?: string | null;
    name?: string | null;
  } | null;
  teams?: {
    name?: string | null;
  } | null;
}

export function TournamentPlayerClaimsPanel({
  tournamentId,
}: {
  tournamentId: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [claims, setClaims] = useState<PendingClaimRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('tournament_player_claims')
      .select(
        'id, team_id, target_player_name, claimant_user_id, created_at, profiles!tournament_player_claims_claimant_user_id_fkey(display_name, full_name, name), teams(name)',
      )
      .eq('tournament_id', tournamentId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (Array.isArray(data)) {
      setClaims(data as PendingClaimRow[]);
    }
  }, [supabase, tournamentId]);

  useEffect(() => {
    void loadClaims();
    const channel = supabase
      .channel(`btc-claims-${tournamentId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'tournament_player_claims',
          filter: `tournament_id=eq.${tournamentId}`,
        },
        () => {
          void loadClaims();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadClaims, supabase, tournamentId]);

  const handleReview = async (claimId: string, decision: 'approved' | 'rejected') => {
    if (busyId) return;
    setBusyId(claimId);
    setMsg(null);
    try {
      const { error } = await supabase.rpc('review_tournament_player_claim', {
        p_claim_id: claimId,
        p_decision: decision,
        p_reject_reason: decision === 'rejected' ? 'Thông tin chưa khớp' : undefined,
      });
      if (error) {
        setMsg(`Lỗi: ${error.message}`);
        return;
      }
      setMsg(
        decision === 'approved'
          ? 'Đã duyệt & liên kết tài khoản VĐV thành công!'
          : 'Đã từ chối yêu cầu xác nhận.',
      );
      await loadClaims();
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  if (claims.length === 0 && !msg) return null;

  return (
    <Card className="border-amber-300 bg-amber-50/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-bold text-amber-950 flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-[#0F3D2E]" />
          <span>Yêu cầu VĐV tự nhận tên ({claims.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {msg && (
          <p className="text-xs font-medium text-[#0F3D2E] bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {msg}
          </p>
        )}
        {claims.map((c) => {
          const claimantName =
            c.profiles?.display_name ||
            c.profiles?.full_name ||
            c.profiles?.name ||
            'Tài khoản PickGo';
          return (
            <div
              key={c.id}
              className="rounded-xl border border-amber-200 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  {claimantName}{' '}
                  <span className="font-normal text-slate-500">nhận tên</span>{' '}
                  <span className="text-[#0F3D2E]">{c.target_player_name}</span>
                </p>
                {c.teams?.name && (
                  <p className="text-xs text-slate-500 truncate">Đội: {c.teams.name}</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busyId === c.id}
                  onClick={() => void handleReview(c.id, 'rejected')}
                  className="min-h-[40px] rounded-xl border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold"
                >
                  <X className="w-3.5 h-3.5 mr-1" />
                  Từ chối
                </Button>
                <Button
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => void handleReview(c.id, 'approved')}
                  className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                >
                  {busyId === c.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                  ) : (
                    <Check className="w-3.5 h-3.5 mr-1" />
                  )}
                  Duyệt 1 chạm
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
