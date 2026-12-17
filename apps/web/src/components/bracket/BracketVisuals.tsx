'use client';

import React from 'react';
import type { BracketArenaTheme } from '@/lib/bracket/premium-bracket';

export function LaurelWreathSvg({
  mirror = false,
  className = 'w-5 h-5 text-[#F5C542]',
}: {
  mirror?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 28"
      fill="none"
      aria-hidden="true"
      className={`${className} ${mirror ? '-scale-x-100' : ''}`}
    >
      <path
        d="M17 25C10.5 22.8 6 16.8 6 9.5C6 6.4 7.1 3.7 9 2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <ellipse cx="6.2" cy="5.5" rx="2.3" ry="1.2" transform="rotate(-35 6.2 5.5)" fill="currentColor" />
      <ellipse cx="5.2" cy="10.2" rx="2.5" ry="1.25" transform="rotate(-20 5.2 10.2)" fill="currentColor" />
      <ellipse cx="6.3" cy="15.2" rx="2.5" ry="1.25" transform="rotate(8 6.3 15.2)" fill="currentColor" />
      <ellipse cx="9.2" cy="19.6" rx="2.4" ry="1.2" transform="rotate(30 9.2 19.6)" fill="currentColor" />
      <ellipse cx="13.5" cy="22.8" rx="2.2" ry="1.15" transform="rotate(46 13.5 22.8)" fill="currentColor" />
    </svg>
  );
}

export function ChampionshipTrophySvg({
  className = 'w-8 h-8',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="trophyGoldBody" x1="12" y1="6" x2="36" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF3B0" />
          <stop offset="45%" stopColor="#F5C542" />
          <stop offset="100%" stopColor="#B4690E" />
        </linearGradient>
      </defs>
      {/* Left & Right Handles */}
      <path
        d="M14 11H8.5C7.1 11 6 12.1 6 13.5C6 18.2 9.4 22 14.5 22.6"
        stroke="url(#trophyGoldBody)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M34 11H39.5C40.9 11 42 12.1 42 13.5C42 18.2 38.6 22 33.5 22.6"
        stroke="url(#trophyGoldBody)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Cup Bowl */}
      <path
        d="M14 8H34V18.5C34 24.4 29.6 29.2 24 29.2C18.4 29.2 14 24.4 14 18.5V8Z"
        fill="url(#trophyGoldBody)"
        stroke="#FFF7CC"
        strokeWidth="1.2"
      />
      {/* Shine stripe */}
      <path
        d="M18.5 11V18.5C18.5 21.8 20.1 24.6 22.3 25.8"
        stroke="#FFFFFF"
        strokeOpacity="0.65"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Stem & Pedestal */}
      <rect x="21.5" y="29" width="5" height="6" rx="1" fill="url(#trophyGoldBody)" />
      <path d="M16 35H32L34 40H14L16 35Z" fill="url(#trophyGoldBody)" stroke="#FFF7CC" strokeWidth="0.9" />
      <rect x="12" y="40" width="24" height="3.2" rx="1.6" fill="#78350F" stroke="#F5C542" strokeWidth="1" />
    </svg>
  );
}

export function BronzeMedal3Svg({
  className = 'w-7 h-7',
}: {
  className?: string;
}) {
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="bronzeMedalGrad" x1="6" y1="4" x2="30" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#D4934A" />
          <stop offset="100%" stopColor="#7C2D12" />
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="14" fill="url(#bronzeMedalGrad)" stroke="#FDBA74" strokeWidth="1.8" />
      <circle cx="18" cy="18" r="10.5" stroke="#FFFBEB" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="2 2" />
      <text
        x="18"
        y="22.8"
        textAnchor="middle"
        fill="#FFFBEB"
        fontSize="14"
        fontWeight="900"
        fontFamily="system-ui, sans-serif"
      >
        3
      </text>
    </svg>
  );
}

export function TeamShieldSvg({
  variant,
}: {
  variant: 'gold' | 'silver' | 'crown' | 'seed';
}) {
  if (variant === 'crown') {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[#FDE68A] to-[#D97706] text-[11px] shadow-[0_0_8px_rgba(245,197,66,0.55)]"
      >
        👑
      </span>
    );
  }
  if (variant === 'gold') {
    return (
      <svg viewBox="0 0 20 22" fill="none" aria-hidden="true" className="w-4 h-4 shrink-0">
        <path
          d="M10 1.5L17.5 4.5V10.5C17.5 15.2 14.3 18.8 10 20.5C5.7 18.8 2.5 15.2 2.5 10.5V4.5L10 1.5Z"
          fill="#F5C542"
          stroke="#FEF3C7"
          strokeWidth="1.2"
        />
      </svg>
    );
  }
  if (variant === 'silver') {
    return (
      <svg viewBox="0 0 20 22" fill="none" aria-hidden="true" className="w-4 h-4 shrink-0">
        <path
          d="M10 1.5L17.5 4.5V10.5C17.5 15.2 14.3 18.8 10 20.5C5.7 18.8 2.5 15.2 2.5 10.5V4.5L10 1.5Z"
          fill="#CBD5E1"
          stroke="#F8FAFC"
          strokeWidth="1.2"
        />
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.85)]"
    />
  );
}

const FESTIVE_SPARKLES = [
  { left: '6%', top: '8%', size: 5, delay: '0s' },
  { left: '14%', top: '16%', size: 3.5, delay: '1.1s' },
  { left: '24%', top: '6%', size: 4, delay: '0.6s' },
  { left: '76%', top: '7%', size: 4, delay: '0.4s' },
  { left: '86%', top: '15%', size: 5, delay: '1.5s' },
  { left: '93%', top: '9%', size: 3.5, delay: '0.9s' },
];

export function ArenaBackdropDecor({
  isFestive,
  theme,
}: {
  isFestive: boolean;
  theme: BracketArenaTheme;
}) {
  if (theme === 'light') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 h-64 w-[520px] rounded-full bg-amber-200/25 blur-3xl" />
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Center Championship Golden-Indigo Spotlight */}
      <div
        className="absolute top-[18%] left-1/2 -translate-x-1/2 h-[340px] w-[540px] rounded-full blur-3xl opacity-55"
        style={{
          background:
            'radial-gradient(circle, rgba(245,197,66,0.22) 0%, rgba(99,102,241,0.16) 45%, rgba(5,13,30,0) 75%)',
        }}
      />
      {/* Left & Right Cyan Wing Ambient Beams */}
      <div className="absolute top-[30%] -left-20 h-60 w-60 rounded-full bg-sky-500/10 blur-3xl" />
      <div className="absolute top-[30%] -right-20 h-60 w-60 rounded-full bg-sky-500/10 blur-3xl" />

      {/* Ultra-thin Pickleball Court Grid Silhouette at Arena Floor */}
      <svg
        viewBox="0 0 1200 180"
        preserveAspectRatio="none"
        className="absolute bottom-0 inset-x-0 w-full h-24 md:h-32 opacity-[0.08]"
      >
        <g stroke="#93C5FD" strokeWidth="1.5" fill="none">
          <path d="M120 175 L260 25 H940 L1080 175 Z" />
          <line x1="600" y1="25" x2="600" y2="175" />
          <line x1="215" y1="74" x2="985" y2="74" />
          <line x1="175" y1="120" x2="1025" y2="120" />
        </g>
      </svg>

      {/* Subtle Festive Twinkles (only in Dec/Christmas tournaments) */}
      {isFestive &&
        FESTIVE_SPARKLES.map((sp, i) => (
          <span
            key={i}
            className="bracket-arena-sparkle absolute rounded-full bg-[#FDE68A]"
            style={{
              left: sp.left,
              top: sp.top,
              width: `${sp.size}px`,
              height: `${sp.size}px`,
              animationDelay: sp.delay,
              boxShadow: '0 0 8px rgba(253, 230, 138, 0.85)',
            }}
          />
        ))}
    </div>
  );
}
