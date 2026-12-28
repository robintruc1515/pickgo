'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, Crown, Loader2 } from 'lucide-react';
import { findRegionCentroid, normalizeVnRegionName } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  CLUB_TYPE_META,
  translateClubTypeError,
  type ClubType,
} from '@/lib/clubs/club-type';
import { cn, slugify } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import {
  ClubGoogleMapsLocationPicker,
  type ClubGoogleMapsLocationValue,
} from '@/components/clubs/club-google-maps-location-picker';

const COURT_COUNT_CHIPS = [2, 4, 6, 8, 10] as const;

function NewClubFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const initialCityParam = normalizeVnRegionName(searchParams.get('city')) ?? '';
  const initialDistrictParam = searchParams.get('district')?.trim() ?? '';
  const initialTypeParam =
    searchParams.get('type') === 'venue_host' ? 'venue_host' : 'community';
  const initialCentroid = initialCityParam
    ? findRegionCentroid(initialCityParam, initialDistrictParam || null)
    : null;

  const [clubType, setClubType] = useState<ClubType>(initialTypeParam);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [isRecruiting, setIsRecruiting] = useState(true);
  const [requireApproval, setRequireApproval] = useState(true);

  // Venue-host specific fields
  const [venueAddress, setVenueAddress] = useState('');
  const [plannedCourtCount, setPlannedCourtCount] = useState<string>('4');
  const [openTime, setOpenTime] = useState('05:00');
  const [closeTime, setCloseTime] = useState('22:30');
  const [defaultSocialFee, setDefaultSocialFee] = useState('50000');

  const [location, setLocation] = useState<ClubGoogleMapsLocationValue>({
    regionCity: initialCentroid?.city ?? initialCityParam,
    regionDistrict: initialCentroid?.district ?? initialDistrictParam,
    locationLabel: initialCentroid
      ? [initialCentroid.district, initialCentroid.city].filter(Boolean).join(', ')
      : '',
    homeVenueId: null,
    homeVenueName: '',
    homeMapsUrl: '',
    lat: initialCentroid?.lat ?? null,
    lng: initialCentroid?.lng ?? null,
    locationSource: initialCentroid ? 'region_centroid' : 'manual',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [trialEligibility, setTrialEligibility] = useState<{
    eligible: boolean;
    already_used_at: string | null;
    trial_days: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .rpc('get_my_venue_trial_eligibility')
      .then((res: { data?: { eligible?: boolean; already_used_at?: string | null; trial_days?: number } | null }) => {
        if (!active || !res?.data) return;
        setTrialEligibility({
          eligible: Boolean(res.data.eligible),
          already_used_at: res.data.already_used_at ?? null,
          trial_days: Number(res.data.trial_days ?? 7),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [supabase]);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(slugify(val));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanSlug = slugify(slug);
    if (name.trim().length < 2) {
      setError('Tên CLB phải có ít nhất 2 ký tự.');
      return;
    }
    if (cleanSlug.length < 3) {
      setError('Đường dẫn (slug) phải có ít nhất 3 ký tự chữ thường hoặc số.');
      return;
    }

    if (!location.regionCity.trim() && (location.lat == null || location.lng == null)) {
      setError('Vui lòng chọn Tỉnh/Thành phố, sân nhà hoặc lấy GPS để định vị CLB.');
      return;
    }

    let parsedCourtCount: number | null = null;
    if (clubType === 'venue_host') {
      const raw = Number(plannedCourtCount);
      if (!Number.isFinite(raw) || raw < 1 || raw > 100) {
        setError('Số lượng sân dự kiến phải từ 1 đến 100.');
        return;
      }
      parsedCourtCount = Math.round(raw);
    }

    setLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setError('Phiên đăng nhập đã hết hạn.');
      setLoading(false);
      return;
    }

    const fallbackLabel =
      location.locationLabel.trim() ||
      [location.regionDistrict.trim(), location.regionCity.trim()].filter(Boolean).join(', ') ||
      null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcError } = await (supabase as any).rpc('create_club_with_type', {
      p_name: name.trim(),
      p_slug: cleanSlug,
      p_club_type: clubType,
      p_description: description.trim() || null,
      p_region_city:
        normalizeVnRegionName(location.regionCity) ?? (location.regionCity.trim() || null),
      p_region_district: location.regionDistrict.trim() || null,
      p_location_label: fallbackLabel,
      p_home_venue_id: location.homeVenueId,
      p_home_venue_name: location.homeVenueName.trim() || null,
      p_home_maps_url: location.homeMapsUrl.trim() || null,
      p_lat: location.lat,
      p_lng: location.lng,
      p_location_source: location.locationSource,
      p_is_recruiting: isRecruiting,
      p_require_member_approval: requireApproval,
      p_venue_address: clubType === 'venue_host' ? venueAddress.trim() || null : null,
      p_planned_court_count: clubType === 'venue_host' ? parsedCourtCount : null,
      p_default_social_fee:
        clubType === 'venue_host' ? Math.max(0, Number(defaultSocialFee) || 0) : 50000,
      p_venue_operating_hours:
        clubType === 'venue_host'
          ? { open: openTime || '05:00', close: closeTime || '22:30' }
          : { open: '05:00', close: '22:30' },
    });

    setLoading(false);

    if (rpcError || !data?.id) {
      const translated = translateClubTypeError(
        `${rpcError?.code ?? ''} ${rpcError?.message ?? ''}`,
      );
      setError(translated ?? rpcError?.message ?? 'Không thể tạo CLB lúc này.');
      return;
    }

    router.push(`/clubs/${data.slug || data.id}`);
    router.refresh();
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-8 px-3 sm:px-0">
      <UnifiedPageHeader
        title="Tạo câu lạc bộ mới"
        subtitle="Chọn đúng mô hình hoạt động để tối ưu giao diện ngay từ đầu"
        backHref="/clubs"
      />

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Step 1: Select Club Type */}
        <section className="space-y-2.5" data-testid="new-club-type-selector">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
              Bước 1 · Chọn loại hình CLB
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Card 1: Community Club */}
            <button
              type="button"
              disabled={loading}
              data-testid="select-club-type-community"
              onClick={() => setClubType('community')}
              className={cn(
                'relative text-left rounded-2xl border-2 p-4 space-y-2 transition min-h-[120px]',
                clubType === 'community'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] shadow-sm'
                  : 'border-slate-200 bg-white hover:border-slate-300',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E]">
                  Miễn phí bắt đầu
                </span>
                {clubType === 'community' && (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[#0F3D2E]" />
                )}
              </div>
              <p className="text-[15px] font-extrabold text-[#0F172A] leading-snug">
                🏓 {CLUB_TYPE_META.community.label}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                {CLUB_TYPE_META.community.description}
              </p>
            </button>

            {/* Card 2: Venue-Host Club */}
            <button
              type="button"
              disabled={loading}
              data-testid="select-club-type-venue-host"
              onClick={() => setClubType('venue_host')}
              className={cn(
                'relative text-left rounded-2xl border-2 p-4 space-y-2 transition min-h-[120px]',
                clubType === 'venue_host'
                  ? 'border-[#C9A227] bg-[#FFFBEB] shadow-sm'
                  : 'border-slate-200 bg-white hover:border-slate-300',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  data-testid="venue-host-trial-badge"
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold',
                    trialEligibility?.eligible
                      ? 'border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'border-[#C9A227]/60 bg-[#FEF3C7] text-[#8A6D0B]',
                  )}
                >
                  {trialEligibility?.eligible ? (
                    <>🎁 Tặng 7 ngày Pro miễn phí</>
                  ) : (
                    <>
                      <Crown className="h-3 w-3" />
                      💎 Yêu cầu gói Pro
                    </>
                  )}
                </span>
                {clubType === 'venue_host' && (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-[#8A6D0B]" />
                )}
              </div>
              <p className="text-[15px] font-extrabold text-[#0F172A] leading-snug">
                🏟️ {CLUB_TYPE_META.venue_host.label}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                {CLUB_TYPE_META.venue_host.description}
              </p>
            </button>
          </div>
        </section>

        {/* Step 2: Core Info */}
        <Card className="border-slate-200/80 rounded-2xl">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
              Bước 2 · Thông tin cơ bản
            </h2>

            <div className="space-y-2">
              <Label htmlFor="club-name">
                {clubType === 'venue_host' ? 'Tên cụm sân / CLB Chủ Sân *' : 'Tên câu lạc bộ *'}
              </Label>
              <Input
                id="club-name"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={
                  clubType === 'venue_host'
                    ? 'VD: Cụm Sân Pickleball Sunrise'
                    : 'VD: CLB Pickleball Thủ Đức'
                }
                required
                disabled={loading}
                className="min-h-[46px] rounded-xl text-base"
              />
            </div>

            <ClubGoogleMapsLocationPicker
              value={location}
              onChange={setLocation}
              disabled={loading}
              required
              title={
                clubType === 'venue_host'
                  ? 'Định vị Cụm Sân trên Google Maps (Bắt buộc)'
                  : 'Định vị sân sinh hoạt CLB bằng Google Maps (Bắt buộc)'
              }
            />

            {clubType === 'community' && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="club-desc">Mô tả ngắn (không bắt buộc)</Label>
                  <Textarea
                    id="club-desc"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="VD: Nhóm đánh vui mỗi tối T3-T5-T7 tại khu vực Quận 7..."
                    disabled={loading}
                    rows={2}
                    className="rounded-xl text-base"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setIsRecruiting((v) => !v)}
                    className={cn(
                      'min-h-[46px] rounded-xl border px-3.5 text-left text-xs font-bold transition flex items-center justify-between gap-2',
                      isRecruiting
                        ? 'border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E]'
                        : 'border-slate-200 bg-slate-50 text-slate-600',
                    )}
                  >
                    <span>Đang tuyển thành viên</span>
                    <span>{isRecruiting ? 'BẬT' : 'TẮT'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setRequireApproval((v) => !v)}
                    className={cn(
                      'min-h-[46px] rounded-xl border px-3.5 text-left text-xs font-bold transition flex items-center justify-between gap-2',
                      requireApproval
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E]',
                    )}
                  >
                    <span>Chế độ gia nhập</span>
                    <span>{requireApproval ? 'Cần duyệt' : 'Vào tự do'}</span>
                  </button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Step 2B: Venue-Host Specific Details */}
        {clubType === 'venue_host' && (
          <Card
            data-testid="venue-host-creation-fields"
            className="border-[#C9A227]/50 bg-[#FFFDF5] rounded-2xl"
          >
            <CardContent className="p-4 sm:p-5 space-y-4">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E]">
                🏟️ Thông tin Cụm Sân
              </h2>

              <div className="space-y-2">
                <Label htmlFor="venue-address">Địa chỉ cụm sân</Label>
                <Input
                  id="venue-address"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  placeholder="VD: 123 Nguyễn Hữu Thọ, Q.7, TP.HCM"
                  disabled={loading}
                  className="min-h-[46px] rounded-xl bg-white text-base"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="planned-court-count">Số lượng sân dự kiến</Label>
                <div className="flex flex-wrap items-center gap-2">
                  {COURT_COUNT_CHIPS.map((cnt) => {
                    const active = Number(plannedCourtCount) === cnt;
                    return (
                      <button
                        key={cnt}
                        type="button"
                        disabled={loading}
                        onClick={() => setPlannedCourtCount(String(cnt))}
                        className={cn(
                          'min-h-[40px] min-w-[48px] rounded-xl border px-3 text-xs font-extrabold tabular-nums transition',
                          active
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        {cnt === 10 ? '10+' : cnt}
                      </button>
                    );
                  })}
                  <Input
                    id="planned-court-count"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    value={plannedCourtCount}
                    onChange={(e) => setPlannedCourtCount(e.target.value)}
                    disabled={loading}
                    className="w-24 min-h-[40px] rounded-xl bg-white text-base font-bold tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <Label htmlFor="open-time" className="text-xs">
                    Giờ mở cửa
                  </Label>
                  <Input
                    id="open-time"
                    type="time"
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px] rounded-xl bg-white text-base font-semibold tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="close-time" className="text-xs">
                    Giờ đóng cửa
                  </Label>
                  <Input
                    id="close-time"
                    type="time"
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px] rounded-xl bg-white text-base font-semibold tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="default-fee" className="text-xs">
                    Giá vé xé mặc định (đ)
                  </Label>
                  <Input
                    id="default-fee"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={5000}
                    value={defaultSocialFee}
                    onChange={(e) => setDefaultSocialFee(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px] rounded-xl bg-white text-base font-bold tabular-nums"
                  />
                </div>
              </div>

              {trialEligibility?.eligible ? (
                <div
                  data-testid="trial-eligible-notice"
                  className="rounded-xl border border-emerald-300 bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#0F3D2E] leading-relaxed space-y-0.5"
                >
                  <p>
                    ✨ Tài khoản của bạn đủ điều kiện dùng thử miễn phí{' '}
                    <strong>7 ngày gói CLB Pro</strong> — tạo xong mở ca xé vé &amp; xếp sân được
                    ngay!
                  </p>
                  <p className="text-[11px] font-normal text-emerald-900/80">
                    Mỗi tài khoản áp dụng 1 lần. Tự động tạo sẵn sân mẫu theo số lượng bạn khai báo.
                  </p>
                </div>
              ) : trialEligibility ? (
                <div
                  data-testid="trial-used-notice"
                  className="rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 leading-relaxed"
                >
                  Tài khoản đã sử dụng lượt dùng thử 7 ngày trước đó. Bạn vẫn tạo được hồ sơ Cụm
                  Sân và kích hoạt gói <strong>CLB Pro</strong> sau khi tạo.
                </div>
              ) : (
                <div className="rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950 leading-relaxed">
                  Hồ sơ Cụm Sân sẽ được tạo ngay với giao diện vận hành chuyên biệt. Để mở khóa tạo
                  sân &amp; vận hành ca xé vé, kích hoạt gói <strong>CLB Pro</strong> sau khi tạo.
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-[#C81E3A] text-sm font-medium">
            {error}
          </div>
        )}

        <CollapsibleCard
          title="Tùy chọn nâng cao"
          subtitle={`Đường dẫn: /clubs/${slug || 'ten-clb'}`}
        >
          <div className="space-y-2">
            <Label htmlFor="club-slug">Đường dẫn định danh (Slug) *</Label>
            <Input
              id="club-slug"
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value);
              }}
              placeholder="clb-pickleball-thu-duc"
              required
              disabled={loading}
              className="min-h-[46px] rounded-xl text-base"
            />
            <p className="text-xs text-slate-500">
              Tự động tạo từ tên CLB. Chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-).
            </p>
          </div>
        </CollapsibleCard>

        <StickyFormFooter>
          <Link href="/clubs" className="shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              className="min-h-[48px] rounded-xl px-5"
            >
              Hủy
            </Button>
          </Link>
          <Button
            type="submit"
            disabled={loading || !name.trim()}
            data-testid="submit-create-club-btn"
            className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
            {clubType === 'venue_host' ? 'Tạo Cụm Sân' : 'Tạo câu lạc bộ'}
          </Button>
        </StickyFormFooter>
      </form>
    </div>
  );
}

export default function NewClubPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-xl mx-auto p-6 text-center text-sm text-slate-500">
          Đang tải biểu mẫu tạo CLB...
        </div>
      }
    >
      <NewClubFormContent />
    </Suspense>
  );
}
