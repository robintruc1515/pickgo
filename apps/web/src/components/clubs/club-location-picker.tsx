'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import {
  VIETNAM_REGIONS,
  findRegionCentroid,
  findVietnamRegion,
  normalizeVnRegionName,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type ClubLocationSource = 'gps' | 'venue' | 'region_centroid' | 'manual';

export interface ClubLocationValue {
  regionCity: string;
  regionDistrict: string;
  locationLabel: string;
  homeVenueId: string | null;
  homeVenueName: string | null;
  lat: number | null;
  lng: number | null;
  locationSource: ClubLocationSource;
}

interface VenueSearchRow {
  id: string;
  name: string;
  city: string;
  district: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  is_verified: boolean;
}

interface ClubLocationPickerProps {
  value: ClubLocationValue;
  onChange: (next: ClubLocationValue) => void;
  disabled?: boolean;
  required?: boolean;
  showMissingWarning?: boolean;
  title?: string;
}

export function ClubLocationPicker({
  value,
  onChange,
  disabled = false,
  required = false,
  showMissingWarning = false,
  title = 'Định vị CLB (để người chơi gần sân tìm thấy CLB)',
}: ClubLocationPickerProps) {
  const supabase = useMemo(() => createClient(), []);
  const [venueQuery, setVenueQuery] = useState('');
  const [venueResults, setVenueResults] = useState<VenueSearchRow[]>([]);
  const [venueLoading, setVenueLoading] = useState(false);
  const [showVenueDropdown, setShowVenueDropdown] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ok' | 'err'>('idle');
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);

  const selectedRegion = useMemo(
    () => findVietnamRegion(value.regionCity),
    [value.regionCity],
  );
  const districts = selectedRegion?.districts ?? [];
  const hasGeoPin = value.lat != null && value.lng != null;

  useEffect(() => {
    if (!showVenueDropdown || disabled) return;
    let cancelled = false;
    setVenueLoading(true);
    const timer = window.setTimeout(async () => {
      const normalizedCity = normalizeVnRegionName(value.regionCity);
      const cityParam =
        normalizedCity === 'TP. Hồ Chí Minh' ? null : normalizedCity;
      const { data, error } = await supabase.rpc('search_pickleball_venues', {
        p_query: venueQuery.trim(),
        p_city: cityParam,
        p_district: null,
        p_lat: value.lat,
        p_lng: value.lng,
        p_limit: 8,
      });
      if (cancelled) return;
      if (!error && Array.isArray(data)) {
        setVenueResults(data as VenueSearchRow[]);
      } else {
        setVenueResults([]);
      }
      setVenueLoading(false);
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showVenueDropdown, venueQuery, value.regionCity, value.lat, value.lng, disabled, supabase]);

  const handleSelectVenue = (venue: VenueSearchRow) => {
    const normalizedCity = normalizeVnRegionName(venue.city) ?? venue.city;
    const centroid =
      venue.lat == null || venue.lng == null
        ? findRegionCentroid(normalizedCity, venue.district)
        : null;
    onChange({
      regionCity: normalizedCity,
      regionDistrict: venue.district ?? '',
      locationLabel: venue.name,
      homeVenueId: venue.id,
      homeVenueName: venue.name,
      lat: venue.lat ?? centroid?.lat ?? null,
      lng: venue.lng ?? centroid?.lng ?? null,
      locationSource: 'venue',
    });
    setVenueQuery('');
    setShowVenueDropdown(false);
    setGpsStatus('idle');
    setGpsMessage(`Đã gắn sân nhà: ${venue.name}`);
  };

  const handleClearVenue = () => {
    const centroid = findRegionCentroid(value.regionCity, value.regionDistrict);
    onChange({
      ...value,
      homeVenueId: null,
      homeVenueName: null,
      lat: centroid?.lat ?? value.lat,
      lng: centroid?.lng ?? value.lng,
      locationSource: centroid ? 'region_centroid' : 'manual',
    });
  };

  const handleCityChange = (nextCity: string) => {
    const centroid = findRegionCentroid(nextCity, null);
    const label =
      value.locationLabel && value.homeVenueId == null
        ? value.locationLabel
        : centroid?.city ?? nextCity;
    onChange({
      regionCity: centroid?.city ?? nextCity,
      regionDistrict: '',
      locationLabel: value.homeVenueId ? (centroid?.city ?? nextCity) : label,
      homeVenueId: null,
      homeVenueName: null,
      lat: centroid?.lat ?? null,
      lng: centroid?.lng ?? null,
      locationSource: centroid ? 'region_centroid' : 'manual',
    });
  };

  const handleDistrictChange = (nextDistrict: string) => {
    const centroid = findRegionCentroid(value.regionCity, nextDistrict || null);
    const autoLabel =
      nextDistrict && value.regionCity
        ? `${nextDistrict}, ${value.regionCity}`
        : value.regionCity;
    const shouldUpdateLabel =
      !value.locationLabel ||
      value.locationLabel === value.regionCity ||
      value.locationLabel ===
        `${value.regionDistrict}, ${value.regionCity}`;
    onChange({
      ...value,
      regionDistrict: nextDistrict,
      locationLabel: shouldUpdateLabel ? autoLabel : value.locationLabel,
      homeVenueId: value.homeVenueId,
      homeVenueName: value.homeVenueName,
      lat: centroid?.lat ?? value.lat,
      lng: centroid?.lng ?? value.lng,
      locationSource:
        value.locationSource === 'gps' || value.locationSource === 'venue'
          ? value.locationSource
          : centroid
            ? 'region_centroid'
            : 'manual',
    });
  };

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('err');
      setGpsMessage('Trình duyệt không hỗ trợ lấy tọa độ GPS. Hãy chọn sân nhà hoặc Tỉnh/Thành bên dưới.');
      return;
    }
    setGpsStatus('loading');
    setGpsMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        onChange({
          ...value,
          lat,
          lng,
          locationSource: 'gps',
        });
        setGpsStatus('ok');
        setGpsMessage(`Đã lấy tọa độ GPS sân (${lat.toFixed(4)}, ${lng.toFixed(4)}). Hãy chọn thêm Tỉnh/Thành bên dưới nếu chưa chọn.`);
      },
      (err) => {
        setGpsStatus('err');
        if (err.code === err.PERMISSION_DENIED) {
          setGpsMessage(
            'Bạn đã từ chối quyền vị trí. Vui lòng chọn nhanh từ danh bạ sân hoặc chọn Tỉnh/Thành phố.',
          );
        } else {
          setGpsMessage(
            'Không lấy được tọa độ GPS lúc này. Vui lòng chọn danh bạ sân hoặc Tỉnh/Thành phố.',
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-3.5 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
            <MapPin className="h-4 w-4" />
          </div>
          <p className="text-xs font-extrabold text-[#0F3D2E] leading-snug">
            {title}
            {required && <span className="ml-1 text-[#C81E3A]">*</span>}
          </p>
        </div>

        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap',
            hasGeoPin
              ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
              : 'bg-amber-50 text-amber-800 border border-amber-200',
          )}
        >
          {hasGeoPin ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              {value.locationSource === 'venue'
                ? 'Theo sân nhà'
                : value.locationSource === 'gps'
                  ? 'Theo GPS'
                  : 'Theo tâm vùng'}
            </>
          ) : (
            <>
              <AlertTriangle className="h-3 w-3" />
              Chưa định vị
            </>
          )}
        </span>
      </div>

      {showMissingWarning && !hasGeoPin && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            ⚠️ CLB chưa có định vị — hãy cập nhật khu vực/sân nhà để người chơi mới ở gần tìm thấy CLB của bạn.
          </span>
        </div>
      )}

      {/* Method 1: Pick from pickleball_venues directory */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-bold text-slate-700">
          Cách 1 (Khuyên dùng): Chọn sân nhà từ danh bạ
        </span>
        {value.homeVenueId && value.homeVenueName ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Building2 className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-[#0F172A]">
                  {value.homeVenueName}
                </p>
                <p className="truncate text-[11px] text-slate-500">
                  {[value.regionDistrict, value.regionCity].filter(Boolean).join(', ')}
                </p>
              </div>
            </div>
            {!disabled && (
              <button
                type="button"
                onClick={handleClearVenue}
                aria-label="Bỏ chọn sân nhà"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        ) : (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={venueQuery}
              disabled={disabled}
              onFocus={() => setShowVenueDropdown(true)}
              onChange={(e) => {
                setVenueQuery(e.target.value);
                setShowVenueDropdown(true);
              }}
              placeholder="Tìm tên sân (vd: Tuyên Sơn, 365, Thảo Điền...)"
              className="h-[44px] rounded-xl border-slate-200 bg-white pl-9 pr-9 text-sm"
            />
            {showVenueDropdown && !disabled && (
              <button
                type="button"
                onClick={() => setShowVenueDropdown(false)}
                aria-label="Đóng danh sách sân"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {showVenueDropdown && !disabled && (
              <div className="mt-1.5 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                {venueLoading ? (
                  <div className="flex items-center justify-center gap-2 p-3 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Đang tìm sân Pickleball...</span>
                  </div>
                ) : venueResults.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500">
                    Chưa tìm thấy sân khớp. Bạn có thể chọn Tỉnh/Thành hoặc lấy GPS bên dưới.
                  </p>
                ) : (
                  venueResults.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handleSelectVenue(v)}
                      className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#ECFDF5]/60 transition"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[#0F172A]">
                          {v.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {[v.district, v.city].filter(Boolean).join(', ')}
                        </p>
                      </div>
                      {v.is_verified && (
                        <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                          Đã xác minh
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Method 2: GPS Capture */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-bold text-slate-700">
          Cách 2: Lấy tọa độ GPS khi đang đứng tại sân
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || gpsStatus === 'loading'}
          onClick={handleCaptureGps}
          className="h-[44px] w-full rounded-xl border-[#C9A227]/60 bg-[#FFFBEB] text-xs font-bold text-[#0F172A] hover:bg-[#FEF3C7]"
        >
          {gpsStatus === 'loading' ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Navigation className="mr-1.5 h-4 w-4 text-[#0F3D2E]" />
          )}
          {gpsStatus === 'loading'
            ? 'Đang lấy tọa độ GPS...'
            : '📍 Lấy tọa độ GPS hiện tại'}
        </Button>
        {gpsMessage && (
          <p
            className={cn(
              'text-[11px] font-medium leading-relaxed',
              gpsStatus === 'err' ? 'text-amber-800' : 'text-[#0F3D2E]',
            )}
          >
            {gpsMessage}
          </p>
        )}
      </div>

      {/* Method 3: Region City & District */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-bold text-slate-700">
          Cách 3: Chọn Tỉnh / Thành phố &amp; Quận / Huyện
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <select
            value={value.regionCity}
            disabled={disabled}
            required={required}
            onChange={(e) => handleCityChange(e.target.value)}
            aria-label="Tỉnh / Thành phố của CLB"
            className="h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-60"
          >
            <option value="">-- Tỉnh / Thành phố --</option>
            {VIETNAM_REGIONS.map((r) => (
              <option key={r.code} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>

          <select
            value={value.regionDistrict}
            disabled={disabled || districts.length === 0}
            onChange={(e) => handleDistrictChange(e.target.value)}
            aria-label="Quận / Huyện của CLB"
            className="h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-60"
          >
            <option value="">
              {districts.length > 0 ? 'Tất cả quận / huyện' : '-- Chọn tỉnh trước --'}
            </option>
            {districts.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Public Display Label */}
      <div className="space-y-1">
        <label className="block text-[11px] font-semibold text-slate-600">
          Nhãn khu vực hiển thị công khai (tùy chọn)
        </label>
        <Input
          value={value.locationLabel}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              locationLabel: e.target.value,
            })
          }
          placeholder="VD: Sân 365 • Hải Châu, Đà Nẵng"
          className="h-[44px] rounded-xl border-slate-200 bg-white text-sm"
        />
      </div>
    </div>
  );
}
