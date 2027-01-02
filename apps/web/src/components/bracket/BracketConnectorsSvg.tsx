'use client';

import React from 'react';
import type { BracketArenaTheme, BracketSvgConnector } from '@/lib/bracket/premium-bracket';

export function BracketConnectorsSvg({
  width,
  height,
  connectors,
  theme = 'light',
  hideDashed = false,
}: {
  width: number;
  height: number;
  connectors: BracketSvgConnector[];
  theme?: BracketArenaTheme;
  hideDashed?: boolean;
}) {
  if (width <= 0 || height <= 0 || connectors.length === 0) return null;

  const isLight = theme === 'light';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="pointer-events-none absolute inset-0 z-0 overflow-visible"
      aria-hidden="true"
    >
      {connectors.map((c) => {
        if (c.isDashed) {
          if (hideDashed) return null;
          return (
            <path
              key={c.id}
              d={c.path}
              fill="none"
              stroke={isLight ? '#CBD5E1' : '#C9A227'}
              strokeWidth={c.isHighlighted ? 2.2 : 1.5}
              strokeDasharray="4 4"
              strokeLinecap="round"
              opacity={c.isDimmed ? 0.25 : 0.75}
            />
          );
        }

        const isProgressed = c.isHighlighted || c.isActive;
        const strokeColor = isLight
          ? isProgressed
            ? '#0F3D2E'
            : '#CBD5E1'
          : isProgressed
            ? '#C9A227'
            : '#475569';
        const strokeWidth = isProgressed ? 2.5 : 1.75;

        return (
          <path
            key={c.id}
            d={c.path}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ opacity: c.isDimmed ? 0.25 : 1 }}
          />
        );
      })}
    </svg>
  );
}
