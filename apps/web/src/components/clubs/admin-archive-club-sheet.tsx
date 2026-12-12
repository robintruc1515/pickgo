'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export interface ClubDeleteImpact {
  club_id: string;
  club_name: string;
  club_slug: string;
  created_at: string;
  deleted_at: string | null;
  active_members_count: number;
  tournaments_count: number;
  posts_count: number;
  finance_entries_count: number;
  last_activity_at: string | null;
  is_likely_test_or_abandoned: boolean;
}

export interface ArchiveClubTarget {
  id: string;
  name: string;
  slug?: string;
}

export interface AdminArchiveClubResult {
  ok: boolean;
  club_id: string;
  club_name: string;
  deleted_at: string;
  active_members_count: number;
  tournaments_count: number;
  reason: string;
}

const REASON_CHIPS = ['CLB thử nghiệm', 'Bỏ hoang', 'Trùng tên'] as const;

function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return 'Chưa rõ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa rõ';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export function AdminArchiveClubSheet({
  open,
  club,
  onClose,
  onArchived,
}: {
  open: boolean;
  club: ArchiveClubTarget | null;
  onClose: () => void;
  onArchived: (result: AdminArchiveClubResult) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [impact, setImpact] = useState<ClubDeleteImpact | null>(null);
  const [reason, setReason] = useState<string>('CLB thử nghiệm');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !club) return;
    setImpact(null);
    setInspectError(null);
    setSubmitError(null);
    setReason('CLB thử nghiệm');

    let active = true;
    async function loadImpact() {
      if (!club) return;
      setInspectLoading(true);
      const { data, error } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: { p_club_id: string },
          ) => Promise<{ data: unknown; error: { message: string } | null }>;
        }
      ).rpc('admin_inspect_club_delete_impact', { p_club_id: club.id });

      if (!active) return;
      setInspectLoading(false);
      if (error) {
        setInspectError(error.message);
        return;
      }
      setImpact(data as ClubDeleteImpact);
    }

    void loadImpact();
    return () => {
      active = false;
    };
  }, [open, club, supabase]);

  if (!open || !club) return null;

  const handleConfirmArchive = async () => {
    setSubmitting(true);
    setSubmitError(null);
    const { data, error } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: { p_club_id: string; p_reason: string | null },
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc('admin_archive_club', {
      p_club_id: club.id,
      p_reason: reason.trim() || null,
    });

    setSubmitting(false);
    if (error) {
      setSubmitError(error.message);
      return;
    }
    onArchived(data as AdminArchiveClubResult);
  };

  const hasImportantData =
    impact &&
    (impact.tournaments_count > 0 ||
      impact.finance_entries_count > 0 ||
      impact.active_members_count > 1);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-club-title"
        data-testid="admin-archive-club-sheet"
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-[#FFFBF2] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#C81E3A]">
              Super Admin • Lưu trữ CLB
            </p>
            <h2
              id="archive-club-title"
              className="mt-0.5 truncate text-[17px] font-extrabold text-[#0F172A]"
            >
              {club.name}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng hộp thoại lưu trữ CLB"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {inspectLoading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm font-medium text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#0F3D2E]" />
              <span>Đang kiểm tra dữ liệu liên quan...</span>
            </div>
          ) : inspectError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-[#C81E3A]">
              Không kiểm tra được dữ liệu CLB: {inspectError}
            </div>
          ) : impact ? (
            <>
              {/* 4 Compact Impact Counters */}
              <div className="grid grid-cols-4 gap-2">
                <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-2 py-2.5 text-center">
                  <Users className="mx-auto h-3.5 w-3.5 text-[#0F3D2E]" />
                  <p className="mt-1 text-base font-extrabold text-[#0F172A] tabular-nums">
                    {impact.active_members_count}
                  </p>
                  <p className="text-[10px] font-semibold text-slate-500">Thành viên</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-2 py-2.5 text-center">
                  <Trophy className="mx-auto h-3.5 w-3.5 text-[#C9A227]" />
                  <p className="mt-1 text-base font-extrabold text-[#0F172A] tabular-nums">
                    {impact.tournaments_count}
                  </p>
                  <p className="text-[10px] font-semibold text-slate-500">Giải đấu</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-2 py-2.5 text-center">
                  <FileText className="mx-auto h-3.5 w-3.5 text-slate-600" />
                  <p className="mt-1 text-base font-extrabold text-[#0F172A] tabular-nums">
                    {impact.posts_count}
                  </p>
                  <p className="text-[10px] font-semibold text-slate-500">Bài viết</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-2 py-2.5 text-center">
                  <Wallet className="mx-auto h-3.5 w-3.5 text-emerald-700" />
                  <p className="mt-1 text-base font-extrabold text-[#0F172A] tabular-nums">
                    {impact.finance_entries_count}
                  </p>
                  <p className="text-[10px] font-semibold text-slate-500">Sổ quỹ</p>
                </div>
              </div>

              {/* Last Activity */}
              <div className="flex items-center gap-1.5 text-xs text-slate-600">
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>
                  Hoạt động gần nhất:{' '}
                  <strong className="font-semibold text-slate-800">
                    {formatDateTimeVN(impact.last_activity_at)}
                  </strong>
                </span>
              </div>

              {/* Assessment Banner */}
              {impact.is_likely_test_or_abandoned && (
                <div className="inline-flex w-full items-center gap-2 rounded-xl border border-[#C9A227]/40 bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E]">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#C9A227]" />
                  <span>🧹 CLB thử nghiệm / Ít hoạt động — an toàn để dọn</span>
                </div>
              )}

              {hasImportantData && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C81E3A]" />
                  <span>
                    CLB đang có{' '}
                    <strong>{impact.active_members_count} thành viên</strong> /{' '}
                    <strong>{impact.tournaments_count} giải đấu</strong>
                    {impact.finance_entries_count > 0
                      ? ` / ${impact.finance_entries_count} dòng sổ quỹ`
                      : ''}{' '}
                    — lưu trữ sẽ ẩn CLB khỏi danh sách nhưng giữ nguyên toàn bộ giải đấu và sổ quỹ lịch sử.
                  </span>
                </div>
              )}
            </>
          ) : null}

          {/* Quick Reason Chips + Input */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-700">Lý do lưu trữ</p>
            <div className="flex flex-wrap gap-1.5">
              {REASON_CHIPS.map((chip) => {
                const selected = reason === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setReason(chip)}
                    className={cn(
                      'min-h-[36px] rounded-full border px-3 text-xs font-bold transition-colors',
                      selected
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
                    )}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Nhập lý do ngắn (tùy chọn)..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
            />
          </div>

          {submitError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-[#C81E3A]">
              Lỗi khi lưu trữ CLB: {submitError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-2.5 border-t border-slate-100 bg-white px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={submitting || inspectLoading || Boolean(inspectError)}
            onClick={() => void handleConfirmArchive()}
            data-testid="confirm-archive-club-btn"
            className="inline-flex min-h-[44px] flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-[#C81E3A] px-4 text-sm font-bold text-white hover:bg-[#A61730] disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            <span>{submitting ? 'Đang lưu trữ...' : 'Xóa / Lưu trữ CLB'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
