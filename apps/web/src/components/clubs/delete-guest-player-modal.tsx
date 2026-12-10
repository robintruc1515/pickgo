'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  GitMerge,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  buildGuestDeleteImpactLines,
  type GuestPlayerDeleteImpact,
} from '@/lib/clubs/guest-player-deletion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface DeleteGuestTarget {
  id: string;
  name: string;
  clubId: string | null;
}

interface DeleteGuestPlayerModalProps {
  open: boolean;
  player: DeleteGuestTarget | null;
  onClose: () => void;
  onCompleted: (result: {
    playerId: string;
    playerName: string;
    mode: 'hard_delete' | 'archive_from_club';
  }) => void;
  onOpenMerge?: () => void;
}

export function DeleteGuestPlayerModal({
  open,
  player,
  onClose,
  onCompleted,
  onOpenMerge,
}: DeleteGuestPlayerModalProps) {
  const supabase = createClient();
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [impact, setImpact] = useState<GuestPlayerDeleteImpact | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !player?.id) return;
    let active = true;
    setLoadingImpact(true);
    setImpact(null);
    setReason('');
    setErrorMsg(null);

    const loadImpact = async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc(
          'inspect_guest_player_delete_impact',
          {
            p_player_id: player.id,
            p_club_id: player.clubId ?? null,
          },
        );
        if (!active) return;
        if (error) {
          setErrorMsg(error.message || 'Không thể kiểm tra lịch sử của hồ sơ khách này.');
          return;
        }
        setImpact((data ?? null) as GuestPlayerDeleteImpact | null);
      } catch (err) {
        if (active) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Lỗi mạng khi kiểm tra lịch sử hồ sơ khách.',
          );
        }
      } finally {
        if (active) setLoadingImpact(false);
      }
    };

    void loadImpact();
    return () => {
      active = false;
    };
  }, [open, player?.id, player?.clubId, supabase]);

  if (!open || !player) return null;

  const impactLines = buildGuestDeleteImpactLines(impact);
  const canHardDelete = Boolean(impact?.is_ghost && impact?.can_hard_delete);

  const handleConfirm = async (mode: 'hard_delete' | 'archive_from_club') => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'admin_delete_guest_player',
        {
          p_player_id: player.id,
          p_club_id: player.clubId ?? null,
          p_mode: mode,
          p_reason: reason.trim() || null,
        },
      );
      if (error) {
        setErrorMsg(error.message || 'Không thể thực hiện thao tác xóa hồ sơ khách.');
        return;
      }
      const res = (data ?? {}) as { mode?: 'hard_delete' | 'archive_from_club' };
      onCompleted({
        playerId: player.id,
        playerName: player.name,
        mode: res.mode ?? mode,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Có lỗi xảy ra khi xóa hồ sơ khách.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[1px] p-0 sm:p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        role="dialog"
        aria-label="Xóa hồ sơ khách"
        data-testid="delete-guest-player-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#C9A227]/30 overflow-hidden"
      >
        {/* Nordic Sporty Header */}
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 className="h-5 w-5 text-[#FDE047] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-tight truncate">
                Xóa hồ sơ khách (Ghost)
              </h3>
              <p className="text-[11px] text-emerald-100/90 truncate">{player.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-4 space-y-4">
          {loadingImpact ? (
            <div className="py-8 text-center space-y-2 text-xs font-medium text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#0F3D2E] mx-auto" />
              <p>Đang kiểm tra lịch sử trận đấu, giải đấu &amp; sổ quỹ...</p>
            </div>
          ) : errorMsg && !impact ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs font-semibold text-red-700 space-y-2">
              <p>{errorMsg}</p>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="w-full min-h-[44px] rounded-xl"
              >
                Đóng
              </Button>
            </div>
          ) : impact && !impact.is_ghost ? (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
              <p className="font-extrabold flex items-center gap-1.5 text-[#92400E]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                Tài khoản đã liên kết PickGo
              </p>
              <p>
                Hồ sơ này thuộc thành viên thật đã có tài khoản, không thể xóa bằng chức năng xóa Ghost. Hãy dùng thao tác mời khỏi CLB nếu cần.
              </p>
            </div>
          ) : canHardDelete ? (
            <div className="space-y-3">
              <div
                data-testid="guest-hard-delete-warning"
                className="rounded-2xl border border-red-200 bg-red-50/90 p-3.5 text-xs sm:text-sm text-red-900 space-y-1.5"
              >
                <p className="font-extrabold text-[#C81E3A] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Chưa có dữ liệu lịch sử — Có thể xóa vĩnh viễn
                </p>
                <p className="leading-relaxed">
                  Hồ sơ khách <strong>{player.name}</strong> chưa có trận đấu hay giải đấu nào. Xóa vĩnh viễn sẽ không thể hoàn tác.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="delete-guest-reason"
                  className="text-xs font-bold text-slate-700"
                >
                  Lý do xóa (tùy chọn, lưu vào Nhật ký kiểm toán)
                </label>
                <Input
                  id="delete-guest-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="VD: Nhập nhầm tên hoặc hồ sơ tạo trùng"
                  className="h-11 text-base rounded-xl"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={submitting}
                  className="min-h-[48px] px-4 rounded-xl font-semibold"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleConfirm('hard_delete')}
                  disabled={submitting}
                  data-testid="confirm-hard-delete-guest-btn"
                  className="flex-1 min-h-[48px] rounded-xl bg-[#C81E3A] hover:bg-[#a91830] text-white font-bold"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <Trash2 className="w-4 h-4 mr-1.5" />
                  )}
                  Xóa vĩnh viễn
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div
                data-testid="guest-archive-protection-box"
                className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs sm:text-sm text-amber-950 space-y-2"
              >
                <p className="font-extrabold text-[#92400E] flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  Đã khóa nút Xóa vĩnh viễn để bảo vệ BXH &amp; Kỷ niệm
                </p>
                <p className="leading-relaxed">
                  Hồ sơ <strong>{player.name}</strong> đang gắn với:{' '}
                  <strong>{impactLines.join(', ') || 'dữ liệu lịch sử CLB'}</strong> — không thể xóa cứng để bảo vệ lịch sử trận đấu &amp; BXH.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="archive-guest-reason"
                  className="text-xs font-bold text-slate-700"
                >
                  Ghi chú lý do gỡ khỏi danh bạ (tùy chọn)
                </label>
                <Input
                  id="archive-guest-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="VD: Khách không còn sinh hoạt tại CLB"
                  className="h-11 text-base rounded-xl"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </p>
              )}

              <div className="space-y-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <Button
                  type="button"
                  onClick={() => void handleConfirm('archive_from_club')}
                  disabled={submitting}
                  data-testid="confirm-archive-guest-btn"
                  className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <Archive className="w-4 h-4 mr-1.5 text-[#FDE047]" />
                  )}
                  Gỡ khỏi danh bạ CLB (Giữ lịch sử)
                </Button>

                {onOpenMerge && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      onClose();
                      onOpenMerge();
                    }}
                    disabled={submitting}
                    className="w-full min-h-[44px] rounded-xl border-[#C9A227]/60 bg-amber-50/70 text-[#0F3D2E] hover:bg-amber-100 font-bold text-xs"
                  >
                    <GitMerge className="w-4 h-4 mr-1.5 text-[#C9A227]" />
                    Gộp hồ sơ vào tài khoản thật
                  </Button>
                )}

                <Button
                  type="button"
                  variant="ghost"
                  onClick={onClose}
                  disabled={submitting}
                  className="w-full min-h-[44px] rounded-xl text-slate-600 font-semibold"
                >
                  Đóng
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
