'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Compass,
  Globe2,
  Loader2,
  MapPin,
  Navigation,
  X,
} from 'lucide-react';
import {
  VIETNAM_REGIONS,
  findVietnamRegion,
  normalizeVnRegionName,
} from '@tournament-os/engine';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type LocationMode = 'gps' | 'region' | 'all' | 'none';

export interface GeoFilterValue {
  mode: LocationMode;
  scope: 'nearby' | 'all';
  radiusKm: number;
  city: string | null;
  district: string | null;
  lat: number | null;
  lng: number | null;
}

interface LocationFilterSheetProps {
  open: boolean;
  isNewUser: boolean;
  current: GeoFilterValue;
  onClose: () => void;
  onApply: (next: GeoFilterValue) => Promise<void> | void;
}

export function LocationFilterSheet({
  open,
  isNewUser,
  current,
  onClose,
  onApply,
}: LocationFilterSheetProps) {
  const [mode, setMode] = useState<'gps' | 'region' | 'all'>(
    current.scope === 'all' && !isNewUser
      ? 'all'
      : current.mode === 'gps' && current.lat != null && current.lng != null
        ? 'gps'
        : 'region',
  );
  const [city, setCity] = useState<string>(
    normalizeVnRegionName(current.city) ?? '',
  );
  const [district, setDistrict] = useState<string>(current.district ?? '');
  const [radiusKm, setRadiusKm] = useState<number>(
    Math.min(current.radiusKm || 20, isNewUser ? 30 : 50),
  );
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    current.lat != null && current.lng != null
      ? { lat: current.lat, lng: current.lng }
      : null,
  );
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ok' | 'err'>(
    current.mode === 'gps' && current.lat != null ? 'ok' : 'idle',
  );
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(
      current.scope === 'all' && !isNewUser
        ? 'all'
        : current.mode === 'gps' && current.lat != null && current.lng != null
          ? 'gps'
          : 'region',
    );
    setCity(normalizeVnRegionName(current.city) ?? '');
    setDistrict(current.district ?? '');
    setRadiusKm(Math.min(current.radiusKm || 20, isNewUser ? 30 : 50));
    setCoords(
      current.lat != null && current.lng != null
        ? { lat: current.lat, lng: current.lng }
        : null,
    );
    setGpsStatus(
      current.mode === 'gps' && current.lat != null ? 'ok' : 'idle',
    );
    setGpsMessage(null);
  }, [open, current, isNewUser]);

  const selectedRegion = useMemo(() => findVietnamRegion(city), [city]);
  const districts = selectedRegion?.districts ?? [];
  const radiusOptions = isNewUser ? [5, 10, 20, 30] : [5, 10, 20, 30, 50];

  if (!open) return null;

  const handleRequestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('err');
      setGpsMessage(
        'Trình duyệt không hỗ trợ định vị GPS. Vui lòng chọn Tỉnh/Thành phố thủ công bên dưới.',
      );
      return;
    }

    setGpsStatus('loading');
    setGpsMessage(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setMode('gps');
        setGpsStatus('ok');
        setGpsMessage(
          'Đã lấy vị trí GPS hiện tại. Bấm Áp dụng để tìm các CLB gần bạn nhất.',
        );
      },
      (err) => {
        setGpsStatus('err');
        if (err.code === err.PERMISSION_DENIED) {
          setGpsMessage(
            'Bạn đã từ chối quyền vị trí. Vui lòng bật quyền vị trí trong cài đặt trình duyệt hoặc chọn Tỉnh/Thành phố thủ công bên dưới.',
          );
        } else {
          setGpsMessage(
            'Không thể xác định tọa độ GPS lúc này. Vui lòng chọn Tỉnh/Thành phố thủ công bên dưới.',
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const handleSubmit = async () => {
    if (mode === 'gps' && !coords) {
      setGpsStatus('err');
      setGpsMessage('Vui lòng bấm lấy vị trí GPS hoặc chuyển sang chọn khu vực.');
      return;
    }
    if (mode === 'region' && !city.trim()) {
      setGpsStatus('err');
      setGpsMessage('Vui lòng chọn ít nhất một Tỉnh/Thành phố.');
      return;
    }

    setSaving(true);
    try {
      const clampedRadius = Math.min(Math.max(radiusKm, 5), isNewUser ? 30 : 50);
      await onApply(
        mode === 'all' && !isNewUser
          ? {
              mode: 'all',
              scope: 'all',
              radiusKm: clampedRadius,
              city: city || null,
              district: district || null,
              lat: null,
              lng: null,
            }
          : mode === 'gps' && coords
            ? {
                mode: 'gps',
                scope: 'nearby',
                radiusKm: clampedRadius,
                city: city || null,
                district: district || null,
                lat: coords.lat,
                lng: coords.lng,
              }
            : {
                mode: 'region',
                scope: 'nearby',
                radiusKm: clampedRadius,
                city: normalizeVnRegionName(city) ?? city,
                district: district || null,
                lat: null,
                lng: null,
              },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        data-testid="location-filter-sheet"
        className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#0F172A]">
                Đổi vùng &amp; Bán kính
              </h3>
              <p className="text-xs text-slate-500">
                Chọn cách lọc CLB quanh khu vực sinh hoạt
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          {/* 1-tap GPS Button */}
          <button
            type="button"
            disabled={gpsStatus === 'loading'}
            onClick={handleRequestGps}
            className={cn(
              'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition',
              mode === 'gps' && coords
                ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                : 'border-[#C9A227]/60 bg-[#FFFBEB] text-[#0F172A] hover:bg-[#FEF3C7]',
            )}
          >
            {gpsStatus === 'loading' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Navigation className="h-4 w-4 text-[#0F3D2E]" />
            )}
            <span>
              {gpsStatus === 'loading'
                ? 'Đang xác định vị trí GPS...'
                : mode === 'gps' && coords
                  ? 'Đã bật GPS hiện tại (Bấm để cập nhật lại)'
                  : '📡 Dùng vị trí GPS hiện tại'}
            </span>
          </button>

          {gpsMessage && (
            <div
              className={cn(
                'rounded-xl border px-3 py-2.5 text-xs font-medium leading-relaxed',
                gpsStatus === 'ok'
                  ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'border-amber-200 bg-amber-50 text-amber-900',
              )}
            >
              {gpsMessage}
            </div>
          )}

          {/* Radius Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
                Bán kính tìm kiếm (GPS)
              </span>
              <span className="text-xs font-bold text-[#0F3D2E] tabular-nums">
                {radiusKm} km
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {radiusOptions.map((km) => {
                const active = radiusKm === km && mode !== 'all';
                return (
                  <button
                    key={km}
                    type="button"
                    onClick={() => {
                      setRadiusKm(km);
                      if (mode === 'all') setMode(coords ? 'gps' : 'region');
                    }}
                    className={cn(
                      'min-h-[42px] flex-1 rounded-xl border px-3 text-xs font-bold tabular-nums transition',
                      active
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    {km} km
                  </button>
                );
              })}
            </div>
            {isNewUser && (
              <p className="text-[11px] leading-relaxed text-slate-500">
                Tài khoản mới hiển thị các CLB trong bán kính tối đa 30 km quanh bạn.
              </p>
            )}
          </div>

          {/* Manual City / District */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#0F3D2E]">
                Hoặc chọn khu vực thủ công
              </span>
              {mode === 'region' && city && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                  <Check className="h-3 w-3" /> Đang chọn
                </span>
              )}
            </div>

            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">
                  Tỉnh / Thành phố
                </span>
                <select
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setDistrict('');
                    setMode('region');
                  }}
                  className="h-[46px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
                >
                  <option value="">-- Chọn Tỉnh / Thành phố --</option>
                  {VIETNAM_REGIONS.map((r) => (
                    <option key={r.code} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>

              {districts.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Quận / Huyện (tùy chọn)
                  </span>
                  <select
                    value={district}
                    onChange={(e) => {
                      setDistrict(e.target.value);
                      setMode('region');
                    }}
                    className="h-[46px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20"
                  >
                    <option value="">Tất cả quận / huyện</option>
                    {districts.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          {/* All regions scope toggle ONLY for existing members / Super Admin */}
          {!isNewUser && (
            <button
              type="button"
              onClick={() => setMode('all')}
              className={cn(
                'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition',
                mode === 'all'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              )}
            >
              <Globe2 className="h-4 w-4" />
              <span>Xem CLB giao lưu liên vùng (Toàn quốc)</span>
            </button>
          )}

          {/* Actions */}
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={onClose}
              className="h-[46px] rounded-2xl border-slate-200 text-sm font-semibold text-slate-700"
            >
              Hủy
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit()}
              className="h-[46px] rounded-2xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
            >
              {saving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Compass className="mr-1.5 h-4 w-4" />
              )}
              Áp dụng
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
