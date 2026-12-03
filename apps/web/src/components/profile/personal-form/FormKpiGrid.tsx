'use client';

import React from 'react';
import type {
  FormMode,
  PersonalFormStatsPayload,
  WaterFormStatsPayload,
} from './types';

export function FormKpiGrid({
  mode,
  tournamentKpis,
  waterStats,
}: {
  mode: FormMode;
  tournamentKpis?: PersonalFormStatsPayload['kpis'];
  waterStats?: WaterFormStatsPayload | null;
}) {
  if (mode === 'water') {
    const won = waterStats?.matches_won ?? 0;
    const lost = waterStats?.matches_lost ?? 0;
    const winRate = waterStats?.win_rate_pct ?? 0;
    const drinksWon = waterStats?.drinks_won_count ?? 0;
    const drinksSponsored = waterStats?.drinks_sponsored_count ?? 0;
    const pendingTreat = waterStats?.pending_treat_count ?? 0;
    const refereed = waterStats?.refereed_matches_count ?? 0;

    return (
      <div className="space-y-2.5">
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-medium text-teal-900">
          Thống kê giao lưu CLB — Không ảnh hưởng Bậc Vợt Kim Loại &amp; BXH Giải đấu
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-semibold text-slate-500">
              Trận thắng kèo
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {winRate}%
            </div>
            <div className="mt-1 text-xs text-slate-600 tabular-nums">
              {won} Thắng • {lost} Thua
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-semibold text-slate-500">
              Vua Săn Nước
            </div>
            <div className="mt-1 text-2xl font-bold text-[#16A34A] tabular-nums">
              {drinksWon} ly
            </div>
            <div className="mt-1 text-xs text-slate-600">
              Phần nước được mời
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-semibold text-slate-500">
              Mạnh Thường Quân
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {drinksSponsored} ly
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {pendingTreat > 0 ? (
                <span className="font-semibold text-amber-600">
                  ⏳ Còn {pendingTreat} kèo chưa mời
                </span>
              ) : (
                'Đã mời anh em'
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
            <div className="text-[11px] font-semibold text-slate-500">
              Trọng Tài Quốc Dân
            </div>
            <div className="mt-1 text-2xl font-bold text-[#0F3D2E] tabular-nums">
              {refereed}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              Trận cầm máy bắt chính
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!tournamentKpis) return null;

  const diffPrefix = tournamentKpis.point_diff > 0 ? '+' : '';
  const diffColor =
    tournamentKpis.point_diff > 0
      ? 'text-[#16A34A]'
      : tournamentKpis.point_diff < 0
        ? 'text-red-600'
        : 'text-slate-900';

  return (
    <div className="grid grid-cols-2 gap-2.5">
      {/* 1. Tỷ lệ thắng */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
        <div className="text-[11px] font-semibold text-slate-500">Tỷ lệ thắng</div>
        <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
          {tournamentKpis.win_rate_pct}%
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-[#16A34A]"
            style={{ width: `${Math.min(100, Math.max(0, tournamentKpis.win_rate_pct))}%` }}
          />
        </div>
        <div className="mt-1.5 text-xs text-slate-600 tabular-nums">
          {tournamentKpis.matches_won} Thắng • {tournamentKpis.matches_lost} Thua
        </div>
      </div>

      {/* 2. Hiệu số điểm */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
        <div className="text-[11px] font-semibold text-slate-500">Hiệu số điểm</div>
        <div className={`mt-1 text-2xl font-bold tabular-nums ${diffColor}`}>
          {diffPrefix}
          {tournamentKpis.point_diff}
        </div>
        <div className="mt-2 text-xs text-slate-600 tabular-nums">
          TB {tournamentKpis.avg_points_for} – {tournamentKpis.avg_points_against} / trận
        </div>
      </div>

      {/* 3. Bục vinh danh */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
        <div className="text-[11px] font-semibold text-slate-500">Bục vinh danh</div>
        <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
          {tournamentKpis.podium_seasons_count} / {tournamentKpis.total_seasons_count}{' '}
          <span className="text-sm font-semibold text-slate-500">mùa</span>
        </div>
        <div className="mt-2 text-xs font-medium text-slate-700 tabular-nums">
          🥇 {tournamentKpis.gold_count} • 🥈 {tournamentKpis.silver_count} • 🥉{' '}
          {tournamentKpis.bronze_count}
        </div>
      </div>

      {/* 4. Bản lĩnh sát nút */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
        <div className="text-[11px] font-semibold text-slate-500">
          Bản lĩnh sát nút
        </div>
        {tournamentKpis.clutch_matches_count > 0 ? (
          <>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {tournamentKpis.clutch_win_rate_pct ?? 0}%{' '}
              <span className="text-xs font-semibold text-slate-500">
                ({tournamentKpis.clutch_won}T–{tournamentKpis.clutch_lost}B)
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500">Trận cách 1–2 điểm</div>
          </>
        ) : (
          <>
            <div className="mt-1 text-2xl font-bold text-slate-400 tabular-nums">
              —
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Chưa có trận sát nút
            </div>
          </>
        )}
      </div>
    </div>
  );
}
