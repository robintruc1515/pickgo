'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, Shield, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';

export type ClubRoleKey =
  | 'owner'
  | 'admin'
  | 'treasurer'
  | 'activity_organizer'
  | 'tournament_operator'
  | 'member'
  | 'viewer_auditor';

const ROLE_OPTIONS: Array<{
  key: ClubRoleKey;
  label: string;
  description: string;
  ownerOnly?: boolean;
}> = [
  {
    key: 'owner',
    label: 'Chủ CLB (Owner)',
    description: 'Toàn quyền điều hành, phân quyền admin & lưu trữ CLB',
    ownerOnly: true,
  },
  {
    key: 'admin',
    label: 'Phó nhóm (Admin)',
    description: 'Quản lý thành viên, duyệt ĐK, cài đặt CLB',
    ownerOnly: true,
  },
  {
    key: 'treasurer',
    label: 'Thủ quỹ (Treasurer)',
    description: 'Thu chi quỹ CLB, xác nhận giao dịch & công nợ',
  },
  {
    key: 'activity_organizer',
    label: 'Phụ trách kèo / lịch sân',
    description: 'Tạo lịch đánh, kèo nước, điểm danh QR',
  },
  {
    key: 'tournament_operator',
    label: 'Điều hành giải (BTC)',
    description: 'Tạo giải đấu, bốc thăm, điều hành lịch & kết quả',
  },
  {
    key: 'member',
    label: 'Thành viên chính thức',
    description: 'Đăng bài, chat, tham gia kèo & giải CLB',
  },
  {
    key: 'viewer_auditor',
    label: 'Kiểm soát / Xem báo cáo',
    description: 'Xem sổ quỹ & nhật ký đối soát minh bạch (chỉ đọc)',
  },
];

export function ClubRolesSheet({
  open,
  onClose,
  clubId,
  targetUserId,
  targetName,
  isOwner,
  onUpdated,
}: {
  open: boolean;
  onClose: () => void;
  clubId: string;
  targetUserId: string;
  targetName: string;
  isOwner: boolean;
  onUpdated?: () => void;
}) {
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [activeRoles, setActiveRoles] = useState<Set<ClubRoleKey>>(new Set());
  const [boardTitle, setBoardTitle] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open || !targetUserId) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError('');
      setNotice('');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;
      const { data: mem, error: memErr } = await db
        .from('club_members')
        .select('id, role, board_title')
        .eq('club_id', clubId)
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (cancelled) return;
      if (memErr || !mem) {
        setError('Không tìm thấy hồ sơ thành viên trong CLB.');
        setLoading(false);
        return;
      }

      setBoardTitle((mem.board_title as string | null) ?? '');
      const { data: roles } = await db
        .from('club_membership_roles')
        .select('role_key')
        .eq('membership_id', mem.id)
        .is('revoked_at', null);

      if (cancelled) return;
      const nextSet = new Set<ClubRoleKey>();
      for (const row of roles ?? []) {
        if (row.role_key) nextSet.add(row.role_key as ClubRoleKey);
      }
      if (nextSet.size === 0 && mem.role) {
        nextSet.add(mem.role as ClubRoleKey);
      }
      setActiveRoles(nextSet);
      setLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, clubId, targetUserId, supabase]);

  if (!open) return null;

  const toggleRole = async (roleKey: ClubRoleKey, ownerOnly?: boolean) => {
    if (ownerOnly && !isOwner) {
      setError('Chỉ Chủ CLB mới có quyền cấp hoặc gỡ vai trò Owner / Admin.');
      return;
    }
    setSavingRole(roleKey);
    setError('');
    setNotice('');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const isCurrentlyAssigned = activeRoles.has(roleKey);

    try {
      if (isCurrentlyAssigned) {
        const { error: rpcErr } = await db.rpc('revoke_club_role', {
          p_club_id: clubId,
          p_target_user_id: targetUserId,
          p_role_key: roleKey,
        });
        if (rpcErr) {
          setError(rpcErr.message);
          return;
        }
        setActiveRoles((prev) => {
          const next = new Set(prev);
          next.delete(roleKey);
          return next;
        });
        setNotice(`Đã gỡ vai trò ${roleKey}.`);
      } else {
        const { error: rpcErr } = await db.rpc('assign_club_role', {
          p_club_id: clubId,
          p_target_user_id: targetUserId,
          p_role_key: roleKey,
          p_board_title: boardTitle.trim() || null,
        });
        if (rpcErr) {
          setError(rpcErr.message);
          return;
        }
        setActiveRoles((prev) => {
          const next = new Set(prev);
          next.add(roleKey);
          return next;
        });
        setNotice(`Đã cấp vai trò ${roleKey}.`);
      }
      onUpdated?.();
    } finally {
      setSavingRole(null);
    }
  };

  const handleSaveBoardTitle = async () => {
    const firstAssigned = Array.from(activeRoles)[0] ?? 'member';
    setSavingRole('board_title');
    setError('');
    setNotice('');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcErr } = await (supabase as any).rpc('assign_club_role', {
      p_club_id: clubId,
      p_target_user_id: targetUserId,
      p_role_key: firstAssigned,
      p_board_title: boardTitle.trim(),
    });
    setSavingRole(null);
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    setNotice('Đã lưu chức danh ban điều hành.');
    onUpdated?.();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#0F172A] truncate">
              <Shield className="h-4 w-4 text-[#0F3D2E] shrink-0" />
              Phân vai trò ban điều hành
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{targetName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <ClubFeatureGate
            clubId={clubId}
            feature="board_tasks_advanced_roles"
            compact
          >
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              {notice}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-600">
              Chức danh hiển thị (tuỳ chọn)
            </label>
            <div className="flex gap-2">
              <Input
                value={boardTitle}
                onChange={(e) => setBoardTitle(e.target.value)}
                placeholder="VD: Trưởng ban chuyên môn"
                className="h-10 rounded-xl text-sm"
              />
              <Button
                type="button"
                variant="outline"
                disabled={savingRole !== null || loading}
                onClick={() => void handleSaveBoardTitle()}
                className="h-10 shrink-0 rounded-xl text-xs"
              >
                {savingRole === 'board_title' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  'Lưu'
                )}
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            <div className="space-y-2">
              {ROLE_OPTIONS.map((opt) => {
                const assigned = activeRoles.has(opt.key);
                const disabled = Boolean(savingRole) || (opt.ownerOnly && !isOwner);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={disabled}
                    onClick={() => void toggleRole(opt.key, opt.ownerOnly)}
                    className={cn(
                      'w-full flex items-start justify-between gap-3 rounded-2xl border p-3 text-left transition',
                      assigned
                        ? 'border-[#0F3D2E] bg-[#ECFDF5]/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50',
                      disabled && 'opacity-50 cursor-not-allowed',
                    )}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0F172A]">{opt.label}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{opt.description}</p>
                    </div>
                    <div
                      className={cn(
                        'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border',
                        assigned
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-300 bg-white',
                      )}
                    >
                      {savingRole === opt.key ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        assigned && <Check className="h-3.5 w-3.5" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          </ClubFeatureGate>
        </div>
      </div>
    </div>
  );
}
