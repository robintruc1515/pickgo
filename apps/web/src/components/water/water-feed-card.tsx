'use client';

import Link from 'next/link';
import { ArrowRight, CupSoda, Scale } from 'lucide-react';
import type { WaterMatchCardSharePayload } from '@/lib/water/types';

export function WaterFeedCard({ payload }: { payload: WaterMatchCardSharePayload }) {
  const winNames =
    payload.winnerSide === 'a'
      ? payload.teamANames.join(' – ')
      : payload.teamBNames.join(' – ');
  const loseNames =
    payload.winnerSide === 'a'
      ? payload.teamBNames.join(' – ')
      : payload.teamANames.join(' – ');
  const winScore =
    payload.winnerSide === 'a' ? payload.scoreA : payload.scoreB;
  const loseScore =
    payload.winnerSide === 'a' ? payload.scoreB : payload.scoreA;

  const isSettled = payload.treatStatus === 'settled';
  const isWaived = payload.treatStatus === 'waived';

  return (
    <div className="overflow-hidden rounded-2xl border border-[#0F3D2E]/20 bg-gradient-to-br from-white to-[#ECFDF5]/50 shadow-2xs">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-[#0F3D2E] px-3.5 py-2 text-white">
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#FDE68A]">
          <CupSoda className="h-3.5 w-3.5" />
          KÈO NƯỚC GIAO LƯU • {payload.courtLabel}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
            isSettled
              ? 'bg-emerald-400/20 text-emerald-200'
              : isWaived
                ? 'bg-white/15 text-slate-200'
                : 'bg-[#C9A227] text-[#0F3D2E]'
          }`}
        >
          {isSettled ? '✓ Đã mời nước' : isWaived ? 'Miễn mời' : '⏳ Chờ mời nước'}
        </span>
      </div>

      <div className="space-y-2 p-3.5 text-xs">
        {payload.winnerSide ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-extrabold text-[#0F3D2E]">
                🏆 {winNames}
              </p>
              <p className="truncate font-medium text-slate-600">
                🤝 {loseNames}
              </p>
            </div>
            <div className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-base font-black tabular-nums text-[#0F3D2E] ring-1 ring-slate-200">
              {winScore} – {loseScore}
            </div>
          </div>
        ) : (
          <p className="font-bold text-slate-800">
            {payload.teamANames.join(' – ')} vs {payload.teamBNames.join(' – ')}
          </p>
        )}

        {payload.ruleBadge && (
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600">
            🎯 {payload.ruleBadge}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FEF3C7]/70 px-3 py-2 text-[11px] font-semibold text-amber-950">
          <span>
            🎁 {payload.drinkCount} phần <strong>{payload.drinkLabel}</strong>
          </span>
          {payload.refereeName && (
            <span className="inline-flex items-center gap-1 text-slate-700">
              <Scale className="h-3 w-3" />
              TT: {payload.refereeName}
            </span>
          )}
        </div>

        <Link
          href={payload.href}
          className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E]/20 bg-white px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5]"
        >
          <span>Mở Sổ Kèo Nước CLB</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
