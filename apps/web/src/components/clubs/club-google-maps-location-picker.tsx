'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import {
  VIETNAM_REGIONS,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsEmbedUrl,
  findRegionCentroid,
  findVietnamRegion,
  isInVietnamBounds,
  normalizeVnRegionName,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type ClubGoogleMapsLocationSource =
  | 'gps'
  | 'google_maps'
  | 'venue'
  | 'region_centroid'
  | 'manual';

export interface ClubGoogleMapsLocationValue {
  regionCity: string;
  regionDistrict: string;
  locationLabel: string;
  homeVenueId: string | null;
  homeVenueName: string;
  homeMapsUrl: string;
  lat: number | null;
  lng: number | null;
  locationSource: ClubGoogleMapsLocationSource;
}

interface ResolvedApiPayload {
  mode: 'resolved';
  lat: number;
  lng: number;
  placeName: string | null;
  addressLabel: string | null;
  regionCity: string | null;
  regionDistrict: string | null;
  canonicalMapsUrl: string;
  originalUrl: string | null;
  isInVietnamBounds: boolean;
}

interface SuggestionItem {
  lat: number;
  lng: number;
  placeName: string;
  displayName: string;
  regionCity: string | null;
  regionDistrict: string | null;
  canonicalMapsUrl: string;
  isInVietnamBounds: boolean;
}

interface VenueSearchRow {
  id: string;
  name: string;
  city: string;
  district: string | null;
  lat: number | null;
  lng: number | null;
  is_verified: boolean;
}

export interface SavedClubLocationResult {
  club_id: string;
  region_city: string | null;
  region_district: string | null;
  location_label: string | null;
  home_venue_id: string | null;
  home_venue_name: string | null;
  home_maps_url: string | null;
  lat: number | null;
  lng: number | null;
  location_source: string;
  has_geo_pin: boolean;
}

interface ClubGoogleMapsLocationPickerProps {
  value: ClubGoogleMapsLocationValue;
  onChange: (next: ClubGoogleMapsLocationValue) => void;
  disabled?: boolean;
  required?: boolean;
  showMissingWarning?: boolean;
  title?: string;
  /** Optional standalone save mode (for Bottom Sheets on /clubs/[clubId] & /admin?tab=clubs) */
  clubId?: string;
  showSaveButton?: boolean;
  onSaved?: (res: SavedClubLocationResult) => void;
  onError?: (msg: string) => void;
}

export function ClubGoogleMapsLocationPicker({
  value,
  onChange,
  disabled = false,
  required = false,
  showMissingWarning = false,
  title = 'Định vị sân sinh hoạt CLB bằng Google Maps',
  clubId,
  showSaveButton = false,
  onSaved,
  onError,
}: ClubGoogleMapsLocationPickerProps) {
  const supabase = useMemo(() => createClient(), []);
  const [mapsInput, setMapsInput] = useState(value.homeMapsUrl ?? '');
  const [resolving, setResolving] = useState(false);
  const [resolveMsg, setResolveMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [outOfVietnamPending, setOutOfVietnamPending] = useState<ResolvedApiPayload | null>(null);
  const [confirmOutOfVietnam, setConfirmOutOfVietnam] = useState(false);

  // Shortcut 1: existing pickleball_venues picker
  const [showVenuePicker, setShowVenuePicker] = useState(false);
  const [venueQuery, setVenueQuery] = useState('');
  const [venueResults, setVenueResults] = useState<VenueSearchRow[]>([]);
  const [venueLoading, setVenueLoading] = useState(false);

  // Shortcut 2: GPS capture
  const [gpsLoading, setGpsLoading] = useState(false);

  // Standalone save
  const [saving, setSaving] = useState(false);

  const selectedRegion = useMemo(() => findVietnamRegion(value.regionCity), [value.regionCity]);
  const districts = selectedRegion?.districts ?? [];
  const hasGeoPin = value.lat != null && value.lng != null;
  const isValidVietnamPin = hasGeoPin && isInVietnamBounds(value.lat!, value.lng!);
  const hasOutOfVietnamPin = hasGeoPin && !isValidVietnamPin;
  const showVerifiedGreenBadge = isValidVietnamPin || (hasOutOfVietnamPin && confirmOutOfVietnam);

  useEffect(() => {
    if (!showVenuePicker || disabled) return;
    let cancelled = false;
    setVenueLoading(true);
    const timer = window.setTimeout(async () => {
      const normalizedCity = normalizeVnRegionName(value.regionCity);
      const cityParam = normalizedCity === 'TP. Hồ Chí Minh' ? null : normalizedCity;
      const { data, error } = await supabase.rpc('search_pickleball_venues', {
        p_query: venueQuery.trim(),
        p_city: cityParam,
        p_district: null,
        p_lat: value.lat,
        p_lng: value.lng,
        p_limit: 8,
      });
      if (cancelled) return;
      setVenueResults(!error && Array.isArray(data) ? (data as VenueSearchRow[]) : []);
      setVenueLoading(false);
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showVenuePicker, venueQuery, value.regionCity, value.lat, value.lng, disabled, supabase]);

  const handlePasteClipboard = async () => {
    if (disabled || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text?.trim()) {
        setMapsInput(text.trim());
        setResolveMsg(null);
      }
    } catch {
      setResolveMsg({
        type: 'err',
        text: 'Không đọc được bộ nhớ tạm. Hãy chạm giữ ô nhập để dán link thủ công.',
      });
    }
  };

  const handleResolveInput = async (overrideText?: string) => {
    const query = (overrideText ?? mapsInput).trim();
    if (!query) {
      setResolveMsg({
        type: 'err',
        text: 'Vui lòng dán link Google Maps, tọa độ hoặc gõ địa chỉ sân.',
      });
      return;
    }

    setResolving(true);
    setResolveMsg(null);
    setSuggestions([]);
    setOutOfVietnamPending(null);

    try {
      const res = await fetch('/api/geo/resolve-maps-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: query }),
      });
      const json = (await res.json()) as
        | ResolvedApiPayload
        | { mode: 'suggestions'; suggestions: SuggestionItem[]; extractedQuery?: string | null }
        | { error?: string; extractedQuery?: string | null };

      if (!res.ok) {
        const errText =
          'error' in json && json.error
            ? json.error
            : 'Không lấy được tọa độ từ nội dung vừa nhập.';
        const hintSuffix =
          'extractedQuery' in json && json.extractedQuery
            ? ` (Tên sân trích được: "${json.extractedQuery}")`
            : '';
        setResolveMsg({ type: 'err', text: `${errText}${hintSuffix}` });
        return;
      }

      if ('mode' in json && json.mode === 'resolved') {
        if (!json.isInVietnamBounds) {
          // Do NOT overwrite the existing map preview or show green ✓ when outside Vietnam
          setOutOfVietnamPending(json);
          setConfirmOutOfVietnam(false);
          setResolveMsg({
            type: 'err',
            text: `Tọa độ (${json.lat.toFixed(4)}, ${json.lng.toFixed(4)}) nằm ngoài lãnh thổ Việt Nam — hệ thống đã chặn lưu nhầm. Hãy kiểm tra lại link Google Maps hoặc xác nhận thủ công bên dưới.`,
          });
          return;
        }

        const normCity = normalizeVnRegionName(json.regionCity) ?? (json.regionCity || value.regionCity);
        const district = json.regionDistrict || value.regionDistrict;
        const venueName = json.placeName || value.homeVenueName;
        const autoLabel =
          json.addressLabel ||
          [venueName, [district, normCity].filter(Boolean).join(', ')].filter(Boolean).join(' • ');

        setOutOfVietnamPending(null);
        setConfirmOutOfVietnam(false);
        onChange({
          regionCity: normCity,
          regionDistrict: district,
          locationLabel: autoLabel,
          homeVenueId: null,
          homeVenueName: venueName,
          homeMapsUrl: json.canonicalMapsUrl || json.originalUrl || '',
          lat: json.lat,
          lng: json.lng,
          locationSource: 'google_maps',
        });

        setResolveMsg({
          type: 'ok',
          text: `Đã lấy tọa độ thành công (${json.lat.toFixed(4)}, ${json.lng.toFixed(4)}). Kiểm tra bản đồ xem trước bên dưới rồi bấm Lưu.`,
        });
      } else if ('mode' in json && json.mode === 'suggestions') {
        if (!json.suggestions || json.suggestions.length === 0) {
          setResolveMsg({
            type: 'err',
            text: 'Không tìm thấy địa chỉ khớp. Bạn hãy mở Google Maps → Chia sẻ → Sao chép đường liên kết rồi dán vào đây.',
          });
        } else {
          setSuggestions(json.suggestions);
          setResolveMsg({
            type: 'ok',
            text: `Tìm thấy ${json.suggestions.length} địa điểm — chạm vào đúng sân sinh hoạt của CLB.`,
          });
        }
      }
    } catch {
      setResolveMsg({
        type: 'err',
        text: 'Lỗi kết nối khi giải mã địa chỉ. Vui lòng thử lại.',
      });
    } finally {
      setResolving(false);
    }
  };

  const handleSelectSuggestion = (item: SuggestionItem) => {
    const normCity = normalizeVnRegionName(item.regionCity) ?? (item.regionCity || '');
    const district = item.regionDistrict ?? '';
    const autoLabel =
      item.displayName.split(',').slice(0, 3).map((s) => s.trim()).join(', ') ||
      [district, normCity].filter(Boolean).join(', ');

    onChange({
      regionCity: normCity,
      regionDistrict: district,
      locationLabel: autoLabel,
      homeVenueId: null,
      homeVenueName: item.placeName,
      homeMapsUrl: item.canonicalMapsUrl,
      lat: item.lat,
      lng: item.lng,
      locationSource: 'google_maps',
    });
    setSuggestions([]);
    setMapsInput(item.canonicalMapsUrl);
    setResolveMsg({
      type: 'ok',
      text: `Đã chọn "${item.placeName}" (${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}).`,
    });
  };

  const handleSelectVenue = (venue: VenueSearchRow) => {
    const normCity = normalizeVnRegionName(venue.city) ?? venue.city;
    const centroid =
      venue.lat == null || venue.lng == null
        ? findRegionCentroid(normCity, venue.district)
        : null;
    const lat = venue.lat ?? centroid?.lat ?? null;
    const lng = venue.lng ?? centroid?.lng ?? null;
    const mapsUrl = lat != null && lng != null ? buildGoogleMapsDirectionsUrl(lat, lng, venue.name) : '';

    onChange({
      regionCity: normCity,
      regionDistrict: venue.district ?? '',
      locationLabel: [venue.name, [venue.district, normCity].filter(Boolean).join(', ')].filter(Boolean).join(' • '),
      homeVenueId: venue.id,
      homeVenueName: venue.name,
      homeMapsUrl: mapsUrl,
      lat,
      lng,
      locationSource: 'venue',
    });
    setMapsInput(mapsUrl);
    setShowVenuePicker(false);
    setVenueQuery('');
    setResolveMsg({
      type: 'ok',
      text: `Đã chọn sân có sẵn: ${venue.name}.`,
    });
  };

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setResolveMsg({
        type: 'err',
        text: 'Trình duyệt không hỗ trợ GPS. Vui lòng dán link Google Maps hoặc chọn sân có sẵn.',
      });
      return;
    }
    setGpsLoading(true);
    setResolveMsg(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setGpsLoading(false);
        const mapsUrl = buildGoogleMapsDirectionsUrl(lat, lng);
        onChange({
          ...value,
          homeVenueId: null,
          homeMapsUrl: mapsUrl,
          lat,
          lng,
          locationSource: 'gps',
        });
        setMapsInput(mapsUrl);
        // Best-effort reverse geocode to auto-fill City / District
        await handleResolveInput(`${lat}, ${lng}`);
      },
      (err) => {
        setGpsLoading(false);
        setResolveMsg({
          type: 'err',
          text:
            err.code === err.PERMISSION_DENIED
              ? 'Bạn đã từ chối quyền vị trí. Hãy dán link Google Maps hoặc chọn sân có sẵn.'
              : 'Không lấy được tọa độ GPS lúc này. Hãy dán link Google Maps hoặc chọn sân có sẵn.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const handleCityChange = (nextCity: string) => {
    const centroid = findRegionCentroid(nextCity, null);
    onChange({
      ...value,
      regionCity: centroid?.city ?? nextCity,
      regionDistrict: '',
      homeVenueId: null,
      lat: value.locationSource === 'google_maps' || value.locationSource === 'gps' ? value.lat : (centroid?.lat ?? null),
      lng: value.locationSource === 'google_maps' || value.locationSource === 'gps' ? value.lng : (centroid?.lng ?? null),
      locationSource:
        value.locationSource === 'google_maps' || value.locationSource === 'gps'
          ? value.locationSource
          : centroid
            ? 'region_centroid'
            : 'manual',
    });
  };

  const handleDistrictChange = (nextDistrict: string) => {
    const centroid = findRegionCentroid(value.regionCity, nextDistrict || null);
    onChange({
      ...value,
      regionDistrict: nextDistrict,
      lat:
        value.locationSource === 'google_maps' || value.locationSource === 'gps'
          ? value.lat
          : (centroid?.lat ?? value.lat),
      lng:
        value.locationSource === 'google_maps' || value.locationSource === 'gps'
          ? value.lng
          : (centroid?.lng ?? value.lng),
    });
  };

  const handleConfirmOutOfVietnam = () => {
    if (!outOfVietnamPending) return;
    const payload = outOfVietnamPending;
    const normCity = normalizeVnRegionName(payload.regionCity) ?? (payload.regionCity || value.regionCity);
    const district = payload.regionDistrict || value.regionDistrict;
    const venueName = payload.placeName || value.homeVenueName;
    const autoLabel =
      payload.addressLabel ||
      [venueName, [district, normCity].filter(Boolean).join(', ')].filter(Boolean).join(' • ');

    onChange({
      regionCity: normCity,
      regionDistrict: district,
      locationLabel: autoLabel,
      homeVenueId: null,
      homeVenueName: venueName,
      homeMapsUrl: payload.canonicalMapsUrl || payload.originalUrl || '',
      lat: payload.lat,
      lng: payload.lng,
      locationSource: 'google_maps',
    });
    setConfirmOutOfVietnam(true);
    setOutOfVietnamPending(null);
    setResolveMsg({
      type: 'err',
      text: `Đã xác nhận dùng tọa độ ngoài Việt Nam (${payload.lat.toFixed(4)}, ${payload.lng.toFixed(4)}).`,
    });
  };

  const handleStandaloneSave = async () => {
    if (!clubId) return;
    if (!value.regionCity.trim() && (value.lat == null || value.lng == null)) {
      const msg = 'Vui lòng dán link Google Maps, chọn sân hoặc chọn Tỉnh/Thành phố trước khi lưu.';
      setResolveMsg({ type: 'err', text: msg });
      onError?.(msg);
      return;
    }
    if (hasOutOfVietnamPin && !confirmOutOfVietnam) {
      const msg =
        'Tọa độ hiện tại nằm ngoài lãnh thổ Việt Nam. Vui lòng lấy lại tọa độ sân tại Việt Nam trước khi lưu.';
      setResolveMsg({ type: 'err', text: msg });
      onError?.(msg);
      return;
    }

    setSaving(true);
    setResolveMsg(null);
    try {
      const { data, error } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data: SavedClubLocationResult | null; error: { message: string } | null }>;
        }
      ).rpc('update_club_location', {
        p_club_id: clubId,
        p_region_city: value.regionCity.trim() || null,
        p_region_district: value.regionDistrict.trim() || null,
        p_location_label: value.locationLabel.trim() || null,
        p_home_venue_id: value.homeVenueId,
        p_home_venue_name: value.homeVenueName.trim() || null,
        p_home_maps_url: value.homeMapsUrl.trim() || null,
        p_lat: value.lat,
        p_lng: value.lng,
        p_location_source: value.locationSource,
      });

      if (error || !data) {
        const msg =
          error?.message.includes('FORBIDDEN_CLUB_ADMIN_ONLY')
            ? 'Chỉ Chủ CLB, Phó nhóm hoặc Super Admin mới có quyền cập nhật định vị CLB.'
            : `Không thể lưu định vị CLB: ${error?.message ?? 'Lỗi không xác định'}`;
        setResolveMsg({ type: 'err', text: msg });
        onError?.(msg);
        return;
      }

      setResolveMsg({
        type: 'ok',
        text: 'Đã lưu định vị sân sinh hoạt CLB thành công!',
      });
      onSaved?.(data);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-3.5 sm:p-4">
      {/* Header */}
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
            showVerifiedGreenBadge
              ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
              : hasOutOfVietnamPin
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : 'bg-amber-50 text-amber-800 border border-amber-200',
          )}
        >
          {showVerifiedGreenBadge ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Đã định vị ({value.lat!.toFixed(4)}, {value.lng!.toFixed(4)})
            </>
          ) : hasOutOfVietnamPin ? (
            <>
              <AlertTriangle className="h-3 w-3" />
              Ngoài lãnh thổ VN ({value.lat!.toFixed(4)}, {value.lng!.toFixed(4)})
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
        <div className="flex items-start gap-2 rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] px-3 py-2.5 text-xs font-medium leading-relaxed text-[#78350F]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A227]" />
          <span>
            CLB chưa có tọa độ sân sinh hoạt — hãy dán link Google Maps để người chơi mới ở gần tìm thấy CLB của bạn.
          </span>
        </div>
      )}

      {/* Primary Input: Google Maps Link / Address / Coords */}
      <div className="space-y-2">
        <label className="block text-[11px] font-bold text-slate-700">
          Dán link Google Maps hoặc gõ địa chỉ sân sinh hoạt
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1 min-w-0">
            <Input
              value={mapsInput}
              disabled={disabled || resolving}
              onChange={(e) => setMapsInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleResolveInput();
                }
              }}
              placeholder="https://maps.app.goo.gl/... hoặc 365 Huỳnh Ngọc Huệ, Đà Nẵng"
              className="min-h-[46px] rounded-xl border-slate-200 bg-white pr-16 text-base"
            />
            {!disabled && (
              <button
                type="button"
                onClick={() => void handlePasteClipboard()}
                aria-label="Dán từ bộ nhớ tạm"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-200"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Dán</span>
              </button>
            )}
          </div>
          <Button
            type="button"
            disabled={disabled || resolving || !mapsInput.trim()}
            onClick={() => void handleResolveInput()}
            className="min-h-[46px] shrink-0 rounded-xl bg-[#0F3D2E] px-4 text-sm font-bold text-white hover:bg-[#165B43]"
          >
            {resolving ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Search className="mr-1.5 h-4 w-4" />
            )}
            Lấy tọa độ
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="leading-snug">
            Mở Google Maps → chọn sân hay đánh → bấm Chia sẻ → Sao chép đường liên kết rồi dán vào đây.
          </span>
          <a
            href="https://www.google.com/maps"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
          >
            <span>Mở Google Maps để tìm sân</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Feedback Banner */}
      {resolveMsg && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-medium leading-relaxed space-y-2',
            resolveMsg.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-rose-900',
          )}
        >
          <p>{resolveMsg.text}</p>
          {outOfVietnamPending && (
            <button
              type="button"
              onClick={handleConfirmOutOfVietnam}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-800 hover:bg-rose-100"
            >
              Vẫn dùng tọa độ ngoài Việt Nam này
            </button>
          )}
        </div>
      )}

      {/* Nominatim Address Suggestions */}
      {suggestions.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 shadow-sm">
          {suggestions.map((s, idx) => (
            <button
              key={`${s.lat}-${s.lng}-${idx}`}
              type="button"
              onClick={() => handleSelectSuggestion(s)}
              className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#ECFDF5]/60 transition"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-[#0F172A]">{s.placeName}</p>
                <p className="line-clamp-2 text-[11px] text-slate-500">{s.displayName}</p>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#0F3D2E]">
                Chọn
              </span>
            </button>
          ))}
        </div>
      )}

      {/* 2 Compact Shortcuts */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setShowVenuePicker((v) => !v)}
          className={cn(
            'inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition',
            showVenuePicker
              ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
          )}
        >
          <Building2 className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
          <span className="truncate">Chọn sân có sẵn</span>
        </button>

        <button
          type="button"
          disabled={disabled || gpsLoading}
          onClick={handleCaptureGps}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#C9A227]/60 bg-[#FFFBEB] px-2.5 text-xs font-bold text-[#0F172A] hover:bg-[#FEF3C7] disabled:opacity-60 transition"
        >
          {gpsLoading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          ) : (
            <Navigation className="h-3.5 w-3.5 shrink-0 text-[#0F3D2E]" />
          )}
          <span className="truncate">Dùng GPS tại sân</span>
        </button>
      </div>

      {/* Venue Directory Dropdown */}
      {showVenuePicker && !disabled && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={venueQuery}
              onChange={(e) => setVenueQuery(e.target.value)}
              placeholder="Tìm sân (Tuyên Sơn, 365, Thảo Điền...)"
              className="h-[40px] rounded-xl pl-8 pr-8 text-sm"
            />
            <button
              type="button"
              onClick={() => setShowVenuePicker(false)}
              aria-label="Đóng danh sách sân"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
            {venueLoading ? (
              <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang tải danh bạ sân...</span>
              </div>
            ) : venueResults.length === 0 ? (
              <p className="py-2.5 text-center text-xs text-slate-500">
                Chưa có sân khớp — hãy dán link Google Maps ở trên.
              </p>
            ) : (
              venueResults.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => handleSelectVenue(v)}
                  className="flex w-full items-center justify-between gap-2 py-2 px-1 text-left hover:bg-[#ECFDF5]/60 rounded-lg"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[#0F172A]">{v.name}</p>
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
        </div>
      )}

      {/* Map Preview Iframe when Coordinates Exist */}
      {hasGeoPin && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <iframe
            title="Xem trước vị trí sân CLB"
            src={buildGoogleMapsEmbedUrl(value.lat!, value.lng!)}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="block h-[180px] w-full border-0"
          />
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-[11px]',
              showVerifiedGreenBadge ? 'bg-[#ECFDF5]/60' : 'bg-rose-50',
            )}
          >
            <span
              className={cn(
                'font-bold tabular-nums',
                showVerifiedGreenBadge ? 'text-[#0F3D2E]' : 'text-rose-700',
              )}
            >
              {showVerifiedGreenBadge
                ? `Đã định vị (${value.lat!.toFixed(4)}, ${value.lng!.toFixed(4)})`
                : `Cảnh báo: ngoài lãnh thổ VN (${value.lat!.toFixed(4)}, ${value.lng!.toFixed(4)})`}
            </span>
            <a
              href={value.homeMapsUrl || buildGoogleMapsDirectionsUrl(value.lat!, value.lng!)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[#0F3D2E] hover:underline"
            >
              <span>Mở chỉ đường</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}

      {/* Editable Region & Venue Fields */}
      <div className="space-y-2.5 pt-1">
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-slate-600">
            Tên sân sinh hoạt (vd: Sân Pickleball 365, Cụm sân 91 Club)
          </label>
          <Input
            value={value.homeVenueName}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, homeVenueName: e.target.value })}
            placeholder="VD: Sân Pickleball 365"
            className="min-h-[44px] rounded-xl border-slate-200 bg-white text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <select
            value={value.regionCity}
            disabled={disabled}
            required={required}
            onChange={(e) => handleCityChange(e.target.value)}
            aria-label="Tỉnh / Thành phố của CLB"
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-60"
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
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 disabled:opacity-60"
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

        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-slate-600">
            Nhãn hiển thị địa chỉ (tùy chọn)
          </label>
          <Input
            value={value.locationLabel}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, locationLabel: e.target.value })}
            placeholder="VD: Sân 365 • Thanh Khê, Đà Nẵng"
            className="min-h-[44px] rounded-xl border-slate-200 bg-white text-sm"
          />
        </div>
      </div>

      {/* Standalone Save Button (used inside Bottom Sheets) */}
      {showSaveButton && clubId && (
        <Button
          type="button"
          disabled={disabled || saving}
          onClick={() => void handleStandaloneSave()}
          className="min-h-[48px] w-full rounded-2xl bg-[#C9A227] text-sm font-bold text-[#0F172A] shadow-xs hover:bg-[#D4AF37]"
        >
          {saving ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Check className="mr-1.5 h-4 w-4" />
          )}
          {saving ? 'Đang lưu định vị...' : 'Lưu định vị CLB'}
        </Button>
      )}
    </div>
  );
}
