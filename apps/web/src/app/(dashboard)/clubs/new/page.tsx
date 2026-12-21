'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { findRegionCentroid, normalizeVnRegionName } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { slugify } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';
import {
  ClubGoogleMapsLocationPicker,
  type ClubGoogleMapsLocationValue,
} from '@/components/clubs/club-google-maps-location-picker';

function NewClubFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const initialCityParam = normalizeVnRegionName(searchParams.get('city')) ?? '';
  const initialDistrictParam = searchParams.get('district')?.trim() ?? '';
  const initialCentroid = initialCityParam
    ? findRegionCentroid(initialCityParam, initialDistrictParam || null)
    : null;

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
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
    if (cleanSlug.length < 3) {
      setError('Đường dẫn (slug) phải có ít nhất 3 ký tự chữ thường hoặc số.');
      return;
    }

    if (!location.regionCity.trim() && (location.lat == null || location.lng == null)) {
      setError('Vui lòng chọn Tỉnh/Thành phố, sân nhà hoặc lấy GPS để định vị CLB.');
      return;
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

    const { data, error: insertError } = await (
      supabase as unknown as {
        from: (tbl: string) => {
          insert: (payload: Record<string, unknown>) => {
            select: (cols: string) => {
              single: () => Promise<{ data: { id: string } | null; error: { code?: string; message: string } | null }>;
            };
          };
        };
      }
    )
      .from('clubs')
      .insert({
        name: name.trim(),
        slug: cleanSlug,
        created_by: user.id,
        region_city: normalizeVnRegionName(location.regionCity) ?? (location.regionCity.trim() || null),
        region_district: location.regionDistrict.trim() || null,
        location_label: fallbackLabel,
        home_venue_id: location.homeVenueId,
        home_venue_name: location.homeVenueName.trim() || null,
        home_maps_url: location.homeMapsUrl.trim() || null,
        lat: location.lat,
        lng: location.lng,
        location_source: location.locationSource,
      })
      .select('id')
      .single();

    setLoading(false);

    if (insertError || !data) {
      if (insertError?.code === '23505') {
        setError('Đường dẫn (slug) này đã được sử dụng, vui lòng chọn tên khác.');
      } else {
        setError(insertError?.message ?? 'Không thể tạo CLB lúc này.');
      }
      return;
    }

    router.push(`/clubs/${data.id}`);
    router.refresh();
  };

  return (
    <div className="max-w-xl mx-auto space-y-4 pb-8">
      <UnifiedPageHeader
        title="Tạo câu lạc bộ mới"
        subtitle="Bạn sẽ tự động trở thành Chủ CLB"
        backHref="/clubs"
      />

      <form onSubmit={handleSubmit} className="space-y-4">
        <Card className="border-slate-200/80">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="club-name">Tên câu lạc bộ *</Label>
              <Input
                id="club-name"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="VD: CLB Pickleball Thủ Đức"
                required
                disabled={loading}
                className="h-[46px] rounded-xl"
              />
            </div>

            <ClubGoogleMapsLocationPicker
              value={location}
              onChange={setLocation}
              disabled={loading}
              required
              title="Định vị sân sinh hoạt CLB bằng Google Maps (Bắt buộc)"
            />

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                {error}
              </div>
            )}
          </CardContent>
        </Card>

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
            />
            <p className="text-xs text-slate-500">
              Tự động tạo từ tên CLB. Chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-).
            </p>
          </div>
        </CollapsibleCard>

        <StickyFormFooter>
          <Link href="/clubs" className="shrink-0">
            <Button type="button" variant="outline" disabled={loading} className="min-h-[48px] rounded-xl px-5">
              Hủy
            </Button>
          </Link>
          <Button
            type="submit"
            disabled={loading || !name.trim()}
            className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Tạo câu lạc bộ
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
