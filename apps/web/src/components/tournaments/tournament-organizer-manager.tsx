'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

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
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<OrganizerRole>('coordinator');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_tournament_organizers', {
      p_tournament_id: tournamentId,
    });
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

  if (loading) {
    return <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />;
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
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
