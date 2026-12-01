'use client';

import { Share2, Users, RotateCcw, Lock, Sparkles, ShieldCheck } from 'lucide-react';
import { getSkillTierLabelVi, type PartnerDrawTeam } from '@tournament-os/engine';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';

export interface PartnerRevealCardProps {
  team: PartnerDrawTeam;
  selfPlayerId?: string | null;
  tournamentName: string;
  eventName: string;
  clubName?: string | null;
  rngSeed: string;
  drawVersion: number;
  onOpenShareCard: () => void;
  onViewAllPairs: () => void;
  onReplayAnimation?: () => void;
}

export function PartnerRevealCard({
  team,
  selfPlayerId,
  tournamentName,
  eventName,
  clubName,
  rngSeed,
  drawVersion,
  onOpenShareCard,
  onViewAllPairs,
  onReplayAnimation,
}: PartnerRevealCardProps) {
  const isSelfB = Boolean(selfPlayerId && team.playerB.id === selfPlayerId);
  const leftPlayer = isSelfB ? team.playerB : team.playerA;
  const rightPlayer = isSelfB ? team.playerA : team.playerB;

  return (
    <div className="w-full max-w-md px-3">
      {/* 3D Flip Reveal Card */}
      <div className="draw-card-flip-in relative overflow-hidden rounded-[28px] border-2 border-[#C9A227] bg-gradient-to-br from-[#0F3D2E] via-[#0B2D22] to-[#071D15] p-5 text-white shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        {/* Gold Shimmer Overlay */}
        <div
          className="draw-shimmer-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-[#FDE68A]/12 to-transparent"
          aria-hidden="true"
        />

        {/* Header Badges */}
        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/60 bg-[#C9A227]/15 px-3 py-1 text-xs font-extrabold text-[#FDE68A]">
            {team.isFixedPair ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                Cặp cố định #{team.teamNumber}
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Cặp #{team.teamNumber} • {team.tag}
              </>
            )}
          </span>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-emerald-100">
            Lần quay #{drawVersion}
          </span>
        </div>

        {/* Tournament Title */}
        <div className="relative z-10 mt-3 text-center">
          {clubName && (
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#FDE68A]/85">
              {clubName}
            </p>
          )}
          <h2 className="mt-0.5 text-base font-extrabold leading-snug text-white">
            {tournamentName}
          </h2>
          <p className="text-xs font-medium text-emerald-200/80">{eventName}</p>
        </div>

        {/* Side-by-side Partner Lockup */}
        <div className="relative z-10 mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl border border-white/12 bg-black/20 p-4">
          {/* Player 1 (Self) */}
          <div className="flex flex-col items-center text-center">
            <AvatarWithFrame
              src={leftPlayer.avatarUrl}
              name={leftPlayer.displayName}
              size="lg"
              frame={leftPlayer.activeFrameKey ? { key: leftPlayer.activeFrameKey } : null}
            />
            <p className="mt-2.5 line-clamp-2 text-sm font-extrabold leading-tight text-white">
              {leftPlayer.displayName}
            </p>
            <span className="mt-1 inline-flex rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
              {selfPlayerId === leftPlayer.id ? 'Bạn • ' : ''}
              {getSkillTierLabelVi(leftPlayer.skillTier)}
            </span>
          </div>

          {/* Center Emblem */}
          <div className="flex flex-col items-center justify-center px-1">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#C9A227] bg-gradient-to-br from-[#C9A227] to-[#9A7414] text-sm font-black text-[#071D15] shadow-[0_0_20px_rgba(201,162,39,0.55)]">
              ×
            </div>
            <span className="mt-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
              PARTNER
            </span>
          </div>

          {/* Player 2 (Partner) */}
          <div className="flex flex-col items-center text-center">
            <AvatarWithFrame
              src={rightPlayer.avatarUrl}
              name={rightPlayer.displayName}
              size="lg"
              frame={rightPlayer.activeFrameKey ? { key: rightPlayer.activeFrameKey } : null}
            />
            <p className="mt-2.5 line-clamp-2 text-sm font-extrabold leading-tight text-[#FDE68A]">
              {rightPlayer.displayName}
            </p>
            <span className="mt-1 inline-flex rounded-full bg-[#C9A227]/20 px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]">
              {getSkillTierLabelVi(rightPlayer.skillTier)}
            </span>
          </div>
        </div>

        {/* Fixed Pair Note if applicable */}
        {team.isFixedPair && (
          <div className="relative z-10 mt-3 rounded-xl border border-[#C9A227]/35 bg-[#C9A227]/10 px-3 py-2 text-center text-xs font-medium text-[#FDE68A]">
            🔒 Cặp đôi của bạn đã được Ban Tổ Chức khóa cố định trước khi quay.
          </div>
        )}

        {/* Fairness Seed Footer */}
        <div className="relative z-10 mt-4 flex items-center justify-center gap-1.5 rounded-xl bg-black/25 px-3 py-2 text-[11px] font-mono text-emerald-100/80">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
          <span className="truncate">Mã minh bạch: {rngSeed}</span>
        </div>
      </div>

      {/* Primary Action Stack (48px mobile tap targets) */}
      <div className="mt-4 flex flex-col gap-2.5">
        <button
          type="button"
          onClick={onOpenShareCard}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#C9A227] to-[#E2BC42] px-4 py-3 text-sm font-extrabold text-[#071D15] shadow-lg active:scale-[0.98]"
        >
          <Share2 className="h-4 w-4" />
          Xuất ảnh 9:16 khoe lên Zalo
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onViewAllPairs}
            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-white/20 bg-white/10 px-3 py-2.5 text-xs font-bold text-white backdrop-blur-sm active:scale-[0.98]"
          >
            <Users className="h-4 w-4" />
            Xem tất cả các cặp
          </button>

          {onReplayAnimation && !team.isFixedPair ? (
            <button
              type="button"
              onClick={onReplayAnimation}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-white/20 bg-white/10 px-3 py-2.5 text-xs font-bold text-emerald-100 backdrop-blur-sm active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              Xem lại vòng quay
            </button>
          ) : (
            <div className="flex min-h-[46px] items-center justify-center rounded-2xl border border-white/10 bg-white/5 px-3 text-[11px] font-semibold text-emerald-200/75">
              Đã khóa đồng bộ
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
