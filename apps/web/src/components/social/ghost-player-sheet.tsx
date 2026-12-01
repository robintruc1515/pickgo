'use client';

import { UserX, X } from 'lucide-react';

export interface GhostPlayerSummary {
  name: string;
  skillTier?: string | null;
  matchesPlayed?: number;
  matchesWon?: number;
  clubPoints?: number;
}

export function GhostPlayerSheet({
  player,
  onClose,
}: {
  player: GhostPlayerSummary | null;
  onClose: () => void;
}) {
  if (!player) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Thông tin Ghost Player"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <UserX className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">{player.name}</h3>
              <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                Chưa liên kết tài khoản PickGo
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
          <div>
            <p className="text-sm font-bold text-[#0F172A]">{player.skillTier || '—'}</p>
            <p className="text-[11px] text-slate-500">Trình độ</p>
          </div>
          <div>
            <p className="text-sm font-bold text-[#0F172A]">
              {player.matchesWon ?? 0}/{player.matchesPlayed ?? 0}
            </p>
            <p className="text-[11px] text-slate-500">Thắng / Trận</p>
          </div>
          <div>
            <p className="text-sm font-bold text-[#0F3D2E]">{player.clubPoints ?? 0} đ</p>
            <p className="text-[11px] text-slate-500">Điểm CLB</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-sm font-bold text-white"
        >
          Đóng
        </button>
      </div>
    </div>
  );
}
