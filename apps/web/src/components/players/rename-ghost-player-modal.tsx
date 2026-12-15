'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Link2, Loader2, Pencil, X } from 'lucide-react';
import { normalizeVietnameseName } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';

export interface RenameGhostPlayerTarget {
  playerId: string;
  currentName: string;
  tournamentId?: string | null;
  clubId?: string | null;
}

export interface RenameGhostPlayerResult {
  player_id: string;
  old_name: string;
  new_name: string;
  updated_teams_count: number;
  duplicate_warning: {
    player_id: string | null;
    profile_id: string | null;
    display_name: string;
  } | null;
}

export interface RenameGhostPlayerModalProps {
  open: boolean;
  target: RenameGhostPlayerTarget | null;
  onClose: () => void;
  onRenamed?: (result: RenameGhostPlayerResult) => void;
}

function mapRenameError(raw: string): string {
  if (raw.includes('INVALID_PLAYER_NAME')) {
    return 'Tên VĐV phải từ 2 đến 80 ký tự.';
  }
  if (raw.includes('CANNOT_RENAME_CLAIMED_PLAYER')) {
    return 'VĐV đã liên kết tài khoản thật, không thể đổi tên hộ.';
  }
  if (raw.includes('FORBIDDEN_RENAME_GHOST_PLAYER')) {
    return 'Bạn không có quyền sửa tên VĐV Ghost này.';
  }
  if (raw.includes('PLAYER_NOT_FOUND')) {
    return 'Không tìm thấy hồ sơ VĐV Ghost.';
  }
  return raw || 'Không thể đổi tên VĐV Ghost.';
}

export function RenameGhostPlayerModal({
  open,
  target,
  onClose,
  onRenamed,
}: RenameGhostPlayerModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [newName, setNewName] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkedClubMembers, setLinkedClubMembers] = useState<Array<{ displayName: string; norm: string }>>([]);

  useEffect(() => {
    if (!open || !target) return;
    setNewName(target.currentName);
    setReason('');
    setError(null);
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 60);
    return () => clearTimeout(t);
  }, [open, target]);

  // Fetch linked real accounts in same club so BTC sees instant duplicate warning while typing
  useEffect(() => {
    let active = true;
    if (!open || !target) return;

    void (async () => {
      try {
        let effectiveClubId = target.clubId ?? null;
        if (!effectiveClubId && target.tournamentId) {
          const { data: tourRow } = await supabase
            .from('tournaments')
            .select('club_id')
            .eq('id', target.tournamentId)
            .maybeSingle();
          effectiveClubId = tourRow?.club_id ?? null;
        }
        if (!effectiveClubId) {
          if (active) setLinkedClubMembers([]);
          return;
        }

        const [{ data: memberRows }, { data: linkedPlayerRows }] = await Promise.all([
          supabase
            .from('club_members')
            .select('user_id, profiles!club_members_user_id_fkey(display_name, full_name, name)')
            .eq('club_id', effectiveClubId)
            .eq('status', 'active'),
          supabase
            .from('players')
            .select('name, profile_id')
            .eq('club_id', effectiveClubId)
            .not('profile_id', 'is', null)
            .eq('is_archived', false),
        ]);

        if (!active) return;
        const fromMembers = ((memberRows ?? []) as Array<{
          user_id: string;
          profiles?: { display_name?: string | null; full_name?: string | null; name?: string | null } | null;
        }>)
          .map((r) => {
            const dn = (
              r.profiles?.display_name ||
              r.profiles?.full_name ||
              r.profiles?.name ||
              ''
            ).trim();
            return { displayName: dn, norm: normalizeVietnameseName(dn) };
          })
          .filter((r) => r.norm.length > 0);

        const fromPlayers = ((linkedPlayerRows ?? []) as Array<{ name: string | null }>)
          .map((r) => {
            const dn = (r.name || '').trim();
            return { displayName: dn, norm: normalizeVietnameseName(dn) };
          })
          .filter((r) => r.norm.length > 0);

        const seenNorm = new Set<string>();
        const combined: Array<{ displayName: string; norm: string }> = [];
        for (const item of [...fromMembers, ...fromPlayers]) {
          if (seenNorm.has(item.norm)) continue;
          seenNorm.add(item.norm);
          combined.push(item);
        }
        setLinkedClubMembers(combined);
      } catch {
        if (active) setLinkedClubMembers([]);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, supabase, target]);

  const trimmedNewName = newName.replace(/\s+/g, ' ').trim();
  const duplicateRealMatch = useMemo(() => {
    if (!trimmedNewName || linkedClubMembers.length === 0) return null;
    const norm = normalizeVietnameseName(trimmedNewName);
    if (!norm) return null;
    return linkedClubMembers.find((m) => m.norm === norm) ?? null;
  }, [linkedClubMembers, trimmedNewName]);

  if (!open || !target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (trimmedNewName.length < 2 || trimmedNewName.length > 80) {
      setError('Tên VĐV phải từ 2 đến 80 ký tự.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcErr } = await (supabase as any).rpc('rename_ghost_player', {
        p_player_id: target.playerId,
        p_new_name: trimmedNewName,
        p_tournament_id: target.tournamentId ?? null,
        p_club_id: target.clubId ?? null,
        p_reason: reason.trim() || null,
      });

      if (rpcErr) {
        setError(mapRenameError(String(rpcErr.message ?? '')));
        return;
      }

      const res = (data ?? {
        player_id: target.playerId,
        old_name: target.currentName,
        new_name: trimmedNewName,
        updated_teams_count: 0,
        duplicate_warning: null,
      }) as RenameGhostPlayerResult;

      onRenamed?.(res);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="rename-ghost-player-modal"
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden border border-[#C9A227]/40"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Pencil className="w-3.5 h-3.5" />
              <span>Sửa tên VĐV Ghost</span>
            </div>
            <h3 className="text-base font-extrabold truncate mt-0.5">
              {target.currentName}
            </h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Đóng sửa tên"
            className="min-h-[44px] min-w-[44px] rounded-full bg-white/15 flex items-center justify-center text-white hover:bg-white/25"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5">
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 px-3 py-2 text-xs text-slate-600">
            <span>Tên hiện tại: </span>
            <strong className="text-[#0F172A]">{target.currentName}</strong>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="rename-ghost-input"
              className="block text-xs font-extrabold text-[#0F3D2E]"
            >
              Tên đúng <span className="text-[#C81E3A]">*</span>
            </label>
            <input
              ref={inputRef}
              id="rename-ghost-input"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={saving}
              maxLength={80}
              data-testid="rename-ghost-name-input"
              placeholder="Nhập tên đúng của VĐV..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="rename-ghost-reason"
              className="block text-[11px] font-bold text-slate-600"
            >
              Ghi chú / Lý do (tùy chọn)
            </label>
            <input
              id="rename-ghost-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving}
              maxLength={120}
              placeholder="VD: Sửa lỗi gõ sai dấu từ danh sách Zalo"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-sm text-slate-800 focus:bg-white focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          {duplicateRealMatch && (
            <div
              data-testid="rename-ghost-duplicate-warning"
              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-950 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                ℹ️ Trong CLB đã có tài khoản{' '}
                <strong>&ldquo;{duplicateRealMatch.displayName}&rdquo;</strong> — Nếu đây là
                cùng một người, bạn nên dùng nút{' '}
                <span className="inline-flex items-center gap-0.5 font-bold text-[#0F3D2E]">
                  <Link2 className="w-3 h-3 inline" /> Liên kết / Gộp tài khoản
                </span>{' '}
                để gom lịch sử đấu.
              </span>
            </div>
          )}

          {error && (
            <div
              data-testid="rename-ghost-error"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]"
            >
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-100 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving || trimmedNewName.length < 2}
            data-testid="rename-ghost-submit-btn"
            className="min-h-[44px] flex-1 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-4 text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#C9A227]" />
            )}
            <span>Lưu tên mới</span>
          </button>
        </div>
      </form>
    </div>
  );
}
