'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  buildVenueGoogleMapsUrl,
  formatDistanceKmVi,
  formatVenueAreaLabel,
} from '@/lib/social/mention-utils';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export { buildVenueGoogleMapsUrl, formatVenueAreaLabel };

export interface SelectedPickleballVenue {
  id: string;
  name: string;
  address: string | null;
  district: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  courts_count?: number | null;
  is_verified: boolean;
  usage_count: number;
  distance_km?: number | null;
}

const CITY_PILLS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'Đà Nẵng', label: 'Đà Nẵng' },
  { key: 'TP.HCM', label: 'TP.HCM' },
  { key: 'Hà Nội', label: 'Hà Nội' },
  { key: 'all', label: 'Tất cả' },
];

const DISTRICTS_BY_CITY: Record<string, ReadonlyArray<string>> = {
  'Đà Nẵng': [
    'Hải Châu',
    'Liên Chiểu',
    'Sơn Trà',
    'Ngũ Hành Sơn',
    'Cẩm Lệ',
    'Thanh Khê',
    'Hòa Vang',
  ],
  'TP.HCM': ['TP. Thủ Đức', 'Quận 7', 'Quận 1', 'Bình Thạnh', 'Tân Bình', 'Gò Vấp'],
  'Hà Nội': ['Cầu Giấy', 'Tây Hồ', 'Long Biên', 'Nam Từ Liêm', 'Hoàng Mai', 'Đống Đa'],
};

export function VenueCheckinSheet({
  open,
  defaultCity = 'Đà Nẵng',
  selectedVenue,
  onSelectVenue,
  onClose,
}: {
  open: boolean;
  defaultCity?: string;
  selectedVenue: SelectedPickleballVenue | null;
  onSelectVenue: (venue: SelectedPickleballVenue | null) => void;
  onClose: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [query, setQuery] = useState('');
  const [city, setCity] = useState<string>(defaultCity || 'Đà Nẵng');
  const [district, setDistrict] = useState<string>('all');

  const [gpsActive, setGpsActive] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const [venues, setVenues] = useState<SelectedPickleballVenue[]>([]);
  const [loading, setLoading] = useState(false);

  // Add new venue inline form state
  const [creatingMode, setCreatingMode] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCity, setNewCity] = useState(defaultCity || 'Đà Nẵng');
  const [newDistrictAndAddress, setNewDistrictAndAddress] = useState('');
  const [savingNew, setSavingNew] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCreatingMode(false);
    setCreateError(null);
  }, [open]);

  // Reset district chip when city changes
  const handleSelectCity = (nextCity: string) => {
    setCity(nextCity);
    setDistrict('all');
    if (nextCity !== 'all') {
      setNewCity(nextCity);
    }
  };

  const handleToggleNearMe = () => {
    setGpsNotice(null);
    if (gpsActive && coords) {
      setGpsActive(false);
      setCoords(null);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice('Thiết bị không hỗ trợ GPS — đang hiển thị danh sách sân theo khu vực.');
      setGpsActive(false);
      return;
    }

    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setGpsActive(true);
        setGpsLoading(false);
        setGpsNotice(null);
      },
      () => {
        setGpsLoading(false);
        setGpsActive(false);
        setCoords(null);
        setGpsNotice(
          'Bạn chưa cấp quyền vị trí — vẫn hiển thị đầy đủ sân theo khu vực đã chọn.',
        );
      },
      {
        enableHighAccuracy: false,
        timeout: 6000,
        maximumAge: 120_000,
      },
    );
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);

    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_pickleball_venues', {
        p_query: query.trim(),
        p_city: city === 'all' ? null : city,
        p_district: district === 'all' ? null : district,
        p_lat: gpsActive && coords ? coords.lat : null,
        p_lng: gpsActive && coords ? coords.lng : null,
        p_limit: 30,
      });

      if (cancelled) return;
      if (!error && Array.isArray(data)) {
        setVenues(data);
      } else {
        setVenues([]);
      }
      setLoading(false);
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, city, district, gpsActive, coords, supabase]);

  if (!open) return null;

  const districtOptions = city !== 'all' ? DISTRICTS_BY_CITY[city] ?? [] : [];

  const openCreateForm = () => {
    setCreateError(null);
    setNewName(query.trim());
    setNewCity(city === 'all' ? 'Đà Nẵng' : city);
    setNewDistrictAndAddress(district !== 'all' ? district : '');
    setCreatingMode(true);
  };

  const parseDistrictAndAddress = (
    raw: string,
    targetCity: string,
  ): { parsedDistrict: string | null; parsedAddress: string | null } => {
    const cleaned = raw.trim();
    if (!cleaned) {
      return {
        parsedDistrict: district !== 'all' ? district : null,
        parsedAddress: null,
      };
    }
    const knownDistricts = DISTRICTS_BY_CITY[targetCity] ?? [];
    const matchedDistrict =
      knownDistricts.find((d) => cleaned.toLowerCase().includes(d.toLowerCase())) ??
      (district !== 'all' ? district : null);

    return {
      parsedDistrict: matchedDistrict,
      parsedAddress: cleaned,
    };
  };

  const handleCreateVenue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) {
      setCreateError('Vui lòng nhập tên sân (ít nhất 2 ký tự).');
      return;
    }
    setSavingNew(true);
    setCreateError(null);

    const effectiveCity = newCity.trim() || 'Đà Nẵng';
    const { parsedDistrict, parsedAddress } = parseDistrictAndAddress(
      newDistrictAndAddress,
      effectiveCity,
    );

    const { data, error } = await supabase.rpc('create_pickleball_venue', {
      p_name: newName.trim(),
      p_city: effectiveCity,
      p_district: parsedDistrict,
      p_address: parsedAddress,
      p_lat: coords?.lat ?? null,
      p_lng: coords?.lng ?? null,
    });

    setSavingNew(false);
    if (error || !Array.isArray(data) || data.length === 0) {
      setCreateError(error?.message ?? 'Không thể lưu sân mới lúc này.');
      return;
    }

    const row = data[0]!;
    onSelectVenue({
      id: row.id,
      name: row.name,
      address: row.address,
      district: row.district,
      city: row.city,
      lat: row.lat,
      lng: row.lng,
      courts_count: row.courts_count,
      is_verified: row.is_verified,
      usage_count: row.usage_count,
      distance_km: null,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Check-in sân Pickleball"
      data-testid="venue-checkin-sheet"
      className="fixed inset-0 z-[70] bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white flex items-center justify-between shrink-0 border-b border-[#C9A227]/35">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-[#F4D77B] shrink-0" />
            <h3 className="font-bold text-base truncate">Check-in sân Pickleball</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Check-in"
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-white/15 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!creatingMode ? (
          <>
            {/* Search & Regional Filter Strip */}
            <div className="p-3 border-b border-slate-100 space-y-2.5 bg-slate-50/80 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-testid="venue-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm tên sân, đường hoặc quận..."
                  className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-white pl-10 pr-9 text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Xóa từ khóa tìm sân"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* 1-line horizontal region & GPS pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  data-testid="venue-gps-near-me-pill"
                  onClick={handleToggleNearMe}
                  disabled={gpsLoading}
                  className={cn(
                    'shrink-0 min-h-[36px] px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1 transition',
                    gpsActive
                      ? 'bg-[#C9A227] border-[#C9A227] text-[#0F3D2E] shadow-xs'
                      : 'bg-white border-slate-200 text-[#0F3D2E] hover:bg-[#ECFDF5]',
                  )}
                >
                  {gpsLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3.5 h-3.5" />
                  )}
                  📍 Gần tôi
                </button>

                {CITY_PILLS.map((c) => {
                  const active = city === c.key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      data-testid={`venue-city-pill-${c.key}`}
                      onClick={() => handleSelectCity(c.key)}
                      className={cn(
                        'shrink-0 min-h-[36px] px-3 rounded-full text-xs font-bold border transition',
                        active
                          ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100',
                      )}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>

              {/* District filter chips when a specific city is selected */}
              {districtOptions.length > 0 && (
                <div
                  data-testid="venue-district-chips"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5"
                >
                  <button
                    type="button"
                    data-testid="venue-district-chip-all"
                    onClick={() => setDistrict('all')}
                    className={cn(
                      'shrink-0 min-h-[32px] px-2.5 rounded-full text-[11px] font-semibold border transition',
                      district === 'all'
                        ? 'bg-[#165B43] border-[#165B43] text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100',
                    )}
                  >
                    Tất cả quận
                  </button>
                  {districtOptions.map((d) => {
                    const active = district === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        data-testid={`venue-district-chip-${d}`}
                        onClick={() => setDistrict(d)}
                        className={cn(
                          'shrink-0 min-h-[32px] px-2.5 rounded-full text-[11px] font-semibold border transition',
                          active
                            ? 'bg-[#165B43] border-[#165B43] text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100',
                        )}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              )}

              {gpsNotice && (
                <div
                  data-testid="venue-gps-notice"
                  className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-1.5 text-[11px] text-amber-900 font-medium"
                >
                  {gpsNotice}
                </div>
              )}
            </div>

            {/* Venue List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {loading ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
                  <span>Đang tải danh bạ sân Pickleball...</span>
                </div>
              ) : venues.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    Chưa tìm thấy sân phù hợp trong khu vực này.
                  </p>
                </div>
              ) : (
                venues.map((v) => {
                  const isSelected = selectedVenue?.id === v.id;
                  const distLabel = formatDistanceKmVi(v.distance_km);
                  const areaText = formatVenueAreaLabel(v.district, v.city);

                  return (
                    <button
                      key={v.id}
                      type="button"
                      data-testid="venue-list-item"
                      onClick={() => {
                        onSelectVenue(v);
                        onClose();
                      }}
                      className={cn(
                        'w-full px-4 py-3 min-h-[62px] flex items-start gap-3 text-left transition',
                        isSelected ? 'bg-[#ECFDF5]/80' : 'hover:bg-slate-50',
                      )}
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#0F3D2E] flex items-center justify-center shrink-0 mt-0.5">
                        <MapPin className="w-5 h-5 text-[#165B43]" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-sm font-bold text-[#0F172A] truncate">
                            {v.name}
                          </span>
                          {v.is_verified && (
                            <BadgeCheck
                              className="w-4 h-4 text-[#165B43] shrink-0"
                              aria-label="Sân đã xác thực"
                            />
                          )}
                        </div>
                        <div className="text-xs text-slate-500 truncate mt-0.5">
                          {v.address || areaText}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-1">
                          <span className="font-semibold text-[#0F3D2E]">{areaText}</span>
                          <span>•</span>
                          <span>{v.usage_count} lượt check-in</span>
                          {v.courts_count ? (
                            <>
                              <span>•</span>
                              <span>{v.courts_count} sân</span>
                            </>
                          ) : null}
                          {distLabel && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 border border-[#C9A227]/40 px-2 py-0.2 font-bold text-amber-900">
                              <Navigation className="w-2.5 h-2.5" />
                              {distLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      {isSelected && (
                        <CheckCircle2 className="w-5 h-5 text-[#0F3D2E] shrink-0 mt-1" />
                      )}
                    </button>
                  );
                })
              )}

              {/* Always-present button at bottom of list: + Thêm sân mới tại khu vực này */}
              <div className="p-3 bg-slate-50/60">
                <button
                  type="button"
                  data-testid="venue-open-create-btn"
                  onClick={openCreateForm}
                  className="w-full min-h-[48px] rounded-xl border border-dashed border-[#0F3D2E] bg-[#ECFDF5]/60 hover:bg-[#ECFDF5] px-4 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1.5 transition"
                >
                  <Plus className="w-4 h-4" />
                  + Thêm sân mới tại khu vực này
                </button>
              </div>
            </div>
          </>
        ) : (
          /* Compact 3-field Add New Venue Form */
          <form
            onSubmit={handleCreateVenue}
            data-testid="venue-create-form"
            className="flex-1 overflow-y-auto p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-[#0F3D2E]">
                Thêm sân Pickleball mới
              </h4>
              <button
                type="button"
                onClick={() => setCreatingMode(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700 min-h-[36px] px-2"
              >
                ← Quay lại danh sách
              </button>
            </div>

            {createError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-700 font-medium">
                {createError}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">
                Tên sân bóng <span className="text-[#C81E3A]">*</span>
              </label>
              <input
                type="text"
                required
                data-testid="venue-new-name-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="VD: Sân Pickleball Bình Minh"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-white px-3.5 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">
                Tỉnh / Thành phố
              </label>
              <input
                type="text"
                required
                data-testid="venue-new-city-input"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                placeholder="Đà Nẵng"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-white px-3.5 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">
                Quận / Huyện &amp; Địa chỉ
              </label>
              <input
                type="text"
                data-testid="venue-new-address-input"
                value={newDistrictAndAddress}
                onChange={(e) => setNewDistrictAndAddress(e.target.value)}
                placeholder="VD: Hải Châu — 120 Đường 2 Tháng 9"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-white px-3.5 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>

            <div className="pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <Button
                type="submit"
                data-testid="venue-save-and-checkin-btn"
                disabled={savingNew}
                className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] font-semibold"
              >
                {savingNew && <Loader2 className="w-4 h-4 animate-spin" />}
                Lưu &amp; Check-in ngay
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * Mini dialog displayed on `/feed` when tapping a checked-in Pickleball venue name.
 */
export function VenueDetailModal({
  open,
  venue,
  onClose,
}: {
  open: boolean;
  venue: {
    id?: string | null;
    name: string;
    area?: string | null;
    address?: string | null;
    usage_count?: number | null;
    is_verified?: boolean;
    lat?: number | null;
    lng?: number | null;
  } | null;
  onClose: () => void;
}) {
  if (!open || !venue) return null;

  const mapsUrl = buildVenueGoogleMapsUrl(venue);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Thông tin sân ${venue.name}`}
      data-testid="venue-detail-modal"
      className="fixed inset-0 z-[75] bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-sm w-full p-4 space-y-3.5 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#165B43] flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <h4 className="font-bold text-base text-[#0F172A] leading-snug">
                  {venue.name}
                </h4>
                {venue.is_verified && (
                  <BadgeCheck className="w-4 h-4 text-[#165B43] shrink-0" />
                )}
              </div>
              {venue.area && (
                <p className="text-xs font-semibold text-[#0F3D2E] mt-0.5">{venue.area}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thông tin sân"
            className="min-w-[38px] min-h-[38px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1.5 text-xs text-slate-600">
          {venue.address ? (
            <p>
              <strong className="text-slate-800">Địa chỉ:</strong> {venue.address}
            </p>
          ) : venue.area ? (
            <p>
              <strong className="text-slate-800">Khu vực:</strong> {venue.area}
            </p>
          ) : null}
          {typeof venue.usage_count === 'number' && (
            <p>
              <strong className="text-slate-800">Hoạt động trên PickGo:</strong>{' '}
              <span className="font-bold text-[#165B43]">
                {venue.usage_count} lượt check-in
              </span>
            </p>
          )}
        </div>

        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="venue-google-maps-link"
          className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
        >
          <span>🗺️ Chỉ đường Google Maps</span>
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>
    </div>
  );
}
