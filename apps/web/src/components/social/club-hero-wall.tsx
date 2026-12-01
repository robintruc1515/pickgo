'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, Trophy, Sparkles, Newspaper, Award, Image as ImageIcon, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import { HeaderSnowfall } from '@/components/layout/header-snowfall';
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
      const webp = await compressImageToWebP(file, 1400, 0.8);
      const path = `clubs/${clubId}/hero-cover-${Date.now()}.webp`;
      const { error: upErr } = await supabase.storage
        .from('club-media')
        .upload(path, webp, { contentType: 'image/webp', upsert: true });
      if (!upErr) {
        await supabase.from('clubs').update({ cover_url: path }).eq('id', clubId);
        router.refresh();
      }
    } finally {
      setUploadingCover(false);
    }
  };

  const subTabs = [
    { key: 'feed', label: 'Bảng tin', href: `/clubs/${clubId}/feed`, icon: Newspaper },
    { key: 'hall-of-fame', label: 'Danh vọng', href: `/clubs/${clubId}/hall-of-fame`, icon: Award },
    { key: 'memories', label: 'Bảo tàng', href: `/clubs/${clubId}/memories`, icon: ImageIcon },
  ] as const;

  return (
    <>
      <div
        className="sticky top-0 z-30 -mx-3 -mt-[max(0.75rem,env(safe-area-inset-top))] h-[env(safe-area-inset-top)] bg-[#0F3D2E]/95 backdrop-blur-sm sm:hidden"
        aria-hidden="true"
      />
      <div className="-mx-3 sm:mx-0 sm:mt-0 overflow-hidden sm:rounded-2xl shadow-sm bg-white border-b sm:border border-slate-200/80">
      {/* Compact Hero Cover (~140px on mobile) */}
      <div className="relative overflow-hidden zalo-header-gradient text-white px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3.5">
        <HeaderSnowfall />
        {coverSignedUrl && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={coverSignedUrl}
              alt={clubName}
              className="absolute inset-0 w-full h-full object-cover opacity-35"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-blue-950/45 to-blue-900/35" />
          </>
        )}

        <div className="relative z-10 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-100">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{memberCount} thành viên • Tường nhà CLB</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate mt-0.5">
              {clubName}
            </h1>
            <p className="text-xs text-blue-50/90 truncate">
              {motto || 'Lên sân, Kết nối & Giải đấu Pickleball'}
            </p>
          </div>

          {isStaff && (
            <label
              title="Đổi ảnh bìa Hero Wall"
              className="shrink-0 min-w-[44px] min-h-[44px] rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur flex items-center justify-center cursor-pointer transition"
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

        {/* Championship Banners Strip */}
        <div className="relative z-10 mt-3 flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
          {banners.length > 0 ? (
            banners.map((b) => (
              <Link
                key={b.id}
                href={`/clubs/${clubId}/hall-of-fame`}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 border border-amber-300/40 backdrop-blur px-2.5 py-1 text-[11px] font-semibold text-amber-50 hover:bg-amber-400/30 transition"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="max-w-[140px] truncate">{b.team_name}</span>
                <span className="text-amber-200/90">
                  • {b.season_label || b.tournament_name}
                </span>
              </Link>
            ))
          ) : (
            <Link
              href={`/clubs/${clubId}/hall-of-fame`}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-blue-50 hover:bg-white/25 transition"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>Xem Tủ Cúp & Đại sảnh Danh vọng</span>
            </Link>
          )}
        </div>
      </div>

      {/* 3 Sub-tabs: Bảng tin | Danh vọng | Bảo tàng */}
      <div className="grid grid-cols-3 bg-slate-50/90 p-1 gap-1 border-t border-slate-100">
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              className={cn(
                'min-h-[44px] rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 transition',
                active
                  ? 'bg-white text-[#0F3D2E] font-bold shadow-xs border border-slate-200/70'
                  : 'text-slate-600 font-medium hover:text-slate-900',
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      {/* 6 Quick Actions (1 compact scrollable row on /feed so Stories & Newsfeed stay above the fold) */}
      {activeTab === 'feed' && (
        <div className="flex items-center gap-2 px-3 py-2 bg-white border-t border-slate-100 overflow-x-auto no-scrollbar">
          {[
            { label: '🏆 Tủ Cúp', href: `/clubs/${clubId}/hall-of-fame?wall=champions` },
            { label: '🎖️ Rank CLB', href: `/clubs/${clubId}/hall-of-fame?wall=rank` },
            { label: '📸 Bảo tàng', href: `/clubs/${clubId}/memories` },
            { label: '📅 Lịch sân', href: `/clubs/${clubId}/activities` },
            { label: '⚔️ Giải đấu', href: `/clubs/${clubId}/tournaments` },
            { label: '🪪 Thẻ VĐV', href: '/profile' },
          ].map((qa) => (
            <Link
              key={qa.label}
              href={qa.href}
              className="shrink-0 min-h-[36px] px-3 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-[#0F3D2E] text-slate-700 text-xs font-semibold inline-flex items-center transition active:scale-95"
            >
              {qa.label}
            </Link>
          ))}
        </div>
      )}
      </div>
    </>
  );
}
