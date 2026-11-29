'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Check, Loader2, ShieldCheck, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

export interface PendingJoinRequestItem {
  membershipId: string;
  clubId: string;
  clubName: string;
  userId: string;
  applicantName: string;
  joinedAt: string;
}

interface ClubActionCenterProps {
  currentUserId: string;
  initialPendingRequests: PendingJoinRequestItem[];
  onToast: (text: string, type?: 'ok' | 'err') => void;
}

export function ClubActionCenter({
  currentUserId,
  initialPendingRequests,
  onToast,
}: ClubActionCenterProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [requests, setRequests] = useState<PendingJoinRequestItem[]>(initialPendingRequests);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setRequests(initialPendingRequests);
  }, [initialPendingRequests]);

  useEffect(() => {
    const channel = supabase
      .channel(`club-action-center-${currentUserId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'club_admin_notifications',
          filter: `recipient_user_id=eq.${currentUserId}`,
        },
        () => {
          router.refresh();
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, currentUserId, router]);

  if (requests.length === 0) {
    return null;
  }

  const handleDecision = async (item: PendingJoinRequestItem, decision: 'approved' | 'rejected') => {
    setBusyId(item.membershipId);
    const { error } = await supabase.rpc('approve_or_reject_club_membership', {
      p_club_id: item.clubId,
      p_target_user_id: item.userId,
      p_decision: decision,
      p_reason: null,
    });

    if (error && error.message.includes('approve_or_reject_club_membership')) {
      // Fallback for environments where migration 029 has not been executed yet
      const fallback = await supabase.rpc('approve_or_reject_member', {
        p_club_id: item.clubId,
        p_user_id: item.userId,
        p_action: decision === 'approved' ? 'approve' : 'reject',
      });
      setBusyId(null);
      if (fallback.error) {
        onToast(`Lỗi xử lý đơn: ${fallback.error.message}`, 'err');
        return;
      }
    } else {
      setBusyId(null);
      if (error) {
        onToast(`Lỗi xử lý đơn: ${error.message}`, 'err');
        return;
      }
    }

    setRequests((prev) => prev.filter((r) => r.membershipId !== item.membershipId));
    onToast(
      decision === 'approved'
        ? `Đã duyệt ${item.applicantName} vào ${item.clubName}.`
        : `Đã từ chối đơn của ${item.applicantName}.`,
    );
    router.refresh();
  };

  return (
    <section className="rounded-2xl border border-[#C9A227]/40 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#92400E]">
            <Bell className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A]">
              Hộp duyệt đơn gia nhập ({requests.length})
            </h2>
            <p className="text-xs text-[#64748B]">
              Thông báo Ban điều hành cần xử lý nhanh
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-[11px] font-bold text-white">
          <ShieldCheck className="h-3.5 w-3.5" />
          Chờ duyệt
        </span>
      </div>

      <div className="space-y-2.5">
        {requests.map((item) => {
          const isBusy = busyId === item.membershipId;
          return (
            <div
              key={item.membershipId}
              className="flex flex-col gap-3 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#0F172A]">{item.applicantName}</p>
                <p className="truncate text-xs text-[#64748B]">
                  Xin gia nhập <span className="font-semibold text-[#0F3D2E]">{item.clubName}</span>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDecision(item, 'approved')}
                  className="min-h-[48px] flex-1 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43] sm:flex-initial"
                >
                  {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}
                  Duyệt
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void handleDecision(item, 'rejected')}
                  className="min-h-[48px] flex-1 rounded-xl border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#C81E3A] hover:border-[#C81E3A]/40 sm:flex-initial"
                >
                  <X className="mr-1 h-4 w-4" />
                  Từ chối
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
