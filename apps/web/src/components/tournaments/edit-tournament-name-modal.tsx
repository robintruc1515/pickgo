'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, Info, Loader2, Pencil, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  TOURNAMENT_NAME_MAX_LENGTH,
  translateRenameTournamentError,
  validateTournamentNameInput,
} from '@/lib/tournaments/rename-tournament';

interface EditTournamentNameModalProps {
  open: boolean;
  tournamentId: string;
  currentName: string;
  tournamentSlug: string;
  tournamentStatus: string;
  onClose: () => void;
  onRenamed: (nextName: string) => void;
}

export function EditTournamentNameModal({
  open,
  tournamentId,
  currentName,
  tournamentSlug,
  tournamentStatus,
  onClose,
  onRenamed,
}: EditTournamentNameModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [newName, setNewName] = useState(currentName);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNewName(currentName);
    setReason('');
    setErrorMsg(null);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, currentName]);

  if (!open) return null;

  const validation = validateTournamentNameInput(newName, currentName);
  const canSubmit = validation.valid && !validation.unchanged && !saving;
  const isLiveOrDone = tournamentStatus === 'in_progress' || tournamentStatus === 'completed';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) {
      setErrorMsg(validation.error);
      return;
    }
    if (validation.unchanged) return;

    setSaving(true);
    setErrorMsg(null);

    try {
      const { data, error } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{
            data: { new_name?: string } | null;
            error: { message: string } | null;
          }>;
        }
      ).rpc('update_tournament_name', {
        p_tournament_id: tournamentId,
        p_new_name: validation.cleaned,
        p_reason: reason.trim() || null,
      });

      if (error) {
        setErrorMsg(translateRenameTournamentError(error.message));
        return;
      }

      const resolvedName = data?.new_name || validation.cleaned;
      onRenamed(resolvedName);
      router.refresh();
      onClose();
    } catch (err) {
      setErrorMsg(
        translateRenameTournamentError(
          err instanceof Error ? err.message : 'Lỗi không xác định',
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sửa tên giải đấu"
        data-testid="edit-tournament-name-modal"
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
              <Pencil className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[#0F172A]">Sửa tên giải đấu</h3>
              <p className="text-xs text-slate-500 truncate">Giữ nguyên link &amp; mã QR đã chia sẻ</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Tên hiện tại
            </p>
            <p className="mt-0.5 text-sm font-bold text-[#0F172A] break-words">{currentName}</p>
          </div>

          {isLiveOrDone && (
            <div className="flex items-start gap-2 rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] px-3 py-2.5 text-xs font-medium leading-relaxed text-[#78350F]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A227]" />
              <span>
                Giải đang {tournamentStatus === 'in_progress' ? 'đang đấu' : 'đã kết thúc'} — tên mới sẽ cập nhật trên bảng điểm, sơ đồ và link chia sẻ; đường dẫn gốc vẫn giữ nguyên.
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="edit-tournament-name-input"
                className="text-xs font-bold text-slate-700"
              >
                Tên giải mới <span className="text-[#C81E3A]">*</span>
              </label>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                {validation.cleaned.length}/{TOURNAMENT_NAME_MAX_LENGTH}
              </span>
            </div>
            <input
              ref={inputRef}
              id="edit-tournament-name-input"
              data-testid="edit-tournament-name-input"
              type="text"
              maxLength={TOURNAMENT_NAME_MAX_LENGTH}
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Nhập tên giải đấu mới..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
            <p className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>
                Đường dẫn chia sẻ (<code className="font-semibold text-slate-700">/live/{tournamentSlug}</code>) và mã QR giữ nguyên khi đổi tên giải.
              </span>
            </p>
            {!validation.valid && newName.trim().length > 0 && (
              <p className="text-xs font-medium text-[#C81E3A]">{validation.error}</p>
            )}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="edit-tournament-name-reason"
              className="block text-xs font-semibold text-slate-600"
            >
              Lý do thay đổi (tùy chọn)
            </label>
            <input
              id="edit-tournament-name-reason"
              type="text"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="VD: Sửa chính tả, đổi tên theo mùa Tết, thêm nhà tài trợ..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#C81E3A]">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border-slate-200 text-sm font-semibold text-slate-700"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              data-testid="edit-tournament-name-submit"
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Check className="mr-1.5 h-4 w-4" />
              )}
              {saving ? 'Đang lưu...' : '✓ Lưu tên mới'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
