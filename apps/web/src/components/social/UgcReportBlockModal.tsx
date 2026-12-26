'use client';

import { useState } from 'react';
import { Ban, CheckCircle2, Flag, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export type UgcTargetType =
  | 'club_post'
  | 'club_chat_message'
  | 'club_story'
  | 'court_sos_request'
  | 'user';

const REASON_OPTIONS = [
  { key: 'spam', label: 'Tin rác / Quảng cáo' },
  { key: 'harassment', label: 'Quấy rối / Xúc phạm' },
  { key: 'gambling_scam', label: 'Cá cược / Lừa đảo' },
  { key: 'inappropriate', label: 'Nội dung không phù hợp' },
] as const;

export function UgcReportBlockModal({
  open,
  onClose,
  targetType,
  targetId,
  reportedUserId,
  reportedUserName,
}: {
  open: boolean;
  onClose: () => void;
  targetType: UgcTargetType;
  targetId: string;
  reportedUserId?: string | null;
  reportedUserName?: string | null;
}) {
  const supabase = createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [reason, setReason] = useState<string>('inappropriate');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const { error } = await db.rpc('submit_ugc_report', {
        p_target_type: targetType,
        p_target_id: targetId,
        p_reported_user_id: reportedUserId || null,
        p_reason: reason,
        p_details: details.trim() || null,
      });
      if (error) {
        setErrorMsg(
          String(error.message ?? '').includes('AUTH_REQUIRED')
            ? 'Vui lòng đăng nhập để gửi báo cáo vi phạm.'
            : error.message || 'Không gửi được báo cáo lúc này.',
        );
        return;
      }

      if (alsoBlock && reportedUserId) {
        await db.rpc('block_or_unblock_user', {
          p_target_user_id: reportedUserId,
          p_block: true,
        });
      }

      setDone(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
          <div className="flex items-center gap-2 text-[#9F1239]">
            <Flag className="h-4 w-4 shrink-0" />
            <h2 className="text-sm font-extrabold">Báo cáo nội dung vi phạm</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          className="p-4"
          style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
        >
          {done ? (
            <div className="space-y-3 py-3 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#0F3D2E]" />
              <p className="text-sm font-extrabold text-[#0F3D2E]">
                Đã tiếp nhận báo cáo của bạn
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Đội ngũ quản trị PickGo sẽ kiểm tra và xử lý trong vòng 24 giờ theo Quy tắc Cộng đồng.
                {alsoBlock && reportedUserId ? ' Đã chặn người dùng này.' : ''}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
              >
                Đóng
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <p className="text-xs text-slate-600">
                Chọn lý do báo cáo{reportedUserName ? ` đối với nội dung của ${reportedUserName}` : ''}:
              </p>

              <div className="grid grid-cols-1 gap-1.5">
                {REASON_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setReason(opt.key)}
                    className={cn(
                      'min-h-[44px] rounded-xl border px-3 text-left text-xs font-bold transition',
                      reason === opt.key
                        ? 'border-[#C81E3A] bg-rose-50 text-[#9F1239]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Mô tả thêm (tùy chọn)..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900"
              />

              {reportedUserId && (
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={alsoBlock}
                    onChange={(e) => setAlsoBlock(e.target.checked)}
                    className="h-4 w-4 accent-[#C81E3A]"
                  />
                  <Ban className="h-3.5 w-3.5 text-[#C81E3A] shrink-0" />
                  <span>Đồng thời chặn người dùng này</span>
                </label>
              )}

              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#C81E3A] text-sm font-extrabold text-white hover:bg-[#9F1239] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Gửi báo cáo
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
