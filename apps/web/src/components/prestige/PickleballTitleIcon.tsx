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
 * Crisp Pickleball SVG icon set (Nordic Pine #0F3D2E, Championship Gold #C9A227, Berry Red #C81E3A).
 * Covers all 24 Vietnamese Pickleball titles with zero emojis.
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

  // Water Hunter / Water Sponsor -> Golden Refreshment Cup + Pickleball
  if (k === 'water_hunter' || k === 'water_sponsor') {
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
        <path d="M7 8h10l-1.2 11a1.5 1.5 0 0 1-1.5 1.3H9.7A1.5 1.5 0 0 1 8.2 19L7 8Z" fill={gold} fillOpacity="0.18" stroke={gold} />
        <path d="M6 8h12" />
        <path d="M14.5 3.5 12 8" stroke={accent} />
        <circle cx="12" cy="14" r="1.8" stroke={primary} />
      </svg>
    );
  }

  // People Referee -> Referee Whistle
  if (k === 'people_referee' || k === 'referee_fair') {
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
          d="M4 11.5h9.5a4.5 4.5 0 1 1-4.2 6H7.5L5.5 15H4v-3.5Z"
          fill={gold}
          fillOpacity="0.14"
        />
        <circle cx="13.5" cy="14" r="1.4" fill={gold} stroke="none" />
        <path d="M9 6.5v2M13 5.5l-.8 2M5.5 7.5l1.3 1.4" stroke={gold} />
      </svg>
    );
  }

  // Early Bird -> Sunrise over Pickleball Net
  if (k === 'early_bird') {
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
        <path d="M12 4v2.2M5.6 6.6l1.5 1.5M18.4 6.6l-1.5 1.5" stroke={gold} />
        <path d="M7.5 15a4.5 4.5 0 0 1 9 0" fill={gold} fillOpacity="0.2" stroke={gold} />
        <path d="M3 15h18" />
        <path d="M4 18.5h16" strokeOpacity="0.55" />
      </svg>
    );
  }

  // Smash King -> Lightning Bolt + Pickleball
  if (k === 'smash_king') {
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
        <path d="M13 2.5 6.5 13h5l-1 8.5L17.5 11h-5l.5-8.5Z" fill={accent} fillOpacity="0.16" stroke={accent} />
      </svg>
    );
  }

  // Kitchen Guardian -> Kitchen Shield + Net Line
  if (k === 'kitchen_guardian') {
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
          fill={gold}
          fillOpacity="0.14"
        />
        <path d="M6.5 11.5h11" stroke={gold} strokeDasharray="2 1.5" />
        <circle cx="12" cy="8" r="1.4" fill={primary} stroke="none" />
      </svg>
    );
  }

  // Dink Master -> Soft Arc Drop over Pickleball Net
  if (k === 'dink_master') {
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
        <path d="M4 17h16" />
        <path d="M12 12.5V17" stroke={gold} />
        <path d="M5.5 13.5C7.5 7 14 6.5 17 11" stroke={gold} strokeDasharray="2 2" />
        <circle cx="18" cy="12.5" r="2" fill={gold} stroke="none" />
      </svg>
    );
  }

  // Clutch Comeback -> Upward Comeback Arrow + Ball
  if (k === 'clutch_comeback') {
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
        <path d="M4 17l5.5-5.5 3.5 3 6.5-7.5" stroke={accent} />
        <path d="M15 7h4.5v4.5" stroke={accent} />
        <circle cx="6" cy="8.5" r="2.1" stroke={gold} />
      </svg>
    );
  }

  // Soul of Club -> Community Flame / Heart Crest
  if (k === 'soul_of_club') {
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
          d="M12 20.5s-7-4.6-7-10a4.2 4.2 0 0 1 7-3.1 4.2 4.2 0 0 1 7 3.1c0 5.4-7 10-7 10Z"
          fill={accent}
          fillOpacity="0.16"
          stroke={accent}
        />
        <circle cx="12" cy="11.5" r="1.7" fill={gold} stroke="none" />
      </svg>
    );
  }

  // Champion / Back-to-Back -> Pickleball Crown + Perforated Ball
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

  // MVP / Fair Play -> Shield with Pickleball Paddle
  if (k === 'mvp' || k === 'mvp_season' || k === 'fair_play') {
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

  // Finalist / First Win / Iron Attendance -> Rounded Pickleball Paddle + Ball
  if (k === 'finalist_5' || k === 'first_win' || k === 'runner_up_silver' || k === 'iron_attendance') {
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

  // Tournament 1 / 10 -> Kitchen Court & Net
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

  // Club Legend / Hall of Fame / Wins 100 -> Laurel Medal + Ball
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

  // Default: Perforated Pickleball Ball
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

/**
 * Crisp 3D-styled metallic SVG Trophy fallback (gold / silver / bronze) replacing 🏆 emoji.
 */
export function TrophyMetallicSvg({
  placement = 1,
  size = 44,
}: {
  placement?: number;
  size?: number;
}) {
  const palette =
    placement === 2
      ? { cup: '#94A3B8', light: '#E2E8F0', dark: '#475569' }
      : placement === 3
        ? { cup: '#B45309', light: '#FDE68A', dark: '#78350F' }
        : { cup: '#C9A227', light: '#FEF08A', dark: '#92400E' };

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M14 10h20v10c0 6.5-4.5 11.5-10 11.5S14 26.5 14 20V10Z"
        fill={palette.cup}
        stroke={palette.dark}
        strokeWidth="2"
      />
      <path
        d="M14 13H9.5c-1.5 0-2.5 1.2-2.5 2.7 0 4.3 2.5 7.3 7 7.8M34 13h4.5c1.5 0 2.5 1.2 2.5 2.7 0 4.3-2.5 7.3-7 7.8"
        stroke={palette.dark}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M18 14c0 4 1.5 9 4 12" stroke={palette.light} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M24 31.5V38" stroke={palette.dark} strokeWidth="3" strokeLinecap="round" />
      <rect x="16" y="38" width="16" height="4.5" rx="2" fill={palette.dark} />
      <circle cx="24" cy="18" r="2.5" fill={palette.light} />
    </svg>
  );
}
