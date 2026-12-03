'use client';

import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { FormDotMatch, FormMode, WaterChainItem } from './types';

function MatchRow({ m }: { m: FormDotMatch }) {
  const isWin = m.result === 'W';
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5 border-l-4 ${
        isWin ? 'border-l-[#16A34A]' : 'border-l-slate-300'
      }`}
    >
      <div className="min-w-0">
        <div className="truncate text-xs font-bold text-slate-900">
          {m.short_season_label}
          {m.partner_name ? ` • Cùng ${m.partner_name}` : ''}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-slate-500">
          vs {m.opponent_names || 'Đối thủ'}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-sm font-extrabold text-slate-900 tabular-nums">
          {m.score_text}
        </div>
        <div
          className={`text-[10px] font-bold ${
            isWin ? 'text-[#16A34A]' : 'text-slate-500'
          }`}
        >
          {isWin ? 'Thắng' : 'Thua'}
        </div>
      </div>
    </div>
  );
}

export function RecentMatchesSection({
  mode,
  matches,
  totalCount,
  hasMore,
  waterChains,
}: {
  mode: FormMode;
  matches: FormDotMatch[];
  totalCount: number;
  hasMore: boolean;
  waterChains: WaterChainItem[];
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'W' | 'L'>('all');

  const top5 = matches.slice(0, 5);
  const filteredDrawerMatches = useMemo(() => {
    if (filter === 'all') return matches;
    return matches.filter((m) => m.result === filter);
  }, [matches, filter]);

  if (mode === 'water') {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-sm font-bold text-slate-900">
          5 chuỗi kèo nước gần nhất
        </h3>
        {waterChains.length === 0 ? (
          <p className="text-xs text-slate-500">
            Chưa có chuỗi kèo nước nào hoàn tất trong phạm vi đã chọn.
          </p>
        ) : (
          <div className="space-y-2">
            {waterChains.map((c) => {
              const dateText = c.played_at
                ? new Date(c.played_at).toLocaleDateString('vi-VN')
                : '';
              const settled = c.treat_status_label === 'Đã mời nước';
              return (
                <div
                  key={c.chain_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">
                      {dateText} • {c.games_count} ván ({c.total_cups} ly)
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {c.referee_name ? `Trọng tài: ${c.referee_name}` : 'Giao lưu CLB'}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      settled
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {settled ? '✓ Đã mời nước' : '⏳ Đang chờ mời'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (matches.length === 0) return null;

  return (
    <>
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">5 trận gần nhất</h3>
          {hasMore && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="text-xs font-bold text-[#0F3D2E] hover:underline"
            >
              Xem tất cả ({totalCount})
            </button>
          )}
        </div>

        <div className="space-y-2">
          {top5.map((m) => (
            <MatchRow key={m.match_id} m={m} />
          ))}
        </div>
      </div>

      {/* Bottom Sheet / Drawer for Full Match History */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-3xl bg-white p-4 shadow-2xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="text-base font-bold text-slate-900">
                Lịch sử thi đấu ({totalCount} trận)
              </h4>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Đóng lịch sử trận đấu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="my-3 flex gap-1.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'W', label: 'Thắng' },
                  { id: 'L', label: 'Thua' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[36px] rounded-full px-3.5 text-xs font-bold ${
                    filter === tab.id
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {filteredDrawerMatches.map((m) => (
                <MatchRow key={m.match_id} m={m} />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
