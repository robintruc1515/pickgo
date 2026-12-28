'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  QrCode,
  Share2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  ALL_VENUE_PERMISSIONS,
  buildStaffInviteZaloShareText,
  formatCashVarianceVi,
  formatShiftClockTimeVi,
  ROLE_DEFAULT_PERMISSIONS,
  translateVenueStaffError,
  VENUE_PERMISSION_META,
  VENUE_STAFF_ROLE_META,
  type VenuePermissionKey,
  type VenueShiftRecordRow,
  type VenueStaffInviteRow,
  type VenueStaffMemberRow,
  type VenueStaffRole,
} from '@/lib/venue/venue-staff';
import { formatVnd, type ClubMemberOption } from './venue-types';
import { cn } from '@/lib/utils';

interface VenueStaffManagerProps {
  clubId: string;
  clubSlug: string;
  clubName: string;
  clubMembers: ClubMemberOption[];
  isTopAdmin: boolean;
  hasVenueFeature: boolean;
  onPendingVerifyCountChange?: (count: number) => void;
}

const ASSIGNABLE_ROLES: VenueStaffRole[] = ['venue_manager', 'court_host', 'cashier', 'server'];
const HOURLY_RATE_PRESETS = [20_000, 25_000, 30_000, 35_000, 40_000] as const;

const VenueMonthlyTimesheetTab = dynamic(
  () => import('./VenueMonthlyTimesheetTab').then((m) => m.VenueMonthlyTimesheetTab),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
        Đang tải bảng chấm công &amp; tính lương...
      </div>
    ),
  },
);

const VenueShiftChecklistLightbox = dynamic(
  () => import('./VenueShiftChecklistLightbox').then((m) => m.VenueShiftChecklistLightbox),
  { ssr: false },
);

const VenueShiftChecklistTemplateModal = dynamic(
  () => import('./VenueShiftChecklistTemplateModal').then((m) => m.VenueShiftChecklistTemplateModal),
  { ssr: false },
);

function formatVnDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function VenueStaffManager({
  clubId,
  clubSlug,
  clubName,
  clubMembers,
  isTopAdmin,
  hasVenueFeature,
  onPendingVerifyCountChange,
}: VenueStaffManagerProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [subTab, setSubTab] = useState<'staff' | 'shifts' | 'invites' | 'timesheet'>('staff');
  const [shiftFilter, setShiftFilter] = useState<'closed' | 'open' | 'verified'>('closed');
  const [loading, setLoading] = useState(true);
  const [staff, setStaff] = useState<VenueStaffMemberRow[]>([]);
  const [invites, setInvites] = useState<VenueStaffInviteRow[]>([]);
  const [shifts, setShifts] = useState<VenueShiftRecordRow[]>([]);
  const [pendingVerifyCount, setPendingVerifyCount] = useState(0);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Invite sheet state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteMode, setInviteMode] = useState<'zalo_link' | 'club_member'>('zalo_link');
  const [inviteRole, setInviteRole] = useState<VenueStaffRole>('server');
  const [inviteTitle, setInviteTitle] = useState('');
  const [inviteOverrides, setInviteOverrides] = useState<Partial<Record<VenuePermissionKey, boolean>>>({});
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteHourlyRate, setInviteHourlyRate] = useState('');
  const [selectedMemberUserId, setSelectedMemberUserId] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [createdInviteQr, setCreatedInviteQr] = useState<string | null>(null);

  // Edit staff modal
  const [editTarget, setEditTarget] = useState<VenueStaffMemberRow | null>(null);
  const [editRole, setEditRole] = useState<VenueStaffRole>('server');
  const [editTitle, setEditTitle] = useState('');
  const [editHourlyRate, setEditHourlyRate] = useState('');
  const [editOverrides, setEditOverrides] = useState<Partial<Record<VenuePermissionKey, boolean>>>({});
  const [editBusy, setEditBusy] = useState(false);

  // Shift verify busy
  const [verifyingShiftId, setVerifyingShiftId] = useState<string | null>(null);
  const [approvingInvShiftId, setApprovingInvShiftId] = useState<string | null>(null);
  const [lightboxShift, setLightboxShift] = useState<VenueShiftRecordRow | null>(null);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);

  const handleApproveShiftInventory = async (sh: VenueShiftRecordRow) => {
    const inv = sh.inventory_counts;
    if (!inv || inv.counts.length === 0 || approvingInvShiftId) return;
    setApprovingInvShiftId(sh.id);
    setNotice(null);
    const { data, error } = await db.rpc('submit_shift_inventory_count', {
      p_shift_id: sh.id,
      p_count_stage: 'close',
      p_counts: inv.counts.map((c) => ({ item_id: c.item_id, actual_qty: c.actual_qty })),
      p_apply_adjustment: true,
    });
    setApprovingInvShiftId(null);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã duyệt & cập nhật tồn kho cho ${data?.adjusted_count ?? 0} món bị lệch!`,
    });
    await loadData();
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db.rpc('list_club_venue_staff', {
      p_club_id: clubId,
    });
    setLoading(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    const sList = (data?.staff ?? []) as VenueStaffMemberRow[];
    const iList = (data?.invites ?? []) as VenueStaffInviteRow[];
    const shList = (data?.shifts ?? []) as VenueShiftRecordRow[];
    const pCount = Number(data?.pending_verify_count ?? 0);
    setStaff(sList);
    setInvites(iList);
    setShifts(shList);
    setPendingVerifyCount(pCount);
    onPendingVerifyCountChange?.(pCount);
  }, [clubId, db, onPendingVerifyCountChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const roleChoices = useMemo(
    () => (isTopAdmin ? ASSIGNABLE_ROLES : ASSIGNABLE_ROLES.filter((r) => r !== 'venue_manager')),
    [isTopAdmin],
  );

  const toggleOverride = (
    current: Partial<Record<VenuePermissionKey, boolean>>,
    baseRole: VenueStaffRole,
    perm: VenuePermissionKey,
  ) => {
    const defaultVal = ROLE_DEFAULT_PERMISSIONS[baseRole].includes(perm);
    const effectiveVal = current[perm] !== undefined ? Boolean(current[perm]) : defaultVal;
    const nextVal = !effectiveVal;
    const next = { ...current };
    if (nextVal === defaultVal) {
      delete next[perm];
    } else {
      next[perm] = nextVal;
    }
    return next;
  };

  const resetInviteSheet = () => {
    setInviteRole('server');
    setInviteTitle('');
    setInviteHourlyRate('');
    setInviteOverrides({});
    setInviteMaxUses(1);
    setSelectedMemberUserId('');
    setCreatedInviteUrl(null);
    setCreatedInviteQr(null);
  };

  const handleCreateInviteOrAddMember = async () => {
    if (!hasVenueFeature || creatingInvite) return;
    setCreatingInvite(true);
    setNotice(null);
    if (inviteMode === 'zalo_link') {
      const { data, error } = await db.rpc('create_venue_staff_invite', {
        p_club_id: clubId,
        p_staff_role: inviteRole,
        p_display_title: inviteTitle.trim() || null,
        p_permissions_override: inviteOverrides,
        p_expires_days: 7,
        p_max_uses: inviteMaxUses,
      });
      setCreatingInvite(false);
      if (error) {
        setNotice({
          type: 'err',
          text: translateVenueStaffError(error.message) ?? error.message,
        });
        return;
      }
      const slugOrId = (data?.club_slug as string | undefined) || clubSlug || clubId;
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://pickgo.live';
      const url = `${origin}/clubs/${slugOrId}/staff-join/${data.raw_token}`;
      setCreatedInviteUrl(url);
      try {
        const qrDataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 });
        setCreatedInviteQr(qrDataUrl);
      } catch {
        setCreatedInviteQr(null);
      }
      await loadData();
    } else {
      if (!selectedMemberUserId) {
        setCreatingInvite(false);
        setNotice({ type: 'err', text: 'Vui lòng chọn một thành viên CLB.' });
        return;
      }
      const rateVal =
        isTopAdmin && inviteHourlyRate.trim() !== ''
          ? Math.max(0, Number(inviteHourlyRate.replace(/\D/g, '')) || 0)
          : null;
      const { error } = await db.rpc('upsert_venue_staff', {
        p_club_id: clubId,
        p_target_user_id: selectedMemberUserId,
        p_staff_role: inviteRole,
        p_display_title: inviteTitle.trim() || null,
        p_permissions_override: inviteOverrides,
        p_status: 'active',
        p_hourly_rate_vnd: rateVal,
      });
      setCreatingInvite(false);
      if (error) {
        setNotice({
          type: 'err',
          text: translateVenueStaffError(error.message) ?? error.message,
        });
        return;
      }
      setInviteOpen(false);
      resetInviteSheet();
      setNotice({ type: 'ok', text: 'Đã phân vai trò nhân sự thành công!' });
      await loadData();
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ type: 'ok', text: `Đã sao chép ${label}!` });
    } catch {
      setNotice({ type: 'err', text: 'Không thể sao chép tự động, vui lòng bôi đen copy.' });
    }
  };

  const handleSaveEdit = async () => {
    if (!editTarget || editBusy) return;
    setEditBusy(true);
    setNotice(null);
    const rateVal =
      isTopAdmin && editHourlyRate.trim() !== ''
        ? Math.max(0, Number(editHourlyRate.replace(/\D/g, '')) || 0)
        : null;
    const { error } = await db.rpc('upsert_venue_staff', {
      p_club_id: clubId,
      p_target_user_id: editTarget.user_id,
      p_staff_role: editRole,
      p_display_title: editTitle.trim() || null,
      p_permissions_override: editOverrides,
      p_status: editTarget.status,
      p_hourly_rate_vnd: rateVal,
    });
    setEditBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setEditTarget(null);
    setNotice({ type: 'ok', text: 'Đã cập nhật vai trò & quyền lẻ!' });
    await loadData();
  };

  const handleToggleStaffStatus = async (member: VenueStaffMemberRow) => {
    if (!hasVenueFeature) return;
    const nextStatus = member.status === 'active' ? 'inactive' : 'active';
    let forceClose = false;
    if (nextStatus === 'inactive' && member.active_shift) {
      const ok = window.confirm(
        `${member.display_name} đang có ca trực mở. Tạm khóa sẽ tự động đóng ca và thu hồi toàn bộ quyền ngay lập tức. Tiếp tục?`,
      );
      if (!ok) return;
      forceClose = true;
    }
    setNotice(null);
    const { error } = await db.rpc('upsert_venue_staff', {
      p_club_id: clubId,
      p_target_user_id: member.user_id,
      p_staff_role: member.staff_role,
      p_display_title: member.display_title,
      p_permissions_override: member.permissions_override,
      p_status: nextStatus,
      p_force_close_open_shift: forceClose,
    });
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setNotice({
      type: 'ok',
      text:
        nextStatus === 'inactive'
          ? `Đã tạm khóa ${member.display_name} — quyền truy cập đã bị thu hồi ngay.`
          : `Đã kích hoạt lại ${member.display_name}.`,
    });
    await loadData();
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setNotice(null);
    const { error } = await db.rpc('revoke_venue_staff_invite', {
      p_invite_id: inviteId,
    });
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setNotice({ type: 'ok', text: 'Đã thu hồi link mời.' });
    await loadData();
  };

  const handleVerifyShift = async (shiftId: string) => {
    if (!hasVenueFeature || verifyingShiftId) return;
    setVerifyingShiftId(shiftId);
    setNotice(null);
    const { error } = await db.rpc('verify_venue_shift', {
      p_shift_id: shiftId,
      p_verify_note: null,
    });
    setVerifyingShiftId(null);
    if (error) {
      setNotice({
        type: 'err',
        text: translateVenueStaffError(error.message) ?? error.message,
      });
      return;
    }
    setNotice({ type: 'ok', text: '✓ Đã duyệt bàn giao ca!' });
    await loadData();
  };

  const filteredShifts = useMemo(
    () => shifts.filter((s) => s.status === shiftFilter),
    [shifts, shiftFilter],
  );
  const activeStaffCount = staff.filter((s) => s.status === 'active').length;

  return (
    <div data-testid="venue-staff-manager" className="space-y-3">
      {/* Header + CTA */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
        <div>
          <h3 className="text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
            <Users className="h-4 w-4 text-[#C9A227]" />
            <span>Đội ngũ vận hành sân</span>
          </h3>
          <p className="text-[11px] text-slate-500">
            Tách biệt hoàn toàn khỏi danh sách thành viên &amp; VĐV CLB.
          </p>
        </div>
        {hasVenueFeature && (
          <button
            type="button"
            data-testid="open-invite-staff-btn"
            onClick={() => {
              resetInviteSheet();
              setInviteOpen(true);
            }}
            className="min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
          >
            <Plus className="h-4 w-4 text-[#C9A227]" />
            <span>Mời nhân viên</span>
          </button>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setSubTab('staff')}
          className={cn(
            'min-h-[40px] px-3.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
            subTab === 'staff'
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-white text-slate-700 border-slate-200',
          )}
        >
          Danh sách Nhân sự ({activeStaffCount})
        </button>
        <button
          type="button"
          data-testid="staff-subtab-shifts"
          onClick={() => setSubTab('shifts')}
          className={cn(
            'min-h-[40px] px-3.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 inline-flex items-center gap-1.5',
            subTab === 'shifts'
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-white text-slate-700 border-slate-200',
          )}
        >
          <span>Ca trực &amp; Bàn giao két</span>
          {pendingVerifyCount > 0 && (
            <span className="rounded-full bg-[#C81E3A] text-white px-1.5 py-0.5 text-[10px] leading-none font-extrabold tabular-nums">
              {pendingVerifyCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('invites')}
          className={cn(
            'min-h-[40px] px-3.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
            subTab === 'invites'
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-white text-slate-700 border-slate-200',
          )}
        >
          Link mời đang chờ ({invites.length})
        </button>
        {isTopAdmin && (
          <button
            type="button"
            data-testid="staff-subtab-timesheet"
            onClick={() => setSubTab('timesheet')}
            className={cn(
              'min-h-[40px] px-3.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0',
              subTab === 'timesheet'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            📅 Chấm công &amp; Lương
          </button>
        )}
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {subTab === 'timesheet' && isTopAdmin ? (
        <VenueMonthlyTimesheetTab
          clubId={clubId}
          clubSlug={clubSlug}
          clubName={clubName}
          hasVenueFeature={hasVenueFeature}
        />
      ) : loading ? (
        <div className="py-10 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tải danh sách nhân sự...
        </div>
      ) : subTab === 'staff' ? (
        staff.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-2">
            <UserPlus className="h-7 w-7 mx-auto text-slate-300" />
            <p className="text-sm font-extrabold text-[#0F172A]">Chưa có nhân viên sân nào</p>
            <p className="text-xs text-slate-500">
              Tạo link mời Zalo gửi cho Thu ngân, Phục vụ hoặc Điều phối sân nhận việc ngay.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {staff.map((m) => {
              const roleMeta = VENUE_STAFF_ROLE_META[m.staff_role];
              const overrideCount = Object.keys(m.permissions_override ?? {}).length;
              return (
                <article
                  key={m.id}
                  data-testid={`venue-staff-card-${m.user_id}`}
                  className={cn(
                    'rounded-2xl border bg-white p-3.5 space-y-2.5',
                    m.status === 'active' ? 'border-slate-200' : 'border-slate-200 bg-slate-50 opacity-75',
                  )}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-11 w-11 shrink-0 rounded-full bg-[#0F3D2E]/10 text-[#0F3D2E] font-extrabold text-sm flex items-center justify-center overflow-hidden">
                        {m.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.avatar_url} alt={m.display_name} className="h-full w-full object-cover" />
                        ) : (
                          m.display_name.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-extrabold text-[#0F172A] truncate">
                          {m.display_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold',
                              roleMeta.badgeClass,
                            )}
                          >
                            {roleMeta.emoji} {roleMeta.label}
                          </span>
                          {m.display_title && (
                            <span className="text-[11px] font-semibold text-slate-600 truncate">
                              {m.display_title}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-semibold text-slate-500">
                          {m.status === 'inactive'
                            ? '⏸ Đã tạm khóa'
                            : m.active_shift
                              ? `🟢 Đang trực từ ${formatShiftClockTimeVi(m.active_shift.clock_in_at)}`
                              : '⚪ Đang nghỉ'}
                          {overrideCount > 0 && ` • ${overrideCount} quyền lẻ`}
                          {isTopAdmin && m.hourly_rate_vnd != null && m.hourly_rate_vnd > 0 && (
                            <span className="ml-1.5 font-extrabold text-[#0F3D2E] tabular-nums">
                              • {formatVnd(m.hourly_rate_vnd)}/giờ
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>

                  {hasVenueFeature && (isTopAdmin || m.staff_role !== 'venue_manager') && (
                    <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTarget(m);
                          setEditRole(m.staff_role);
                          setEditTitle(m.display_title ?? '');
                          setEditHourlyRate(
                            m.hourly_rate_vnd != null ? String(m.hourly_rate_vnd) : '',
                          );
                          setEditOverrides({ ...(m.permissions_override ?? {}) });
                        }}
                        className="flex-1 min-h-[42px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] inline-flex items-center justify-center gap-1.5"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Sửa quyền</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleStaffStatus(m)}
                        className={cn(
                          'flex-1 min-h-[42px] rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5',
                          m.status === 'active'
                            ? 'border-rose-200 bg-rose-50 text-[#C81E3A]'
                            : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]',
                        )}
                      >
                        {m.status === 'active' ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5" />
                            <span>Tạm khóa</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5" />
                            <span>Kích hoạt lại</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : subTab === 'shifts' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: 'closed', label: `Chờ duyệt (${pendingVerifyCount})` },
                  { key: 'open', label: 'Đang trực' },
                  { key: 'verified', label: 'Đã duyệt' },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setShiftFilter(f.key)}
                  className={cn(
                    'min-h-[38px] px-3.5 rounded-full border text-xs font-bold',
                    shiftFilter === f.key
                      ? 'bg-[#C9A227]/20 text-[#0F3D2E] border-[#C9A227]'
                      : 'bg-white text-slate-600 border-slate-200',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="edit-checklist-templates-btn"
              onClick={() => setTemplateModalOpen(true)}
              className="min-h-[38px] px-3 rounded-full border border-slate-200 bg-white text-[11px] font-bold text-[#0F3D2E] hover:bg-emerald-50"
            >
              ⚙️ Sửa mẫu Checklist ca
            </button>
          </div>

          {filteredShifts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Không có ca trực nào ở trạng thái này.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredShifts.map((sh) => {
                const varianceMeta =
                  sh.cash_variance_vnd !== null ? formatCashVarianceVi(sh.cash_variance_vnd) : null;
                return (
                  <article
                    key={sh.id}
                    data-testid={`shift-audit-card-${sh.id}`}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-extrabold text-[#0F172A]">{sh.staff_name}</p>
                        <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                          {formatVnDateShort(sh.clock_in_at)} →{' '}
                          {sh.clock_out_at ? formatShiftClockTimeVi(sh.clock_out_at) : 'Đang mở'}
                        </p>
                      </div>
                      {varianceMeta ? (
                        <span
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums shrink-0',
                            varianceMeta.badgeClass,
                          )}
                        >
                          {varianceMeta.label}
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                          🟢 Đang trực
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px] tabular-nums">
                      <div>
                        <p className="text-slate-500">Đầu ca</p>
                        <p className="font-extrabold text-slate-900">{formatVnd(sh.opening_cash_vnd)}</p>
                      </div>
                      <div>
                        <p className="text-slate-500">Thu Tiền mặt</p>
                        <p className="font-extrabold text-[#0F3D2E]">{formatVnd(sh.cash_collected_vnd)}</p>
                      </div>
                      <div>
                        <p className="text-slate-500">Chi lẻ</p>
                        <p className="font-extrabold text-[#C81E3A]">{formatVnd(sh.cash_out_vnd)}</p>
                      </div>
                      <div>
                        <p className="text-slate-500">CK thu được</p>
                        <p className="font-extrabold text-sky-900">
                          {formatVnd(sh.bank_transfer_collected_vnd)}
                        </p>
                      </div>
                    </div>

                    {sh.status !== 'open' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tabular-nums">
                        <span className="text-slate-600">
                          Lý thuyết: <strong className="text-[#0F172A]">{formatVnd(sh.expected_cash_vnd ?? 0)}</strong>
                        </span>
                        <span className="text-slate-600">
                          Thực đếm: <strong className="text-[#0F3D2E]">{formatVnd(sh.counted_cash_vnd ?? 0)}</strong>
                        </span>
                      </div>
                    )}

                    {sh.handover_note && (
                      <p className="rounded-lg bg-[#FFFBEB] border border-[#C9A227]/40 px-2.5 py-1.5 text-xs text-amber-950">
                        📝 {sh.handover_note}
                      </p>
                    )}

                    {sh.checklist_summary &&
                      (sh.checklist_summary.close_total > 0 ||
                        sh.checklist_summary.items.length > 0) && (
                        <button
                          type="button"
                          onClick={() => setLightboxShift(sh)}
                          data-testid={`shift-checklist-badge-${sh.id}`}
                          className={cn(
                            'w-full min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-extrabold flex items-center justify-between gap-2 transition',
                            sh.checklist_summary.close_required_missing > 0
                              ? 'border-amber-300 bg-amber-50 text-amber-950'
                              : 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]',
                          )}
                        >
                          <span>
                            {sh.checklist_summary.close_required_missing > 0
                              ? `⚠️ Thiếu ${sh.checklist_summary.close_required_missing} mục đóng ca`
                              : `✅ Đóng ca ${sh.checklist_summary.close_done}/${sh.checklist_summary.close_total}`}
                            {sh.checklist_summary.photos_count > 0 &&
                              ` • 📷 ${sh.checklist_summary.photos_count} ảnh`}
                          </span>
                          <span className="text-[11px] underline">Xem ảnh</span>
                        </button>
                      )}

                    {sh.inventory_counts && sh.inventory_counts.items_counted > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold">
                          <span className="text-[#0F3D2E]">
                            🧊 Kiểm tủ cuối ca ({sh.inventory_counts.items_counted} món)
                          </span>
                          {sh.inventory_counts.variance_items_count > 0 ? (
                            <span className="text-[#C81E3A] tabular-nums">
                              Lệch {sh.inventory_counts.variance_items_count} món
                              {sh.inventory_counts.total_variance_value_vnd !== null &&
                                ` • ${formatVnd(sh.inventory_counts.total_variance_value_vnd)}`}
                            </span>
                          ) : (
                            <span className="text-[#165B43]">Khớp 100%</span>
                          )}
                        </div>
                        <div className="space-y-1">
                          {sh.inventory_counts.counts
                            .filter((c) => c.variance_qty !== 0)
                            .map((c) => (
                              <div
                                key={c.item_id}
                                className="flex items-center justify-between gap-2 text-[11px] tabular-nums"
                              >
                                <span className="text-slate-700 truncate">
                                  {c.item_name} ({c.system_qty} → <strong>{c.actual_qty}</strong>{' '}
                                  {c.unit_label})
                                </span>
                                <span
                                  className={cn(
                                    'font-extrabold shrink-0',
                                    c.variance_qty < 0 ? 'text-[#C81E3A]' : 'text-amber-800',
                                  )}
                                >
                                  {c.variance_qty > 0 ? `+${c.variance_qty}` : c.variance_qty}
                                  {c.variance_value_vnd !== null &&
                                    ` (${formatVnd(c.variance_value_vnd)})`}
                                  {c.adjusted && ' ✓'}
                                </span>
                              </div>
                            ))}
                        </div>
                        {sh.inventory_counts.unadjusted_count > 0 && hasVenueFeature && (
                          <button
                            type="button"
                            disabled={approvingInvShiftId === sh.id}
                            data-testid={`approve-shift-inv-btn-${sh.id}`}
                            onClick={() => void handleApproveShiftInventory(sh)}
                            className="w-full min-h-[40px] rounded-lg border border-[#0F3D2E]/30 bg-white hover:bg-[#ECFDF5] text-[#0F3D2E] text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                          >
                            {approvingInvShiftId === sh.id && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            <span>✓ Duyệt &amp; Cập nhật tồn ({sh.inventory_counts.unadjusted_count} món lệch)</span>
                          </button>
                        )}
                      </div>
                    )}

                    {sh.status === 'closed' && hasVenueFeature && (
                      <button
                        type="button"
                        disabled={verifyingShiftId === sh.id}
                        data-testid={`verify-shift-btn-${sh.id}`}
                        onClick={() => void handleVerifyShift(sh.id)}
                        className="w-full min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {verifyingShiftId === sh.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />
                        )}
                        <span>✓ Duyệt bàn giao ca</span>
                      </button>
                    )}

                    {sh.status === 'verified' && sh.verified_at && (
                      <p className="text-[11px] font-semibold text-[#165B43]">
                        ✓ Đã duyệt bởi {sh.verified_by_name ?? 'Quản lý'} lúc{' '}
                        {formatVnDateShort(sh.verified_at)}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : invites.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
          Không có link mời nào đang chờ nhận việc.
        </div>
      ) : (
        <div className="space-y-2.5">
          {invites.map((inv) => {
            const meta = VENUE_STAFF_ROLE_META[inv.staff_role];
            return (
              <div
                key={inv.id}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 flex items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold',
                      meta.badgeClass,
                    )}
                  >
                    {meta.emoji} {meta.label}
                  </span>
                  {inv.display_title && (
                    <p className="text-xs font-bold text-slate-900 truncate">{inv.display_title}</p>
                  )}
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Lượt dùng: {inv.used_count}/{inv.max_uses} • Hết hạn:{' '}
                    {formatVnDateShort(inv.expires_at)}
                  </p>
                </div>
                {hasVenueFeature && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeInvite(inv.id)}
                    className="min-h-[40px] px-3 rounded-xl border border-rose-200 bg-rose-50 text-[#C81E3A] text-xs font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Thu hồi</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* InviteVenueStaffSheet */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">
                {createdInviteUrl ? '🎉 Đã tạo Link mời Zalo' : '+ Mời nhân viên vận hành sân'}
              </h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {createdInviteUrl ? (
              <div className="space-y-4 text-center">
                {createdInviteQr && (
                  <div className="inline-flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={createdInviteQr} alt="QR mời nhân viên" className="h-44 w-44" />
                    <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-slate-600">
                      <QrCode className="h-3.5 w-3.5" /> Quét để nhận việc ngay
                    </span>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-left text-xs break-all font-mono text-slate-700">
                  {createdInviteUrl}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyText(createdInviteUrl, 'link mời')}
                    className="min-h-[48px] rounded-2xl bg-[#0F3D2E] text-white text-xs font-black inline-flex items-center justify-center gap-1.5"
                  >
                    <Copy className="h-4 w-4 text-[#C9A227]" />
                    <span>Sao chép Link</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        buildStaffInviteZaloShareText(clubName, inviteRole, createdInviteUrl),
                        'tin nhắn Zalo',
                      )
                    }
                    className="min-h-[48px] rounded-2xl bg-[#C9A227] text-[#0F3D2E] text-xs font-black inline-flex items-center justify-center gap-1.5"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Copy gửi Zalo</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setInviteMode('zalo_link')}
                    className={cn(
                      'min-h-[44px] rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5',
                      inviteMode === 'zalo_link'
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200',
                    )}
                  >
                    <Link2 className="h-4 w-4" />
                    <span>Link mời Zalo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInviteMode('club_member')}
                    className={cn(
                      'min-h-[44px] rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5',
                      inviteMode === 'club_member'
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200',
                    )}
                  >
                    <Users className="h-4 w-4" />
                    <span>Từ TV CLB</span>
                  </button>
                </div>

                {/* 4 Role Cards */}
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-700">Chọn vai trò</p>
                  <div className="grid grid-cols-2 gap-2">
                    {roleChoices.map((r) => {
                      const meta = VENUE_STAFF_ROLE_META[r];
                      const active = inviteRole === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setInviteRole(r);
                            setInviteOverrides({});
                          }}
                          className={cn(
                            'rounded-2xl border p-3 text-left transition space-y-1',
                            active
                              ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-2 ring-[#0F3D2E]/20'
                              : 'border-slate-200 bg-white hover:bg-slate-50',
                          )}
                        >
                          <p className="text-xs font-extrabold text-[#0F172A]">
                            {meta.emoji} {meta.label}
                          </p>
                          <p className="text-[10.5px] text-slate-600 leading-snug line-clamp-2">
                            {meta.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {inviteMode === 'club_member' ? (
                  <label className="block space-y-1 text-xs font-bold text-slate-700">
                    <span>Chọn thành viên CLB</span>
                    <select
                      value={selectedMemberUserId}
                      onChange={(e) => setSelectedMemberUserId(e.target.value)}
                      className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
                    >
                      <option value="">-- Chọn thành viên --</option>
                      {clubMembers.map((cm) => (
                        <option key={cm.user_id} value={cm.user_id}>
                          {cm.display_name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="block space-y-1 text-xs font-bold text-slate-700">
                    <span>Số người được dùng link (1–20)</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={inviteMaxUses}
                      onChange={(e) => setInviteMaxUses(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900 tabular-nums"
                    />
                  </label>
                )}

                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  <span>Chức danh ngắn (tùy chọn)</span>
                  <input
                    type="text"
                    value={inviteTitle}
                    onChange={(e) => setInviteTitle(e.target.value)}
                    placeholder="VD: Thu ngân ca chiều, Phục vụ quầy nước..."
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
                  />
                </label>

                {isTopAdmin && inviteMode === 'club_member' && (
                  <div className="space-y-1.5">
                    <label className="block space-y-1 text-xs font-bold text-slate-700">
                      <span>Đơn giá lương / giờ (đ)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={inviteHourlyRate}
                        onChange={(e) => setInviteHourlyRate(e.target.value.replace(/\D/g, ''))}
                        placeholder="VD: 25000"
                        className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-bold text-slate-900 tabular-nums"
                      />
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {HOURLY_RATE_PRESETS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setInviteHourlyRate(String(rate))}
                          className={cn(
                            'min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold tabular-nums',
                            Number(inviteHourlyRate || 0) === rate
                              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                              : 'bg-slate-50 text-slate-700 border-slate-200',
                          )}
                        >
                          {formatVnd(rate)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Granular Permission Override Toggles */}
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-700">Ghi đè quyền lẻ (tùy chọn)</p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {ALL_VENUE_PERMISSIONS.filter((p) => isTopAdmin || p !== 'manage_staff').map((perm) => {
                      const isDef = ROLE_DEFAULT_PERMISSIONS[inviteRole].includes(perm);
                      const checked =
                        inviteOverrides[perm] !== undefined ? Boolean(inviteOverrides[perm]) : isDef;
                      return (
                        <button
                          key={perm}
                          type="button"
                          onClick={() => setInviteOverrides(toggleOverride(inviteOverrides, inviteRole, perm))}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2 text-left"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900">
                              {VENUE_PERMISSION_META[perm].label}
                            </p>
                            <p className="text-[10.5px] text-slate-500">
                              {VENUE_PERMISSION_META[perm].description}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'h-6 w-11 shrink-0 rounded-full p-0.5 transition flex items-center',
                              checked ? 'bg-[#0F3D2E] justify-end' : 'bg-slate-300 justify-start',
                            )}
                          >
                            <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={creatingInvite}
                  data-testid="submit-invite-staff-btn"
                  onClick={() => void handleCreateInviteOrAddMember()}
                  className="w-full min-h-[52px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {creatingInvite && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {inviteMode === 'zalo_link'
                      ? 'Tạo Link mời Zalo & QR'
                      : 'Xác nhận phân vai trò'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Edit Staff Permissions Sheet */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F3D2E]">
                Sửa quyền — {editTarget.display_name}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="h-10 w-10 rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {roleChoices.map((r) => {
                const meta = VENUE_STAFF_ROLE_META[r];
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setEditRole(r)}
                    className={cn(
                      'min-h-[44px] rounded-xl border text-xs font-extrabold px-2',
                      editRole === r
                        ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                        : 'border-slate-200 bg-white text-slate-700',
                    )}
                  >
                    {meta.emoji} {meta.label}
                  </button>
                );
              })}
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Chức danh</span>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </label>

            {isTopAdmin && (
              <div className="space-y-1.5">
                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  <span>Đơn giá lương / giờ (đ)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editHourlyRate}
                    onChange={(e) => setEditHourlyRate(e.target.value.replace(/\D/g, ''))}
                    placeholder="VD: 25000"
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base font-bold text-slate-900 tabular-nums"
                  />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {HOURLY_RATE_PRESETS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setEditHourlyRate(String(rate))}
                      className={cn(
                        'min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold tabular-nums',
                        Number(editHourlyRate || 0) === rate
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200',
                      )}
                    >
                      {formatVnd(rate)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {ALL_VENUE_PERMISSIONS.filter((p) => isTopAdmin || p !== 'manage_staff').map((perm) => {
                const isDef = ROLE_DEFAULT_PERMISSIONS[editRole].includes(perm);
                const checked =
                  editOverrides[perm] !== undefined ? Boolean(editOverrides[perm]) : isDef;
                return (
                  <button
                    key={perm}
                    type="button"
                    onClick={() => setEditOverrides(toggleOverride(editOverrides, editRole, perm))}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2 text-left"
                  >
                    <span className="text-xs font-bold text-slate-900">
                      {VENUE_PERMISSION_META[perm].label}
                    </span>
                    <span
                      className={cn(
                        'h-6 w-11 shrink-0 rounded-full p-0.5 transition flex items-center',
                        checked ? 'bg-[#0F3D2E] justify-end' : 'bg-slate-300 justify-start',
                      )}
                    >
                      <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={editBusy}
              onClick={() => void handleSaveEdit()}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {editBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Lưu thay đổi quyền</span>
            </button>
          </div>
        </div>
      )}

      <VenueShiftChecklistLightbox
        open={Boolean(lightboxShift)}
        staffName={lightboxShift?.staff_name ?? ''}
        items={lightboxShift?.checklist_summary?.items ?? []}
        onClose={() => setLightboxShift(null)}
      />

      <VenueShiftChecklistTemplateModal
        open={templateModalOpen}
        clubId={clubId}
        hasVenueFeature={hasVenueFeature}
        onClose={() => setTemplateModalOpen(false)}
      />
    </div>
  );
}
