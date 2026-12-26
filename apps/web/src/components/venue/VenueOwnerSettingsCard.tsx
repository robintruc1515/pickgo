'use client';

import { useMemo, useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface VenueOwnerSettingsCardProps {
  clubId: string;
  initialIsVenueOwner: boolean;
  initialOperatingHours?: { open?: string; close?: string } | null;
  initialDefaultSocialFee?: number | null;
  canToggle: boolean;
  onUpdated?: (next: {
    is_venue_owner: boolean;
    venue_operating_hours: { open: string; close: string };
    default_social_fee: number;
  }) => void;
}

export function VenueOwnerSettingsCard({
  clubId,
  initialIsVenueOwner,
  initialOperatingHours,
  initialDefaultSocialFee,
  canToggle,
  onUpdated,
}: VenueOwnerSettingsCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const [isVenueOwner, setIsVenueOwner] = useState(initialIsVenueOwner);
  const [openTime, setOpenTime] = useState(initialOperatingHours?.open ?? '05:00');
  const [closeTime, setCloseTime] = useState(initialOperatingHours?.close ?? '22:30');
  const [defaultFee, setDefaultFee] = useState(String(initialDefaultSocialFee ?? 50000));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSave = async (nextToggle?: boolean) => {
    if (!canToggle || saving) return;
    const enabledVal = nextToggle !== undefined ? nextToggle : isVenueOwner;
    setSaving(true);
    setNotice(null);

    try {
      const feeNum = Math.max(0, Number(defaultFee) || 0);
      const hours = { open: openTime || '05:00', close: closeTime || '22:30' };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_club_venue_owner_mode', {
        p_club_id: clubId,
        p_is_venue_owner: enabledVal,
        p_operating_hours: hours,
        p_default_social_fee: feeNum,
      });

      if (error) {
        setNotice({
          type: 'err',
          text: error.message.includes('FORBIDDEN')
            ? 'Chỉ Chủ CLB (owner) hoặc Super Admin mới có quyền bật chế độ Chủ Sân.'
            : error.message,
        });
        return;
      }

      setIsVenueOwner(enabledVal);
      setNotice({
        type: 'ok',
        text: enabledVal
          ? 'Đã bật chế độ CLB Chủ Sân! Tab "🏟️ Sân & Xé vé" đã sẵn sàng.'
          : 'Đã tắt chế độ CLB Chủ Sân.',
      });
      onUpdated?.({
        is_venue_owner: enabledVal,
        venue_operating_hours: hours,
        default_social_fee: feeNum,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="venue-owner-settings-card"
      className="rounded-2xl border border-[#0F3D2E]/20 bg-white p-4 space-y-3 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h4 className="text-sm font-extrabold text-[#0F3D2E]">
            🏟️ Đây là CLB Chủ Sân (Bật Quản lý Sân &amp; Xé Vé)
          </h4>
          <p className="text-xs text-slate-500 leading-relaxed">
            Mở tab Cụm sân vật lý, ca Xé vé (Social/Open Play), xếp sân tự động theo 4 bậc vợt và
            màn hình TV tại quầy lễ tân.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isVenueOwner}
          disabled={!canToggle || saving}
          data-testid="toggle-venue-owner-btn"
          onClick={() => void handleSave(!isVenueOwner)}
          className={cn(
            'min-h-[40px] px-3.5 rounded-full text-xs font-bold shrink-0 border transition disabled:opacity-50',
            isVenueOwner
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-slate-100 text-slate-600 border-slate-200',
          )}
        >
          {isVenueOwner ? 'Đang bật' : 'Đang tắt'}
        </button>
      </div>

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

      {isVenueOwner && (
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">Giờ mở cửa</label>
              <input
                type="time"
                value={openTime}
                disabled={!canToggle}
                onChange={(e) => setOpenTime(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-sm font-semibold tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">Giờ đóng cửa</label>
              <input
                type="time"
                value={closeTime}
                disabled={!canToggle}
                onChange={(e) => setCloseTime(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-sm font-semibold tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">Vé xé mặc định</label>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                step="5000"
                value={defaultFee}
                disabled={!canToggle}
                onChange={(e) => setDefaultFee(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums"
              />
            </div>
          </div>

          {canToggle && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-[#C9A227]" />
              )}
              <span>Lưu cấu hình Chủ Sân</span>
              {!saving && <Check className="w-3.5 h-3.5 opacity-80" />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
