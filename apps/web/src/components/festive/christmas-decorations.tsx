'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const FESTIVE_GREETING_STORAGE_KEY = 'pickgo_xmas_greeting_dismissed_v1';

interface FairyBulb {
  cx: number;
  cy: number;
  fill: string;
  glow: string;
  core: string;
  phase: 'fairy-bulb-a' | 'fairy-bulb-b' | 'fairy-bulb-c';
}

const FAIRY_BULBS: ReadonlyArray<FairyBulb> = [
  { cx: 18, cy: 9.5, fill: '#FDE047', glow: '#FEF08A', core: '#FFFFFF', phase: 'fairy-bulb-a' },
  { cx: 52, cy: 13.5, fill: '#C81E3A', glow: '#FDA4AF', core: '#FFE4E6', phase: 'fairy-bulb-b' },
  { cx: 86, cy: 9.5, fill: '#34D399', glow: '#A7F3D0', core: '#ECFDF5', phase: 'fairy-bulb-c' },
  { cx: 120, cy: 13.5, fill: '#F8FAFC', glow: '#BAE6FD', core: '#FFFFFF', phase: 'fairy-bulb-a' },
  { cx: 154, cy: 9.5, fill: '#FDE047', glow: '#FEF08A', core: '#FFFFFF', phase: 'fairy-bulb-b' },
  { cx: 188, cy: 13.5, fill: '#C81E3A', glow: '#FDA4AF', core: '#FFE4E6', phase: 'fairy-bulb-c' },
  { cx: 222, cy: 9.5, fill: '#34D399', glow: '#A7F3D0', core: '#ECFDF5', phase: 'fairy-bulb-a' },
  { cx: 256, cy: 13.5, fill: '#FDE047', glow: '#FEF08A', core: '#FFFFFF', phase: 'fairy-bulb-b' },
  { cx: 290, cy: 9.5, fill: '#F8FAFC', glow: '#BAE6FD', core: '#FFFFFF', phase: 'fairy-bulb-c' },
  { cx: 324, cy: 13.5, fill: '#C81E3A', glow: '#FDA4AF', core: '#FFE4E6', phase: 'fairy-bulb-a' },
  { cx: 358, cy: 9.5, fill: '#34D399', glow: '#A7F3D0', core: '#ECFDF5', phase: 'fairy-bulb-b' },
  { cx: 386, cy: 12.5, fill: '#FDE047', glow: '#FEF08A', core: '#FFFFFF', phase: 'fairy-bulb-c' },
];

/**
 * Slim twinkling Christmas fairy-light garland hung along the top edge of Hero Banners & modal headers.
 * Always pointer-events-none so it never blocks taps or text.
 */
export function ChristmasFairyLights({
  className,
  compact = false,
  wireTone = 'gold',
}: {
  className?: string;
  compact?: boolean;
  wireTone?: 'gold' | 'pine';
}) {
  const wireStroke = wireTone === 'pine' ? 'rgba(15, 61, 46, 0.35)' : 'rgba(253, 230, 138, 0.48)';
  return (
    <div
      aria-hidden="true"
      data-testid="christmas-fairy-lights"
      className={cn(
        'pointer-events-none select-none absolute inset-x-0 top-0 z-10 overflow-hidden',
        compact ? 'h-[15px]' : 'h-[20px]',
        className,
      )}
    >
      <svg
        viewBox="0 0 400 22"
        preserveAspectRatio="none"
        className="w-full h-full block"
        fill="none"
      >
        {/* Scalloped decorative garland wire */}
        <path
          d="M0 3 Q 35 16, 70 4 T 140 5 T 210 4 T 280 5 T 350 4 T 400 5"
          stroke={wireStroke}
          strokeWidth="1.25"
          fill="none"
        />
        {FAIRY_BULBS.map((b) => (
          <g key={b.cx} className={b.phase}>
            {/* Soft warm halo */}
            <circle cx={b.cx} cy={b.cy} r="5.6" fill={b.glow} opacity="0.28" />
            {/* Brass cap */}
            <rect
              x={b.cx - 1.3}
              y={b.cy - 4.3}
              width="2.6"
              height="1.8"
              rx="0.5"
              fill="#C9A227"
            />
            {/* Glowing bulb */}
            <circle cx={b.cx} cy={b.cy} r="2.7" fill={b.fill} />
            {/* Specular highlight */}
            <circle cx={b.cx - 0.7} cy={b.cy - 0.8} r="0.95" fill={b.core} opacity="0.9" />
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Crisp vector pine needles + berry-red holly berries + gold star ornament for Hero Banner corners.
 */
export function ChristmasHollyCorner({
  position = 'top-right',
  className,
}: {
  position?: 'top-right' | 'bottom-right' | 'top-left';
  className?: string;
}) {
  const posClass =
    position === 'top-left'
      ? 'top-1 left-1 -scale-x-100'
      : position === 'bottom-right'
        ? 'bottom-1 right-1'
        : 'top-1 right-1';

  return (
    <svg
      aria-hidden="true"
      data-testid="christmas-holly-corner"
      viewBox="0 0 96 72"
      fill="none"
      className={cn(
        'pointer-events-none select-none absolute z-[5] w-20 h-15 opacity-90',
        posClass,
        className,
      )}
    >
      {/* Pine bough & needles */}
      <path
        d="M92 6 C 72 8, 52 14, 34 26"
        stroke="#34D399"
        strokeOpacity="0.45"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M88 6 L 75 18 M81 8 L 66 20 M73 10 L 58 22 M64 13 L 48 24 M86 12 L 76 26 M76 15 L 66 29"
        stroke="#6EE7B7"
        strokeOpacity="0.38"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Two sculpted holly leaves */}
      <path
        d="M78 16 C 70 11, 61 14, 56 21 C 63 23, 71 24, 78 16 Z"
        fill="#15803D"
        fillOpacity="0.72"
        stroke="#C9A227"
        strokeOpacity="0.55"
        strokeWidth="1"
      />
      <path
        d="M83 20 C 88 28, 85 37, 78 42 C 76 35, 75 27, 83 20 Z"
        fill="#166534"
        fillOpacity="0.72"
        stroke="#C9A227"
        strokeOpacity="0.55"
        strokeWidth="1"
      />
      {/* 3 Berry-red mistletoe / holly berries */}
      <circle cx="79" cy="17" r="4.2" fill="#C81E3A" />
      <circle cx="77.6" cy="15.7" r="1.2" fill="#FFE4E6" opacity="0.85" />
      <circle cx="85" cy="21" r="3.7" fill="#E11D48" />
      <circle cx="83.8" cy="19.9" r="1.05" fill="#FFE4E6" opacity="0.85" />
      <circle cx="77.5" cy="23.8" r="3.5" fill="#BE123C" />
      <circle cx="76.4" cy="22.8" r="1" fill="#FFE4E6" opacity="0.85" />
      {/* Gold 4-point Christmas star sparkle */}
      <path
        d="M44 12 L 45.4 15.6 L 49 17 L 45.4 18.4 L 44 22 L 42.6 18.4 L 39 17 L 42.6 15.6 Z"
        fill="#FDE047"
        fillOpacity="0.75"
      />
      <circle cx="62" cy="33" r="1.4" fill="#FDE68A" opacity="0.7" />
    </svg>
  );
}

/**
 * Soft warm golden radial glow behind Hero Banner titles.
 */
export function FestiveWarmGlow({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none select-none absolute -top-10 -left-8 h-40 w-56 rounded-full opacity-80',
        className,
      )}
      style={{
        background:
          'radial-gradient(circle, rgba(253, 224, 71, 0.20) 0%, rgba(201, 162, 39, 0.08) 46%, transparent 74%)',
      }}
    />
  );
}

/**
 * Crisp vector mini Santa Hat SVG (#C81E3A cap + snow-white fluffy trim & pom-pom).
 */
export function SantaHatIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-testid="santa-hat-svg"
      viewBox="0 0 28 24"
      fill="none"
      className={cn('pointer-events-none select-none', className)}
    >
      {/* Red curved cap */}
      <path
        d="M4 17.5 C 5.5 8.2, 13.5 3, 22.5 6.8 C 20.4 9.5, 19.2 12.2, 19.8 17.2 Z"
        fill="#C81E3A"
      />
      {/* Highlight curve on cap */}
      <path
        d="M7.5 14.5 C 9.2 9.4, 14.2 6.2, 19.6 7.5"
        stroke="#FB7185"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.65"
      />
      {/* Fluffy white brim */}
      <rect
        x="2.2"
        y="15.6"
        width="19.4"
        height="5.2"
        rx="2.6"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="0.9"
      />
      {/* Pom-pom */}
      <circle
        cx="23.6"
        cy="7.6"
        r="3.1"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="0.9"
      />
    </svg>
  );
}

/**
 * PickGo brand wordmark with a tilted mini Santa Hat perched cleanly on the 'P'.
 */
export function PickGoSantaWordmark({
  className,
  textClassName,
  hatClassName,
}: {
  className?: string;
  textClassName?: string;
  hatClassName?: string;
}) {
  return (
    <span
      data-testid="pickgo-santa-wordmark"
      className={cn('relative inline-flex items-center shrink-0 pt-1 pl-1', className)}
    >
      <SantaHatIcon
        className={cn(
          'absolute -top-1.5 -left-1 w-[17px] h-[15px] -rotate-12 drop-shadow-[0_1px_1px_rgba(15,23,42,0.18)]',
          hatClassName,
        )}
      />
      <span className={cn('font-extrabold tracking-tight leading-none', textClassName)}>
        PickGo
      </span>
    </span>
  );
}

/**
 * Crisp vector snowflake / pine crest badge for modal & form headers (zero emoji dependency).
 */
export function FestiveSnowflakeBadge({
  tone = 'onDark',
  className,
}: {
  tone?: 'onDark' | 'onLight';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex items-center justify-center w-6 h-6 rounded-full shrink-0',
        tone === 'onDark'
          ? 'bg-white/15 border border-[#C9A227]/45 text-[#FDE68A]'
          : 'bg-[#ECFDF5] border border-[#C9A227]/40 text-[#0F3D2E]',
        className,
      )}
    >
      <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none">
        <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
          <line x1="8" y1="2" x2="8" y2="14" />
          <line x1="2.8" y1="5" x2="13.2" y2="11" />
          <line x1="13.2" y1="5" x2="2.8" y2="11" />
        </g>
        <circle cx="8" cy="8" r="1.4" fill="#C81E3A" />
      </svg>
    </span>
  );
}

/**
 * Thin red-gold-pine festive ribbon accent for form headers, cards, and modals.
 */
export function FestiveHeaderRibbon({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none select-none h-[3px] w-full bg-gradient-to-r from-[#0F3D2E] via-[#C9A227] to-[#C81E3A]',
        className,
      )}
    />
  );
}

/**
 * Dismissible Holiday Greeting Strip for the top of /feed.
 */
export function FestiveGreetingStrip({ className }: { className?: string }) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(FESTIVE_GREETING_STORAGE_KEY) === '1') {
        setDismissed(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(FESTIVE_GREETING_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access errors
    }
  };

  return (
    <div
      data-testid="festive-greeting-strip"
      className={cn(
        'relative w-full overflow-hidden bg-gradient-to-r from-[#0F3D2E] via-[#165B43] to-[#0F3D2E] text-white px-3.5 py-2.5 border-b border-[#C9A227]/40 md:rounded-2xl md:border md:mb-2.5',
        className,
      )}
    >
      <ChristmasFairyLights compact className="opacity-85" />
      <div className="relative z-10 flex items-center justify-between gap-2 pt-1">
        <p className="text-[12.5px] sm:text-[13px] font-semibold leading-snug text-[#FEF9C3]">
          🎄 Chúc mùa Giáng sinh an lành •{' '}
          <span className="text-white font-bold">Lên sân cháy hết mình cùng PickGo!</span>
        </p>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Ẩn lời chúc Giáng sinh"
          className="shrink-0 w-8 h-8 -mr-1 rounded-full hover:bg-white/15 active:bg-white/25 flex items-center justify-center text-emerald-100/90 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
