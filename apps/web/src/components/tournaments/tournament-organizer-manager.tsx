'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Phone,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';

type OrganizerRole = 'director' | 'coordinator' | 'scorer';

interface OrganizerRow {
  staff_id: string;
  user_id: string;
  role: OrganizerRole;
  display_name: string;
  avatar_url: string | null;
  is_creator: boolean;
}

interface CandidateRow {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  club_role: string;
}

interface PendingInviteRow {
  id: string;
  phone_normalized: string;
  invitee_name: string | null;
  role: OrganizerRole;
  invite_token: string;
  expires_at: string;
}

const ROLE_LABELS: Record<OrganizerRole, string> = {
  director: 'Trưởng BTC',
  coordinator: 'Điều phối viên',
  scorer: 'Thư ký điểm',
};

export function TournamentOrganizerManager({
  tournamentId,
}: {
  tournamentId: string;
}) {
  const [organizers, setOrganizers] = useState<OrganizerRow[]>([]);
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInviteRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<OrganizerRole>('coordinator');

  // Phone invite form
  const [phoneInput, setPhoneInput] = useState('');
  const [inviteeName, setInviteeName] = useState('');
  const [phoneRole, setPhoneRole] = useState<OrganizerRole>('coordinator');
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [{ data, error }, { data: invData }] = await Promise.all([
      supabase.rpc('get_tournament_organizers', { p_tournament_id: tournamentId }),
      supabase.rpc('get_tournament_btc_invites', { p_tournament_id: tournamentId }),
    ]);

    if (!error && data && typeof data === 'object') {
      const payload = data as unknown as {
        organizers?: OrganizerRow[];
        candidates?: CandidateRow[];
        can_manage?: boolean;
      };
      setOrganizers(payload.organizers ?? []);
      setCandidates(payload.candidates ?? []);
      setCanManage(Boolean(payload.can_manage));
    }
    if (Array.isArray(invData)) {
      setPendingInvites(invData as unknown as PendingInviteRow[]);
    }
    setLoading(false);
  }, [tournamentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAction(
    op: 'add' | 'update_role' | 'remove',
    opts: { userId?: string; staffId?: string; role?: OrganizerRole },
  ) {
    setBusyId(opts.userId || opts.staffId || op);
    setErr(null);
    setToastMsg(null);
    const supabase = createClient();
    const { error } = await supabase.rpc('manage_tournament_organizer', {
      p_tournament_id: tournamentId,
      p_action: op,
      p_user_id: opts.userId ?? null,
      p_role: opts.role ?? 'coordinator',
      p_staff_id: opts.staffId ?? null,
    });
    if (error) {
      setErr(error.message);
    } else {
      await load();
    }
    setBusyId(null);
  }

  async function handleInviteByPhone(e: React.FormEvent) {
    e.preventDefault();
    if (!phoneInput.trim()) return;
    setBusyId('phone_invite');
    setErr(null);
    setToastMsg(null);

    const supabase = createClient();
    const { data, error } = await supabase.rpc('invite_tournament_organizer_by_phone', {
      p_tournament_id: tournamentId,
      p_phone: phoneInput.trim(),
      p_role: phoneRole,
      p_invitee_name: inviteeName.trim() || null,
    });

    setBusyId(null);
    if (error) {
      setErr(error.message);
      return;
    }

    const res = data as unknown as {
      status?: 'instant_assigned' | 'pending_invite';
      display_name?: string;
      phone_normalized?: string;
    };

    if (res?.status === 'instant_assigned') {
      setToastMsg(`Đã gán ngay ${res.display_name ?? 'thành viên'} vào Ban Tổ Chức!`);
    } else {
      setToastMsg(
        `Đã tạo link mời BTC cho SĐT ${res?.phone_normalized ?? phoneInput}. Copy link gửi qua Zalo nhé!`,
      );
    }

    setPhoneInput('');
    setInviteeName('');
    await load();
  }

  async function handleRevokeInvite(inviteId: string) {
    setBusyId(inviteId);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.rpc('revoke_tournament_btc_invite', {
      p_invite_id: inviteId,
    });
    setBusyId(null);
    if (error) setErr(error.message);
    else await load();
  }

  function handleCopyInviteLink(inv: PendingInviteRow) {
    const url = buildPublicAppUrl(`/invite-btc/${inv.invite_token}`);
    navigator.clipboard.writeText(url);
    setCopiedInviteId(inv.id);
    setTimeout(() => setCopiedInviteId(null), 2000);
  }

  if (loading) {
    return <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />;
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#0F3D2E]" />
          <h3 className="text-sm font-bold text-slate-900">
            Ban Tổ Chức Giải ({organizers.length})
          </h3>
        </div>
        <span className="text-[11px] font-medium text-slate-500">
          Phân quyền riêng cho giải này
        </span>
      </div>

      {err && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {err}
        </div>
      )}

      {toastMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          {toastMsg}
        </div>
      )}

      {/* Active Organizers */}
      <div className="space-y-2">
        {organizers.map((org) => (
          <div
            key={org.staff_id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2"
          >
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-900">
                {org.display_name}
                {org.is_creator && (
                  <span className="ml-1.5 rounded-full bg-[#0F3D2E]/10 px-2 py-0.5 text-[10px] font-semibold text-[#0F3D2E]">
                    Người tạo giải
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {ROLE_LABELS[org.role] ?? org.role}
              </div>
            </div>

            {canManage && !org.is_creator && (
              <div className="flex items-center gap-1.5">
                <select
                  aria-label={`Vai trò của ${org.display_name}`}
                  value={org.role}
                  disabled={busyId === org.staff_id}
                  onChange={(e) =>
                    void handleAction('update_role', {
                      staffId: org.staff_id,
                      role: e.target.value as OrganizerRole,
                    })
                  }
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
                >
                  <option value="director">Trưởng BTC</option>
                  <option value="coordinator">Điều phối viên</option>
                  <option value="scorer">Thư ký điểm</option>
                </select>
                <button
                  type="button"
                  disabled={busyId === org.staff_id}
                  onClick={() => void handleAction('remove', { staffId: org.staff_id })}
                  aria-label={`Gỡ ${org.display_name}`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Invite by Phone Number */}
      {canManage && (
        <form
          onSubmit={handleInviteByPhone}
          className="border-t border-slate-100 pt-3 space-y-2.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Phone className="h-3.5 w-3.5 text-[#0F3D2E]" />
            <span>Mời thành viên BTC bằng Số điện thoại</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="SĐT (VD: 0905123456)"
              className="min-h-[44px] rounded-xl border border-slate-200 px-3 text-sm"
            />
            <input
              type="text"
              value={inviteeName}
              onChange={(e) => setInviteeName(e.target.value)}
              placeholder="Tên gợi nhớ (tùy chọn)"
              className="min-h-[44px] rounded-xl border border-slate-200 px-3 text-sm"
            />
            <div className="flex gap-2">
              <select
                aria-label="Vai trò mời qua SĐT"
                value={phoneRole}
                onChange={(e) => setPhoneRole(e.target.value as OrganizerRole)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="coordinator">Điều phối viên</option>
                <option value="scorer">Thư ký điểm</option>
                <option value="director">Trưởng BTC</option>
              </select>
              <button
                type="submit"
                disabled={busyId === 'phone_invite' || !phoneInput.trim()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Mời
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Pending Phone Invites */}
      {canManage && pendingInvites.length > 0 && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <div className="text-xs font-bold text-slate-700">
            Lời mời đang chờ xác nhận ({pendingInvites.length})
          </div>
          {pendingInvites.map((inv) => (
            <div
              key={inv.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-bold text-slate-900">
                  {inv.invitee_name ? `${inv.invitee_name} • ` : ''}
                  <span className="tabular-nums">{inv.phone_normalized}</span>
                </div>
                <div className="text-[11px] text-amber-800">
                  {ROLE_LABELS[inv.role]} • Chờ nhận lời mời
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopyInviteLink(inv)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {copiedInviteId === inv.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Đã copy
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={busyId === inv.id}
                  onClick={() => void handleRevokeInvite(inv.id)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                >
                  Thu hồi
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Candidate from Club */}
      {canManage && candidates.length > 0 && (
        <div className="border-t border-slate-100 pt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700">
              <Users className="h-3.5 w-3.5 text-[#0F3D2E]" />
              Thêm thành viên CLB vào BTC
            </span>
            <select
              aria-label="Chọn vai trò khi thêm"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as OrganizerRole)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700"
            >
              <option value="coordinator">Điều phối viên</option>
              <option value="scorer">Thư ký điểm</option>
              <option value="director">Trưởng BTC</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {candidates.map((c) => (
              <button
                key={c.user_id}
                type="button"
                disabled={busyId === c.user_id}
                onClick={() =>
                  void handleAction('add', { userId: c.user_id, role: selectedRole })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-50"
              >
                <UserPlus className="h-3.5 w-3.5 text-[#0F3D2E]" />
                <span>{c.display_name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
