'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, LogIn, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function DeleteAccountClient({
  isLoggedIn,
  userEmail,
}: {
  isLoggedIn: boolean;
  userEmail: string | null;
}) {
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deletedDone, setDeletedDone] = useState(false);

  const canSubmit = confirmation.trim().toUpperCase() === 'XOA' && !submitting;

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation: confirmation.trim(),
          reason: reason.trim() || undefined,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !payload.ok) {
        setErrorMsg(
          payload.message || 'Không thể xóa tài khoản lúc này. Vui lòng thử lại hoặc liên hệ hỗ trợ.',
        );
        return;
      }

      setDeletedDone(true);
      window.setTimeout(() => {
        window.location.assign('/?deleted=1');
      }, 1400);
    } catch {
      setErrorMsg('Lỗi kết nối mạng. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  if (deletedDone) {
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center space-y-3">
        <CheckCircle2 className="mx-auto h-10 w-10 text-[#0F3D2E]" />
        <h2 className="text-lg font-extrabold text-[#0F3D2E]">
          Đã xóa tài khoản &amp; ẩn danh hóa dữ liệu
        </h2>
        <p className="text-sm text-slate-700">
          Tài khoản và thông tin cá nhân của bạn đã được xóa sạch. Đang chuyển về trang chủ...
        </p>
      </section>
    );
  }

  if (!isLoggedIn) {
    return (
      <section className="rounded-2xl border border-[#C9A227]/40 bg-white p-5 shadow-xs space-y-3 text-center">
        <p className="text-sm font-bold text-[#0F172A]">
          Đăng nhập vào tài khoản cần xóa để thực hiện xóa trực tiếp ngay lập tức.
        </p>
        <p className="text-xs text-slate-600 leading-relaxed">
          Nếu bạn không thể đăng nhập, hãy gửi email yêu cầu từ đúng địa chỉ đăng ký tới{' '}
          <a href="mailto:support@pickgo.live" className="font-bold text-[#0F3D2E] underline">
            support@pickgo.live
          </a>{' '}
          để được hỗ trợ xử lý trong vòng 24–48 giờ.
        </p>
        <Link
          href="/login?next=%2Fdelete-account"
          className="inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-6 text-sm font-bold text-white hover:bg-[#165B43]"
        >
          <LogIn className="h-4 w-4 text-[#C9A227]" />
          Đăng nhập để xóa tài khoản
        </Link>
      </section>
    );
  }

  return (
    <form
      onSubmit={handleDelete}
      className="rounded-2xl border border-rose-200 bg-white p-5 shadow-xs space-y-4"
    >
      <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-[#9F1239]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1">
          <p className="font-extrabold">Hành động không thể hoàn tác</p>
          <p>
            Đang đăng nhập: <strong>{userEmail || 'Tài khoản PickGo'}</strong>. Nếu bạn đang là Chủ CLB duy nhất của một CLB đang hoạt động, hãy chuyển quyền Chủ CLB trước khi xóa.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-[#C81E3A]"
        >
          {errorMsg}
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="delete-reason" className="block text-xs font-bold text-slate-700">
          Lý do xóa (tùy chọn)
        </label>
        <textarea
          id="delete-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Chia sẻ ngắn gọn để PickGo cải thiện tốt hơn..."
          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="delete-confirm" className="block text-xs font-bold text-[#9F1239]">
          Nhập chính xác chữ <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono">XOA</span> để xác nhận *
        </label>
        <input
          id="delete-confirm"
          type="text"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          placeholder="XOA"
          autoComplete="off"
          className="min-h-[46px] w-full rounded-xl border border-rose-300 px-3.5 text-base font-bold uppercase tracking-wider text-slate-900 focus:border-[#C81E3A] focus:outline-none"
        />
      </div>

      <button
        type="submit"
        disabled={!canSubmit}
        className={cn(
          'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-extrabold text-white transition',
          canSubmit
            ? 'bg-[#C81E3A] hover:bg-[#9F1239]'
            : 'bg-slate-300 text-slate-500 cursor-not-allowed',
        )}
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Đang xóa tài khoản...
          </>
        ) : (
          <>
            <Trash2 className="h-4 w-4" />
            Xác nhận xóa vĩnh viễn tài khoản
          </>
        )}
      </button>
    </form>
  );
}
