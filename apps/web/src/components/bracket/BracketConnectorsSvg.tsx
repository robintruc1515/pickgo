'use client';

import React from 'react';
import type { BracketArenaTheme, BracketSvgConnector } from '@/lib/bracket/premium-bracket';

export function BracketConnectorsSvg({
  width,
  height,
  connectors,
  theme,
}: {
  width: number;
  height: number;
  connectors: BracketSvgConnector[];
  theme: BracketArenaTheme;
}) {
  if (width <= 0 || height <= 0 || connectors.length === 0) return null;

  const cyanColor = theme === 'arena' ? '#38BDF8' : '#0284C7';
  const goldColor = theme === 'arena' ? '#F5C542' : '#C9A227';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="pointer-events-none absolute inset-0 z-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bracketGradCyanGold" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={cyanColor} stopOpacity="0.95" />
          <stop offset="100%" stopColor={goldColor} stopOpacity="1" />
        </linearGradient>
        <linearGradient id="bracketGradGoldCyan" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={goldColor} stopOpacity="1" />
          <stop offset="100%" stopColor={cyanColor} stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="bracketGradCyanSolid" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={cyanColor} stopOpacity="0.85" />
          <stop offset="100%" stopColor={cyanColor} stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="bracketGradGoldHighlight" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FDE68A" stopOpacity="1" />
          <stop offset="50%" stopColor="#F5C542" stopOpacity="1" />
          <stop offset="100%" stopColor="#FDE68A" stopOpacity="1" />
        </linearGradient>
      </defs>

      {connectors.map((c) => {
        const strokeGrad =
          c.gradientId === 'cyan-to-gold'
            ? 'url(#bracketGradCyanGold)'
            : c.gradientId === 'gold-to-cyan'
              ? 'url(#bracketGradGoldCyan)'
              : c.gradientId === 'gold-highlight'
                ? 'url(#bracketGradGoldHighlight)'
                : 'url(#bracketGradCyanSolid)';

        if (c.isDashed) {
          return (
            <path
              key={c.id}
              d={c.path}
              fill="none"
              stroke={goldColor}
              strokeWidth={c.isHighlighted ? 2.8 : 1.8}
              strokeDasharray="5 5"
              strokeLinecap="round"
              opacity={c.isDimmed ? 0.2 : theme === 'arena' ? 0.55 : 0.65}
            />
          );
        }

        const baseWidth = c.isHighlighted ? 4 : c.gradientId === 'cyan-solid' ? 2.25 : 2.75;

        return (
          <g
            key={c.id}
            style={{
              opacity: c.isDimmed ? 0.22 : 1,
              filter:
                theme === 'arena' && (c.isHighlighted || c.gradientId !== 'cyan-solid')
                  ? c.isHighlighted
                    ? 'drop-shadow(0 0 8px rgba(245,197,66,0.85))'
                    : 'drop-shadow(0 0 5px rgba(56,189,248,0.55))'
                  : undefined,
            }}
          >
            <path
              d={c.path}
              fill="none"
              stroke={strokeGrad}
              strokeWidth={baseWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {theme === 'arena' && (c.isActive || c.isHighlighted) && (
              <path
                d={c.path}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={c.isHighlighted ? 2 : 1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={0.75}
                className="bracket-connector-flow"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
