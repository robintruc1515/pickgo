'use client';

import React from 'react';

interface PickleballTitleIconProps {
  titleKey?: string | null;
  rarity?: string | null;
  size?: number;
  inverted?: boolean;
  className?: string;
}

/**
 * Minimal Pickleball SVG icon set replacing raw emojis across Prestige cards.
 * Uses Nordic Pine (#0F3D2E), Championship Gold (#C9A227), and Berry Red (#C81E3A).
 */
export function PickleballTitleIcon({
  titleKey,
  rarity,
  size = 22,
  inverted = false,
  className = '',
}: PickleballTitleIconProps) {
  const k = (titleKey ?? '').toLowerCase();
  const primary = inverted ? '#FDE68A' : '#0F3D2E';
  const gold = '#C9A227';
  const accent = rarity === 'epic' || rarity === 'mythic' ? '#C81E3A' : gold;

  // 1. Champion / Back-to-Back -> Pickleball Crown + Perforated Ball
  if (k === 'champion' || k === 'champion_gold' || k === 'back_to_back') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={primary}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M4 17h16l1.5-8.5-5 3.5L12 5l-4.5 7-5-3.5L4 17Z" stroke={gold} fill={gold} fillOpacity="0.16" />
        <path d="M5 20h14" stroke={primary} />
        <circle cx="12" cy="13" r="1.4" fill={accent} stroke="none" />
      </svg>
    );
  }

  // 2. MVP / Fair Play -> Shield with Pickleball Paddle
  if (k === 'mvp' || k === 'mvp_season' || k === 'fair_play' || k === 'referee_fair') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={primary}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path
          d="M12 2.5 19.5 5.5v6c0 4.8-3.2 8.7-7.5 10-4.3-1.3-7.5-5.2-7.5-10v-6L12 2.5Z"
          fill={accent}
          fillOpacity="0.12"
        />
        <rect x="9.2" y="7" width="5.6" height="6.4" rx="2.4" stroke={gold} />
        <path d="M12 13.4v3.1" stroke={gold} />
      </svg>
    );
  }

  // 3. Finalist / First Win -> Crossed / Hero Pickleball Paddle + Ball
  if (k === 'finalist_5' || k === 'first_win' || k === 'runner_up_silver') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={primary}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <rect
          x="5.5"
          y="3.5"
          width="9.5"
          height="11.5"
          rx="4"
          transform="rotate(-15 10 9)"
          fill={gold}
          fillOpacity="0.14"
        />
        <path d="M12.2 14.5 14 20.5" />
        <circle cx="17.5" cy="7.5" r="2.6" stroke={accent} />
        <circle cx="17.5" cy="7.5" r="0.6" fill={accent} stroke="none" />
      </svg>
    );
  }

  // 4. Tournament 1 / 10 -> Kitchen Court & Net
  if (k === 'tournament_1' || k === 'tournament_10' || k === 'first_step') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={primary}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="M12 5v14" stroke={gold} strokeDasharray="2 2" />
        <path d="M3 12h18" strokeOpacity="0.45" />
        <circle cx="16.5" cy="9" r="1.7" fill={gold} stroke="none" />
      </svg>
    );
  }

  // 5. Club Legend / Hall of Fame / Wins 100 -> Laurel Medal + Ball
  if (k === 'club_legend' || k === 'hall_of_fame' || k === 'wins_100' || k === 'club_organizer') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={primary}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <circle cx="12" cy="10" r="5.5" stroke={gold} fill={gold} fillOpacity="0.15" />
        <path d="M9 15v5.5l3-1.8 3 1.8V15" />
        <circle cx="10.8" cy="9.2" r="0.7" fill={primary} stroke="none" />
        <circle cx="13.2" cy="9.2" r="0.7" fill={primary} stroke="none" />
        <circle cx="12" cy="11.3" r="0.7" fill={primary} stroke="none" />
      </svg>
    );
  }

  // Default: Perforated Pickleball Ball (matches_10, matches_50, matches_100, etc.)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={primary}
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.5" fill={gold} fillOpacity="0.14" />
      <circle cx="9.2" cy="9.5" r="0.9" fill={primary} stroke="none" />
      <circle cx="14.8" cy="9.5" r="0.9" fill={primary} stroke="none" />
      <circle cx="12" cy="12" r="0.9" fill={accent} stroke="none" />
      <circle cx="9.2" cy="14.5" r="0.9" fill={primary} stroke="none" />
      <circle cx="14.8" cy="14.5" r="0.9" fill={primary} stroke="none" />
    </svg>
  );
}
