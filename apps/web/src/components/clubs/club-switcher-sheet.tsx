'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, Compass, Layers, Plus, Search, Star, X } from 'lucide-react';
import {
  formatClubRoleLabel,
  useActiveClub,
} from '@/components/clubs/active-club-context';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

interface ClubSwitcherSheetProps {
  open: boolean;
  onClose: () => void;
  mode: 'feed' | 'chat';
  selectedScope: 'all' | string;
  onSelectScope: (scope: 'all' | string) => void;
}

export function ClubSwitcherSheet({
  open,
  onClose,
  mode,
  selectedScope,
  onSelectScope,
}: ClubSwitcherSheetProps) {
  const { clubs, sortedClubs, pinnedClubIds, togglePinClub } = useActiveClub();
  const [query, setQuery] = useState('');

  const filteredClubs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedClubs;
    return sortedClubs.filter((c) => c.name.toLowerCase().includes(q));
  }, [sortedClubs, query]);

  if (!open) return null;

  const pinSet = new Set(pinnedClubIds);
  const showAllOption = mode === 'feed' && clubs.length >= 2;
  const showSearch = clubs.length >= 4;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-[18px] font-bold text-[#0F172A]">Chuyển CLB nhanh</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chuyển CLB"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Optional Search when >= 4 clubs */}
        {showSearch && (
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm tên CLB..."
                className="h-[44px] w-full rounded-xl border border-slate-200 bg-[#F8F9FA] pl-10 pr-3 text-base text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Scrollable List (max-h-[75dvh]) */}
        <div className="max-h-[75dvh] flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5">
          {/* Unified Feed Option (Only in Feed mode with >= 2 clubs) */}
          {showAllOption && !query.trim() && (
            <button
              type="button"
              onClick={() => {
                onSelectScope('all');
                onClose();
              }}
              className={cn(
                'flex min-h-[68px] w-full items-center justify-between gap-3 rounded-2xl p-3.5 text-left transition-all',
                selectedScope === 'all'
                  ? 'border-2 border-[#0F3D2E] bg-[#ECFDF5]'
                  : 'border border-slate-200 bg-white hover:bg-slate-50',
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#C9A227] bg-[#0F3D2E] text-[#C9A227]">
                  <Layers className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-[#0F172A]">
                    Tất cả CLB của tôi ({clubs.length})
                  </p>
                  <p className="text-sm text-slate-600 line-clamp-1">
                    Hiển thị gộp bài viết &amp; Stories từ mọi CLB bạn tham gia
                  </p>
                </div>
              </div>
              {selectedScope === 'all' && (
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F3D2E] text-white">
                  <Check className="h-3.5 w-3.5" />
                </span>
              )}
            </button>
          )}

          {filteredClubs.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Không tìm thấy CLB nào phù hợp.
            </p>
          ) : (
            filteredClubs.map((club) => {
              const isSelected = selectedScope === club.id;
              const isPinned = pinSet.has(club.id);
              const isStaff = club.role === 'owner' || club.role === 'admin';
              const roleLabel = formatClubRoleLabel(club.role, club.functional_role);

              return (
                <div
                  key={club.id}
                  className={cn(
                    'flex min-h-[68px] items-center justify-between gap-2 rounded-2xl p-3.5 transition-all',
                    isSelected
                      ? 'border-2 border-[#0F3D2E] bg-[#ECFDF5]'
                      : 'border border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectScope(club.id);
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#C9A227] bg-[#0F3D2E] text-base font-extrabold text-white">
                      {club.logo_url ? (
                        <img
                          src={resolveMediaUrl(club.logo_url) ?? club.logo_url}
                          alt={club.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span>{club.name.charAt(0).toUpperCase()}</span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-base font-bold text-[#0F172A]">
                          {club.name}
                        </p>
                        {isStaff && club.pending_count > 0 && (
                          <span className="shrink-0 rounded-full bg-[#C81E3A] px-2 py-0.5 text-xs font-bold text-white">
                            {club.pending_count} chờ duyệt
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-600">
                        {roleLabel} • {club.member_count} thành viên
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePinClub(club.id);
                      }}
                      aria-label={isPinned ? `Bỏ ghim ${club.name}` : `Ghim ${club.name}`}
                      className={cn(
                        'flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full transition',
                        isPinned
                          ? 'bg-[#FEF3C7] text-[#C9A227]'
                          : 'text-slate-300 hover:bg-slate-100 hover:text-slate-500',
                      )}
                    >
                      <Star className={cn('h-5 w-5', isPinned && 'fill-[#C9A227]')} />
                    </button>

                    {isSelected && (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F3D2E] text-white">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Bottom 2 Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 bg-white px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3">
          <Link
            href="/clubs"
            onClick={onClose}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-[15px] font-semibold text-[#0F172A] hover:bg-slate-50"
          >
            <Compass className="h-4 w-4 text-[#0F3D2E]" />
            Khám phá CLB
          </Link>
          <Link
            href="/clubs/new"
            onClick={onClose}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[15px] font-semibold text-white hover:bg-[#165B43]"
          >
            <Plus className="h-4 w-4 text-[#C9A227]" />
            Tạo CLB mới
          </Link>
        </div>
      </div>
    </div>
  );
}
