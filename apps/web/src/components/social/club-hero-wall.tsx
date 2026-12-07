'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, Trophy, Sparkles, Newspaper, Award, Image as ImageIcon, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressProfileImage } from '@/lib/image-compress';
import { uploadMediaToR2 } from '@/lib/media/storage-adapter';
import { HeaderSnowfall } from '@/components/layout/header-snowfall';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';

export interface HeroTrophyBanner {
  id: string;
  team_name: string;
  season_label: string | null;
  placement: number;
  tournament_name: string;
  category_name: string;
}

interface ClubHeroWallProps {
  clubId: string;
  clubName: string;
  motto: string | null;
  coverSignedUrl: string | null;
  memberCount: number;
  banners: HeroTrophyBanner[];
  activeTab: 'feed' | 'hall-of-fame' | 'memories';
  isStaff: boolean;
}

export function ClubHeroWall({
  clubId,
  clubName,
  motto,
  coverSignedUrl,
  memberCount,
  banners,
  activeTab,
  isStaff,
}: ClubHeroWallProps) {
  const supabase = createClient();
  const router = useRouter();
  const [uploadingCover, setUploadingCover] = useState(false);

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isStaff) return;
    setUploadingCover(true);
    try {
      const webp = await cropAndCompressProfileImage(file, 'cover');
      const uploaded = await uploadMediaToR2(webp, {
        scope: 'club-media',
        folder: `${clubId}/hero-cover`,
        clubId,
        fallbackPath: `clubs/${clubId}/hero-cover-${Date.now()}.webp`,
      });
      await supabase.from('clubs').update({ cover_url: uploaded.path }).eq('id', clubId);
      router.refresh();
    } finally {
      setUploadingCover(false);
    }
  };

  const navPills = [
    { key: 'feed', label: '📰 Bảng tin', href: `/clubs/${clubId}/feed` },
    { key: 'live', label: '🔴 Phòng Live', href: `/clubs/${clubId}/live` },
    { key: 'activities', label: '📅 Lịch sân', href: `/clubs/${clubId}/activities` },
    { key: 'hall-of-fame', label: '🏆 Tủ Cúp & Danh vọng', href: `/clubs/${clubId}/hall-of-fame` },
    { key: 'rank', label: '🎖️ Rank CLB', href: `/clubs/${clubId}/hall-of-fame?wall=rank` },
    { key: 'memories', label: '🖼️ Bảo tàng', href: `/clubs/${clubId}/memories` },
  ] as const;

  return (
    <>
      <div className="w-full mx-0 mt-0 overflow-hidden rounded-none md:rounded-t-2xl bg-white border-b border-slate-100 md:border md:border-slate-200/80">
        {/* Compact Hero Cover */}
        <div className="relative overflow-hidden zalo-header-gradient text-white px-4 pt-5 pb-3.5">
          <HeaderSnowfall />
          <ChristmasFairyLights compact />
          <FestiveWarmGlow />
          <ChristmasHollyCorner position="bottom-right" className="w-16 h-12 opacity-80" />
          {coverSignedUrl && (
            <>
              <SmartImage
                src={coverSignedUrl}
                alt={clubName}
                priority
                className="absolute inset-0 w-full h-full opacity-35"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-[#0F3D2E]/50 to-[#165B43]/35" />
            </>
          )}

          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
                {clubName}
              </h1>
              <p className="text-xs text-emerald-100/90 truncate mt-0.5">
                {memberCount} thành viên{motto ? ` • ${motto}` : ''}
              </p>
            </div>

            {isStaff && (
              <label
                title="Đổi ảnh bìa Hero Wall"
                className="shrink-0 min-w-[40px] min-h-[40px] rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur flex items-center justify-center cursor-pointer transition"
              >
                {uploadingCover ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleCoverUpload}
                  className="sr-only"
                  disabled={uploadingCover}
                />
              </label>
            )}
          </div>
        </div>

        {/* Single Horizontal Scrollable Pill Navigation (no duplicate tabs/strips) */}
        <div className="bg-white border-b border-slate-100 px-3 md:px-4 py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {navPills.map((pill) => {
            const isActive = activeTab === pill.key;
            return (
              <Link
                key={pill.key}
                href={pill.href}
                className={cn(
                  'shrink-0 min-h-[36px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center transition active:scale-95',
                  isActive
                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                )}
              >
                {pill.label}
              </Link>
            );
          })}
        </div>
      </div>
    </>
  );
}
