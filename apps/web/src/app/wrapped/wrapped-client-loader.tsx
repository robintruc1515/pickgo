'use client';

import dynamic from 'next/dynamic';
import type { PickGoWrappedStats } from '@tournament-os/engine';

const WrappedStoryPlayer = dynamic(
  () => import('@/components/wrapped/WrappedStoryPlayer').then((m) => m.WrappedStoryPlayer),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-0 flex items-center justify-center bg-[#072219] text-white">
        <div className="text-center">
          <p className="text-3xl">✨</p>
          <p className="mt-2 text-sm font-bold text-[#FDE68A]">Đang mở tổng kết năm 2026...</p>
        </div>
      </div>
    ),
  },
);

export function WrappedClientLoader({
  stats,
  avatarDisplayUrl,
  heroPhotoDisplayUrl,
}: {
  stats: PickGoWrappedStats;
  avatarDisplayUrl: string | null;
  heroPhotoDisplayUrl: string | null;
}) {
  return (
    <WrappedStoryPlayer
      stats={stats}
      avatarDisplayUrl={avatarDisplayUrl}
      heroPhotoDisplayUrl={heroPhotoDisplayUrl}
    />
  );
}
