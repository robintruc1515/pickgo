'use client';

import { useEffect } from 'react';

const SNOW_DOTS = [
  { left: 6, size: 3, dur: 6.5, delay: 0.2 },
  { left: 15, size: 2.5, dur: 8.2, delay: 1.8 },
  { left: 26, size: 3.5, dur: 7.4, delay: 3.1 },
  { left: 38, size: 2, dur: 9.0, delay: 0.9 },
  { left: 49, size: 3, dur: 6.8, delay: 2.4 },
  { left: 58, size: 2.5, dur: 8.6, delay: 4.0 },
  { left: 68, size: 4, dur: 7.8, delay: 1.2 },
  { left: 77, size: 2.5, dur: 6.9, delay: 3.6 },
  { left: 86, size: 3, dur: 8.1, delay: 0.5 },
  { left: 93, size: 2.5, dur: 7.2, delay: 2.7 },
];

export const HEADER_SNOW_STORAGE_KEY = 'pickgo_header_snow';

export function HeaderSnowfall() {
  useEffect(() => {
    const sync = () => {
      const val = localStorage.getItem(HEADER_SNOW_STORAGE_KEY) ?? 'on';
      document.documentElement.setAttribute('data-snow', val === 'off' ? 'off' : 'on');
    };
    sync();
    window.addEventListener('pickgo:snow-toggle', sync);
    return () => window.removeEventListener('pickgo:snow-toggle', sync);
  }, []);

  return (
    <>
      <div className="header-snow-layer" aria-hidden="true">
        {SNOW_DOTS.map((s, idx) => (
          <span
            key={idx}
            className="snow-dot"
            style={{
              left: `${s.left}%`,
              width: `${s.size}px`,
              height: `${s.size}px`,
              animationDuration: `${s.dur}s`,
              animationDelay: `-${s.delay}s`,
            }}
          />
        ))}
      </div>

      {/* Subtle geometric Pickleball + 6-wing snowflake ornament */}
      <svg
        className="pointer-events-none absolute -right-3 top-1 w-32 h-32 opacity-[0.07] z-[1]"
        viewBox="0 0 140 140"
        fill="none"
        stroke="white"
        strokeWidth="1.4"
        aria-hidden="true"
      >
        <g transform="translate(82 48)">
          <line x1="0" y1="-34" x2="0" y2="34" />
          <line x1="-29.4" y1="-17" x2="29.4" y2="17" />
          <line x1="-29.4" y1="17" x2="29.4" y2="-17" />
          <polyline points="-7,-26 0,-19 7,-26" />
          <polyline points="-7,26 0,19 7,26" />
          <circle cx="0" cy="0" r="8" />
        </g>
        <g transform="translate(46 96)">
          <circle cx="0" cy="0" r="24" />
          <circle cx="-8" cy="-6" r="2.6" />
          <circle cx="7" cy="-9" r="2.6" />
          <circle cx="11" cy="4" r="2.6" />
          <circle cx="-1" cy="2" r="2.6" />
          <circle cx="-9" cy="9" r="2.6" />
          <circle cx="3" cy="13" r="2.6" />
        </g>
      </svg>
    </>
  );
}
