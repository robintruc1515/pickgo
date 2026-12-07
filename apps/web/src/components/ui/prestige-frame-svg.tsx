'use client';

import { useId } from 'react';
import {
  normalizePrestigeFrameKey,
  type PrestigeFrameKey,
} from '@/lib/prestige-frames';

function PickleballEmblem({
  cx,
  cy,
  r,
  fillId,
  rimStroke,
  innerRim,
  holeColor,
  compact,
}: {
  cx: number;
  cy: number;
  r: number;
  fillId: string;
  rimStroke: string;
  innerRim: string;
  holeColor: string;
  compact: boolean;
}) {
  const holes = [
    [0, 0],
    [0, -0.48],
    [0, 0.48],
    [-0.44, -0.24],
    [0.44, -0.24],
    [-0.44, 0.24],
    [0.44, 0.24],
  ];
  return (
    <g>
      <circle cx={cx} cy={cy} r={r + 5} fill={rimStroke} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${fillId})`} stroke={innerRim} strokeWidth={4} />
      {!compact && (
        <path
          d={`M${cx - r * 0.62} ${cy - r * 0.45} A ${r * 0.8} ${r * 0.8} 0 0 1 ${cx + r * 0.48} ${cy - r * 0.62}`}
          stroke="#FFFFFF"
          strokeOpacity={0.55}
          strokeWidth={4}
          strokeLinecap="round"
        />
      )}
      {holes.map(([dx, dy], idx) => (
        <circle
          key={idx}
          cx={cx + dx * r}
          cy={cy + dy * r}
          r={r * 0.125}
          fill={holeColor}
        />
      ))}
    </g>
  );
}

function SculptedLaurelSide({
  side,
  fillId,
  highlightId,
  darkStroke,
  wingScale = 1,
  compact,
}: {
  side: 'left' | 'right';
  fillId: string;
  highlightId: string;
  darkStroke: string;
  wingScale?: number;
  compact: boolean;
}) {
  const angles = compact ? [-52, -26, 2, 30, 56] : [-60, -40, -20, 0, 20, 40, 60];
  return (
    <g transform={side === 'right' ? 'translate(1024, 0) scale(-1, 1)' : undefined}>
      {angles.map((deg, idx) => {
        const rad = (deg * Math.PI) / 180;
        const radius = 446;
        const lx = 512 - Math.cos(rad) * radius;
        const ly = 512 + Math.sin(rad) * radius;
        const rot = -deg - 24;
        const midBoost = idx >= 2 && idx <= 4 ? 6 : 0;
        const sx = (25 + midBoost) * wingScale;
        const sy = 13.5 * wingScale;
        return (
          <g key={idx} transform={`rotate(${rot} ${lx} ${ly})`}>
            <ellipse
              cx={lx}
              cy={ly}
              rx={sx}
              ry={sy}
              fill={`url(#${fillId})`}
              stroke={darkStroke}
              strokeWidth={3.5}
            />
            {!compact && (
              <line
                x1={lx - sx * 0.68}
                y1={ly}
                x2={lx + sx * 0.65}
                y2={ly}
                stroke={`url(#${highlightId})`}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

function FacetedRubyGem({
  cx,
  cy,
  r,
  rubyId,
  goldStroke,
  compact,
}: {
  cx: number;
  cy: number;
  r: number;
  rubyId: string;
  goldStroke: string;
  compact: boolean;
}) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r + 4} fill={goldStroke} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${rubyId})`} stroke="#FEF08A" strokeWidth={2.5} />
      {!compact && (
        <>
          <polygon
            points={`${cx},${cy - r * 0.68} ${cx + r * 0.56},${cy - r * 0.12} ${cx},${cy + r * 0.42} ${cx - r * 0.56},${cy - r * 0.12}`}
            fill="#FFE4E6"
            fillOpacity={0.28}
          />
          <circle cx={cx - r * 0.32} cy={cy - r * 0.34} r={Math.max(2.2, r * 0.2)} fill="#FFFFFF" fillOpacity={0.85} />
        </>
      )}
    </g>
  );
}

function SculptedFivePointStar({
  cx,
  cy,
  outerR,
  innerR,
  fillId,
  stroke,
  compact,
}: {
  cx: number;
  cy: number;
  outerR: number;
  innerR: number;
  fillId: string;
  stroke: string;
  compact: boolean;
}) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (-90 + i * 36) * (Math.PI / 180);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return (
    <g>
      <polygon
        points={pts.join(' ')}
        fill={`url(#${fillId})`}
        stroke={stroke}
        strokeWidth={6}
        strokeLinejoin="round"
      />
      {!compact && (
        <polygon
          points={`${cx},${cy - outerR * 0.72} ${cx + innerR * 0.55},${cy - innerR * 0.35} ${cx},${cy} ${cx - innerR * 0.55},${cy - innerR * 0.35}`}
          fill="#FFFBEB"
          fillOpacity={0.55}
        />
      )}
    </g>
  );
}

function MythicWingSide({
  side,
  goldId,
  roseGoldId,
  rubyId,
  darkStroke,
  compact,
}: {
  side: 'left' | 'right';
  goldId: string;
  roseGoldId: string;
  rubyId: string;
  darkStroke: string;
  compact: boolean;
}) {
  return (
    <g transform={side === 'right' ? 'translate(1024, 0) scale(-1, 1)' : undefined}>
      {/* Upper sweeping metallic wing blade */}
      <path
        d="M92 426 L18 352 L54 452 L22 504 L88 532 Z"
        fill={`url(#${goldId})`}
        stroke={darkStroke}
        strokeWidth={5}
        strokeLinejoin="round"
      />
      {/* Mid rose-gold accent feather */}
      <path
        d="M96 474 L26 462 L44 544 L96 566 Z"
        fill={`url(#${roseGoldId})`}
        stroke={darkStroke}
        strokeWidth={4.5}
        strokeLinejoin="round"
      />
      {/* Lower forged pinion */}
      <path
        d="M104 534 L38 560 L72 622 L124 600 Z"
        fill={`url(#${goldId})`}
        stroke={darkStroke}
        strokeWidth={4.5}
        strokeLinejoin="round"
      />
      {!compact && (
        <FacetedRubyGem
          cx={66}
          cy={508}
          r={11}
          rubyId={rubyId}
          goldStroke={darkStroke}
          compact={false}
        />
      )}
    </g>
  );
}

export function PrestigeFrameSvg({
  assetKey,
  compact = false,
  className,
}: {
  assetKey?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const key: PrestigeFrameKey = normalizePrestigeFrameKey(assetKey);

  const gAluminum = `${uid}-alu`;
  const gSilver = `${uid}-silver`;
  const gSilverMirror = `${uid}-silver-mir`;
  const gGold = `${uid}-gold`;
  const gGoldEdge = `${uid}-gold-edge`;
  const gRoseGold = `${uid}-rose-gold`;
  const gEmerald = `${uid}-emerald`;
  const gCobalt = `${uid}-cobalt`;
  const gPurple = `${uid}-purple`;
  const gPine = `${uid}-pine`;
  const gRuby = `${uid}-ruby`;
  const gHole = `${uid}-hole`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        {/* Brushed Aluminum (Default) */}
        <linearGradient id={gAluminum} x1="90" y1="80" x2="934" y2="944" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E2E8F0" />
          <stop offset="28%" stopColor="#94A3B8" />
          <stop offset="50%" stopColor="#FFFFFF" />
          <stop offset="74%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>

        {/* Mirror Forged Silver (5-6 stops dark -> white glint -> brushed steel) */}
        <linearGradient id={gSilver} x1="110" y1="70" x2="914" y2="954" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64748B" />
          <stop offset="20%" stopColor="#E2E8F0" />
          <stop offset="42%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#94A3B8" />
          <stop offset="82%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>

        <linearGradient id={gSilverMirror} x1="900" y1="120" x2="124" y2="900" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CBD5E1" />
          <stop offset="35%" stopColor="#FFFFFF" />
          <stop offset="65%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </linearGradient>

        {/* 24K Champagne Forged Gold (7-stop bronze -> bright white-gold mirror -> deep antique gold) */}
        <linearGradient id={gGold} x1="96" y1="64" x2="928" y2="960" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#92400E" />
          <stop offset="18%" stopColor="#EAB308" />
          <stop offset="38%" stopColor="#FFFBEB" />
          <stop offset="52%" stopColor="#C9A227" />
          <stop offset="70%" stopColor="#FDE047" />
          <stop offset="86%" stopColor="#B45309" />
          <stop offset="100%" stopColor="#FEF08A" />
        </linearGradient>

        <linearGradient id={gGoldEdge} x1="900" y1="80" x2="120" y2="920" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="42%" stopColor="#FFFFFF" />
          <stop offset="72%" stopColor="#C9A227" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>

        {/* Rose Gold for Mythic Tier */}
        <linearGradient id={gRoseGold} x1="120" y1="100" x2="904" y2="924" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C2D12" />
          <stop offset="28%" stopColor="#EA9A7C" />
          <stop offset="48%" stopColor="#FFF1E6" />
          <stop offset="74%" stopColor="#C26D53" />
          <stop offset="100%" stopColor="#FDBA74" />
        </linearGradient>

        {/* Deep Vitreous Enamels */}
        <linearGradient id={gEmerald} x1="140" y1="120" x2="884" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="40%" stopColor="#165B43" />
          <stop offset="78%" stopColor="#0F3D2E" />
          <stop offset="100%" stopColor="#06281E" />
        </linearGradient>

        <linearGradient id={gCobalt} x1="140" y1="120" x2="884" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="34%" stopColor="#2563EB" />
          <stop offset="72%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>

        <linearGradient id={gPurple} x1="140" y1="120" x2="884" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E9D5FF" />
          <stop offset="28%" stopColor="#7C3AED" />
          <stop offset="68%" stopColor="#4C1D95" />
          <stop offset="100%" stopColor="#2E1065" />
        </linearGradient>

        <linearGradient id={gPine} x1="140" y1="120" x2="884" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#165B43" />
          <stop offset="48%" stopColor="#0F3D2E" />
          <stop offset="100%" stopColor="#041A13" />
        </linearGradient>

        <linearGradient id={gRuby} x1="160" y1="80" x2="864" y2="944" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDA4AF" />
          <stop offset="35%" stopColor="#E11D48" />
          <stop offset="68%" stopColor="#C81E3A" />
          <stop offset="100%" stopColor="#4C0519" />
        </linearGradient>

        {/* Strict 76% Safe-Area Hollow Ring Mask (r = 389 / 512) */}
        <mask id={gHole}>
          <rect width="1024" height="1024" fill="white" />
          <circle cx="512" cy="512" r="389" fill="black" />
        </mask>
      </defs>

      {/* 1. frame_default: Brushed Aluminum Architectural Ring */}
      {key === 'frame_default' && (
        <g mask={`url(#${gHole})`}>
          {/* Dark outer contrast rim for crispness on #FFFFFF */}
          <circle cx="512" cy="512" r="426" stroke="#334155" strokeWidth="42" />
          {/* Brushed aluminum forged body */}
          <circle cx="512" cy="512" r="426" stroke={`url(#${gAluminum})`} strokeWidth="32" />
          {/* Mirror bevel cut highlight */}
          <circle cx="512" cy="512" r="405" stroke="#F8FAFC" strokeWidth="5" />
        </g>
      )}

      {/* 2. frame_uncommon_rising: Bạc Xanh Khởi Hành */}
      {key === 'frame_uncommon_rising' && (
        <g>
          <g mask={`url(#${gHole})`}>
            {/* Layer 1: Dark contrast outline */}
            <circle cx="512" cy="512" r="434" stroke="#06281E" strokeWidth="72" />
            {/* Layer 2: Brushed silver forged bevel */}
            <circle cx="512" cy="512" r="434" stroke={`url(#${gSilver})`} strokeWidth="62" />
            {/* Layer 3: Recessed emerald vitreous enamel */}
            <circle cx="512" cy="512" r="434" stroke={`url(#${gEmerald})`} strokeWidth="32" />
            {/* Inner cut edge */}
            <circle cx="512" cy="512" r="402" stroke={`url(#${gSilverMirror})`} strokeWidth="7" />
            {!compact && (
              <>
                <circle cx="512" cy="512" r="452" stroke="#FFFFFF" strokeOpacity={0.45} strokeWidth="3" />
                <polygon points="512,56 528,84 512,112 496,84" fill={`url(#${gSilver})`} stroke="#06281E" strokeWidth="4" />
              </>
            )}
          </g>
          <PickleballEmblem
            cx={512}
            cy={912}
            r={50}
            fillId={gSilver}
            rimStroke="#06281E"
            innerRim="#22C55E"
            holeColor="#0F3D2E"
            compact={compact}
          />
        </g>
      )}

      {/* 3. frame_rare_elite: Bạc Gương Cobalt */}
      {key === 'frame_rare_elite' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="438" stroke="#0F172A" strokeWidth="76" />
            <circle cx="512" cy="512" r="438" stroke={`url(#${gSilver})`} strokeWidth="66" />
            <circle cx="512" cy="512" r="436" stroke={`url(#${gCobalt})`} strokeWidth="36" />
            <circle cx="512" cy="512" r="403" stroke="#7DD3FC" strokeWidth="7" />
            {!compact && (
              <circle cx="512" cy="512" r="456" stroke="#FFFFFF" strokeOpacity={0.6} strokeWidth="3.5" />
            )}
          </g>
          {/* Top Faceted Cobalt Crystal Crest */}
          <polygon
            points="512,30 546,74 512,116 478,74"
            fill={`url(#${gCobalt})`}
            stroke={`url(#${gSilverMirror})`}
            strokeWidth="6"
          />
          {!compact && (
            <polygon points="512,42 528,74 512,86 496,74" fill="#E0F2FE" fillOpacity={0.75} />
          )}
          <PickleballEmblem
            cx={512}
            cy={912}
            r={52}
            fillId={gSilver}
            rimStroke="#0F172A"
            innerRim="#38BDF8"
            holeColor="#1D4ED8"
            compact={compact}
          />
        </g>
      )}

      {/* 4. frame_epic_mvp: Tím Hoàng Gia Ánh Kim */}
      {key === 'frame_epic_mvp' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="436" stroke="#2E1065" strokeWidth="74" />
            <circle cx="512" cy="512" r="436" stroke={`url(#${gGold})`} strokeWidth="64" />
            <circle cx="512" cy="512" r="436" stroke={`url(#${gPurple})`} strokeWidth="42" />
            <circle cx="512" cy="512" r="403" stroke={`url(#${gGoldEdge})`} strokeWidth="9" />
            <SculptedLaurelSide
              side="left"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#4C1D95"
              compact={compact}
            />
            <SculptedLaurelSide
              side="right"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#4C1D95"
              compact={compact}
            />
          </g>
          <SculptedFivePointStar
            cx={512}
            cy={910}
            outerR={62}
            innerR={28}
            fillId={gGold}
            stroke="#2E1065"
            compact={compact}
          />
        </g>
      )}

      {/* 5. frame_club_legend: Khiên Xanh Hoàng Kim CLB */}
      {key === 'frame_club_legend' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="438" stroke="#041A13" strokeWidth="78" />
            <circle cx="512" cy="512" r="438" stroke={`url(#${gGold})`} strokeWidth="68" />
            <circle cx="512" cy="512" r="438" stroke={`url(#${gPine})`} strokeWidth="42" />
            <circle cx="512" cy="512" r="403" stroke={`url(#${gGoldEdge})`} strokeWidth="9" />
            {!compact && (
              <>
                <circle cx="512" cy="512" r="459" stroke="#FEF08A" strokeOpacity={0.55} strokeWidth="3.5" />
                {/* Cardinal architectural gold brackets */}
                <rect x="498" y="46" width="28" height="46" rx="6" fill={`url(#${gGold})`} stroke="#041A13" strokeWidth="4" />
                <rect x="48" y="498" width="46" height="28" rx="6" fill={`url(#${gGold})`} stroke="#041A13" strokeWidth="4" />
                <rect x="930" y="498" width="46" height="28" rx="6" fill={`url(#${gGold})`} stroke="#041A13" strokeWidth="4" />
              </>
            )}
          </g>
          {/* Sculpted Club Honor Shield */}
          <path
            d="M448 852 H576 V910 C576 948 544 974 512 988 C480 974 448 948 448 910 Z"
            fill={`url(#${gPine})`}
            stroke={`url(#${gGold})`}
            strokeWidth="11"
            strokeLinejoin="round"
          />
          {!compact && (
            <path
              d="M462 866 H562 V908 C562 938 536 960 512 972 C488 960 462 938 462 908 Z"
              stroke="#FEF08A"
              strokeOpacity={0.45}
              strokeWidth="3"
            />
          )}
          <SculptedFivePointStar
            cx={512}
            cy={914}
            outerR={30}
            innerR={13}
            fillId={gGold}
            stroke="#041A13"
            compact={compact}
          />
        </g>
      )}

      {/* 6. frame_legendary_champion: Vàng Ròng Nhà Vô Địch */}
      {key === 'frame_legendary_champion' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="436" stroke="#78350F" strokeWidth="74" />
            <circle cx="512" cy="512" r="436" stroke={`url(#${gGold})`} strokeWidth="62" />
            <circle cx="512" cy="512" r="436" stroke="#451A03" strokeWidth="18" strokeOpacity={0.35} />
            <circle cx="512" cy="512" r="403" stroke={`url(#${gGoldEdge})`} strokeWidth="9" />
            <SculptedLaurelSide
              side="left"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#78350F"
              wingScale={1.08}
              compact={compact}
            />
            <SculptedLaurelSide
              side="right"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#78350F"
              wingScale={1.08}
              compact={compact}
            />
          </g>
          {/* Royal 24K Crown with Faceted Ruby Gems */}
          <path
            d="M418 118 L440 48 L484 86 L512 24 L540 86 L584 48 L606 118 Z"
            fill={`url(#${gGold})`}
            stroke="#78350F"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <rect
            x="426"
            y="108"
            width="172"
            height="14"
            rx="7"
            fill={`url(#${gGoldEdge})`}
            stroke="#78350F"
            strokeWidth="4"
          />
          <FacetedRubyGem cx={512} cy={78} r={13} rubyId={gRuby} goldStroke="#78350F" compact={compact} />
          <FacetedRubyGem cx={462} cy={90} r={8.5} rubyId={gRuby} goldStroke="#78350F" compact={compact} />
          <FacetedRubyGem cx={562} cy={90} r={8.5} rubyId={gRuby} goldStroke="#78350F" compact={compact} />
          {/* Bottom Champion Star + Gold Pickleball */}
          <SculptedFivePointStar
            cx={512}
            cy={908}
            outerR={64}
            innerR={29}
            fillId={gGold}
            stroke="#78350F"
            compact={compact}
          />
          <PickleballEmblem
            cx={512}
            cy={916}
            r={30}
            fillId={gGold}
            rimStroke="#78350F"
            innerRim="#FEF08A"
            holeColor="#78350F"
            compact={compact}
          />
          <FacetedRubyGem cx={512} cy={866} r={10} rubyId={gRuby} goldStroke="#78350F" compact={compact} />
        </g>
      )}

      {/* 7. frame_mythic_prestige: Vàng Đỏ Thần Thoại */}
      {key === 'frame_mythic_prestige' && (
        <g>
          {/* Lateral Mythic Wings */}
          <MythicWingSide
            side="left"
            goldId={gGold}
            roseGoldId={gRoseGold}
            rubyId={gRuby}
            darkStroke="#4C0519"
            compact={compact}
          />
          <MythicWingSide
            side="right"
            goldId={gGold}
            roseGoldId={gRoseGold}
            rubyId={gRuby}
            darkStroke="#4C0519"
            compact={compact}
          />
          <g mask={`url(#${gHole})`}>
            {/* Outer Ruby-Dark Edge */}
            <circle cx="512" cy="512" r="440" stroke="#4C0519" strokeWidth="78" />
            {/* Rose Gold outer tier */}
            <circle cx="512" cy="512" r="440" stroke={`url(#${gRoseGold})`} strokeWidth="68" />
            {/* Faceted Ruby Enamel Ring */}
            <circle cx="512" cy="512" r="438" stroke={`url(#${gRuby})`} strokeWidth="44" />
            {/* Forged 24K Gold Core Band */}
            <circle cx="512" cy="512" r="434" stroke={`url(#${gGold})`} strokeWidth="22" />
            {/* Inner Champagne Cut */}
            <circle cx="512" cy="512" r="402" stroke={`url(#${gGoldEdge})`} strokeWidth="8" />
            <SculptedLaurelSide
              side="left"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#4C0519"
              wingScale={1.12}
              compact={compact}
            />
            <SculptedLaurelSide
              side="right"
              fillId={gGold}
              highlightId={gGoldEdge}
              darkStroke="#4C0519"
              wingScale={1.12}
              compact={compact}
            />
          </g>
          {/* Top Star Crown with Imperial Ruby */}
          <path
            d="M408 118 L434 42 L480 84 L512 18 L544 84 L590 42 L616 118 Z"
            fill={`url(#${gGold})`}
            stroke="#4C0519"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <rect
            x="418"
            y="108"
            width="188"
            height="14"
            rx="7"
            fill={`url(#${gRoseGold})`}
            stroke="#4C0519"
            strokeWidth="4"
          />
          <FacetedRubyGem cx={512} cy={74} r={14} rubyId={gRuby} goldStroke="#4C0519" compact={compact} />
          {!compact && (
            <>
              <FacetedRubyGem cx={458} cy={88} r={9} rubyId={gRuby} goldStroke="#4C0519" compact={false} />
              <FacetedRubyGem cx={566} cy={88} r={9} rubyId={gRuby} goldStroke="#4C0519" compact={false} />
            </>
          )}
          {/* Bottom Imperial Ruby Star Crest */}
          <SculptedFivePointStar
            cx={512}
            cy={910}
            outerR={68}
            innerR={30}
            fillId={gGold}
            stroke="#4C0519"
            compact={compact}
          />
          <FacetedRubyGem cx={512} cy={910} r={18} rubyId={gRuby} goldStroke="#4C0519" compact={compact} />
        </g>
      )}
    </svg>
  );
}
