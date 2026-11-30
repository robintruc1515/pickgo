import type { CelebrationEventType, CelebrationRarity } from '@tournament-os/engine';
import type { ParticleMode } from './particle-controller';

export interface RarityVisualTheme {
  bgGradient: string;
  borderGlow: string;
  badgeClass: string;
  accentHex: string;
}

export const RARITY_THEMES: Record<CelebrationRarity, RarityVisualTheme> = {
  COMMON: {
    bgGradient: 'from-[#071D16] via-[#0F3D2E] to-[#165B43]',
    borderGlow: 'border-emerald-400/50 shadow-[0_0_30px_rgba(52,211,153,0.25)]',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    accentHex: '#34D399',
  },
  RARE: {
    bgGradient: 'from-[#09192F] via-[#0F3D2E] to-[#0369A1]',
    borderGlow: 'border-sky-400/60 shadow-[0_0_40px_rgba(56,189,248,0.35)]',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    accentHex: '#38BDF8',
  },
  EPIC: {
    bgGradient: 'from-[#1B0B2E] via-[#3B0764] to-[#0F3D2E]',
    borderGlow: 'border-purple-400/70 shadow-[0_0_50px_rgba(192,132,252,0.45)]',
    badgeClass: 'bg-purple-500/25 text-purple-200 border-purple-400/50',
    accentHex: '#C084FC',
  },
  LEGENDARY: {
    bgGradient: 'from-[#1C1204] via-[#78350F] to-[#0F3D2E]',
    borderGlow: 'border-[#C9A227] shadow-[0_0_65px_rgba(201,162,39,0.55)]',
    badgeClass: 'bg-[#C9A227]/25 text-[#FDE68A] border-[#C9A227]/60',
    accentHex: '#C9A227',
  },
  MYTHIC: {
    bgGradient: 'from-[#18040B] via-[#7F1D1D] to-[#0F3D2E]',
    borderGlow: 'border-[#C81E3A] shadow-[0_0_80px_rgba(200,30,58,0.65)]',
    badgeClass: 'bg-[#C81E3A]/30 text-amber-200 border-amber-400/60',
    accentHex: '#F59E0B',
  },
};

export function resolveParticleMode(eventType: CelebrationEventType, rarity: CelebrationRarity): ParticleMode {
  if (eventType === 'CHAMPION_MOMENT' || rarity === 'MYTHIC') return 'fireworks';
  if (eventType === 'FRAME_UNLOCKED' || eventType === 'ACHIEVEMENT_APPROVED') return 'sparks';
  return 'confetti';
}
