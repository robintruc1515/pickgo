'use client';

import { MoreVertical as GuestMoreIcon, Pencil as GuestPencilIcon, Trash2 as GuestTrashIcon } from 'lucide-react';
import {
  DeleteGuestPlayerModal,
  type DeleteGuestTarget,
} from '@/components/clubs/delete-guest-player-modal';
import {
  RenameGhostPlayerModal,
  type RenameGhostPlayerTarget,
} from '@/components/players/rename-ghost-player-modal';
import { canManageGuestPlayerDeletion } from '@/lib/clubs/guest-player-deletion';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { UserProfileLink } from '@/components/UserProfileLink';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  Ban,
  BarChart3,
  Calendar,
  Camera,
  Check,
  Copy,
  Crown,
  CupSoda,
  Download,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MoreHorizontal,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { buildPublicAppUrl } from '@/lib/app-url';
import { createClient } from '@/lib/supabase/client';
import { ClubLeaderboardPanel } from './club-leaderboard-panel';
import { ClubLogoUploadSheet } from './club-logo-upload-sheet';
import { ClubJoinPolicySwitch } from './club-join-policy-switch';
import { ClubRolesSheet } from './club-roles-sheet';
import { ClubFeatureGate } from './club-feature-gate';
import {
  isClubFeatureEnabled,
  type ClubEffectiveEntitlements,
} from '@/lib/clubs/club-entitlements';
import { VenueOwnerSettingsCard } from '@/components/venue/VenueOwnerSettingsCard';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';
import {
  filterActiveClubMembers,
  SUPER_ADMIN_SYSTEM_MODE_BADGE,
} from '@/lib/clubs/club-access';
import { SuperAdminClubBypassToggle } from './super-admin-club-bypass-toggle';
import type { Json } from '@/lib/supabase/database.types';
import { ClubFundPanel } from './club-fund-panel';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn, ROLE_LABELS, STATUS_LABELS } from '@/lib/utils';
import type { ClubPermissions, PermValue } from './club-options-panel';
import {
  ClubGoogleMapsLocationPicker,
  type ClubGoogleMapsLocationSource,
  type ClubGoogleMapsLocationValue,
} from './club-google-maps-location-picker';
import { buildGoogleMapsDirectionsUrl } from '@tournament-os/engine';

export interface ClubDetailInfo {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  description: string | null;
  invite_code: string | null;
  invite_link_enabled: boolean;
  require_member_approval: boolean;
  is_recruiting?: boolean;
  location_label?: string | null;
  region_city?: string | null;
  region_district?: string | null;
  home_venue_id?: string | null;
  home_venue_name?: string | null;
  home_maps_url?: string | null;
  lat?: number | null;
  lng?: number | null;
  location_source?: string | null;
  recruiting_note?: string | null;
  chat_wallpaper_url: string | null;
  permissions: ClubPermissions;
  is_venue_owner?: boolean;
  venue_operating_hours?: { open?: string; close?: string } | null;
  default_social_fee?: number | null;
}

export interface ClubTournamentItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string;
  end_date: string | null;
  location: string;
  court_count: number;
}

export interface ClubMemberRow {
  membershipId: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'pending' | 'blocked' | 'left';
  blockedReason: string | null;
  joinedAt: string;
  name: string;
  avatarUrl: string | null;
  gender?: 'male' | 'female' | 'other' | null;
  phoneNumber?: string | null;
}

const GENDER_LABELS: Record<'male' | 'female' | 'other', string> = {
  male: 'Nam',
  female: 'Nữ',
  other: 'Khác',
};

const DEFAULT_PERMS: ClubPermissions = {
  edit_club_info: 'staff_only',
  send_messages: 'all_members',
  pin_messages: 'staff_only',
  create_polls: 'all_members',
  create_activities: 'all_members',
  create_posts: 'all_members',
  invite_members: 'all_members',
};

const PERM_LABELS: Array<{ key: keyof ClubPermissions; label: string }> = [
  { key: 'edit_club_info', label: 'Sửa tên, ảnh & mô tả CLB' },
  { key: 'send_messages', label: 'Gửi tin nhắn trong nhóm chat' },
  { key: 'pin_messages', label: 'Ghim tin nhắn & bình chọn' },
  { key: 'create_polls', label: 'Tạo cuộc bình chọn mới' },
  { key: 'create_activities', label: 'Tạo lịch sinh hoạt sân' },
  { key: 'create_posts', label: 'Đăng bài lên Tường nhà CLB' },
  { key: 'invite_members', label: 'Mời thành viên mới' },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'PG';
}

export interface ClubGuestRow {
  id: string;
  name: string;
  gender: string | null;
  skill_tier: string | null;
  created_at: string;
}

export function ClubDetailClient({
  club,
  myUserId,
  myRole,
  isPlatformAdmin = false,
  superAdminClubBypassEnabled = true,
  isSystemSuperAdminMode = false,
  tournaments,
  initialMembers,
  initialGuests = [],
  initialEntitlements = null,
}: {
  club: ClubDetailInfo;
  myUserId: string;
  myRole: 'owner' | 'admin' | 'member';
  isPlatformAdmin?: boolean;
  superAdminClubBypassEnabled?: boolean;
  isSystemSuperAdminMode?: boolean;
  tournaments: ClubTournamentItem[];
  initialMembers: ClubMemberRow[];
  initialGuests?: ClubGuestRow[];
  initialEntitlements?: ClubEffectiveEntitlements | null;
}) {
  const router = useRouter();
  const supabase = createClient();

  const isOwner = myRole === 'owner';
  const isStaff = myRole === 'owner' || myRole === 'admin';
  const hasVenueFeature = isClubFeatureEnabled(initialEntitlements, 'venue_court_management');
  const perms = club.permissions ?? DEFAULT_PERMS;
  const canInvite = isStaff || perms.invite_members === 'all_members';
  const canEditInfo = isStaff || perms.edit_club_info === 'all_members';

  const [tab, setTab] = useState<'members' | 'fund' | 'leaderboard' | 'tournaments' | 'settings'>('members');
  const [members, setMembers] = useState<ClubMemberRow[]>(initialMembers);
  const [memberFilter, setMemberFilter] = useState<'active' | 'blocked'>('active');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [clubLogoUrl, setClubLogoUrl] = useState<string | null>(club.logo_url);
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [logoSheetOpen, setLogoSheetOpen] = useState(false);

  // Invite Sheet state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteTab, setInviteTab] = useState<'qr' | 'email'>('qr');
  const [inviteCode, setInviteCode] = useState(club.invite_code ?? '');
  const [inviteEnabled, setInviteEnabled] = useState(club.invite_link_enabled);
  const [requireApproval, setRequireApproval] = useState(club.require_member_approval);
  const [regenLoading, setRegenLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteEmailRole, setInviteEmailRole] = useState<'member' | 'admin'>('member');
  const [invitingEmail, setInvitingEmail] = useState(false);
  const [emailNotFoundZalo, setEmailNotFoundZalo] = useState(false);

  // Member action Bottom Sheet
  const [selectedMember, setSelectedMember] = useState<ClubMemberRow | null>(null);
  const [actionMode, setActionMode] = useState<'menu' | 'confirm_remove' | 'confirm_block'>('menu');
  const [actionReason, setActionReason] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);

  // Settings state
  const [clubName, setClubName] = useState(club.name);
  const [clubDesc, setClubDesc] = useState(club.description ?? '');
  const [isRecruiting, setIsRecruiting] = useState(club.is_recruiting ?? true);
  const [locationLabel, setLocationLabel] = useState(club.location_label ?? '');
  const [clubLocation, setClubLocation] = useState<ClubGoogleMapsLocationValue>({
    regionCity: club.region_city ?? '',
    regionDistrict: club.region_district ?? '',
    locationLabel: club.location_label ?? '',
    homeVenueId: club.home_venue_id ?? null,
    homeVenueName: club.home_venue_name ?? '',
    homeMapsUrl: club.home_maps_url ?? '',
    lat: typeof club.lat === 'number' ? club.lat : null,
    lng: typeof club.lng === 'number' ? club.lng : null,
    locationSource:
      club.location_source === 'gps' ||
      club.location_source === 'google_maps' ||
      club.location_source === 'venue' ||
      club.location_source === 'region_centroid'
        ? (club.location_source as ClubGoogleMapsLocationSource)
        : 'manual',
  });
  const [mapsSheetOpen, setMapsSheetOpen] = useState(false);
  const [recruitingNote, setRecruitingNote] = useState(club.recruiting_note ?? '');
  const [clubPerms, setClubPerms] = useState<ClubPermissions>(perms);
  const [savingSettings, setSavingSettings] = useState(false);

  // Danger Zone: Transfer & Delete
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingClub, setDeletingClub] = useState(false);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [archivingClub, setArchivingClub] = useState(false);
  const [rolesSheetMember, setRolesSheetMember] = useState<ClubMemberRow | null>(null);

  const activeMembers = useMemo(() => filterActiveClubMembers(members), [members]);
  const pendingMembers = useMemo(() => members.filter((m) => m.status === 'pending'), [members]);
  const blockedMembers = useMemo(() => members.filter((m) => m.status === 'blocked'), [members]);

  const ownerList = useMemo(() => activeMembers.filter((m) => m.role === 'owner'), [activeMembers]);
  const adminList = useMemo(() => activeMembers.filter((m) => m.role === 'admin'), [activeMembers]);
  const regularList = useMemo(() => activeMembers.filter((m) => m.role === 'member'), [activeMembers]);

  const joinUrl = inviteCode ? buildPublicAppUrl(`/join/${inviteCode}`) : '';

  const qrUrl = joinUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(joinUrl)}`
    : '';

  const showToast = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3500);
  };

  const canManageMember = (m: ClubMemberRow): boolean => {
    if (m.userId === myUserId || m.role === 'owner') return false;
    if (isOwner) return true;
    if (myRole === 'admin' && m.role === 'member') return true;
    return false;
  };

  const [guests, setGuests] = useState<ClubGuestRow[]>(initialGuests);
  const [guestActionTarget, setGuestActionTarget] = useState<ClubGuestRow | null>(null);
  const [deleteGuestTarget, setDeleteGuestTarget] = useState<DeleteGuestTarget | null>(null);
  const [renameGhostTarget, setRenameGhostTarget] = useState<RenameGhostPlayerTarget | null>(null);
  const canDeleteGuests = canManageGuestPlayerDeletion({
    role: myRole,
    isPlatformAdmin,
  });

  // --- Invite actions ---
  const handleCopyInviteLink = async () => {
    if (!joinUrl) return;
    await navigator.clipboard.writeText(joinUrl);
    showToast('Đã sao chép link mời vào CLB.');
  };

  const handleShareZalo = async () => {
    if (!joinUrl) return;
    const text = `Mời bạn tham gia ${club.name} trên PickGo: ${joinUrl}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: club.name, text, url: joinUrl });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await navigator.clipboard.writeText(text);
    showToast('Đã sao chép lời mời kèm link để dán gửi qua Zalo!');
  };

  const handleDownloadQr = async () => {
    if (!qrUrl) return;
    try {
      const res = await fetch(qrUrl);
      const blob = await res.blob();
      const obj = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = obj;
      a.download = `qr-moi-${club.slug || club.id}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(obj), 1000);
    } catch {
      window.open(qrUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleRegenerateCode = async () => {
    setRegenLoading(true);
    const { data, error } = await supabase.rpc('regenerate_club_invite_code', {
      p_club_id: club.id,
    });
    setRegenLoading(false);
    if (error) {
      showToast(`Lỗi tạo mã mới: ${error.message}`, 'err');
      return;
    }
    const nextCode = (data as { invite_code?: string } | null)?.invite_code;
    if (nextCode) setInviteCode(nextCode);
    showToast('Đã tạo lại mã mời CLB mới.');
  };

  const handlePolicyUpdated = (nextVal: boolean, approvedPendingCount: number) => {
    setRequireApproval(nextVal);
    if (approvedPendingCount > 0) {
      setMembers((prev) =>
        prev.map((m) =>
          m.status === 'pending'
            ? { ...m, status: 'active', role: 'member' }
            : m,
        ),
      );
    }
    showToast(
      nextVal
        ? 'Đã bật chế độ Cần duyệt thành viên mới.'
        : approvedPendingCount > 0
          ? `Đã mở Vào tự do và duyệt ${approvedPendingCount} đơn đang chờ.`
          : 'Đã bật chế độ Vào tự do cho thành viên mới.',
    );
    router.refresh();
  };

  const handleInviteByEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInvitingEmail(true);
    setEmailNotFoundZalo(false);
    const { data, error } = await supabase.rpc('invite_club_member_by_email', {
      p_club_id: club.id,
      p_email: inviteEmail.trim(),
      p_role: isOwner ? inviteEmailRole : 'member',
    });
    setInvitingEmail(false);
    if (error) {
      showToast(`Không thể thêm: ${error.message}`, 'err');
      return;
    }
    const res = data as { status?: string; display_name?: string } | null;
    if (res?.status === 'USER_NOT_FOUND') {
      setEmailNotFoundZalo(true);
      return;
    }
    if (res?.status === 'already_member') {
      showToast(`${res.display_name || inviteEmail} đã là thành viên CLB.`);
      return;
    }
    setInviteEmail('');
    showToast(`Đã thêm ${res?.display_name || 'thành viên'} vào CLB!`);
    router.refresh();
  };

  // --- Pending Approval ---
  const handleApproveReject = async (userId: string, approve: boolean) => {
    const { error } = await supabase.rpc('approve_or_reject_member', {
      p_club_id: club.id,
      p_user_id: userId,
      p_action: approve ? 'approve' : 'reject',
    });
    if (error) {
      showToast(`Lỗi xử lý: ${error.message}`, 'err');
      return;
    }
    setMembers((prev) =>
      approve
        ? prev.map((m) => (m.userId === userId ? { ...m, status: 'active' } : m))
        : prev.filter((m) => m.userId !== userId),
    );
    showToast(approve ? 'Đã duyệt thành viên mới.' : 'Đã từ chối yêu cầu.');
  };

  // --- Member Role / Remove / Block ---
  const handleSetRole = async (m: ClubMemberRow, role: 'admin' | 'member') => {
    setMemberBusy(true);
    const { error } = await supabase.rpc('set_club_member_role', {
      p_club_id: club.id,
      p_target_user_id: m.userId,
      p_new_role: role,
    });
    setMemberBusy(false);
    if (error) {
      showToast(`Lỗi đổi vai trò: ${error.message}`, 'err');
      return;
    }
    setMembers((prev) => prev.map((x) => (x.userId === m.userId ? { ...x, role } : x)));
    setSelectedMember(null);
    showToast(`Đã cập nhật vai trò cho ${m.name}.`);
  };

  const handleMemberAction = async (action: 'remove' | 'block' | 'unblock', target: ClubMemberRow) => {
    setMemberBusy(true);
    const { error } = await supabase.rpc('block_or_unblock_club_member', {
      p_club_id: club.id,
      p_target_user_id: target.userId,
      p_action: action,
      p_reason: actionReason.trim() || null,
    });
    setMemberBusy(false);
    if (error) {
      showToast(`Lỗi thao tác: ${error.message}`, 'err');
      return;
    }
    if (action === 'remove') {
      setMembers((prev) =>
        prev.map((x) => (x.userId === target.userId ? { ...x, status: 'left', role: 'member' } : x)),
      );
      showToast(`Đã mời ${target.name} ra khỏi CLB (lịch sử đấu được giữ nguyên).`);
    } else if (action === 'block') {
      setMembers((prev) =>
        prev.map((x) =>
          x.userId === target.userId
            ? { ...x, status: 'blocked', role: 'member', blockedReason: actionReason.trim() || null }
            : x,
        ),
      );
      showToast(`Đã mời ra & chặn ${target.name} khỏi CLB.`);
    } else {
      setMembers((prev) =>
        prev.map((x) =>
          x.userId === target.userId ? { ...x, status: 'active', blockedReason: null } : x,
        ),
      );
      showToast(`Đã bỏ chặn ${target.name}.`);
    }
    setSelectedMember(null);
    setActionMode('menu');
    setActionReason('');
  };

  // --- Club Settings & Danger Zone ---
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    const { error } = await supabase.rpc('update_club_settings', {
      p_club_id: club.id,
      p_name: clubName.trim(),
      p_description: clubDesc.trim() || null,
      p_invite_link_enabled: inviteEnabled,
      p_require_member_approval: null,
      p_permissions: isStaff ? (clubPerms as unknown as Json) : null,
      p_is_recruiting: isStaff ? isRecruiting : null,
      p_location_label: canEditInfo
        ? (clubLocation.locationLabel.trim() || locationLabel.trim())
        : null,
      p_recruiting_note: canEditInfo ? recruitingNote.trim() : null,
    });
    if (error) {
      setSavingSettings(false);
      showToast(`Lỗi lưu cài đặt: ${error.message}`, 'err');
      return;
    }
    if (isStaff) {
      const { error: locErr } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ error: { message: string } | null }>;
        }
      ).rpc('update_club_location', {
        p_club_id: club.id,
        p_region_city: clubLocation.regionCity.trim() || null,
        p_region_district: clubLocation.regionDistrict.trim() || null,
        p_location_label: clubLocation.locationLabel.trim() || locationLabel.trim() || null,
        p_home_venue_id: clubLocation.homeVenueId,
        p_home_venue_name: clubLocation.homeVenueName.trim() || null,
        p_home_maps_url: clubLocation.homeMapsUrl.trim() || null,
        p_lat: clubLocation.lat,
        p_lng: clubLocation.lng,
        p_location_source: clubLocation.locationSource,
      });
      if (locErr) {
        setSavingSettings(false);
        showToast(`Đã lưu cài đặt nhưng lỗi cập nhật định vị: ${locErr.message}`, 'err');
        return;
      }
    }
    setSavingSettings(false);
    showToast('Đã lưu cài đặt & định vị CLB.');
    router.refresh();
  };

  const handleTransferOwnership = async () => {
    if (!transferTargetId) return;
    setTransferring(true);
    const { error } = await supabase.rpc('transfer_club_ownership', {
      p_club_id: club.id,
      p_new_owner_id: transferTargetId,
    });
    setTransferring(false);
    if (error) {
      showToast(`Lỗi chuyển quyền: ${error.message}`, 'err');
      return;
    }
    showToast('Đã chuyển quyền Chủ CLB thành công.');
    router.refresh();
  };

  const handleDeleteClub = async () => {
    if (confirmDeleteName.trim() !== club.name.trim()) return;
    setDeletingClub(true);
    const { error } = await supabase.rpc('delete_club_safely', {
      p_club_id: club.id,
      p_confirm_name: confirmDeleteName.trim(),
      p_reason: deleteReason.trim() || null,
    });
    setDeletingClub(false);
    if (error) {
      showToast(error.message, 'err');
      return;
    }
    setDeleteModalOpen(false);
    showToast('Đã xóa CLB an toàn.');
    router.push('/clubs');
    router.refresh();
  };

  const handleArchiveClub = async () => {
    setArchivingClub(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('archive_club_safely', {
      p_club_id: club.id,
      p_reason: archiveReason.trim() || null,
    });
    setArchivingClub(false);
    if (error) {
      showToast(error.message, 'err');
      return;
    }
    setArchiveModalOpen(false);
    showToast('Đã lưu trữ CLB an toàn (lịch sử & quỹ CLB vẫn được giữ nguyên).');
    router.push('/clubs');
    router.refresh();
  };

  const handleLeaveClub = async () => {
    if (!window.confirm(`Bạn có chắc chắn muốn rời CLB "${club.name}"? Lịch sử tham gia và thành tích đã xác minh vẫn được giữ nguyên.`)) {
      return;
    }
    const res = await fetch(`/api/clubs/${club.id}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      showToast(json.error ?? 'Không thể rời CLB.', 'err');
      return;
    }
    showToast('Đã rời CLB an toàn.');
    router.push('/clubs');
    router.refresh();
  };

  const renderMemberRow = (m: ClubMemberRow) => {
    const manageable = canManageMember(m);
    return (
      <div
        key={m.membershipId}
        className="flex w-full items-center justify-between gap-3 rounded-none border-x-0 border-t-0 border-b border-slate-100 bg-white px-3.5 py-3 md:rounded-2xl md:border md:border-[#E5E7EB] md:p-3.5 md:shadow-sm"
      >
        <UserProfileLink userId={m.userId} className="flex min-w-0 flex-1 items-center gap-3">
          {m.avatarUrl ? (
            <img
              src={resolveMediaUrl(m.avatarUrl) ?? m.avatarUrl}
              alt={m.name}
              className="h-11 w-11 shrink-0 rounded-full border border-[#C9A227]/60 object-cover"
            />
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] text-xs font-extrabold text-[#0F3D2E] ring-1 ring-[#C9A227]/50">
              {getInitials(m.name)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-bold text-[#0F172A] hover:underline">{m.name}</span>
              {m.gender && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {GENDER_LABELS[m.gender]}
                </span>
              )}
              {m.role === 'owner' && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                  <KeyRound className="h-3 w-3 text-[#C9A227]" /> Chủ CLB
                </span>
              )}
              {m.role === 'admin' && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                  <ShieldCheck className="h-3 w-3 text-slate-500" /> Phó nhóm
                </span>
              )}
            </div>
            <p className="text-xs text-[#64748B]">
              {m.status === 'blocked'
                ? `Đã chặn${m.blockedReason ? ` • ${m.blockedReason}` : ''}`
                : `Tham gia ${new Date(m.joinedAt).toLocaleDateString('vi-VN')}`}
            </p>
            {isStaff && m.phoneNumber && (
              <a
                href={`tel:${m.phoneNumber}`}
                onClick={(e) => e.stopPropagation()}
                className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200/80 hover:bg-amber-100"
                title="Số điện thoại bảo mật (chỉ Chủ CLB / Phó nhóm nhìn thấy)"
              >
                <Lock className="h-3 w-3 text-amber-600" />
                <Phone className="h-3 w-3 text-amber-700" />
                <span>{m.phoneNumber}</span>
              </a>
            )}
          </div>
        </UserProfileLink>

        {m.status === 'blocked' && isStaff ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={memberBusy}
            onClick={(e) => {
              e.stopPropagation();
              void handleMemberAction('unblock', m);
            }}
            className="min-h-[44px] shrink-0 rounded-xl border-[#0F3D2E] text-xs font-semibold text-[#0F3D2E]"
          >
            Bỏ chặn
          </Button>
        ) : (
          manageable && (
            <button
              type="button"
              aria-label={`Quản lý ${m.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedMember(m);
                setActionMode('menu');
                setActionReason('');
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-[#0F3D2E]"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          )
        )}
      </div>
    );
  };

  return (
    <div className="w-full bg-[#F8F9FA] pb-8 md:pb-16">
      {/* 1. Full-Bleed Nordic Sporty Christmas Header */}
      <div className="relative w-full overflow-hidden rounded-none md:rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 pt-6 pb-5 text-white md:shadow-md">
        <ChristmasFairyLights />
        <FestiveWarmGlow />
        <ChristmasHollyCorner position="bottom-right" />
        {/* Subtle Pickleball court watermark */}
        <svg
          aria-hidden
          viewBox="0 0 240 120"
          className="pointer-events-none absolute -right-8 top-0 h-full w-60 opacity-[0.07]"
          fill="none"
        >
          <rect x="10" y="10" width="220" height="100" stroke="#C9A227" strokeWidth="2" />
          <line x1="120" y1="10" x2="120" y2="110" stroke="#C9A227" strokeWidth="2" />
          <line x1="80" y1="10" x2="80" y2="110" stroke="#C9A227" strokeWidth="1.5" />
          <line x1="160" y1="10" x2="160" y2="110" stroke="#C9A227" strokeWidth="1.5" />
        </svg>

        <div className="relative z-10 mx-auto max-w-4xl space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              {isStaff ? (
                <button
                  type="button"
                  onClick={() => setLogoSheetOpen(true)}
                  aria-label="Đổi logo CLB"
                  className="relative flex min-h-[56px] min-w-[56px] h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#C9A227] bg-[#09241B] shadow transition hover:scale-[1.03] focus:outline-none"
                >
                  {clubLogoUrl && !logoLoadError ? (
                    <img
                      src={resolveMediaUrl(clubLogoUrl) ?? clubLogoUrl}
                      alt={clubName}
                      onError={() => setLogoLoadError(true)}
                      className="h-full w-full rounded-full bg-white object-cover"
                    />
                  ) : (
                    <span className="text-base font-black text-[#C9A227]">
                      {getInitials(clubName)}
                    </span>
                  )}
                  <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0F3D2E] bg-[#C9A227] text-[#0F172A] shadow">
                    <Camera className="h-3 w-3" />
                  </span>
                </button>
              ) : clubLogoUrl && !logoLoadError ? (
                <img
                  src={resolveMediaUrl(clubLogoUrl) ?? clubLogoUrl}
                  alt={clubName}
                  onError={() => setLogoLoadError(true)}
                  className="h-14 w-14 shrink-0 rounded-full border-2 border-[#C9A227] bg-white object-cover shadow"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#C9A227] bg-[#09241B] text-base font-black text-[#C9A227] shadow">
                  {getInitials(clubName)}
                </div>
              )}

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-lg font-extrabold tracking-tight text-white sm:text-xl">
                    {club.name}
                  </h1>
                  {isSystemSuperAdminMode ? (
                    <span
                      data-testid="super-admin-system-mode-badge"
                      className="inline-flex max-w-full items-center gap-1 rounded-2xl bg-[#FEF3C7] px-2.5 py-1 text-left text-[11px] font-extrabold leading-snug text-[#0F3D2E] whitespace-normal"
                    >
                      {SUPER_ADMIN_SYSTEM_MODE_BADGE}
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                      {ROLE_LABELS[myRole] ?? myRole}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs font-medium text-emerald-100/85">
                  {activeMembers.length} thành viên • {tournaments.length} giải đấu
                </p>
                {clubLocation.lat != null && clubLocation.lng != null && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex max-w-[200px] items-center gap-1 truncate rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      <MapPin className="h-3 w-3 shrink-0 text-[#C9A227]" />
                      <span className="truncate">
                        {clubLocation.homeVenueName ||
                          [clubLocation.regionDistrict, clubLocation.regionCity].filter(Boolean).join(', ') ||
                          clubLocation.locationLabel}
                      </span>
                    </span>
                    <a
                      href={
                        clubLocation.homeMapsUrl ||
                        buildGoogleMapsDirectionsUrl(clubLocation.lat, clubLocation.lng)
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0F172A] hover:bg-[#D4AF37]"
                    >
                      <span>🗺️ Chỉ đường</span>
                    </a>
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Link
                href={`/clubs/${club.id}/stats`}
                aria-label="Thống kê CLB"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white hover:bg-white/20"
              >
                <BarChart3 className="h-5 w-5" />
              </Link>
              {!isSystemSuperAdminMode && (
                <button
                  type="button"
                  onClick={handleLeaveClub}
                  title="Rời CLB"
                  className="flex h-11 items-center justify-center rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white hover:bg-red-500/80"
                >
                  Rời CLB
                </button>
              )}
            </div>
          </div>

          {isStaff && (clubLocation.lat == null || clubLocation.lng == null) && (
            <div
              data-testid="club-missing-location-banner"
              className="flex flex-col gap-2.5 rounded-2xl border border-[#C9A227] bg-[#FFFBEB] p-3.5 text-[#0F3D2E] shadow-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-xs font-bold leading-relaxed text-[#78350F]">
                📍 CLB chưa có định vị sân sinh hoạt — Gắn địa chỉ Google Maps để người chơi mới ở gần tìm thấy CLB của bạn.
              </p>
              <Button
                type="button"
                onClick={() => setMapsSheetOpen(true)}
                className="min-h-[42px] shrink-0 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43]"
              >
                Gắn Google Maps ngay
              </Button>
            </div>
          )}

          {isPlatformAdmin && (
            <div
              data-testid="club-hero-super-admin-toggle-banner"
              className="rounded-2xl border border-[#C9A227]/45 bg-[#FFFBEB] px-3 py-2.5 text-[#0F3D2E] shadow-2xs space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <span className="font-extrabold">🛡️ Chế độ Super Admin</span>
                {isSystemSuperAdminMode && (
                  <span className="font-semibold text-slate-600">
                    Không tính vào sĩ số TV CLB
                  </span>
                )}
              </div>
              <SuperAdminClubBypassToggle
                variant="inline"
                initialEnabled={superAdminClubBypassEnabled}
                onToast={(kind, msg) =>
                  showToast(msg, kind === 'error' ? 'err' : 'ok')
                }
              />
            </div>
          )}

          {/* 2 Compact Action Buttons (min-h-[48px]) */}
          {(canInvite || isStaff) && (
            <div className="grid grid-cols-2 gap-2.5">
              {canInvite && (
                <Button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="min-h-[48px] w-full rounded-xl bg-white text-sm font-bold text-[#0F3D2E] shadow-sm hover:bg-[#FEF3C7]"
                >
                  <UserPlus className="mr-1.5 h-4 w-4" />
                  Mời thành viên
                </Button>
              )}
              {isStaff && (
                <Link href={`/clubs/${club.id}/tournaments/new`} className="w-full">
                  <Button
                    type="button"
                    className="min-h-[48px] w-full rounded-xl border border-white/25 bg-[#165B43] text-sm font-bold text-white hover:bg-[#1a6b4f]"
                  >
                    <Plus className="mr-1.5 h-4 w-4" />
                    Tạo giải mới
                  </Button>
                </Link>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. Single-Row Horizontally Scrollable Pill Tabs */}
      <div className="sticky top-[calc(3.25rem+env(safe-area-inset-top))] z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl gap-2 overflow-x-auto px-3 md:px-4 py-2.5 no-scrollbar">
          <button
            type="button"
            onClick={() => setTab('members')}
            className={cn(
              'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs transition-all',
              tab === 'members'
                ? 'bg-[#0F3D2E] font-semibold text-white shadow-sm'
                : 'border border-[#E5E7EB] bg-white font-medium text-[#475569]',
            )}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Thành viên ({activeMembers.length})</span>
            {pendingMembers.length > 0 && (
              <span className="ml-0.5 rounded-full bg-[#C81E3A] px-1.5 py-0.5 text-[10px] font-bold text-white">
                {pendingMembers.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('fund')}
            className={cn(
              'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs transition-all',
              tab === 'fund'
                ? 'bg-[#0F3D2E] font-semibold text-white shadow-sm'
                : 'border border-[#E5E7EB] bg-white font-medium text-[#475569]',
            )}
          >
            <span>Quỹ CLB &amp; QR</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('leaderboard')}
            className={cn(
              'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs transition-all',
              tab === 'leaderboard'
                ? 'bg-[#0F3D2E] font-semibold text-white shadow-sm'
                : 'border border-[#E5E7EB] bg-white font-medium text-[#475569]',
            )}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            <span>BXH CLB</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('tournaments')}
            className={cn(
              'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs transition-all',
              tab === 'tournaments'
                ? 'bg-[#0F3D2E] font-semibold text-white shadow-sm'
                : 'border border-[#E5E7EB] bg-white font-medium text-[#475569]',
            )}
          >
            <Trophy className="h-3.5 w-3.5" />
            <span>Giải đấu ({tournaments.length})</span>
          </button>

          <Link
            href={`/clubs/${club.id}/water-matches`}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#C9A227]/50 bg-[#FEF3C7]/75 px-4 text-xs font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]"
          >
            <CupSoda className="h-3.5 w-3.5 text-[#B45309]" />
            <span>Kèo nước</span>
          </Link>

          {((hasVenueFeature && club.is_venue_owner) ||
            isPlatformAdmin ||
            (isStaff && club.is_venue_owner)) && (
            <Link
              href={`/clubs/${club.slug || club.id}/courts`}
              data-testid="club-tab-venue-courts"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#0F3D2E]/30 bg-[#ECFDF5] px-4 text-xs font-bold text-[#0F3D2E] hover:bg-[#0F3D2E] hover:text-white transition"
            >
              <span>🏟️ Sân &amp; Xé vé</span>
            </Link>
          )}

          {isStaff && (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs transition-all',
                tab === 'settings'
                  ? 'bg-[#0F3D2E] font-semibold text-white shadow-sm'
                  : 'border border-[#E5E7EB] bg-white font-medium text-[#475569]',
              )}
            >
              <span>Cài đặt CLB</span>
            </button>
          )}
        </div>
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div className="mx-auto mt-3 max-w-4xl px-4">
          <div
            className={cn(
              'flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold shadow-sm',
              toast.type === 'ok'
                ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                : 'border-red-200 bg-red-50 text-[#C81E3A]',
            )}
          >
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="mx-auto max-w-4xl space-y-2 md:space-y-4 px-0 md:px-4 pt-0 md:pt-4">
        {/* TAB 1: MEMBERS */}
        {tab === 'members' && (
          <div className="space-y-2 md:space-y-4">
            {/* Pending Requests */}
            {isStaff && pendingMembers.length > 0 && (
              <div className="w-full space-y-2 rounded-none border-x-0 border-b border-[#C81E3A]/30 bg-white px-3.5 py-3.5 md:rounded-2xl md:border md:p-4 md:shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Yêu cầu chờ duyệt ({pendingMembers.length})
                  </h3>
                  <span className="rounded-full bg-[#C81E3A] px-2 py-0.5 text-[10px] font-bold text-white">
                    Mới
                  </span>
                </div>
                <div className="space-y-2">
                  {pendingMembers.map((pm) => (
                    <div
                      key={pm.membershipId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-[#F8F9FA] p-2.5"
                    >
                      <UserProfileLink userId={pm.userId} className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[#0F172A] hover:underline">
                            {pm.name}
                          </span>
                          {pm.gender && (
                            <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {GENDER_LABELS[pm.gender]}
                            </span>
                          )}
                        </div>
                        {pm.phoneNumber && (
                          <a
                            href={`tel:${pm.phoneNumber}`}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline"
                          >
                            <Lock className="h-3 w-3 text-amber-600" />
                            <Phone className="h-3 w-3 text-amber-700" />
                            <span>{pm.phoneNumber}</span>
                          </a>
                        )}
                      </UserProfileLink>
                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void handleApproveReject(pm.userId, true)}
                          className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43]"
                        >
                          Duyệt
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleApproveReject(pm.userId, false)}
                          className="min-h-[44px] rounded-xl border-slate-300 px-3 text-xs font-semibold text-slate-600"
                        >
                          Từ chối
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Sub-filter: Active vs Blocked */}
            {isStaff && blockedMembers.length > 0 && (
              <div className="flex gap-2 px-3 pt-2 md:p-0">
                <button
                  type="button"
                  onClick={() => setMemberFilter('active')}
                  className={cn(
                    'min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold',
                    memberFilter === 'active'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'border border-slate-200 bg-white text-slate-600',
                  )}
                >
                  Đang hoạt động ({activeMembers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMemberFilter('blocked')}
                  className={cn(
                    'min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold',
                    memberFilter === 'blocked'
                      ? 'bg-[#C81E3A] text-white'
                      : 'border border-slate-200 bg-white text-slate-600',
                  )}
                >
                  Đã chặn ({blockedMembers.length})
                </button>
              </div>
            )}

            {memberFilter === 'blocked' ? (
              <div className="space-y-0 md:space-y-2">{blockedMembers.map(renderMemberRow)}</div>
            ) : (
              <div className="space-y-2 md:space-y-4">
                {ownerList.length > 0 && (
                  <div className="space-y-0 md:space-y-2">
                    <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:p-0 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Chủ CLB ({ownerList.length})
                    </p>
                    {ownerList.map(renderMemberRow)}
                  </div>
                )}
                {adminList.length > 0 && (
                  <div className="space-y-0 md:space-y-2">
                    <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:p-0 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Phó nhóm ({adminList.length})
                    </p>
                    {adminList.map(renderMemberRow)}
                  </div>
                )}
                <div className="space-y-0 md:space-y-2">
                  <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:p-0 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    Thành viên ({regularList.length})
                  </p>
                  {regularList.length === 0 ? (
                    <p className="w-full rounded-none border-b border-slate-200 bg-white p-6 text-center text-sm text-slate-500 md:rounded-2xl md:border md:border-dashed">
                      Chưa có thành viên khác. Hãy mời bạn bè tham gia CLB!
                    </p>
                  ) : (
                    regularList.map(renderMemberRow)
                  )}
                </div>

                {guests.length > 0 && (
                  <div className="space-y-0 md:space-y-2">
                    <p className="px-3.5 py-2 bg-slate-50/90 border-b border-slate-100 md:bg-transparent md:border-0 md:p-0 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Khách / Chưa có app ({guests.length})
                    </p>
                    {guests.map((guest) => {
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
                          className="flex w-full items-center justify-between gap-3 rounded-none border-b border-slate-100 bg-white px-3.5 py-3 md:rounded-2xl md:border md:border-slate-200 md:px-4"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-xs font-extrabold text-amber-800">
                              {getInitials(guest.name)}
                            </div>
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
                          </div>
                          {canDeleteGuests && (
                            <button
                              type="button"
                              onClick={() => setGuestActionTarget(guest)}
                              aria-label={`Tùy chọn cho ${guest.name}`}
                              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                            >
                              <GuestMoreIcon className="h-5 w-5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: FUND & QR */}
        {tab === 'fund' && (
          <div className="px-3 pt-3 md:p-0">
            <ClubFundPanel clubId={club.id} isAdmin={isStaff} />
          </div>
        )}

        {/* TAB 3: TOURNAMENTS */}
        {tab === 'leaderboard' && (
          <div className="px-3 pt-3 md:p-0">
            <ClubFeatureGate
              clubId={club.id}
              feature="club_leaderboard_balanced_pairs"
              allowReadOnlyHistory={true}
              historyButtonLabel="Xem BXH mùa cũ (chỉ đọc)"
            >
              <ClubLeaderboardPanel clubId={club.id} isStaff={isStaff} />
            </ClubFeatureGate>
          </div>
        )}

        {tab === 'tournaments' && (
          <div className="divide-y-[6px] divide-slate-100 md:divide-y-0 md:space-y-3">
            {tournaments.length === 0 ? (
              <div className="w-full rounded-none border-x-0 border-b border-[#E5E7EB] bg-white p-8 text-center md:rounded-2xl md:border md:shadow-sm">
                <Trophy className="mx-auto mb-3 h-10 w-10 text-slate-300" />
                <p className="text-sm text-slate-500">Chưa có giải đấu nào trong CLB này.</p>
                {isStaff && (
                  <Link href={`/clubs/${club.id}/tournaments/new`}>
                    <Button className="mt-4 min-h-[48px] rounded-xl bg-[#0F3D2E] px-5 text-white hover:bg-[#165B43]">
                      <Plus className="mr-1.5 h-4 w-4" /> Tạo giải đầu tiên
                    </Button>
                  </Link>
                )}
              </div>
            ) : (
              tournaments.map((t) => (
                <Link
                  key={t.id}
                  href={`/tournaments/${t.id}`}
                  className="block w-full rounded-none border-x-0 border-b border-slate-100 bg-white px-3.5 py-3.5 md:rounded-2xl md:border md:border-[#E5E7EB] md:p-4 md:shadow-sm transition md:hover:border-[#0F3D2E]/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-bold text-[#0F172A]">{t.name}</h3>
                    <Badge variant={statusVariant(t.status)}>
                      {STATUS_LABELS[t.status] ?? t.status}
                    </Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs text-[#64748B]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" />
                      {t.start_date}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {t.location}
                    </span>
                    <span>{t.court_count} sân</span>
                  </div>
                </Link>
              ))
            )}
          </div>
        )}

        {/* TAB 4: SETTINGS & DANGER ZONE */}
        {tab === 'settings' && isStaff && (
          <div className="space-y-4 px-3 pt-3 md:p-0">
            <VenueOwnerSettingsCard
              clubId={club.id}
              initialIsVenueOwner={Boolean(club.is_venue_owner)}
              initialOperatingHours={club.venue_operating_hours ?? null}
              initialDefaultSocialFee={Number(club.default_social_fee ?? 50000)}
              initialEntitlements={initialEntitlements}
              canToggle={myRole === 'owner' || isPlatformAdmin}
              onUpdated={() => router.refresh()}
            />
            <form
              onSubmit={handleSaveSettings}
              className="space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm"
            >
              <h3 className="text-base font-bold text-[#0F172A]">Thông tin &amp; Quyền hạn CLB</h3>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F8F9FA] p-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#C9A227] bg-[#0F3D2E] text-xs font-black text-[#C9A227]">
                    {clubLogoUrl && !logoLoadError ? (
                      <img
                        src={resolveMediaUrl(clubLogoUrl) ?? clubLogoUrl}
                        alt={clubName}
                        onError={() => setLogoLoadError(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{getInitials(clubName)}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0F172A]">Logo câu lạc bộ</p>
                    <p className="text-xs text-slate-500">Ảnh vuông 1:1, hiển thị trên toàn hệ thống</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLogoSheetOpen(true)}
                  className="min-h-[44px] shrink-0 rounded-xl border-[#0F3D2E] text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
                >
                  <Camera className="mr-1.5 h-3.5 w-3.5" />
                  Đổi logo CLB
                </Button>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-600">Tên CLB</label>
                <Input
                  value={clubName}
                  onChange={(e) => setClubName(e.target.value)}
                  disabled={!canEditInfo}
                  className="h-11 rounded-xl"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-600">Mô tả / Nội quy CLB</label>
                <Textarea
                  rows={3}
                  value={clubDesc}
                  onChange={(e) => setClubDesc(e.target.value)}
                  disabled={!canEditInfo}
                  className="rounded-xl"
                  placeholder="Giới thiệu lịch sinh hoạt, nội quy sân..."
                />
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="font-medium text-[#0F172A]">
                    Mở tuyển thành viên công khai trên Bảng điều khiển
                  </span>
                  <input
                    type="checkbox"
                    checked={isRecruiting}
                    onChange={(e) => setIsRecruiting(e.target.checked)}
                    className="h-5 w-5 accent-[#0F3D2E]"
                  />
                </label>
                <ClubGoogleMapsLocationPicker
                  value={clubLocation}
                  onChange={(next) => {
                    setClubLocation(next);
                    setLocationLabel(next.locationLabel);
                  }}
                  disabled={!isStaff}
                  showMissingWarning={true}
                  title="Định vị sân sinh hoạt CLB bằng Google Maps"
                />
                {isRecruiting && (
                  <div className="rounded-xl border border-slate-100 bg-[#F8F9FA] p-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-600">
                        Ghi chú tuyển thành viên
                      </label>
                      <Input
                        value={recruitingNote}
                        onChange={(e) => setRecruitingNote(e.target.value)}
                        disabled={!canEditInfo}
                        className="min-h-[44px] rounded-xl bg-white"
                        placeholder="VD: Trình 2.5 - 3.5, đánh tối T2/T4/T6"
                      />
                    </div>
                  </div>
                )}
                <label className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="font-medium text-[#0F172A]">Cho phép tham gia qua Link mời</span>
                  <input
                    type="checkbox"
                    checked={inviteEnabled}
                    onChange={(e) => setInviteEnabled(e.target.checked)}
                    className="h-5 w-5 accent-[#0F3D2E]"
                  />
                </label>
                <ClubJoinPolicySwitch
                  clubId={club.id}
                  requireApproval={requireApproval}
                  pendingCount={pendingMembers.length}
                  isOwner={isOwner}
                  onUpdated={handlePolicyUpdated}
                  onError={(msg) => showToast(msg, 'err')}
                />
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                  <Shield className="h-3.5 w-3.5" /> Phân quyền thành viên
                </p>
                {PERM_LABELS.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 py-1.5 text-xs sm:text-sm"
                  >
                    <span className="text-slate-700 font-medium">{item.label}</span>
                    <select
                      value={clubPerms[item.key]}
                      onChange={(e) =>
                        setClubPerms((p) => ({ ...p, [item.key]: e.target.value as PermValue }))
                      }
                      className="w-full sm:w-auto min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-medium text-[#0F3D2E]"
                    >
                      <option value="all_members">Tất cả thành viên</option>
                      <option value="staff_only">Chỉ Chủ CLB &amp; Phó nhóm</option>
                    </select>
                  </div>
                ))}
              </div>

              <Button
                type="submit"
                disabled={savingSettings}
                className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
              >
                {savingSettings ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Lưu cài đặt CLB
              </Button>
            </form>

            {/* Vùng nguy hiểm (OWNER ONLY) */}
            {isOwner && (
              <div className="space-y-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2]/60 p-4">
                <div className="flex items-center gap-2 text-[#C81E3A]">
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                  <h3 className="text-base font-extrabold">Vùng nguy hiểm</h3>
                </div>

                {/* Option 1: Transfer Ownership */}
                {activeMembers.filter((m) => m.userId !== myUserId).length > 0 && (
                  <div className="space-y-2 rounded-xl border border-red-200/70 bg-white p-3.5">
                    <p className="text-sm font-bold text-[#0F172A]">Chuyển quyền Chủ CLB</p>
                    <p className="text-xs text-[#64748B]">
                      Chuyển toàn bộ quyền Chủ CLB cho một thành viên khác nếu bạn muốn rời CLB.
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <select
                        value={transferTargetId}
                        onChange={(e) => setTransferTargetId(e.target.value)}
                        className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base"
                      >
                        <option value="">-- Chọn Chủ CLB mới --</option>
                        {activeMembers
                          .filter((m) => m.userId !== myUserId)
                          .map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.name} ({ROLE_LABELS[m.role] ?? m.role})
                            </option>
                          ))}
                      </select>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!transferTargetId || transferring}
                        onClick={() => void handleTransferOwnership()}
                        className="min-h-[44px] rounded-xl border-amber-500 text-xs font-bold text-amber-800 hover:bg-amber-50"
                      >
                        <Crown className="mr-1.5 h-4 w-4" />
                        Chuyển quyền
                      </Button>
                    </div>
                  </div>
                )}

                {/* Option 2: Safe Archive Club */}
                <div className="space-y-2 rounded-xl border border-amber-200 bg-white p-3.5">
                  <p className="text-sm font-bold text-amber-900">Lưu trữ CLB (Archive)</p>
                  <p className="text-xs text-[#64748B]">
                    Tạm đóng CLB &amp; khóa link mời nhưng vẫn giữ nguyên 100% lịch sử trận đấu, cúp vinh danh và sổ quỹ.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setArchiveReason('');
                      setArchiveModalOpen(true);
                    }}
                    className="min-h-[44px] w-full rounded-xl border-amber-400 text-xs font-bold text-amber-900 hover:bg-amber-50"
                  >
                    <Archive className="mr-2 h-4 w-4" />
                    Lưu trữ CLB an toàn
                  </Button>
                </div>

                {/* Option 3: Delete Club */}
                <div className="space-y-2 rounded-xl border border-red-200/70 bg-white p-3.5">
                  <p className="text-sm font-bold text-[#C81E3A]">Xóa CLB này</p>
                  <p className="text-xs text-[#64748B]">
                    CLB sẽ bị ẩn khỏi hệ thống và toàn bộ link mời sẽ ngừng hoạt động ngay lập tức.
                  </p>
                  <Button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteName('');
                      setDeleteReason('');
                      setDeleteModalOpen(true);
                    }}
                    className="min-h-[48px] w-full rounded-xl bg-[#C81E3A] text-sm font-bold text-white hover:bg-red-700"
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Xóa CLB này
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM SHEET: MỜI VÀO CLB */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setInviteOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#0F172A]">Mời vào CLB</h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Đóng"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setInviteTab('qr')}
                className={cn(
                  'min-h-[44px] rounded-lg text-xs font-bold transition',
                  inviteTab === 'qr' ? 'bg-[#0F3D2E] text-white' : 'text-slate-600',
                )}
              >
                <QrCode className="mr-1 inline h-3.5 w-3.5" /> Link &amp; Mã QR (Zalo)
              </button>
              <button
                type="button"
                onClick={() => setInviteTab('email')}
                className={cn(
                  'min-h-[44px] rounded-lg text-xs font-bold transition',
                  inviteTab === 'email' ? 'bg-[#0F3D2E] text-white' : 'text-slate-600',
                )}
              >
                <Mail className="mr-1 inline h-3.5 w-3.5" /> Thêm bằng Email
              </button>
            </div>

            {inviteTab === 'qr' ? (
              <div className="space-y-3 text-center">
                {qrUrl && (
                  <img
                    src={qrUrl}
                    alt="QR mời vào CLB"
                    className="mx-auto h-44 w-44 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm"
                  />
                )}
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs">
                  <Link2 className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
                  <span className="flex-1 truncate font-mono text-slate-700">{joinUrl}</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleCopyInviteLink()}
                    className="min-h-[48px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white hover:bg-[#165B43]"
                  >
                    <Copy className="mr-1.5 h-4 w-4" /> Sao chép link mời
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleShareZalo()}
                    className="min-h-[48px] rounded-xl border-[#0F3D2E] text-xs font-bold text-[#0F3D2E]"
                  >
                    <Share2 className="mr-1.5 h-4 w-4" /> Chia sẻ sang Zalo
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleDownloadQr()}
                    className="min-h-[44px] rounded-xl text-xs font-semibold"
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5" /> Tải ảnh QR
                  </Button>
                  {isStaff && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={regenLoading}
                      onClick={() => void handleRegenerateCode()}
                      className="min-h-[44px] rounded-xl text-xs font-semibold"
                    >
                      <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', regenLoading && 'animate-spin')} />
                      Tạo lại link mới
                    </Button>
                  )}
                </div>

                {isStaff && (
                  <ClubJoinPolicySwitch
                    clubId={club.id}
                    requireApproval={requireApproval}
                    pendingCount={pendingMembers.length}
                    isOwner={isOwner}
                    compact
                    onUpdated={handlePolicyUpdated}
                    onError={(msg) => showToast(msg, 'err')}
                  />
                )}
              </div>
            ) : (
              <form onSubmit={handleInviteByEmail} className="space-y-3">
                <p className="text-xs text-slate-600">
                  Nhập email tài khoản PickGo của VĐV để thêm trực tiếp vào CLB.
                </p>
                <Input
                  type="email"
                  placeholder="vd: vdv@gmail.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="h-11 rounded-xl"
                  required
                />
                {isOwner && (
                  <select
                    value={inviteEmailRole}
                    onChange={(e) => setInviteEmailRole(e.target.value as 'member' | 'admin')}
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base"
                  >
                    <option value="member">Vai trò: Thành viên</option>
                    <option value="admin">Vai trò: Phó nhóm</option>
                  </select>
                )}
                <Button
                  type="submit"
                  disabled={invitingEmail}
                  className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
                >
                  {invitingEmail && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Thêm vào CLB
                </Button>

                {emailNotFoundZalo && (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="font-semibold">
                      Email này chưa có tài khoản PickGo. Hãy gửi link mời qua Zalo để bạn ấy tự tham gia!
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleShareZalo()}
                      className="min-h-[44px] w-full rounded-lg bg-[#0F3D2E] text-xs font-bold text-white"
                    >
                      <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy lời mời + Link gửi Zalo
                    </Button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      )}

      {/* BOTTOM SHEET: QUẢN LÝ THÀNH VIÊN (ĐỔI VAI TRÒ / MỜI RA / CHẶN) */}
      {selectedMember && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setSelectedMember(null)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-[#0F172A]">{selectedMember.name}</h3>
                <p className="text-xs text-[#64748B]">
                  {ROLE_LABELS[selectedMember.role] ?? selectedMember.role}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMember(null)}
                aria-label="Đóng"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {actionMode === 'menu' && (
              <div className="space-y-2">
                {isOwner && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={memberBusy}
                    onClick={() =>
                      void handleSetRole(
                        selectedMember,
                        selectedMember.role === 'admin' ? 'member' : 'admin',
                      )
                    }
                    className="min-h-[48px] w-full justify-start rounded-xl text-sm font-semibold"
                  >
                    <ShieldCheck className="mr-2 h-4 w-4 text-[#0F3D2E]" />
                    {selectedMember.role === 'admin'
                      ? 'Hạ xuống Thành viên'
                      : 'Thăng làm Phó nhóm'}
                  </Button>
                )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const target = selectedMember;
                      setSelectedMember(null);
                      setRolesSheetMember(target);
                    }}
                    className="min-h-[48px] w-full justify-start rounded-xl border-emerald-200 text-sm font-semibold text-[#0F3D2E] hover:bg-emerald-50"
                  >
                    <Shield className="mr-2 h-4 w-4 text-[#0F3D2E]" />
                    Phân vai trò chuyên trách (7 vai trò)
                  </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActionMode('confirm_remove')}
                  className="min-h-[48px] w-full justify-start rounded-xl border-amber-300 text-sm font-semibold text-amber-800 hover:bg-amber-50"
                >
                  <UserMinus className="mr-2 h-4 w-4" />
                  Mời ra khỏi CLB
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActionMode('confirm_block')}
                  className="min-h-[48px] w-full justify-start rounded-xl border-red-200 text-sm font-semibold text-[#C81E3A] hover:bg-red-50"
                >
                  <Ban className="mr-2 h-4 w-4" />
                  Mời ra &amp; Chặn khỏi CLB
                </Button>
              </div>
            )}

            {(actionMode === 'confirm_remove' || actionMode === 'confirm_block') && (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-600">
                  {actionMode === 'confirm_remove'
                    ? `Xác nhận mời ${selectedMember.name} ra khỏi CLB? Lịch sử giải đấu và trận đã đánh vẫn được giữ nguyên.`
                    : `Xác nhận mời ra và chặn ${selectedMember.name}? Người này sẽ không thể tự tham gia lại bằng link mời.`}
                </p>
                <Input
                  placeholder="Lý do (tùy chọn)"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  className="h-11 rounded-xl"
                />
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActionMode('menu')}
                    className="min-h-[48px] rounded-xl font-semibold"
                  >
                    Quay lại
                  </Button>
                  <Button
                    type="button"
                    disabled={memberBusy}
                    onClick={() =>
                      void handleMemberAction(
                        actionMode === 'confirm_remove' ? 'remove' : 'block',
                        selectedMember,
                      )
                    }
                    className={cn(
                      'min-h-[48px] rounded-xl font-bold text-white',
                      actionMode === 'confirm_remove'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#C81E3A] hover:bg-red-700',
                    )}
                  >
                    {memberBusy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Xác nhận
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BOTTOM SHEET: GẮN ĐỊNH VỊ GOOGLE MAPS NHANH */}
      {mapsSheetOpen && isStaff && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
          onClick={() => setMapsSheetOpen(false)}
        >
          <div
            data-testid="club-google-maps-sheet"
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-[#0F172A]">
                Gắn sân sinh hoạt Google Maps
              </h3>
              <button
                type="button"
                onClick={() => setMapsSheetOpen(false)}
                aria-label="Đóng"
                className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ClubGoogleMapsLocationPicker
              clubId={club.id}
              showSaveButton
              value={clubLocation}
              onChange={(next) => {
                setClubLocation(next);
                setLocationLabel(next.locationLabel);
              }}
              onSaved={(res) => {
                setClubLocation({
                  regionCity: res.region_city ?? '',
                  regionDistrict: res.region_district ?? '',
                  locationLabel: res.location_label ?? '',
                  homeVenueId: res.home_venue_id,
                  homeVenueName: res.home_venue_name ?? '',
                  homeMapsUrl: res.home_maps_url ?? '',
                  lat: res.lat,
                  lng: res.lng,
                  locationSource:
                    res.location_source === 'gps' ||
                    res.location_source === 'google_maps' ||
                    res.location_source === 'venue' ||
                    res.location_source === 'region_centroid'
                      ? (res.location_source as ClubGoogleMapsLocationSource)
                      : 'manual',
                });
                setLocationLabel(res.location_label ?? '');
                setMapsSheetOpen(false);
                showToast('Đã lưu định vị sân sinh hoạt CLB.');
                router.refresh();
              }}
              onError={(msg) => showToast(msg, 'err')}
            />
          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN: LƯU TRỮ CLB */}
      {archiveModalOpen && isOwner && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => setArchiveModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center gap-2 text-amber-800">
              <Archive className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-extrabold">Lưu trữ CLB an toàn</h3>
            </div>
            <div className="space-y-3 text-xs leading-relaxed text-slate-700">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
                CLB <strong>{club.name}</strong> sẽ chuyển sang trạng thái Lưu trữ và ngừng link mời, nhưng toàn bộ dữ liệu giải đấu, sổ quỹ và cúp của thành viên được bảo toàn nguyên vẹn.
              </div>
              <Input
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
                placeholder="Lý do lưu trữ (tùy chọn)"
                className="h-11 rounded-xl"
              />
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setArchiveModalOpen(false)}
                  className="min-h-[48px] rounded-xl font-semibold"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  disabled={archivingClub}
                  onClick={() => void handleArchiveClub()}
                  className="min-h-[48px] rounded-xl bg-amber-700 font-bold text-white hover:bg-amber-800"
                >
                  {archivingClub && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Xác nhận lưu trữ
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN 2 LỚP: XÓA CLB */}
      {deleteModalOpen && isOwner && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => setDeleteModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center gap-2 text-[#C81E3A]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-extrabold">Xác nhận xóa CLB</h3>
            </div>

            <div className="space-y-3 text-xs leading-relaxed text-slate-700">
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[#C81E3A]">
                <p className="font-bold">Cảnh báo quan trọng:</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  <li>CLB hiện có {activeMembers.length} thành viên và {tournaments.length} giải đấu.</li>
                  <li>CLB sẽ biến mất ngay lập tức và mọi link mời /join/... sẽ ngừng hoạt động.</li>
                </ul>
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-700">
                  Nhập chính xác tên CLB (<span className="font-bold text-[#0F172A]">{club.name}</span>) để xác nhận:
                </label>
                <Input
                  value={confirmDeleteName}
                  onChange={(e) => setConfirmDeleteName(e.target.value)}
                  placeholder={club.name}
                  className="h-11 rounded-xl"
                />
              </div>

              <Input
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Lý do xóa CLB (tùy chọn)"
                className="h-11 rounded-xl"
              />

              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeleteModalOpen(false)}
                  className="min-h-[48px] rounded-xl font-semibold"
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  disabled={confirmDeleteName.trim() !== club.name.trim() || deletingClub}
                  onClick={() => void handleDeleteClub()}
                  className="min-h-[48px] rounded-xl bg-[#C81E3A] font-bold text-white hover:bg-red-700 disabled:opacity-40"
                >
                  {deletingClub && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Xác nhận xóa CLB
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
      {rolesSheetMember && (
        <ClubRolesSheet
          open={Boolean(rolesSheetMember)}
          onClose={() => setRolesSheetMember(null)}
          clubId={club.id}
          targetUserId={rolesSheetMember.userId}
          targetName={rolesSheetMember.name}
          isOwner={isOwner}
          onUpdated={() => router.refresh()}
        />
      )}
      {/* Club Logo Upload Sheet */}
      {isStaff && (
        <ClubLogoUploadSheet
          open={logoSheetOpen}
          clubId={club.id}
          clubName={clubName}
          currentLogoUrl={clubLogoUrl}
          onClose={() => setLogoSheetOpen(false)}
          onUpdated={(nextUrl) => {
            setLogoLoadError(false);
            setClubLogoUrl(nextUrl);
          }}
          onToast={(m) => showToast(m, 'ok')}
        />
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
                    clubId: club.id,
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
                    clubId: club.id,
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
          showToast(
            mode === 'hard_delete'
              ? `Đã xóa vĩnh viễn hồ sơ khách "${playerName}".`
              : `Đã gỡ "${playerName}" khỏi danh bạ CLB và bảo toàn lịch sử thi đấu.`,
            'ok',
          );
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
          showToast(`Đã đổi tên "${res.old_name}" → "${res.new_name}"`, 'ok');
          router.refresh();
        }}
      />
    </div>
  );
}
