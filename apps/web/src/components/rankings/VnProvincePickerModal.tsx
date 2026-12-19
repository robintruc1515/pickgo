'use client';

import { useMemo, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import {
  VN_PROVINCES_34,
  VN_REGIONS,
  searchVietnamProvinces,
  type VnRegionCode,
} from '@tournament-os/engine';
import { cn } from '@/lib/utils';
import type { VnProvinceSummaryItem } from '@/lib/external-rankings/types';

interface VnProvincePickerModalProps {
  open: boolean;
  onClose: () => void;
  selectedProvinceCode: string | null;
  activeRegionFilter: VnRegionCode | null;
  provinceSummaries: VnProvinceSummaryItem[];
  onSelectProvince: (code: string | null, regionCode?: VnRegionCode | null) => void;
}

export function VnProvincePickerModal({
  open,
  onClose,
  selectedProvinceCode,
  activeRegionFilter,
  provinceSummaries,
  onSelectProvince,
}: VnProvincePickerModalProps) {
  const [query, setQuery] = useState('');

  const summaryByCode = useMemo(() => {
    const map = new Map<string, VnProvinceSummaryItem>();
    for (const row of provinceSummaries) map.set(row.code, row);
    return map;
  }, [provinceSummaries]);

  const searchResults = useMemo(() => {
    const hits = searchVietnamProvinces(query);
    return hits
      .filter((h) => !activeRegionFilter || h.province.regionCode === activeRegionFilter)
      .sort((a, b) => {
        const countA = summaryByCode.get(a.province.code)?.player_count ?? 0;
        const countB = summaryByCode.get(b.province.code)?.player_count ?? 0;
        if (countB !== countA) return countB - countA;
        return a.province.displayOrder - b.province.displayOrder;
      });
  }, [activeRegionFilter, query, summaryByCode]);

  const groupedByRegion = useMemo(() => {
    const regionsToShow = activeRegionFilter
      ? VN_REGIONS.filter((r) => r.code === activeRegionFilter)
      : VN_REGIONS;
    return regionsToShow.map((reg) => ({
      region: reg,
      items: searchResults.filter((r) => r.province.regionCode === reg.code),
    })).filter((g) => g.items.length > 0);
  }, [activeRegionFilter, searchResults]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chọn Tỉnh/Thành Việt Nam"
      data-testid="vn-province-picker-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden max-h-[88dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="h-5 w-5 text-[#C9A227] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-extrabold truncate">
                Chọn Tỉnh / Thành phố (34)
              </h3>
              <p className="text-[11px] text-emerald-100/85 truncate">
                Hỗ trợ tìm cả tên tỉnh cũ (vd: Quảng Nam → Đà Nẵng)
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-3.5 border-b border-slate-100 space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="vn-province-search-input"
              placeholder="Gõ tên tỉnh mới hoặc cũ (vd: Quảng Nam, Bình Dương, HCMC)..."
              className="w-full min-h-[44px] rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-9 text-base sm:text-sm font-medium text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Xóa"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {selectedProvinceCode && (
            <button
              type="button"
              onClick={() => {
                onSelectProvince(null, activeRegionFilter);
                setQuery('');
                onClose();
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>Bỏ lọc tỉnh — xem toàn bộ</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {groupedByRegion.length === 0 ? (
            <p className="py-8 text-center text-xs font-semibold text-slate-500">
              Không tìm thấy tỉnh/thành phù hợp với &ldquo;{query}&rdquo;.
            </p>
          ) : (
            groupedByRegion.map(({ region, items }) => (
              <div key={region.code} className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-500 px-1">
                  <span>{region.name}</span>
                  <span className="tabular-nums">{items.length} tỉnh/thành</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {items.map(({ province }) => {
                    const summary = summaryByCode.get(province.code);
                    const count = summary?.player_count ?? 0;
                    const active = selectedProvinceCode === province.code;
                    return (
                      <button
                        key={province.code}
                        type="button"
                        data-testid={`vn-province-option-${province.code}`}
                        onClick={() => {
                          onSelectProvince(province.code, province.regionCode);
                          setQuery('');
                          onClose();
                        }}
                        className={cn(
                          'min-h-[48px] rounded-2xl border px-3 py-2 text-left transition flex items-center justify-between gap-2',
                          active
                            ? 'bg-[#ECFDF5] border-[#0F3D2E] ring-1 ring-[#0F3D2E]/25'
                            : 'bg-white border-slate-200 hover:border-[#0F3D2E]/40 hover:bg-slate-50',
                        )}
                      >
                        <div className="min-w-0">
                          <p className="text-xs sm:text-[13px] font-extrabold text-slate-900 truncate">
                            {province.name}
                          </p>
                          {(province.mergedNote || summary?.top_player_name) && (
                            <p className="text-[10.5px] text-slate-500 truncate">
                              {province.mergedNote
                                ? `(${province.mergedNote})`
                                : `Top 1: ${summary?.top_player_name}`}
                            </p>
                          )}
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums',
                            count > 0
                              ? 'bg-[#0F3D2E] text-white'
                              : 'bg-slate-100 text-slate-500',
                          )}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
          <p className="text-center text-[10.5px] font-semibold text-slate-400">
            Danh mục chuẩn {VN_PROVINCES_34.length} tỉnh/thành trực thuộc Trung ương (3 miền)
          </p>
        </div>
      </div>
    </div>
  );
}
