'use client';

import { ChevronDown } from 'lucide-react';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

export function TargetClubSelector({
  clubs,
  targetClubId,
  onChangeTargetClubId,
}: {
  clubs: ActiveClubSummary[];
  targetClubId: string;
  onChangeTargetClubId: (clubId: string) => void;
}) {
  if (clubs.length === 0) return null;

  const selected = clubs.find((c) => c.id === targetClubId) ?? clubs[0];

  return (
    <div className="rounded-2xl border border-[#0F3D2E]/25 bg-[#ECFDF5] px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2 min-h-[44px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#C9A227] bg-[#0F3D2E] text-sm font-extrabold text-white">
            {selected?.logo_url ? (
              <img
                src={resolveMediaUrl(selected.logo_url) ?? selected.logo_url}
                alt={selected.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <span>{selected?.name.charAt(0).toUpperCase() || 'C'}</span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0F3D2E]/80">Đăng vào CLB:</p>
            <p className="truncate text-[15px] font-bold text-[#0F172A]">
              {selected?.name ?? 'CLB'}
            </p>
          </div>
        </div>

        {clubs.length > 1 && (
          <div className="relative shrink-0">
            <select
              aria-label="Chọn CLB đăng bài"
              value={selected?.id ?? targetClubId}
              onChange={(e) => onChangeTargetClubId(e.target.value)}
              className="min-h-[44px] cursor-pointer appearance-none rounded-xl border border-[#0F3D2E]/30 bg-white pl-3 pr-8 text-base font-semibold text-[#0F3D2E] focus:border-[#0F3D2E] focus:outline-none"
            >
              {clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0F3D2E]" />
          </div>
        )}
      </div>
    </div>
  );
}
