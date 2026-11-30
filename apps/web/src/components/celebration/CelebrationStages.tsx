'use client';

import { CheckCircle2, Crown, LockOpen, ShieldCheck, Trophy } from 'lucide-react';
import type { ResolvedCelebrationReward } from '@tournament-os/engine';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';

export function TrophyStage({ reward, reducedMotion }: { reward: ResolvedCelebrationReward; reducedMotion: boolean }) {
  return (
    <div className="relative mx-auto flex h-36 w-36 items-center justify-center">
      <div className="absolute inset-0 rounded-full bg-[#C9A227]/20 blur-2xl" />
      <div
        className={`relative flex h-32 w-32 items-center justify-center rounded-3xl border border-[#C9A227]/50 bg-gradient-to-b from-white/15 to-white/5 shadow-2xl ${
          reducedMotion ? '' : 'animate-[bounce_1.4s_ease-in-out_1]'
        }`}
      >
        {reward.assetUrl ? (
          <img src={reward.assetUrl} alt={reward.headline} className="h-24 w-24 object-contain drop-shadow-[0_0_20px_rgba(201,162,39,0.7)]" />
        ) : (
          <Trophy className="h-16 w-16 text-[#C9A227]" />
        )}
      </div>
    </div>
  );
}

export function TitleStage({ reward, reducedMotion }: { reward: ResolvedCelebrationReward; reducedMotion: boolean }) {
  return (
    <div className="relative mx-auto flex h-36 w-36 items-center justify-center [perspective:800px]">
      <div className="absolute inset-0 rounded-full bg-purple-500/25 blur-2xl" />
      <div
        className={`relative flex h-28 w-28 items-center justify-center rounded-full border-2 border-[#C9A227] bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-5xl shadow-[0_0_40px_rgba(201,162,39,0.5)] transition-transform duration-700 ${
          reducedMotion ? '' : 'hover:rotate-y-12 animate-[pulse_2s_ease-in-out_infinite]'
        }`}
      >
        {reward.iconAsset || <Crown className="h-12 w-12 text-[#C9A227]" />}
      </div>
    </div>
  );
}

export function FrameStage({ reward, reducedMotion }: { reward: ResolvedCelebrationReward; reducedMotion: boolean }) {
  return (
    <div className="relative mx-auto flex h-40 w-40 items-center justify-center overflow-visible">
      <div className="absolute inset-0 rounded-full bg-sky-400/20 blur-2xl" />
      <div className={reducedMotion ? '' : 'animate-[pulse_2.2s_ease-in-out_infinite]'}>
        <AvatarWithFrame
          name={reward.headline}
          size="xl"
          frame={{
            key: reward.assetKey ?? undefined,
            name: reward.headline,
            rarity: reward.rarity,
            asset_url: reward.assetUrl,
          }}
        />
      </div>
    </div>
  );
}

export function ApprovalStage({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <div className="relative mx-auto flex h-36 w-36 items-center justify-center">
      <div
        className={`absolute inset-2 rounded-full border-2 border-dashed border-emerald-400/70 ${
          reducedMotion ? '' : 'animate-[spin_6s_linear_infinite]'
        }`}
      />
      <div className="relative flex h-24 w-24 flex-col items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-400 text-emerald-300 shadow-[0_0_30px_rgba(16,185,129,0.45)]">
        <LockOpen className="h-7 w-7 mb-0.5" />
        <CheckCircle2 className="h-5 w-5 text-white" />
      </div>
    </div>
  );
}

export function ChampionStage({ reward, reducedMotion }: { reward: ResolvedCelebrationReward; reducedMotion: boolean }) {
  return (
    <div className="relative mx-auto flex h-40 w-full max-w-xs items-center justify-center overflow-hidden">
      {/* Dual stadium spotlights */}
      <div className="pointer-events-none absolute -top-6 left-6 h-44 w-20 rotate-12 bg-gradient-to-b from-[#FDE68A]/35 to-transparent blur-xl" />
      <div className="pointer-events-none absolute -top-6 right-6 h-44 w-20 -rotate-12 bg-gradient-to-b from-[#FDE68A]/35 to-transparent blur-xl" />
      <div
        className={`relative flex h-32 w-32 items-center justify-center rounded-full border-2 border-[#C9A227] bg-gradient-to-b from-[#C9A227]/30 to-[#0F3D2E]/80 shadow-[0_0_60px_rgba(201,162,39,0.75)] ${
          reducedMotion ? '' : 'animate-[pulse_1.8s_ease-in-out_infinite]'
        }`}
      >
        {reward.assetUrl ? (
          <img src={reward.assetUrl} alt={reward.headline} className="h-24 w-24 object-contain" />
        ) : (
          <ShieldCheck className="h-14 w-14 text-[#FDE68A]" />
        )}
      </div>
    </div>
  );
}
