'use client';

import { useMemo, useState } from 'react';
import { Check, Crown, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useClubEntitlements } from '@/hooks/use-club-entitlements';
import { type ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import { cn } from '@/lib/utils';

interface VenueOwnerSettingsCardProps {
  clubId: string;
  initialVenueAddress?: string | null;
  initialPlannedCourtCount?: number | null;
  initialOperatingHours?: { open?: string; close?: string } | null;
  initialDefaultSocialFee?: number | null;
  initialEntitlements?: ClubEffectiveEntitlements | null;
  canEdit: boolean;
  onUpdated?: () => void;
}

export function VenueOwnerSettingsCard({
  clubId,
  initialVenueAddress = '',
  initialPlannedCourtCount = null,
  initialOperatingHours,
  initialDefaultSocialFee,
  initialEntitlements = null,
  canEdit,
  onUpdated,
}: VenueOwnerSettingsCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const isAndroidApp = useIsAndroidPlayApp();
  const { entitlements, hasFeature } = useClubEntitlements(clubId, initialEntitlements);
  const venueFeatureEnabled = hasFeature('venue_court_management');

  const [venueAddress, setVenueAddress] = useState(initialVenueAddress ?? '');
  const [plannedCourts, setPlannedCourts] = useState(
    initialPlannedCourtCount ? String(initialPlannedCourtCount) : '',
  );
  const [openTime, setOpenTime] = useState(initialOperatingHours?.open ?? '05:00');
  const [closeTime, setCloseTime] = useState(initialOperatingHours?.close ?? '22:30');
  const [defaultFee, setDefaultFee] = useState(String(initialDefaultSocialFee ?? 50000));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSave = async () => {
    if (!canEdit || saving) return;
    setSaving(true);
    setNotice(null);

    try {
      const feeNum = Math.max(0, Number(defaultFee) || 0);
      const parsedPlanned = plannedCourts.trim() ? Number(plannedCourts) : null;
      if (
        parsedPlanned !== null &&
        (!Number.isFinite(parsedPlanned) || parsedPlanned < 1 || parsedPlanned > 100)
      ) {
        setNotice({ type: 'err', text: 'Số lượng sân dự kiến phải từ 1 đến 100.' });
        return;
      }

      const hours = { open: openTime || '05:00', close: closeTime || '22:30' };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_club_venue_profile', {
        p_club_id: clubId,
        p_venue_address: venueAddress.trim() || null,
        p_planned_court_count: parsedPlanned !== null ? Math.round(parsedPlanned) : null,
        p_operating_hours: hours,
        p_default_social_fee: feeNum,
      });

      if (error) {
        setNotice({
          type: 'err',
          text: error.message.includes('FORBIDDEN')
            ? 'Chỉ Ban điều hành Cụm Sân hoặc Super Admin mới có quyền cập nhật.'
            : error.message,
        });
        return;
      }

      setNotice({ type: 'ok', text: 'Đã lưu thông tin vận hành Cụm Sân!' });
      onUpdated?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="venue-owner-settings-card"
      className="rounded-2xl border border-[#C9A227]/45 bg-white p-4 space-y-3 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="text-sm font-extrabold text-[#0F3D2E]">
              🏟️ Thông tin vận hành Cụm Sân
            </h4>
            {venueFeatureEnabled ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-[#ECFDF5] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E]">
                <Crown className="h-3 w-3 text-[#C9A227]" />
                <span>💎 Pro</span>
              </span>
            ) : (
              <span
                data-testid="venue-owner-pro-badge"
                className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/45 bg-[#FEF3C7] px-2 py-0.5 text-[10.5px] font-extrabold text-[#8A6D0B]"
              >
                <Lock className="h-2.5 w-2.5" />
                <span>Chưa kích hoạt Pro</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Cập nhật địa chỉ cụm sân, số lượng sân dự kiến, khung giờ mở cửa và giá vé xé mặc định.
          </p>
        </div>
      </div>

      {!venueFeatureEnabled && (
        <div
          data-testid="venue-owner-locked-banner"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950"
        >
          {entitlements?.is_expired
            ? 'Gói CLB Pro đã hết hạn — Dữ liệu Cụm Sân đang ở chế độ Chỉ xem.'
            : isAndroidApp
              ? 'Hồ sơ Cụm Sân đã sẵn sàng. Quản lý gói vận hành CLB Pro trên web pickgo.live.'
              : 'Hồ sơ Cụm Sân đã sẵn sàng. Vào trang chính Cụm Sân để kích hoạt gói CLB Pro mở khóa tạo sân & vận hành ca xé vé.'}
        </div>
      )}

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-semibold',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {notice.text}
        </div>
      )}

      <div className="space-y-3 pt-1">
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-slate-600">Địa chỉ cụm sân</label>
          <input
            type="text"
            value={venueAddress}
            disabled={!canEdit}
            onChange={(e) => setVenueAddress(e.target.value)}
            placeholder="VD: 123 Nguyễn Hữu Thọ, Q.7, TP.HCM"
            className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-medium text-slate-900 disabled:opacity-60"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600">Số sân dự kiến</label>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="100"
              value={plannedCourts}
              disabled={!canEdit}
              onChange={(e) => setPlannedCourts(e.target.value)}
              placeholder="VD: 6"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-base font-bold tabular-nums disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600">Giờ mở cửa</label>
            <input
              type="time"
              value={openTime}
              disabled={!canEdit}
              onChange={(e) => setOpenTime(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-base font-semibold tabular-nums disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600">Giờ đóng cửa</label>
            <input
              type="time"
              value={closeTime}
              disabled={!canEdit}
              onChange={(e) => setCloseTime(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-base font-semibold tabular-nums disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600">Vé xé mặc định</label>
            <input
              type="number"
              inputMode="numeric"
              min="0"
              step="5000"
              value={defaultFee}
              disabled={!canEdit}
              onChange={(e) => setDefaultFee(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-base font-bold tabular-nums disabled:opacity-60"
            />
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="w-full min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-[#C9A227]" />
            )}
            <span>Lưu cấu hình Cụm Sân</span>
            {!saving && <Check className="w-3.5 h-3.5 opacity-80" />}
          </button>
        )}
      </div>
    </div>
  );
}
