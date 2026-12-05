'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  CheckCircle2,
  GitMerge,
  Loader2,
  Phone,
  ShieldCheck,
  Swords,
  X,
} from 'lucide-react';
import { cn, ROLE_LABELS } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

export interface DuplicatePhoneProfileItem {
  user_id: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  gender: string | null;
  created_at: string;
  clubs_count: number;
  highest_club_role: string | null;
  linked_player_id: string | null;
  matches_count: number;
  badges_count: number;
}

export interface DuplicatePhoneGroup {
  phone_normalized: string;
  masked_phone: string;
  profile_count: number;
  profiles: DuplicatePhoneProfileItem[];
}

export interface DuplicatePhoneGroupsPayload {
  groups: DuplicatePhoneGroup[];
  total_groups: number;
}

interface DuplicatePhoneMergePanelProps {
  groups: DuplicatePhoneGroup[];
  loading: boolean;
  onRefresh: () => Promise<void> | void;
  onMergeConfirm: (params: {
    primaryUserId: string;
    secondaryUserId: string;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

function formatDateVN(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function formatGenderVN(gender: string | null): string {
  if (gender === 'male') return 'Nam';
  if (gender === 'female') return 'Nữ';
  if (gender === 'other') return 'Khác';
  return 'Chưa rõ';
}

export function DuplicatePhoneMergePanel({
  groups,
  loading,
  onRefresh,
  onMergeConfirm,
}: DuplicatePhoneMergePanelProps) {
  const [selectedPrimaryByPhone, setSelectedPrimaryByPhone] = useState<Record<string, string>>({});
  const [modalGroup, setModalGroup] = useState<DuplicatePhoneGroup | null>(null);
  const [modalPrimaryId, setModalPrimaryId] = useState<string>('');
  const [modalSecondaryId, setModalSecondaryId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const getPrimaryForGroup = (group: DuplicatePhoneGroup): string => {
    const chosen = selectedPrimaryByPhone[group.phone_normalized];
    if (chosen && group.profiles.some((p) => p.user_id === chosen)) {
      return chosen;
    }
    return group.profiles[0]?.user_id ?? '';
  };

  const openMergeSheet = (group: DuplicatePhoneGroup) => {
    const primaryId = getPrimaryForGroup(group);
    const firstSecondary = group.profiles.find((p) => p.user_id !== primaryId)?.user_id ?? '';
    setModalGroup(group);
    setModalPrimaryId(primaryId);
    setModalSecondaryId(firstSecondary);
    setReason('');
    setModalError(null);
  };

  const handleConfirm = async () => {
    if (!modalGroup || !modalPrimaryId || !modalSecondaryId || submitting) return;
    if (!reason.trim()) {
      setModalError('Vui lòng nhập lý do gộp hồ sơ.');
      return;
    }
    setSubmitting(true);
    setModalError(null);
    const res = await onMergeConfirm({
      primaryUserId: modalPrimaryId,
      secondaryUserId: modalSecondaryId,
      reason: reason.trim(),
    });
    setSubmitting(false);
    if (!res.ok) {
      setModalError(res.error || 'Không thể gộp hồ sơ. Vui lòng thử lại.');
      return;
    }
    setModalGroup(null);
    setReason('');
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
        Đang rà soát hồ sơ trùng SĐT...
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="rounded-2xl bg-white border border-slate-200/80 p-6 sm:p-8 text-center space-y-2.5 shadow-xs">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h3 className="text-base font-extrabold text-slate-900">
          Không còn hồ sơ trùng Số điện thoại
        </h3>
        <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
          Tất cả số điện thoại đã chuẩn hóa trên hệ thống hiện đang duy nhất hoặc đã được gộp sạch sẽ.
        </p>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
        >
          Quét lại danh sách
        </button>
      </div>
    );
  }

  const primaryProfile = modalGroup?.profiles.find((p) => p.user_id === modalPrimaryId) ?? null;
  const secondaryCandidates =
    modalGroup?.profiles.filter((p) => p.user_id !== modalPrimaryId) ?? [];
  const secondaryProfile =
    secondaryCandidates.find((p) => p.user_id === modalSecondaryId) ??
    secondaryCandidates[0] ??
    null;

  return (
    <>
      <div className="space-y-3">
        <div className="rounded-2xl border border-amber-200/90 bg-amber-50/70 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
          <span>
            Chỉ <strong>Super Admin</strong> mới được phép gộp hồ sơ. Hồ sơ phụ sẽ được{' '}
            <strong>đóng mềm</strong> (không xóa cứng trận đấu hay tài khoản) và ghi nhận vào Nhật ký Kiểm toán.
          </span>
        </div>

        {groups.map((group) => {
          const primaryId = getPrimaryForGroup(group);

          return (
            <section
              key={group.phone_normalized}
              className="rounded-2xl border border-slate-200/90 bg-white p-3.5 sm:p-4 shadow-xs space-y-3"
            >
              {/* Group Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-amber-50 text-[#B45309] border border-amber-200 flex items-center justify-center shrink-0">
                    <Phone className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                        {group.masked_phone}
                      </span>
                      <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-extrabold text-[#C81E3A]">
                        {group.profile_count} hồ sơ trùng
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Chọn 1 Hồ sơ Chính để giữ lại, hồ sơ còn lại sẽ được gộp &amp; đóng mềm
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openMergeSheet(group)}
                  className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition"
                >
                  <GitMerge className="w-4 h-4 text-[#F4D77B]" />
                  <span>Xem trước &amp; Gộp hồ sơ</span>
                </button>
              </div>

              {/* Side-by-side / Stacked Comparison Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {group.profiles.map((prof) => {
                  const isPrimary = prof.user_id === primaryId;
                  const roleLabel = prof.highest_club_role
                    ? ROLE_LABELS[prof.highest_club_role] ?? prof.highest_club_role
                    : null;

                  return (
                    <button
                      key={prof.user_id}
                      type="button"
                      onClick={() =>
                        setSelectedPrimaryByPhone((prev) => ({
                          ...prev,
                          [group.phone_normalized]: prof.user_id,
                        }))
                      }
                      className={cn(
                        'w-full text-left rounded-2xl border p-3 transition space-y-2.5',
                        isPrimary
                          ? 'border-[#0F3D2E] bg-[#ECFDF5]/60 ring-2 ring-[#0F3D2E]/15'
                          : 'border-slate-200 bg-[#F8FAFC] hover:border-slate-300',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 text-[#0F3D2E] font-extrabold text-sm flex items-center justify-center overflow-hidden shrink-0">
                            {prof.avatar_url ? (
                              <img
                                src={resolveMediaUrl(prof.avatar_url) ?? prof.avatar_url}
                                alt={prof.display_name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              prof.display_name.charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-slate-900 truncate">
                              {prof.display_name}
                            </p>
                            {prof.email && (
                              <p className="text-[11px] text-slate-500 truncate">{prof.email}</p>
                            )}
                          </div>
                        </div>

                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold border',
                            isPrimary
                              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                              : 'bg-rose-50 text-[#C81E3A] border-rose-200',
                          )}
                        >
                          {isPrimary ? '✓ Giữ làm Hồ sơ Chính' : 'Sẽ gộp & đóng mềm'}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-center">
                        <div className="rounded-xl bg-white border border-slate-200/70 px-2 py-1.5">
                          <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-400">
                            <Building2 className="w-3 h-3" />
                            <span>CLB</span>
                          </div>
                          <div className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                            {prof.clubs_count}
                            {roleLabel ? ` (${roleLabel})` : ''}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white border border-slate-200/70 px-2 py-1.5">
                          <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-400">
                            <Swords className="w-3 h-3" />
                            <span>Trận đấu</span>
                          </div>
                          <div className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                            {prof.matches_count}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white border border-slate-200/70 px-2 py-1.5">
                          <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-400">
                            <Award className="w-3 h-3 text-[#C9A227]" />
                            <span>Cúp / DH</span>
                          </div>
                          <div className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                            {prof.badges_count}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>Giới tính: {formatGenderVN(prof.gender)}</span>
                        <span>Tạo: {formatDateVN(prof.created_at)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Confirmation Bottom Sheet */}
      {modalGroup && primaryProfile && secondaryProfile && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận gộp hồ sơ trùng SĐT"
          onClick={() => !submitting && setModalGroup(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Xác nhận gộp hồ sơ ({modalGroup.masked_phone})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kiểm tra kỹ Hồ sơ Chính và nhập lý do kiểm toán
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalGroup(null)}
                aria-label="Đóng"
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {secondaryCandidates.length > 1 && (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Chọn hồ sơ phụ cần gộp đợt này
                </label>
                <select
                  value={secondaryProfile.user_id}
                  onChange={(e) => setModalSecondaryId(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
                >
                  {secondaryCandidates.map((cand) => (
                    <option key={cand.user_id} value={cand.user_id}>
                      {cand.display_name} ({cand.matches_count} trận • {cand.clubs_count} CLB)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="rounded-2xl border border-emerald-200 bg-[#ECFDF5]/70 p-3.5 space-y-2 text-xs text-[#0F172A]">
              <p className="leading-relaxed">
                Chuyển toàn bộ lịch sử trận đấu, CLB, Cúp &amp; bài viết từ{' '}
                <strong className="text-[#C81E3A]">{secondaryProfile.display_name}</strong> sang{' '}
                <strong className="text-[#0F3D2E]">{primaryProfile.display_name}</strong>.
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded-xl bg-white border border-rose-200/70 p-2">
                  <div className="font-bold text-[#C81E3A]">Hồ sơ Phụ (Đóng mềm)</div>
                  <div className="font-extrabold text-slate-900 truncate mt-0.5">
                    {secondaryProfile.display_name}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {secondaryProfile.matches_count} trận • {secondaryProfile.clubs_count} CLB
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-emerald-200 p-2">
                  <div className="font-bold text-[#0F3D2E]">Hồ sơ Chính (Giữ lại)</div>
                  <div className="font-extrabold text-slate-900 truncate mt-0.5">
                    {primaryProfile.display_name}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {primaryProfile.matches_count} trận • {primaryProfile.clubs_count} CLB
                  </div>
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="merge-reason-input"
                className="block text-xs font-bold text-slate-700 mb-1"
              >
                Lý do gộp (bắt buộc) *
              </label>
              <input
                id="merge-reason-input"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="VD: Thành viên đăng nhập nhầm 2 tài khoản Google"
                disabled={submitting}
                className="w-full h-11 rounded-xl border border-slate-200 px-3.5 text-base text-slate-900 focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20"
              />
            </div>

            {modalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
                {modalError}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalGroup(null)}
                className="flex-1 min-h-[46px] rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200 transition"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submitting || !reason.trim()}
                onClick={() => void handleConfirm()}
                className="flex-1 min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-45"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#F4D77B]" />
                )}
                <span>✓ Xác nhận gộp hồ sơ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
