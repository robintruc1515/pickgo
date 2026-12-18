'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { HEADER_SNOW_STORAGE_KEY } from '../layout/header-snowfall';

interface SnowParticle {
  id: number;
  left: string;
  size: number;
  duration: string;
  delay: string;
  opacity: number;
  variant: 'dot' | 'crystal';
  drift: 'left' | 'right';
}

/**
 * 22 deterministic multi-layer snow particles (3px–8px, opacity 0.36–0.74).
 * Pure CSS @keyframes GPU transform: translate3d(...) at 60fps.
 */
export const FESTIVE_SNOW_PARTICLES: ReadonlyArray<SnowParticle> = [
  { id: 1, left: '3%', size: 4, duration: '14s', delay: '-1.2s', opacity: 0.55, variant: 'dot', drift: 'right' },
  { id: 2, left: '8%', size: 7, duration: '18s', delay: '-6.5s', opacity: 0.68, variant: 'crystal', drift: 'left' },
  { id: 3, left: '13%', size: 3.5, duration: '12.5s', delay: '-3.8s', opacity: 0.45, variant: 'dot', drift: 'right' },
  { id: 4, left: '18%', size: 5.5, duration: '16s', delay: '-11.2s', opacity: 0.6, variant: 'dot', drift: 'left' },
  { id: 5, left: '23%', size: 8, duration: '20s', delay: '-4.4s', opacity: 0.72, variant: 'crystal', drift: 'right' },
  { id: 6, left: '28%', size: 4, duration: '13.5s', delay: '-9.1s', opacity: 0.48, variant: 'dot', drift: 'right' },
  { id: 7, left: '33%', size: 6, duration: '17s', delay: '-2.6s', opacity: 0.64, variant: 'dot', drift: 'left' },
  { id: 8, left: '38%', size: 3, duration: '11.8s', delay: '-7.9s', opacity: 0.38, variant: 'dot', drift: 'right' },
  { id: 9, left: '43%', size: 7.5, duration: '19.2s', delay: '-14.3s', opacity: 0.7, variant: 'crystal', drift: 'left' },
  { id: 10, left: '48%', size: 4.5, duration: '15s', delay: '-5.0s', opacity: 0.52, variant: 'dot', drift: 'right' },
  { id: 11, left: '53%', size: 5.5, duration: '16.4s', delay: '-12.7s', opacity: 0.58, variant: 'dot', drift: 'left' },
  { id: 12, left: '58%', size: 3.5, duration: '12.8s', delay: '-1.9s', opacity: 0.42, variant: 'dot', drift: 'right' },
  { id: 13, left: '63%', size: 8, duration: '20.5s', delay: '-8.6s', opacity: 0.74, variant: 'crystal', drift: 'right' },
  { id: 14, left: '68%', size: 4.5, duration: '14.4s', delay: '-15.8s', opacity: 0.5, variant: 'dot', drift: 'left' },
  { id: 15, left: '73%', size: 6, duration: '17.6s', delay: '-3.3s', opacity: 0.62, variant: 'dot', drift: 'right' },
  { id: 16, left: '77%', size: 3, duration: '12.2s', delay: '-10.4s', opacity: 0.38, variant: 'dot', drift: 'left' },
  { id: 17, left: '82%', size: 7, duration: '18.8s', delay: '-6.1s', opacity: 0.68, variant: 'crystal', drift: 'right' },
  { id: 18, left: '86%', size: 4.5, duration: '14.8s', delay: '-13.5s', opacity: 0.52, variant: 'dot', drift: 'left' },
  { id: 19, left: '90%', size: 5.5, duration: '16.2s', delay: '-2.1s', opacity: 0.58, variant: 'dot', drift: 'right' },
  { id: 20, left: '94%', size: 7.5, duration: '19.5s', delay: '-9.7s', opacity: 0.66, variant: 'crystal', drift: 'left' },
  { id: 21, left: '97%', size: 3.5, duration: '13.2s', delay: '-5.6s', opacity: 0.44, variant: 'dot', drift: 'right' },
  { id: 22, left: '15%', size: 5, duration: '15.6s', delay: '-16.9s', opacity: 0.54, variant: 'dot', drift: 'left' },
];

export const MOBILE_MAX_SNOW_PARTICLES = 12;

export function isCleanScoreboardRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (pathname.startsWith('/referee')) return true;
  if (pathname.startsWith('/live')) return true;
  if (/^\/clubs\/[^/]+\/live\/[^/]+/.test(pathname)) return true;
  return false;
}

export function FestiveSnowfall() {
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    const sync = () => {
      try {
        const val = localStorage.getItem(HEADER_SNOW_STORAGE_KEY) ?? 'on';
        const isOn = val !== 'off';
        setEnabled(isOn);
        document.documentElement.setAttribute('data-snow', isOn ? 'on' : 'off');
      } catch {
        setEnabled(true);
      }
    };

    sync();
    window.addEventListener('pickgo:snow-toggle', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('pickgo:snow-toggle', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Keep live outdoor scoreboards and referee courts 100% distraction-free
  if (!enabled || isCleanScoreboardRoute(pathname)) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-testid="festive-snowfall"
      className="festive-snow-layer fixed inset-0 pointer-events-none z-30 overflow-hidden select-none print:hidden"
    >
      {FESTIVE_SNOW_PARTICLES.map((flake, idx) =>
        flake.variant === 'crystal' ? (
          <svg
            key={flake.id}
            viewBox="0 0 16 16"
            className={`${
              flake.drift === 'left'
                ? 'festive-snowflake festive-snowflake-left'
                : 'festive-snowflake festive-snowflake-right'
            }${idx >= MOBILE_MAX_SNOW_PARTICLES ? ' hidden md:block' : ''}`}
            style={{
              left: flake.left,
              width: `${flake.size + 2}px`,
              height: `${flake.size + 2}px`,
              opacity: flake.opacity,
              animationDuration: flake.duration,
              animationDelay: flake.delay,
            }}
            fill="none"
          >
            <g stroke="#E0F2FE" strokeWidth="1.35" strokeLinecap="round">
              <line x1="8" y1="1.5" x2="8" y2="14.5" />
              <line x1="2.4" y1="4.75" x2="13.6" y2="11.25" />
              <line x1="13.6" y1="4.75" x2="2.4" y2="11.25" />
            </g>
            <circle cx="8" cy="8" r="1.5" fill="#FFFFFF" />
          </svg>
        ) : (
          <span
            key={flake.id}
            className={`${
              flake.drift === 'left'
                ? 'festive-snowflake festive-snowflake-dot festive-snowflake-left'
                : 'festive-snowflake festive-snowflake-dot festive-snowflake-right'
            }${idx >= MOBILE_MAX_SNOW_PARTICLES ? ' hidden md:block' : ''}`}
            style={{
              left: flake.left,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              opacity: flake.opacity,
              animationDuration: flake.duration,
              animationDelay: flake.delay,
            }}
          />
        ),
      )}
    </div>
  );
}
