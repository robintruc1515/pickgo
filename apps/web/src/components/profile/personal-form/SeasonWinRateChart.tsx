'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { SeasonBarItem } from './types';

export function SeasonWinRateChart({
  seasons,
}: {
  seasons: SeasonBarItem[];
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    seasons[seasons.length - 1]?.tournament_id ?? null,
  );

  useEffect(() => {
    setSelectedId(seasons[seasons.length - 1]?.tournament_id ?? null);
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
    }
  }, [seasons]);

  if (seasons.length === 0) return null;

  const selected =
    seasons.find((s) => s.tournament_id === selectedId) ??
    seasons[seasons.length - 1];

  const rankLabel =
    selected?.final_rank === 1
      ? '🥇 Vô địch'
      : selected?.final_rank === 2
        ? '🥈 Á quân'
        : selected?.final_rank === 3
          ? '🥉 Hạng 3'
          : null;

  const diffSign = (selected?.point_diff ?? 0) > 0 ? '+' : '';

  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">
          Phong độ theo mùa giải
        </h3>
        <span className="text-[11px] font-medium text-slate-500">
          Chạm cột để xem chi tiết
        </span>
      </div>

      {/* Horizontal Scrollable Bar Chart (max ~6 bars visible at 390px) */}
      <div
        ref={scrollRef}
        className="flex items-end gap-2.5 overflow-x-auto pb-2 pt-4 no-scrollbar"
      >
        {seasons.map((bar) => {
          const isSelected = bar.tournament_id === selected?.tournament_id;
          const barHeightPx = Math.max(14, Math.round((bar.win_rate_pct / 100) * 96));

          return (
            <button
              key={bar.tournament_id}
              type="button"
              onClick={() => setSelectedId(bar.tournament_id)}
              className="flex min-w-[50px] shrink-0 flex-col items-center gap-1 focus:outline-none"
            >
              <span
                className={`text-[11px] font-bold tabular-nums ${
                  isSelected ? 'text-[#0F3D2E]' : 'text-slate-600'
                }`}
              >
                {Math.round(bar.win_rate_pct)}%
              </span>

              <div className="flex h-[100px] w-8 items-end justify-center rounded-t-lg bg-slate-100/80 p-0.5">
                <div
                  className={`w-full rounded-t-md transition-all ${
                    isSelected
                      ? 'bg-[#C9A227] shadow-sm'
                      : 'bg-[#165B43] opacity-85 hover:opacity-100'
                  }`}
                  style={{ height: `${barHeightPx}px` }}
                />
              </div>

              <span
                className={`text-[11px] font-bold ${
                  isSelected ? 'text-[#0F3D2E]' : 'text-slate-700'
                }`}
              >
                {bar.short_label}
              </span>

              <span className="min-h-[16px] text-[10px] font-semibold text-slate-500">
                {bar.rank_badge_label ?? '—'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Interactive Selected Summary */}
      {selected && (
        <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-bold text-[#0F3D2E]">{selected.season_label}</span>
          {selected.partner_names ? ` • Cặp cùng ${selected.partner_names}` : ''}
          {rankLabel ? ` • ${rankLabel}` : ''}
          {' • '}
          <span className="font-semibold tabular-nums">
            {selected.matches_won}T–{selected.matches_lost}B (HS {diffSign}
            {selected.point_diff})
          </span>
        </div>
      )}
    </div>
  );
}
