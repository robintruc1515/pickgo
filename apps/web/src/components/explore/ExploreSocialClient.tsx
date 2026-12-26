'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  Flame,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  type ExploreDayFilter,
  type ExploreTimeSlot,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';

export interface ExploreSessionItem {
  session_id: string;
  public_slug: string;
  title: string;
  session_date: string;
  start_time: string;
  end_time: string;
  max_players: number;
  registered_count: number;
  spots_left: number;
  member_fee: number;
  guest_fee: number;
  matching_mode: string;
  division_mode: string | null;
  rating_system: string | null;
  status: string;
  club_id: string;
  club_name: string;
  club_slug: string;
  club_avatar_url: string | null;
  venue_name: string | null;
  venue_address: string | null;
  province: string | null;
  distance_km: number | null;
  courts_summary: {
    courts_count?: number;
    min_tier?: number | null;
    max_tier?: number | null;
    min_rating?: number | null;
    max_rating?: number | null;
  };
}

const RADIUS_OPTIONS = [5, 10, 20, 30] as const;
const TIER_SHORT_LABELS: Record<number, string> = {
  1: '🥉 Đồng',
  2: '🥈 Bạc',
  3: '🥇 Vàng',
  4: '💎 Bạch Kim',
};

const fmtVnd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

function formatDateLabel(dateStr: string, todayStr: string): string {
  if (!dateStr) return '';
  if (todayStr && dateStr === todayStr) return 'Hôm nay';
  if (todayStr) {
    const t = new Date(`${todayStr}T00:00:00Z`);
    const d = new Date(`${dateStr}T00:00:00Z`);
    const diffDays = Math.round((d.getTime() - t.getTime()) / 86_400_000);
    if (diffDays === 1) return 'Ngày mai';
  }
  const parts = dateStr.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
  return dateStr;
}

function formatCourtsSummary(s: ExploreSessionItem): string {
  const c = s.courts_summary ?? {};
  const count = Number(c.courts_count ?? 0);
  const countLabel = count > 0 ? `${count} sân` : 'Đa sân';
  if (s.division_mode === 'rating_scale' && (c.min_rating || c.max_rating)) {
    const sys = (s.rating_system ?? 'pvna').toUpperCase();
    return `${countLabel} • ${sys} ${c.min_rating ?? 2.0}–${c.max_rating ?? 4.0}`;
  }
  const minT = Number(c.min_tier ?? 1);
  const maxT = Number(c.max_tier ?? 4);
  if (minT === maxT) {
    return `${countLabel} • ${TIER_SHORT_LABELS[minT] ?? `Bậc ${minT}`}`;
  }
  return `${countLabel} • Bậc ${minT}–${maxT}`;
}

export function ExploreSocialClient({
  initialSessions,
  serverToday,
  isLoggedIn,
}: {
  initialSessions: ExploreSessionItem[];
  serverToday: string;
  isLoggedIn: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [sessions, setSessions] = useState<ExploreSessionItem[]>(initialSessions);
  const [todayStr, setTodayStr] = useState(serverToday);
  const [loading, setLoading] = useState(false);

  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState<string>('Toàn quốc');
  const [radiusKm, setRadiusKm] = useState<number>(20);
  const [provinceInput, setProvinceInput] = useState<string>('');
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [locating, setLocating] = useState(false);

  const [dayFilter, setDayFilter] = useState<ExploreDayFilter>('all');
  const [timeSlot, setTimeSlot] = useState<ExploreTimeSlot>('all');
  const [skillTier, setSkillTier] = useState<number | null>(null);
  const [onlyAvailable, setOnlyAvailable] = useState(true);

  const fetchSessions = useCallback(
    async (opts?: {
      lat?: number | null;
      lng?: number | null;
      radius?: number;
      province?: string;
      day?: ExploreDayFilter;
      slot?: ExploreTimeSlot;
      tier?: number | null;
      available?: boolean;
    }) => {
      setLoading(true);
      const { data } = await db.rpc('get_nearby_open_social_sessions', {
        p_lat: opts?.lat !== undefined ? opts.lat : (gps?.lat ?? null),
        p_lng: opts?.lng !== undefined ? opts.lng : (gps?.lng ?? null),
        p_radius_km: opts?.radius ?? radiusKm,
        p_province: (opts?.province !== undefined ? opts.province : provinceInput).trim() || null,
        p_day_filter: opts?.day ?? dayFilter,
        p_time_slot: opts?.slot ?? timeSlot,
        p_skill_tier: opts?.tier !== undefined ? opts.tier : skillTier,
        p_only_available: opts?.available !== undefined ? opts.available : onlyAvailable,
        p_limit: 30,
        p_offset: 0,
      });
      setLoading(false);
      if (data && Array.isArray(data.sessions)) {
        setSessions(data.sessions as ExploreSessionItem[]);
        if (data.today) setTodayStr(String(data.today));
      }
    },
    [dayFilter, db, gps, onlyAvailable, provinceInput, radiusKm, skillTier, timeSlot],
  );

  // Restore saved GPS / region preference from localStorage (shared with /clubs if present)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('pickgo_explore_loc');
      if (raw) {
        const parsed = JSON.parse(raw) as { lat?: number; lng?: number; label?: string; province?: string };
        if (typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
          setGps({ lat: parsed.lat, lng: parsed.lng });
          setLocationLabel(parsed.label ?? 'Vị trí GPS của bạn');
          void fetchSessions({ lat: parsed.lat, lng: parsed.lng });
        } else if (parsed.province) {
          setProvinceInput(parsed.province);
          setLocationLabel(parsed.province);
          void fetchSessions({ province: parsed.province });
        }
      }
    } catch {
      // Ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRequestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setShowLocationPicker(true);
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setGps({ lat, lng });
        setProvinceInput('');
        setLocationLabel('Vị trí GPS của bạn');
        setLocating(false);
        setShowLocationPicker(false);
        try {
          window.localStorage.setItem(
            'pickgo_explore_loc',
            JSON.stringify({ lat, lng, label: 'Vị trí GPS của bạn' }),
          );
        } catch {
          // ignore
        }
        void fetchSessions({ lat, lng, province: '' });
      },
      () => {
        setLocating(false);
        setShowLocationPicker(true);
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300_000 },
    );
  };

  const applyFilter = (patch: {
    radius?: number;
    day?: ExploreDayFilter;
    slot?: ExploreTimeSlot;
    tier?: number | null;
    available?: boolean;
    province?: string;
    clearGps?: boolean;
  }) => {
    const nextRadius = patch.radius ?? radiusKm;
    const nextDay = patch.day ?? dayFilter;
    const nextSlot = patch.slot ?? timeSlot;
    const nextTier = patch.tier !== undefined ? patch.tier : skillTier;
    const nextAvail = patch.available !== undefined ? patch.available : onlyAvailable;
    const nextProv = patch.province !== undefined ? patch.province : provinceInput;
    const nextGps = patch.clearGps ? null : gps;

    if (patch.radius !== undefined) setRadiusKm(nextRadius);
    if (patch.day !== undefined) setDayFilter(nextDay);
    if (patch.slot !== undefined) setTimeSlot(nextSlot);
    if (patch.tier !== undefined) setSkillTier(nextTier);
    if (patch.available !== undefined) setOnlyAvailable(nextAvail);
    if (patch.province !== undefined) setProvinceInput(nextProv);
    if (patch.clearGps) {
      setGps(null);
      setLocationLabel(nextProv.trim() || 'Toàn quốc');
      try {
        window.localStorage.setItem(
          'pickgo_explore_loc',
          JSON.stringify({ province: nextProv.trim() }),
        );
      } catch {
        // ignore
      }
    }

    void fetchSessions({
      lat: nextGps?.lat ?? null,
      lng: nextGps?.lng ?? null,
      radius: nextRadius,
      province: nextProv,
      day: nextDay,
      slot: nextSlot,
      tier: nextTier,
      available: nextAvail,
    });
  };

  return (
    <div
      className={cn(
        'min-h-[100dvh] bg-[#F8FAFC] flex flex-col',
        isLoggedIn ? 'pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-10' : 'pb-12',
      )}
    >
      <StandalonePageHeader
        title="Hôm nay đánh ở đâu?"
        subtitle="Ca Xé vé Social mở quanh bạn"
        fallbackHref={isLoggedIn ? '/clubs' : '/'}
        tone="emerald"
      />

      <main className="mx-auto w-full max-w-3xl flex-1 px-3 sm:px-4 pt-3 space-y-3">
        {/* Location bar */}
        <div className="rounded-2xl border border-[#C9A227]/35 bg-white p-3 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 text-xs sm:text-sm font-bold text-[#0F3D2E]">
              <MapPin className="h-4 w-4 text-[#C81E3A] shrink-0" />
              <span className="truncate">
                Quanh <strong>{locationLabel}</strong>
                {gps ? ` • Trong ${radiusKm} km` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleRequestGps}
                disabled={locating}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#ECFDF5] px-2.5 text-[11px] font-extrabold text-[#0F3D2E] hover:bg-emerald-100"
              >
                {locating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Navigation className="h-3.5 w-3.5" />
                )}
                <span>GPS</span>
              </button>
              <button
                type="button"
                onClick={() => setShowLocationPicker((v) => !v)}
                className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700"
              >
                Đổi
              </button>
            </div>
          </div>

          {showLocationPicker && (
            <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500 mr-1">Bán kính:</span>
                {RADIUS_OPTIONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => applyFilter({ radius: r })}
                    className={cn(
                      'min-h-[36px] rounded-full px-3 text-xs font-bold border tabular-nums',
                      radiusKm === r
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200',
                    )}
                  >
                    {r} km
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={provinceInput}
                  onChange={(e) => setProvinceInput(e.target.value)}
                  placeholder="Hoặc nhập Tỉnh/TP (vd: Đà Nẵng, Hà Nội, TP.HCM)"
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowLocationPicker(false);
                    applyFilter({ province: provinceInput, clearGps: true });
                  }}
                  className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white shrink-0"
                >
                  Áp dụng
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Filter Row 1: Day, Time Slot, Availability */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {[
            { active: dayFilter === 'all' && timeSlot === 'all', label: 'Tất cả', onClick: () => applyFilter({ day: 'all', slot: 'all' }) },
            { active: dayFilter === 'today', label: '🔥 Hôm nay', onClick: () => applyFilter({ day: dayFilter === 'today' ? 'all' : 'today' }) },
            { active: dayFilter === 'tomorrow', label: '📅 Ngày mai', onClick: () => applyFilter({ day: dayFilter === 'tomorrow' ? 'all' : 'tomorrow' }) },
            { active: timeSlot === 'morning', label: '☀️ Sáng', onClick: () => applyFilter({ slot: timeSlot === 'morning' ? 'all' : 'morning' }) },
            { active: timeSlot === 'afternoon', label: '🌤️ Chiều', onClick: () => applyFilter({ slot: timeSlot === 'afternoon' ? 'all' : 'afternoon' }) },
            { active: timeSlot === 'evening', label: '🌙 Tối', onClick: () => applyFilter({ slot: timeSlot === 'evening' ? 'all' : 'evening' }) },
            { active: onlyAvailable, label: '✅ Còn suất', onClick: () => applyFilter({ available: !onlyAvailable }) },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.onClick}
              className={cn(
                'min-h-[40px] shrink-0 rounded-full border px-3.5 text-xs font-bold whitespace-nowrap transition',
                chip.active
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Filter Row 2: Skill Tiers */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => applyFilter({ tier: null })}
            className={cn(
              'min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-bold whitespace-nowrap',
              skillTier === null
                ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                : 'bg-white text-slate-600 border-slate-200',
            )}
          >
            Tất cả trình
          </button>
          {[1, 2, 3, 4].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => applyFilter({ tier: skillTier === t ? null : t })}
              className={cn(
                'min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-bold whitespace-nowrap',
                skillTier === t
                  ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                  : 'bg-white text-slate-600 border-slate-200',
              )}
            >
              {TIER_SHORT_LABELS[t]}
            </button>
          ))}
        </div>

        {/* Sessions List */}
        {loading ? (
          <div className="space-y-3 pt-1">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-36 rounded-2xl bg-slate-200/80 animate-pulse" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center space-y-3 shadow-xs mt-2">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-[#C9A227] border border-amber-200">
              <Flame className="h-7 w-7" />
            </div>
            <h2 className="text-base font-extrabold text-[#0F172A]">
              Chưa có ca Xé vé mở khớp bộ lọc
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-sm mx-auto">
              Thử mở rộng bán kính tìm kiếm lên <strong>30 km</strong> hoặc bỏ bớt bộ lọc khung giờ / trình độ để xem thêm ca đánh gần bạn.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {radiusKm < 30 && gps && (
                <button
                  type="button"
                  onClick={() => applyFilter({ radius: 30 })}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white"
                >
                  <RefreshCw className="h-4 w-4" />
                  Mở rộng lên 30 km
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  applyFilter({ day: 'all', slot: 'all', tier: null, available: false, radius: 30 })
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700"
              >
                Xóa bộ lọc
              </button>
              <Link
                href="/clubs"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#ECFDF5] px-4 text-xs font-extrabold text-[#0F3D2E]"
              >
                Xem CLB gần bạn
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            {sessions.map((s) => {
              const dateLabel = formatDateLabel(s.session_date, todayStr);
              const isToday = todayStr && s.session_date === todayStr;
              const isLow = s.spots_left > 0 && s.spots_left <= 4;
              return (
                <article
                  key={s.session_id}
                  className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums',
                          isToday
                            ? 'bg-[#C81E3A] text-white'
                            : 'bg-[#0F3D2E] text-[#FDE68A]',
                        )}
                      >
                        <Calendar className="h-3 w-3" />
                        {dateLabel} • {s.start_time}–{s.end_time}
                      </span>
                      {s.distance_km !== null && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-[#0F3D2E] tabular-nums">
                          <MapPin className="h-3 w-3" />
                          {s.distance_km.toLocaleString('vi-VN')} km
                        </span>
                      )}
                    </div>
                    <span className="text-sm font-extrabold text-[#0F3D2E] tabular-nums shrink-0">
                      {fmtVnd(s.guest_fee)}
                    </span>
                  </div>

                  <div className="flex items-start gap-3">
                    {s.club_avatar_url ? (
                      <SmartImage
                        src={s.club_avatar_url}
                        alt={s.club_name}
                        className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 overflow-hidden bg-slate-50"
                        imgClassName="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-[#C9A227]">
                        {s.club_name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <h2 className="text-[15px] font-extrabold text-[#0F172A] leading-snug">
                        {s.title}
                      </h2>
                      <p className="text-xs font-semibold text-slate-600 truncate">
                        {s.club_name}
                        {s.venue_name && s.venue_name !== s.club_name ? ` • ${s.venue_name}` : ''}
                      </p>
                      {(s.venue_address || s.province) && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {[s.venue_address, s.province].filter(Boolean).join(', ')}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 tabular-nums border',
                          s.spots_left <= 0
                            ? 'bg-slate-100 text-slate-500 border-slate-200'
                            : isLow
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-emerald-50 text-[#0F3D2E] border-emerald-200',
                        )}
                      >
                        <Users className="h-3 w-3" />
                        {s.spots_left <= 0
                          ? `Đã đủ ${s.max_players}/${s.max_players}`
                          : `${isLow ? 'Sắp hết • ' : ''}Còn ${s.spots_left}/${s.max_players} suất`}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-600">
                        {formatCourtsSummary(s)}
                      </span>
                    </div>

                    <Link
                      href={`/social/${encodeURIComponent(s.public_slug)}`}
                      className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43] transition shrink-0"
                    >
                      <span>Đăng ký 1 chạm</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
