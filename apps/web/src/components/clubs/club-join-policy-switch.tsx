'use client';

import { useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ClubJoinPolicySwitchProps {
  clubId: string;
  requireApproval: boolean;
  pendingCount: number;
  isOwner: boolean;
  compact?: boolean;
  onUpdated: (nextRequireApproval: boolean, approvedPendingCount: number) => void;
  onError?: (message: string) => void;
}

export function ClubJoinPolicySwitch({
  clubId,
  requireApproval,
  pendingCount,
  isOwner,
  compact = false,
  onUpdated,
  onError,
}: ClubJoinPolicySwitchProps) {
  const supabase = createClient();
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const commitPolicy = async (nextVal: boolean, approvePending: boolean) => {
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('update_club_join_policy', {
        p_club_id: clubId,
        p_require_approval: nextVal,
        p_approve_existing_pending: approvePending,
      });

      if (error) {
        const msg = error.message.includes('FORBIDDEN_OWNER_ONLY')
          ? 'Chỉ Chủ CLB mới được thay đổi chế độ phê duyệt.'
          : `Không thể cập nhật chế độ: ${error.message}`;
        onError?.(msg);
        return;
      }

      const res = data as {
        require_member_approval?: boolean;
        approved_pending_count?: number;
      } | null;
      const finalVal =
        typeof res?.require_member_approval === 'boolean'
          ? res.require_member_approval
          : nextVal;
      const approvedCount = Number(res?.approved_pending_count ?? 0);

      setConfirmOpen(false);
      onUpdated(finalVal, approvedCount);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = () => {
    if (!isOwner || saving) return;
    const nextVal = !requireApproval;
    if (!nextVal && pendingCount > 0) {
      setConfirmOpen(true);
      return;
    }
    void commitPolicy(nextVal, false);
  };

  return (
    <>
      <div
        className={cn(
          'border border-slate-200/80 bg-white',
          compact ? 'rounded-xl p-3 text-left' : 'rounded-2xl p-4 shadow-xs',
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-[#0F172A]">
                Phê duyệt thành viên mới
              </span>
              {!isOwner && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  <Lock className="h-3 w-3" />
                  Chỉ Chủ CLB mới được thay đổi
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              {requireApproval
                ? '🔒 Cần duyệt: Người mới nộp đơn hoặc vào qua link sẽ chờ Ban điều hành xác nhận.'
                : '🟢 Vào tự do: Người mới bấm tham gia hoặc quét mã QR sẽ vào thẳng CLB ngay lập tức.'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={requireApproval}
            aria-label="Phê duyệt thành viên mới"
            disabled={!isOwner || saving}
            onClick={handleToggle}
            className={cn(
              'relative inline-flex h-[28px] min-h-[28px] w-[48px] min-w-[48px] shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F3D2E] focus-visible:ring-offset-2',
              requireApproval ? 'bg-[#0F3D2E]' : 'bg-slate-300',
              (!isOwner || saving) && 'cursor-not-allowed opacity-60',
            )}
          >
            <span
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-sm transition-transform',
                requireApproval ? 'translate-x-5' : 'translate-x-0',
              )}
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F3D2E]" />}
            </span>
          </button>
        </div>
      </div>

      {confirmOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => !saving && setConfirmOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold text-[#0F172A]">
              Đang có {pendingCount} đơn chờ duyệt
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Bạn đang chuyển sang chế độ <strong>Vào tự do</strong>. Bạn có muốn duyệt luôn{' '}
              <strong>{pendingCount}</strong> đơn đang chờ hay chỉ áp dụng cho người mới?
            </p>

            <div className="mt-4 space-y-2">
              <Button
                type="button"
                disabled={saving}
                onClick={() => void commitPolicy(false, true)}
                className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
              >
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Duyệt luôn {pendingCount} đơn đang chờ &amp; Mở tự do
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => void commitPolicy(false, false)}
                className="min-h-[48px] w-full rounded-xl border-[#0F3D2E]/30 text-sm font-semibold text-[#0F3D2E] hover:bg-[#ECFDF5]"
              >
                Chỉ mở tự do cho người mới
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setConfirmOpen(false)}
                className="min-h-[44px] w-full rounded-xl text-sm font-semibold text-slate-600"
              >
                Hủy
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
