'use client';

import React from 'react';
import type { FormClubOption, FormMode, FormSeasonOption } from './types';

export function FormContextFilterBar({
  mode,
  onModeChange,
  clubs,
  selectedClubId,
  onClubChange,
  seasons,
  timeScope,
  onTimeScopeChange,
}: {
  mode: FormMode;
  onModeChange: (m: FormMode) => void;
  clubs: FormClubOption[];
  selectedClubId: string | null;
  onClubChange: (clubId: string | null) => void;
  seasons: FormSeasonOption[];
  timeScope: string;
  onTimeScopeChange: (scope: string) => void;
}) {
  return (
    <div className="space-y-2.5">
      {/* Row 1: Segmented Control (min-h 44px) */}
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
        <button
          type="button"
          onClick={() => onModeChange('tournament')}
          className={`min-h-[44px] rounded-xl px-2 text-xs sm:text-sm font-bold transition-colors ${
            mode === 'tournament'
              ? 'bg-[#0F3D2E] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          🏆 Giải đấu
        </button>
        <button
          type="button"
          onClick={() => onModeChange('water')}
          className={`min-h-[44px] rounded-xl px-2 text-xs sm:text-sm font-bold transition-colors ${
            mode === 'water'
              ? 'bg-teal-700 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          🥤 Kèo nước
        </button>
        <button
          type="button"
          onClick={() => onModeChange('scar')}
          className={`min-h-[44px] rounded-xl px-2 text-xs sm:text-sm font-bold transition-colors ${
            mode === 'scar'
              ? 'bg-[#C81E3A] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          ⚔️ Kiếm sẹo
        </button>
      </div>

      {/* Row 2: Horizontal Scrollable Club + Time/Season Pills */}
      {mode !== 'scar' && (
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        {clubs.length > 1 && (
          <select
            aria-label="Lọc theo CLB"
            value={selectedClubId ?? ''}
            onChange={(e) => onClubChange(e.target.value || null)}
            className="h-9 shrink-0 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-[#0F3D2E] focus:outline-none"
          >
            <option value="">Tất cả CLB</option>
            {clubs.map((c) => (
              <option key={c.club_id} value={c.club_id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={() => onTimeScopeChange('all')}
          className={`h-9 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors ${
            timeScope === 'all'
              ? 'bg-[#0F3D2E] text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          Toàn bộ
        </button>
        <button
          type="button"
          onClick={() => onTimeScopeChange('3m')}
          className={`h-9 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors ${
            timeScope === '3m'
              ? 'bg-[#0F3D2E] text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          3 tháng gần đây
        </button>
        {mode === 'tournament' && (
          <button
            type="button"
            onClick={() => onTimeScopeChange('last_10')}
            className={`h-9 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors ${
              timeScope === 'last_10'
                ? 'bg-[#0F3D2E] text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            10 trận gần nhất
          </button>
        )}
        {mode === 'tournament' &&
          seasons.map((s) => {
            const val = `season:${s.tournament_id}`;
            const active = timeScope === val;
            return (
              <button
                key={s.tournament_id}
                type="button"
                onClick={() => onTimeScopeChange(val)}
                className={`h-9 shrink-0 rounded-full px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#C9A227] text-slate-950'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {s.short_label}
              </button>
            );
          })}
      </div>
      )}
    </div>
  );
}
