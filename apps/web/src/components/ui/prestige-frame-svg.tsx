'use client';

import { useId } from 'react';

export type PrestigeFrameKey =
  | 'frame_default'
  | 'frame_uncommon_rising'
  | 'frame_rare_elite'
  | 'frame_epic_mvp'
  | 'frame_legendary_champion'
  | 'frame_club_legend'
  | 'frame_mythic_prestige';

function PickleballEmblem({
  cx,
  cy,
  r,
  fillId,
  stroke,
  holeColor,
}: {
  cx: number;
  cy: number;
  r: number;
  fillId: string;
  stroke: string;
  holeColor: string;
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
      <circle cx={cx} cy={cy} r={r} fill={`url(#${fillId})`} stroke={stroke} strokeWidth={8} />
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

function LaurelSide({
  side,
  fillId,
  stroke,
  wingScale = 1,
}: {
  side: 'left' | 'right';
  fillId: string;
  stroke: string;
  wingScale?: number;
}) {
  const angles = [-58, -38, -18, 2, 22, 42, 60];
  return (
    <g transform={side === 'right' ? 'translate(1024, 0) scale(-1, 1)' : undefined}>
      {angles.map((deg, idx) => {
        const rad = (deg * Math.PI) / 180;
        const radius = 448;
        const lx = 512 - Math.cos(rad) * radius;
        const ly = 512 + Math.sin(rad) * radius;
        const rot = -deg - 24;
        const sx = (26 + (idx === 2 || idx === 3 ? 6 : 0)) * wingScale;
        const sy = 14 * wingScale;
        return (
          <ellipse
            key={idx}
            cx={lx}
            cy={ly}
            rx={sx}
            ry={sy}
            transform={`rotate(${rot} ${lx} ${ly})`}
            fill={`url(#${fillId})`}
            stroke={stroke}
            strokeWidth={3}
          />
        );
      })}
    </g>
  );
}

function FivePointStar({
  cx,
  cy,
  outerR,
  innerR,
  fillId,
  stroke,
}: {
  cx: number;
  cy: number;
  outerR: number;
  innerR: number;
  fillId: string;
  stroke: string;
}) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (-90 + i * 36) * (Math.PI / 180);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return (
    <polygon
      points={pts.join(' ')}
      fill={`url(#${fillId})`}
      stroke={stroke}
      strokeWidth={6}
      strokeLinejoin="round"
    />
  );
}

export function PrestigeFrameSvg({
  assetKey,
  className,
}: {
  assetKey?: string | null;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const key = (assetKey || 'frame_uncommon_rising') as PrestigeFrameKey;

  const gSilver = `${uid}-silver`;
  const gGold = `${uid}-gold`;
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
        <linearGradient id={gSilver} x1="120" y1="80" x2="904" y2="940" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="35%" stopColor="#CBD5E1" />
          <stop offset="70%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </linearGradient>
        <linearGradient id={gGold} x1="120" y1="80" x2="904" y2="940" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="35%" stopColor="#EAB308" />
          <stop offset="68%" stopColor="#C9A227" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
        <linearGradient id={gEmerald} x1="120" y1="120" x2="904" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22C55E" />
          <stop offset="50%" stopColor="#165B43" />
          <stop offset="100%" stopColor="#0F3D2E" />
        </linearGradient>
        <linearGradient id={gCobalt} x1="120" y1="120" x2="904" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#1E3A8A" />
        </linearGradient>
        <linearGradient id={gPurple} x1="120" y1="120" x2="904" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C084FC" />
          <stop offset="48%" stopColor="#6D28D9" />
          <stop offset="100%" stopColor="#4C1D95" />
        </linearGradient>
        <linearGradient id={gPine} x1="120" y1="120" x2="904" y2="904" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#165B43" />
          <stop offset="55%" stopColor="#0F3D2E" />
          <stop offset="100%" stopColor="#06281E" />
        </linearGradient>
        <linearGradient id={gRuby} x1="120" y1="80" x2="904" y2="940" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FB7185" />
          <stop offset="45%" stopColor="#C81E3A" />
          <stop offset="100%" stopColor="#881337" />
        </linearGradient>
        <mask id={gHole}>
          <rect width="1024" height="1024" fill="white" />
          {/* 76% diameter safe-area hollow center (r = 389 out of 512) */}
          <circle cx="512" cy="512" r="389" fill="black" />
        </mask>
      </defs>

      {key === 'frame_uncommon_rising' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="440" stroke={`url(#${gSilver})`} strokeWidth="62" />
            <circle cx="512" cy="512" r="434" stroke={`url(#${gEmerald})`} strokeWidth="30" />
            <circle cx="512" cy="512" r="402" stroke="#E2E8F0" strokeWidth="6" />
          </g>
          <PickleballEmblem
            cx={512}
            cy={916}
            r={52}
            fillId={gSilver}
            stroke="#165B43"
            holeColor="#0F3D2E"
          />
        </g>
      )}

      {key === 'frame_rare_elite' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="444" stroke={`url(#${gSilver})`} strokeWidth="66" />
            <circle cx="512" cy="512" r="436" stroke={`url(#${gCobalt})`} strokeWidth="34" />
            <circle cx="512" cy="512" r="402" stroke="#38BDF8" strokeWidth="6" />
            <path d="M484 74L512 42L540 74L512 106Z" fill="#38BDF8" stroke="#F8FAFC" strokeWidth="5" />
          </g>
          <PickleballEmblem
            cx={512}
            cy={916}
            r={54}
            fillId={gSilver}
            stroke="#1D4ED8"
            holeColor="#1E3A8A"
          />
        </g>
      )}

      {key === 'frame_epic_mvp' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="438" stroke={`url(#${gPurple})`} strokeWidth="58" />
            <circle cx="512" cy="512" r="402" stroke={`url(#${gGold})`} strokeWidth="9" />
            <LaurelSide side="left" fillId={gGold} stroke="#78350F" />
            <LaurelSide side="right" fillId={gGold} stroke="#78350F" />
          </g>
          <FivePointStar cx={512} cy={914} outerR={62} innerR={27} fillId={gGold} stroke="#4C1D95" />
        </g>
      )}

      {key === 'frame_legendary_champion' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="436" stroke={`url(#${gGold})`} strokeWidth="54" />
            <circle cx="512" cy="512" r="402" stroke="#FEF08A" strokeWidth="7" />
            <LaurelSide side="left" fillId={gGold} stroke="#78350F" wingScale={1.08} />
            <LaurelSide side="right" fillId={gGold} stroke="#78350F" wingScale={1.08} />
          </g>
          {/* Top Gold Crown with Ruby Gems */}
          <path
            d="M424 114L444 50L486 84L512 30L538 84L580 50L600 114Z"
            fill={`url(#${gGold})`}
            stroke="#78350F"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <circle cx={512} cy={82} r={12} fill="#C81E3A" stroke="#FEF08A" strokeWidth="3" />
          <circle cx={464} cy={92} r={8} fill="#C81E3A" />
          <circle cx={560} cy={92} r={8} fill="#C81E3A" />
          {/* Bottom Star + Pickleball Cluster */}
          <FivePointStar cx={512} cy={910} outerR={64} innerR={28} fillId={gGold} stroke="#78350F" />
          <PickleballEmblem
            cx={512}
            cy={916}
            r={30}
            fillId={gGold}
            stroke="#92400E"
            holeColor="#78350F"
          />
          <circle cx={512} cy={864} r={10} fill="#C81E3A" stroke="#FEF08A" strokeWidth="3" />
        </g>
      )}

      {key === 'frame_club_legend' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="442" stroke={`url(#${gGold})`} strokeWidth="64" />
            <circle cx="512" cy="512" r="442" stroke={`url(#${gPine})`} strokeWidth="42" />
            <circle cx="512" cy="512" r="404" stroke={`url(#${gGold})`} strokeWidth="8" />
          </g>
          {/* Bottom Honor Shield */}
          <path
            d="M454 858H570V912C570 946 540 970 512 982C484 970 454 946 454 912Z"
            fill={`url(#${gPine})`}
            stroke={`url(#${gGold})`}
            strokeWidth="10"
            strokeLinejoin="round"
          />
          <FivePointStar cx={512} cy={914} outerR={28} innerR={12} fillId={gGold} stroke="#0F3D2E" />
        </g>
      )}

      {key === 'frame_mythic_prestige' && (
        <g>
          <g mask={`url(#${gHole})`}>
            <circle cx="512" cy="512" r="444" stroke={`url(#${gRuby})`} strokeWidth="66" />
            <circle cx="512" cy="512" r="434" stroke={`url(#${gGold})`} strokeWidth="36" />
            <circle cx="512" cy="512" r="402" stroke="#FEF08A" strokeWidth="7" />
            <LaurelSide side="left" fillId={gGold} stroke="#881337" wingScale={1.14} />
            <LaurelSide side="right" fillId={gGold} stroke="#881337" wingScale={1.14} />
          </g>
          {/* Top Star-Crown with Ruby */}
          <path
            d="M412 114L438 42L484 82L512 20L540 82L586 42L612 114Z"
            fill={`url(#${gGold})`}
            stroke="#881337"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <circle cx={512} cy={78} r={14} fill={`url(#${gRuby})`} stroke="#FEF08A" strokeWidth="4" />
          {/* Bottom Ruby Crest */}
          <FivePointStar cx={512} cy={912} outerR={66} innerR={29} fillId={gGold} stroke="#881337" />
          <circle cx={512} cy={912} r={18} fill={`url(#${gRuby})`} stroke="#FEF08A" strokeWidth="4" />
        </g>
      )}
    </svg>
  );
}
