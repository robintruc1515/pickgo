'use client';

import { useEffect, useState } from 'react';
import { MapPin, Search, X, Check, Copy, Loader2, Bell, ExternalLink } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { formatVenueChangeZaloPost } from '@/lib/tournaments/venue-and-referee';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface VenueSuggestion {
  id: string;
  name: string;
  address: string | null;
  district: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  is_verified: boolean;
}

export interface UpdatedVenueResult {
  venueId: string | null;
  venueName: string;
  venueMapsUrl: string | null;
  venueChangeNote: string | null;
  venueChangedAt: string;
  previousLocation: string | null;
}

interface ChangeVenueSheetProps {
  open: boolean;
  onClose: () => void;
  tournamentId: string;
  tournamentName: string;
  tournamentSlug: string;
  currentVenueName: string;
  currentMapsUrl?: string | null;
  currentNote?: string | null;
  onUpdated: (result: UpdatedVenueResult) => void;
}

const QUICK_NOTES = [
  'Trời mưa, dời sang cụm sân có mái che',
  'Mở rộng thêm sân thi đấu cho kịp tiến độ',
  'Cập nhật lại vị trí cụm sân chính xác hơn',
];

export function ChangeVenueSheet({
  open,
  onClose,
  tournamentId,
  tournamentName,
  tournamentSlug,
  currentVenueName,
  currentMapsUrl,
  currentNote,
  onUpdated,
}: ChangeVenueSheetProps) {
  const supabase = createClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<VenueSuggestion[]>([]);
  const [searching, setSearching] = useState(false);

  const [selectedVenueId, setSelectedVenueId] = useState<string | null>(null);
  const [venueName, setVenueName] = useState(currentVenueName || '');
  const [mapsUrl, setMapsUrl] = useState(currentMapsUrl || '');
  const [note, setNote] = useState(currentNote || '');
  const [sendPush, setSendPush] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<UpdatedVenueResult | null>(null);
  const [pushSummary, setPushSummary] = useState<string | null>(null);
  const [copiedZalo, setCopiedZalo] = useState(false);

  useEffect(() => {
    if (!open) return;
    setVenueName(currentVenueName || '');
    setMapsUrl(currentMapsUrl || '');
    setNote(currentNote || '');
    setSelectedVenueId(null);
    setErrorMsg(null);
    setSavedResult(null);
    setPushSummary(null);
    setCopiedZalo(false);
  }, [open, currentVenueName, currentMapsUrl, currentNote]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc('search_pickleball_venues', {
          p_query: searchQuery.trim() || null,
          p_city: null,
          p_district: null,
          p_lat: null,
          p_lng: null,
          p_limit: 6,
        });
        if (active && !error && Array.isArray(data)) {
          setSuggestions(data as VenueSuggestion[]);
        }
      } catch {
        // Silent fallback to manual entry
      } finally {
        if (active) setSearching(false);
      }
    }, 220);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, searchQuery, supabase]);

  if (!open) return null;

  const handlePickVenue = (v: VenueSuggestion) => {
    setSelectedVenueId(v.id);
    const fullName = v.district ? `${v.name} (${v.district})` : v.name;
    setVenueName(fullName);
    if (v.lat != null && v.lng != null) {
      setMapsUrl(`https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}`);
    } else if (v.address || v.name) {
      const q = encodeURIComponent([v.name, v.address, v.district, v.city].filter(Boolean).join(', '));
      setMapsUrl(`https://www.google.com/maps/search/?api=1&query=${q}`);
    }
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = venueName.trim();
    const trimmedMaps = mapsUrl.trim();
    const trimmedNote = note.trim();

    if (!trimmedName) {
      setErrorMsg('Vui lòng nhập tên cụm sân mới.');
      return;
    }
    if (trimmedMaps && !/^https?:\/\//i.test(trimmedMaps)) {
      setErrorMsg('Link Google Maps phải bắt đầu bằng https:// hoặc http://.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('update_tournament_venue', {
        p_tournament_id: tournamentId,
        p_venue_name: trimmedName,
        p_venue_id: selectedVenueId,
        p_venue_maps_url: trimmedMaps || null,
        p_venue_change_note: trimmedNote || null,
      });

      if (error) {
        setErrorMsg(error.message || 'Không thể cập nhật địa điểm giải.');
        setSubmitting(false);
        return;
      }

      const payload = (data ?? {}) as Record<string, unknown>;
      const notifyUserIds = Array.isArray(payload.notify_user_ids)
        ? (payload.notify_user_ids as string[])
        : [];
      const result: UpdatedVenueResult = {
        venueId: (payload.venue_id as string | null) ?? selectedVenueId,
        venueName: (payload.venue_name as string) || trimmedName,
        venueMapsUrl: (payload.venue_maps_url as string | null) ?? (trimmedMaps || null),
        venueChangeNote: (payload.venue_change_note as string | null) ?? (trimmedNote || null),
        venueChangedAt: (payload.venue_changed_at as string) || new Date().toISOString(),
        previousLocation: (payload.previous_location as string | null) ?? (currentVenueName || null),
      };

      onUpdated(result);
      setSavedResult(result);

      if (sendPush) {
        try {
          const notifyRes = await fetch(`/api/tournaments/${tournamentId}/venue/notify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userIds: notifyUserIds,
              venueName: result.venueName,
              changeNote: result.venueChangeNote,
              tournamentName,
              tournamentSlug,
            }),
          });
          const notifyJson = (await notifyRes.json().catch(() => ({}))) as {
            sent?: number;
            recipients?: number;
          };
          if (notifyRes.status === 429) {
            setPushSummary('Đã cập nhật địa điểm (vừa gửi thông báo trước đó, tạm bỏ qua gửi lặp).');
          } else if (notifyRes.ok) {
            setPushSummary(
              `Đã gửi thông báo đến ${notifyJson.recipients ?? notifyUserIds.length} VĐV & thành viên (${notifyJson.sent ?? 0} thiết bị).`,
            );
          }
        } catch {
          setPushSummary('Đã lưu địa điểm mới; gửi Web Push chưa hoàn tất.');
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Có lỗi xảy ra khi cập nhật địa điểm.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyZalo = async () => {
    const target = savedResult ?? {
      venueName: venueName.trim() || currentVenueName,
      previousLocation: currentVenueName,
      venueMapsUrl: mapsUrl.trim() || null,
      venueChangeNote: note.trim() || null,
    };
    const liveUrl = buildPublicAppUrl(`/live/${tournamentSlug}`);
    const text = formatVenueChangeZaloPost({
      tournamentName,
      previousLocation: target.previousLocation,
      newLocation: target.venueName,
      venueChangeNote: target.venueChangeNote,
      venueMapsUrl: target.venueMapsUrl,
      liveUrl,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedZalo(true);
      setTimeout(() => setCopiedZalo(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#C9A227]/30 max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="h-5 w-5 text-[#FDE047] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-tight truncate">Đổi địa điểm cụm sân</h3>
              <p className="text-[11px] text-emerald-100/90 truncate">
                Đồng bộ ngay sang trang Live, Đăng ký & TV Board
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-4 space-y-4">
          {savedResult ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 space-y-2">
                <div className="flex items-center gap-2 text-[#0F3D2E] font-bold text-sm">
                  <Check className="h-5 w-5 text-emerald-600 shrink-0" />
                  Đã cập nhật địa điểm mới thành công!
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  📍 {savedResult.venueName}
                </p>
                {savedResult.venueChangeNote && (
                  <p className="text-xs text-slate-700">📝 {savedResult.venueChangeNote}</p>
                )}
                {savedResult.venueMapsUrl && (
                  <a
                    href={savedResult.venueMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D2E] underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Xem link Google Maps
                  </a>
                )}
                {pushSummary && (
                  <p className="text-xs text-emerald-800 bg-white/80 rounded-lg px-2.5 py-1.5 border border-emerald-200">
                    🔔 {pushSummary}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2.5">
                <Button
                  type="button"
                  onClick={handleCopyZalo}
                  className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold rounded-xl"
                >
                  {copiedZalo ? (
                    <>
                      <Check className="h-4 w-4 mr-2" />
                      Đã chép tin báo đổi địa điểm!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4 mr-2" />
                      Copy tin báo đổi địa điểm dán Zalo
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  className="w-full min-h-[44px] rounded-xl font-semibold"
                >
                  Xong & quay lại điều hành
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Search pickleball_venues */}
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Chọn nhanh từ danh bạ sân khu vực
                </Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm cụm sân (vd: Tuyên Sơn, Sơn Trà, Sông Hàn...)"
                    className="pl-9 h-11 text-base rounded-xl border-slate-200"
                  />
                </div>
                {searching ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Đang tìm cụm sân...
                  </div>
                ) : suggestions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                    {suggestions.map((v) => {
                      const active = selectedVenueId === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => handlePickVenue(v)}
                          className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors min-h-[36px] ${
                            active
                              ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0F3D2E]/40 hover:bg-emerald-50/60'
                          }`}
                        >
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>
                            {v.name}
                            {v.district ? ` • ${v.district}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {/* Manual Venue Name */}
              <div className="space-y-1.5">
                <Label htmlFor="venue-name-input" className="text-xs font-bold text-slate-700">
                  Tên cụm sân mới <span className="text-[#C81E3A]">*</span>
                </Label>
                <Input
                  id="venue-name-input"
                  value={venueName}
                  onChange={(e) => {
                    setVenueName(e.target.value);
                    setSelectedVenueId(null);
                  }}
                  placeholder="VD: Cụm sân Pickleball Mái Che Sơn Trà"
                  className="h-11 text-base rounded-xl border-slate-200"
                  required
                />
              </div>

              {/* Google Maps URL */}
              <div className="space-y-1.5">
                <Label htmlFor="venue-maps-input" className="text-xs font-bold text-slate-700">
                  Link Google Maps chỉ đường (tùy chọn)
                </Label>
                <Input
                  id="venue-maps-input"
                  type="url"
                  value={mapsUrl}
                  onChange={(e) => setMapsUrl(e.target.value)}
                  placeholder="https://maps.google.com/..."
                  className="h-11 text-base rounded-xl border-slate-200"
                />
              </div>

              {/* Note + quick chips */}
              <div className="space-y-1.5">
                <Label htmlFor="venue-note-input" className="text-xs font-bold text-slate-700">
                  Ghi chú cho VĐV (hiển thị nổi bật 24h)
                </Label>
                <Input
                  id="venue-note-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="VD: Trời mưa, dời sang cụm sân có mái che từ 08:30"
                  className="h-11 text-base rounded-xl border-slate-200"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {QUICK_NOTES.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setNote(preset)}
                      className="rounded-full bg-slate-100 hover:bg-amber-50 hover:text-amber-900 border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Web Push toggle */}
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendPush}
                  onChange={(e) => setSendPush(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#0F3D2E]"
                />
                <div className="text-xs leading-relaxed">
                  <span className="font-bold text-slate-900 flex items-center gap-1">
                    <Bell className="h-3.5 w-3.5 text-[#C81E3A]" />
                    Bắn thông báo Web Push ngay cho VĐV & CLB
                  </span>
                  <span className="text-slate-500">
                    Gửi tin báo địa điểm mới kèm link mở bản đồ trên trang Live giải đấu.
                  </span>
                </div>
              </label>

              {errorMsg && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={submitting}
                  className="min-h-[48px] px-4 rounded-xl font-semibold"
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Đang cập nhật...
                    </>
                  ) : (
                    'Xác nhận đổi địa điểm'
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
