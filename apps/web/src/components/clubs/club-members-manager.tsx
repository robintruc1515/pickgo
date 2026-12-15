'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Search,
  ShieldCheck,
  UserCheck,
  UserMinus,
  UserX,
  Ban,
  Crown,
  Loader2,
  Lock,
  MoreHorizontal,
  Phone,
  Check,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { UserProfileLink } from '@/components/UserProfileLink';
import { MoreVertical as GuestMoreIcon, Pencil as GuestPencilIcon, Trash2 as GuestTrashIcon } from 'lucide-react';
import { QuickAddGhostPlayerSheet } from '@/components/clubs/quick-add-ghost-player-sheet';
import {
  DeleteGuestPlayerModal,
  type DeleteGuestTarget,
} from '@/components/clubs/delete-guest-player-modal';
import {
  RenameGhostPlayerModal,
  type RenameGhostPlayerTarget,
} from '@/components/players/rename-ghost-player-modal';
import { canManageGuestPlayerDeletion } from '@/lib/clubs/guest-player-deletion';
import { ClubRolesSheet } from '@/components/clubs/club-roles-sheet';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';

export interface ManagedMember {
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'pending' | 'blocked' | 'left';
  blocked_reason: string | null;
  joined_at: string;
  display_name: string;
  avatar_url: string | null;
  active_frame?: AvatarFrameInfo | null;
  gender?: 'male' | 'female' | 'other' | null;
  phone_number?: string | null;
}

const GENDER_LABELS: Record<'male' | 'female' | 'other', string> = {
  male: 'Nam',
  female: 'Nữ',
  other: 'Khác',
};

export interface ManagedGuest {
  id: string;
  name: string;
  gender: string | null;
  skill_tier: string | null;
  created_at: string;
}

export function ClubMembersManager({
  clubId,
  clubName,
  myUserId,
  myRole,
  isPlatformAdmin = false,
  initialMembers,
  initialGuests = [],
}: {
  clubId: string;
  clubName: string;
  myUserId: string;
  myRole: 'owner' | 'admin' | 'member';
  isPlatformAdmin?: boolean;
  initialMembers: ManagedMember[];
  initialGuests?: ManagedGuest[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const [members, setMembers] = useState<ManagedMember[]>(initialMembers);
  const [tab, setTab] = useState<'all' | 'admins' | 'blocked'>('all');
  const [query, setQuery] = useState('');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [ghostSheetOpen, setGhostSheetOpen] = useState(false);
  const [actionMember, setActionMember] = useState<ManagedMember | null>(null);
  const [rolesMember, setRolesMember] = useState<ManagedMember | null>(null);
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [guests, setGuests] = useState<ManagedGuest[]>(initialGuests);
  const [guestActionTarget, setGuestActionTarget] = useState<ManagedGuest | null>(null);
  const [deleteGuestTarget, setDeleteGuestTarget] = useState<DeleteGuestTarget | null>(null);
  const [renameGhostTarget, setRenameGhostTarget] = useState<RenameGhostPlayerTarget | null>(null);
  const canDeleteGuests = canManageGuestPlayerDeletion({
    role: myRole,
    isPlatformAdmin,
  });

  const filteredGuests = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guests;
    return guests.filter((g) => g.name.toLowerCase().includes(q));
  }, [guests, query]);

  const isStaff = myRole === 'owner' || myRole === 'admin';
  const isOwner = myRole === 'owner';

  const pendingList = useMemo(
    () => members.filter((m) => m.status === 'pending'),
    [members],
  );
  const activeList = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members],
  );
  const adminList = useMemo(
    () => activeList.filter((m) => m.role === 'owner' || m.role === 'admin'),
    [activeList],
  );
  const blockedList = useMemo(
    () => members.filter((m) => m.status === 'blocked'),
    [members],
  );

  const displayedList = useMemo(() => {
    const base = tab === 'all' ? activeList : tab === 'admins' ? adminList : blockedList;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => m.display_name.toLowerCase().includes(q));
  }, [tab, activeList, adminList, blockedList, query]);

  const reloadMembers = async () => {
    const { data: rows } = await supabase
      .from('club_members')
      .select('user_id, role, status, blocked_reason, joined_at, profiles!club_members_user_id_fkey(display_name, name, avatar_url, gender)')
      .eq('club_id', clubId)
      .in('status', ['active', 'pending', 'blocked']);

    const privatePhoneMap = new Map<string, string>();
    if (isStaff) {
      const { data: contacts } = await supabase.rpc('get_club_member_private_contacts', {
        p_club_id: clubId,
      });
      for (const c of contacts ?? []) {
        if (c.phone_number) privatePhoneMap.set(c.user_id, c.phone_number);
      }
    }

    if (rows) {
      const frameMap = await fetchActiveFramesByUserIds(
        supabase,
        rows.map((r) => r.user_id),
      );
      const mapped: ManagedMember[] = rows.map((r) => {
        const p = r.profiles as unknown as {
          display_name: string | null;
          name: string;
          avatar_url: string | null;
          gender: 'male' | 'female' | 'other' | null;
        } | null;
        return {
          user_id: r.user_id,
          role: r.role,
          status: r.status as ManagedMember['status'],
          blocked_reason: r.blocked_reason,
          joined_at: r.joined_at,
          display_name: p?.display_name || p?.name || 'Thành viên',
          avatar_url: p?.avatar_url ?? null,
          active_frame: frameMap.get(r.user_id) ?? null,
          gender: p?.gender ?? null,
          phone_number: isStaff ? (privatePhoneMap.get(r.user_id) ?? null) : null,
        };
      });
      setMembers(mapped);
    }
    router.refresh();
  };

  const handleApproveReject = async (userId: string, action: 'approve' | 'reject') => {
    setBusyUserId(userId);
    setNotice('');
    try {
      const { error } = await supabase.rpc('approve_or_reject_member', {
        p_club_id: clubId,
        p_user_id: userId,
        p_action: action,
      });
      if (error) setNotice(`Lỗi: ${error.message}`);
      else {
        setNotice(action === 'approve' ? 'Đã duyệt thành viên vào CLB.' : 'Đã từ chối yêu cầu.');
        await reloadMembers();
      }
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSetRole = async (userId: string, newRole: 'admin' | 'member') => {
    setBusyUserId(userId);
    setNotice('');
    try {
      const { error } = await supabase.rpc('set_club_member_role', {
        p_club_id: clubId,
        p_target_user_id: userId,
        p_new_role: newRole,
      });
      if (error) setNotice(`Lỗi: ${error.message}`);
      else {
        setNotice(newRole === 'admin' ? 'Đã bổ nhiệm Phó nhóm.' : 'Đã gỡ quyền Phó nhóm.');
        await reloadMembers();
      }
    } finally {
      setBusyUserId(null);
    }
  };

  const handleTransferOwnership = async (target: ManagedMember) => {
    setBusyUserId(target.user_id);
    setNotice('');
    try {
      const { error } = await supabase.rpc('transfer_club_ownership', {
        p_club_id: clubId,
        p_new_owner_id: target.user_id,
      });
      if (error) setNotice(`Lỗi: ${error.message}`);
      else {
        setNotice(`Đã chuyển quyền Trưởng nhóm cho ${target.display_name}.`);
        setActionMember(null);
        setConfirmTransfer(false);
        await reloadMembers();
      }
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRemoveMember = async (target: ManagedMember) => {
    setBusyUserId(target.user_id);
    setNotice('');
    try {
      const { error } = await supabase.rpc('block_or_unblock_club_member', {
        p_club_id: clubId,
        p_target_user_id: target.user_id,
        p_action: 'remove',
        p_reason: null,
      });
      if (error) setNotice(`Lỗi: ${error.message}`);
      else {
        setNotice(`Đã mời ${target.display_name} ra khỏi CLB.`);
        setActionMember(null);
        await reloadMembers();
      }
    } finally {
      setBusyUserId(null);
    }
  };

  const handleBlockToggle = async (target: ManagedMember, block: boolean) => {
    const reason = block ? window.prompt(`Lý do chặn ${target.display_name} (tuỳ chọn):`) ?? null : null;
    setBusyUserId(target.user_id);
    setNotice('');
    try {
      const { error } = await supabase.rpc('block_or_unblock_club_member', {
        p_club_id: clubId,
        p_target_user_id: target.user_id,
        p_action: block ? 'block' : 'unblock',
        p_reason: reason,
      });
      if (error) setNotice(`Lỗi: ${error.message}`);
      else {
        setNotice(block ? `Đã chặn ${target.display_name}.` : `Đã bỏ chặn ${target.display_name}.`);
        await reloadMembers();
      }
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-8">
      <UnifiedPageHeader
        title="Thành viên CLB"
        subtitle={clubName}
        backHref={`/clubs/${clubId}/settings`}
        action={
          isStaff ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setGhostSheetOpen(true)}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
            >
              + Dán Zalo / Ghost
            </Button>
          ) : undefined
        }
      />

      {isStaff && (
        <QuickAddGhostPlayerSheet
          clubId={clubId}
          open={ghostSheetOpen}
          onClose={() => setGhostSheetOpen(false)}
          onCreated={() => {
            setNotice('Đã cập nhật danh bạ Ghost Player của CLB.');
            void supabase
              .from('players')
              .select('id, name, gender, skill_tier, created_at')
              .eq('club_id', clubId)
              .is('profile_id', null)
              .eq('is_archived', false)
              .order('created_at', { ascending: false })
              .then(({ data }) => {
                if (data) setGuests(data as ManagedGuest[]);
              });
            router.refresh();
          }}
        />
      )}

      {notice && (
        <div className="rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-4 py-3 text-sm font-medium text-[#0F3D2E]">
          {notice}
        </div>
      )}

      {/* Hàng chờ Phê duyệt thành viên mới (chỉ Staff thấy) */}
      {isStaff && pendingList.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2 text-amber-900">
              <UserCheck className="w-4 h-4 text-amber-600" />
              Chờ phê duyệt ({pendingList.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingList.map((m) => (
              <div
                key={m.user_id}
                className="flex items-center justify-between gap-2 bg-white rounded-xl border p-3"
              >
                <UserProfileLink userId={m.user_id} className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-800 font-bold flex items-center justify-center shrink-0">
                    {m.display_name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-semibold text-gray-900 truncate hover:underline">{m.display_name}</p>
                      {m.gender && (
                        <Badge variant="default">{GENDER_LABELS[m.gender]}</Badge>
                      )}
                    </div>
                    {m.phone_number && (
                      <a
                        href={`tel:${m.phone_number}`}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline"
                      >
                        <Lock className="w-3 h-3 text-amber-600" />
                        <Phone className="w-3 h-3 text-amber-700" />
                        <span>{m.phone_number}</span>
                      </a>
                    )}
                  </div>
                </UserProfileLink>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyUserId === m.user_id}
                    onClick={() => void handleApproveReject(m.user_id, 'approve')}
                    className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43]"
                  >
                    <Check className="w-4 h-4" />
                    Duyệt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyUserId === m.user_id}
                    onClick={() => void handleApproveReject(m.user_id, 'reject')}
                    aria-label="Từ chối"
                    className="min-h-[44px] min-w-[44px] text-[#C81E3A] border-[#C81E3A]/30"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* 3 Tab chuẩn Zalo */}
      <div
        className={`grid gap-1.5 bg-slate-100 p-1 rounded-xl ${
          isStaff ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        {[
          { key: 'all', label: `Tất cả (${activeList.length})` },
          { key: 'admins', label: `Trưởng & Phó (${adminList.length})` },
          ...(isStaff ? [{ key: 'blocked', label: `Đã chặn (${blockedList.length})` }] : []),
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as typeof tab)}
            className={`min-h-[44px] rounded-lg text-xs font-semibold transition ${
              tab === t.key ? 'bg-white text-[#0F3D2E] shadow-sm' : 'text-gray-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tìm kiếm */}
      <div className="relative">
        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm kiếm thành viên..."
          className="pl-9"
        />
      </div>

      {/* Danh sách */}
      <Card>
        <CardContent className="divide-y p-0">
          {displayedList.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-500">Không có thành viên nào.</p>
          ) : (
            displayedList.map((m) => {
              const canManage =
                m.user_id !== myUserId &&
                m.role !== 'owner' &&
                isStaff &&
                (isOwner || m.role === 'member' || m.status === 'blocked');

              return (
                <div
                  key={m.user_id}
                  className="flex items-start justify-between gap-3 p-3.5 bg-white"
                >
                  <UserProfileLink
                    userId={m.user_id}
                    className="flex items-start gap-3 flex-1 min-w-0 overflow-visible"
                  >
                    <div className="p-0.5 overflow-visible shrink-0">
                      <AvatarWithFrame
                        src={m.avatar_url}
                        name={m.display_name}
                        size="md"
                        frame={m.active_frame ?? null}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-[15px] font-bold text-[#0F172A] truncate">
                          {m.display_name} {m.user_id === myUserId ? '(Bạn)' : ''}
                        </p>
                        {m.gender && (
                          <Badge variant="default" className="shrink-0">
                            {GENDER_LABELS[m.gender]}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {m.role === 'owner' && (
                          <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                            Trưởng nhóm
                          </span>
                        )}
                        {m.role === 'admin' && (
                          <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F3D2E]">
                            Phó nhóm
                          </span>
                        )}
                        {m.role === 'member' && m.status === 'active' && (
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                            Thành viên
                          </span>
                        )}
                        {m.status === 'blocked' && (
                          <Badge variant="danger">
                            Đã chặn{m.blocked_reason ? `: ${m.blocked_reason}` : ''}
                          </Badge>
                        )}
                        {isStaff && m.phone_number && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200/80">
                            <Lock className="w-3 h-3 text-amber-600" />
                            <Phone className="w-3 h-3 text-amber-700" />
                            {m.phone_number}
                          </span>
                        )}
                      </div>
                    </div>
                  </UserProfileLink>

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmTransfer(false);
                        setActionMember(m);
                      }}
                      aria-label={`Thao tác với ${m.display_name}`}
                      className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-slate-600 shrink-0 transition"
                    >
                      {busyUserId === m.user_id ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
                      ) : (
                        <MoreHorizontal className="w-5 h-5" />
                      )}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {tab === 'all' && filteredGuests.length > 0 && (
        <Card className="border-slate-200 bg-white shadow-sm rounded-none border-x-0 md:rounded-2xl md:border-x">
          <CardHeader className="border-b border-slate-100 px-4 py-3">
            <CardTitle className="flex items-center justify-between text-sm font-extrabold uppercase tracking-wide text-[#475569]">
              <span>Khách / Chưa có app ({filteredGuests.length})</span>
              <Badge
                variant="warning"
                className="border border-amber-200 bg-amber-50 text-[11px] font-bold text-amber-800"
              >
                Ghost Profile
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100 p-0">
            {filteredGuests.map((guest) => {
              const genderLabel =
                guest.gender === 'male'
                  ? 'Nam'
                  : guest.gender === 'female'
                    ? 'Nữ'
                    : guest.gender === 'other'
                      ? 'Khác'
                      : null;
              return (
                <div
                  key={guest.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-[#0F172A]">
                        {guest.name}
                      </span>
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Khách • Chưa có app
                      </span>
                    </div>
                    {(genderLabel || guest.skill_tier) && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {[genderLabel, guest.skill_tier ? `Trình ${guest.skill_tier}` : null]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    )}
                  </div>
                  {canDeleteGuests && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setRenameGhostTarget({
                            playerId: guest.id,
                            currentName: guest.name,
                            clubId,
                          })
                        }
                        aria-label={`Sửa tên VĐV Ghost ${guest.name}`}
                        data-testid={`club-rename-ghost-btn-${guest.id}`}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 transition hover:bg-emerald-50 hover:text-[#0F3D2E]"
                      >
                        <GuestPencilIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setGuestActionTarget(guest)}
                        aria-label={`Tùy chọn cho ${guest.name}`}
                        className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                      >
                        <GuestMoreIcon className="h-5 w-5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {guestActionTarget && canDeleteGuests && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setGuestActionTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold text-[#0F172A]">
                  {guestActionTarget.name}
                </p>
                <p className="text-xs text-slate-500">Hồ sơ Khách / Ghost Player</p>
              </div>
              <button
                type="button"
                onClick={() => setGuestActionTarget(null)}
                className="min-h-[44px] rounded-xl px-3 text-xs font-semibold text-slate-500 hover:bg-slate-100"
              >
                Đóng
              </button>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  const target = guestActionTarget;
                  setGuestActionTarget(null);
                  setRenameGhostTarget({
                    playerId: target.id,
                    currentName: target.name,
                    clubId,
                  });
                }}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-2xl border border-emerald-200 bg-[#ECFDF5] px-4 text-sm font-bold text-[#0F3D2E] transition hover:bg-emerald-100"
              >
                <GuestPencilIcon className="h-5 w-5 shrink-0" />
                <span>Sửa tên VĐV Ghost</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = guestActionTarget;
                  setGuestActionTarget(null);
                  setDeleteGuestTarget({
                    id: target.id,
                    name: target.name,
                    clubId,
                  });
                }}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 text-sm font-bold text-[#C81E3A] transition hover:bg-red-100"
              >
                <GuestTrashIcon className="h-5 w-5 shrink-0" />
                <span>Xóa hồ sơ khách</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <DeleteGuestPlayerModal
        open={Boolean(deleteGuestTarget)}
        player={deleteGuestTarget}
        onClose={() => setDeleteGuestTarget(null)}
        onCompleted={({ playerId, playerName, mode }) => {
          setGuests((prev) => prev.filter((item) => item.id !== playerId));
          setNotice(
            mode === 'hard_delete'
              ? `Đã xóa vĩnh viễn hồ sơ khách "${playerName}".`
              : `Đã gỡ "${playerName}" khỏi danh bạ CLB và bảo toàn lịch sử thi đấu.`,
          );
          router.refresh();
        }}
      />

      <RenameGhostPlayerModal
        open={Boolean(renameGhostTarget)}
        target={renameGhostTarget}
        onClose={() => setRenameGhostTarget(null)}
        onRenamed={(res) => {
          setGuests((prev) =>
            prev.map((item) =>
              item.id === res.player_id ? { ...item, name: res.new_name } : item,
            ),
          );
          setNotice(`Đã đổi tên "${res.old_name}" → "${res.new_name}"`);
          router.refresh();
        }}
      />

      {/* Action Bottom Sheet cho Thành viên CLB */}
      {actionMember && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          onClick={() => {
            setActionMember(null);
            setConfirmTransfer(false);
          }}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#0F172A] truncate">
                  {actionMember.display_name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Vai trò hiện tại:{' '}
                  {actionMember.status === 'blocked'
                    ? 'Đã chặn'
                    : actionMember.role === 'admin'
                      ? 'Phó nhóm'
                      : 'Thành viên'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActionMember(null);
                  setConfirmTransfer(false);
                }}
                aria-label="Đóng"
                className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-2">
              {actionMember.status === 'active' && isStaff && (
                <button
                  type="button"
                  onClick={() => {
                    const target = actionMember;
                    setActionMember(null);
                    setRolesMember(target);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-[#ECFDF5] hover:bg-[#0F3D2E]/10 text-[#0F3D2E] text-sm font-semibold flex items-center gap-3 transition"
                >
                  <ShieldCheck className="w-5 h-5 shrink-0" />
                  <span>Phân vai trò chuyên trách (7 vai trò)</span>
                </button>
              )}

              {actionMember.status === 'active' && isOwner && (
                <>
                  <button
                    type="button"
                    disabled={busyUserId === actionMember.user_id}
                    onClick={() => {
                      const nextRole = actionMember.role === 'admin' ? 'member' : 'admin';
                      setActionMember(null);
                      void handleSetRole(actionMember.user_id, nextRole);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-2xl bg-[#ECFDF5] hover:bg-[#0F3D2E]/10 text-[#0F3D2E] text-sm font-semibold flex items-center gap-3 transition"
                  >
                    <ShieldCheck className="w-5 h-5 shrink-0" />
                    <span>
                      {actionMember.role === 'admin'
                        ? 'Gỡ quyền Phó nhóm về Thành viên'
                        : 'Bổ nhiệm Phó nhóm'}
                    </span>
                  </button>

                  {!confirmTransfer ? (
                    <button
                      type="button"
                      disabled={busyUserId === actionMember.user_id}
                      onClick={() => setConfirmTransfer(true)}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-[#FEF3C7]/70 hover:bg-[#FEF3C7] text-amber-900 text-sm font-semibold flex items-center gap-3 transition"
                    >
                      <Crown className="w-5 h-5 text-[#C9A227] shrink-0" />
                      <span>Nhường quyền Trưởng nhóm</span>
                    </button>
                  ) : (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                      <p className="text-xs font-semibold text-amber-950">
                        Xác nhận nhường quyền Trưởng nhóm cho {actionMember.display_name}? Bạn sẽ trở thành Phó nhóm.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmTransfer(false)}
                          className="min-h-[44px] rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={busyUserId === actionMember.user_id}
                          onClick={() => void handleTransferOwnership(actionMember)}
                          className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-semibold"
                        >
                          Xác nhận nhường
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {actionMember.status === 'active' &&
                isStaff &&
                (isOwner || actionMember.role === 'member') && (
                  <>
                    <button
                      type="button"
                      disabled={busyUserId === actionMember.user_id}
                      onClick={() => void handleRemoveMember(actionMember)}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold flex items-center gap-3 transition"
                    >
                      <UserMinus className="w-5 h-5 shrink-0" />
                      <span>Mời ra khỏi CLB</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyUserId === actionMember.user_id}
                      onClick={() => {
                        const target = actionMember;
                        setActionMember(null);
                        void handleBlockToggle(target, true);
                      }}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-[#C81E3A]/10 hover:bg-[#C81E3A]/15 text-[#C81E3A] text-sm font-semibold flex items-center gap-3 transition"
                    >
                      <Ban className="w-5 h-5 shrink-0" />
                      <span>Chặn khỏi CLB</span>
                    </button>
                  </>
                )}

              {actionMember.status === 'blocked' && isStaff && (
                <button
                  type="button"
                  disabled={busyUserId === actionMember.user_id}
                  onClick={() => {
                    const target = actionMember;
                    setActionMember(null);
                    void handleBlockToggle(target, false);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-[#ECFDF5] hover:bg-[#0F3D2E]/10 text-[#0F3D2E] text-sm font-semibold flex items-center gap-3 transition"
                >
                  <UserX className="w-5 h-5 shrink-0" />
                  <span>Bỏ chặn thành viên</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {rolesMember && (
        <ClubRolesSheet
          open={Boolean(rolesMember)}
          onClose={() => setRolesMember(null)}
          clubId={clubId}
          targetUserId={rolesMember.user_id}
          targetName={rolesMember.display_name}
          isOwner={isOwner}
          onUpdated={() => {
            void reloadMembers();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
