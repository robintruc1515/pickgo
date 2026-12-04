'use client';

import React, { useEffect, useId, useState } from 'react';
import { Award, Crown, Download, Medal, Share2, X } from 'lucide-react';
import { MetallicRacketIcon, type PublicSkillTierCode } from '@/components/skill/skill-badges';
import {
  generateFifaCardPngBlob,
  TIER_CARD_THEMES,
  TOP_RANK_META,
  type CardSurfaceMode,
} from './card-themes';
import type { PersonalFormStatsPayload } from './types';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

const SPARK_POSITIONS = [
  { left: '16%', top: '18%', size: 4, delay: '0s', dur: '3.6s' },
  { left: '82%', top: '24%', size: 5, delay: '0.8s', dur: '4.2s' },
  { left: '14%', top: '42%', size: 3, delay: '1.5s', dur: '3.9s' },
  { left: '86%', top: '46%', size: 4, delay: '0.4s', dur: '4.5s' },
  { left: '72%', top: '16%', size: 3, delay: '1.9s', dur: '3.4s' },
  { left: '24%', top: '54%', size: 3, delay: '1.1s', dur: '4.1s' },
];

export function FormCardExportModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: PersonalFormStatsPayload;
}) {
  const uid = useId().replace(/:/g, '');
  const [surfaceMode, setSurfaceMode] = useState<CardSurfaceMode>('tier_auto');
  const [exporting, setExporting] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (!open || !data.player_meta || !data.status_card || !data.kpis) return null;

  const tierCode = (
    data.status_card.tier_code in TIER_CARD_THEMES
      ? data.status_card.tier_code
      : 'tier_3'
  ) as PublicSkillTierCode;
  const theme = TIER_CARD_THEMES[tierCode];
  const isSnow = surfaceMode === 'snow_minimal';

  const kpis = data.kpis;
  const topRank = data.status_card.club_top_rank;
  const topMeta = topRank ? TOP_RANK_META[topRank] : null;
  const clubName =
    data.status_card.club_top_club_name ||
    data.player_meta.available_clubs[0]?.name ||
    'CLB PickGo';

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = (px - 0.5) * 18;
    const rx = (0.5 - py) * 18;
    setTilt({
      rx: Math.max(-10, Math.min(10, rx)),
      ry: Math.max(-10, Math.min(10, ry)),
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
      active: true,
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });
  };

  async function handleDownload() {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await generateFifaCardPngBlob(data, surfaceMode);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = `pickgo-phong-do-${Date.now()}.png`;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setExporting(false);
    }
  }

  async function handleShare() {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await generateFifaCardPngBlob(data, surfaceMode);
      if (!blob) return;
      const file = new File([blob], 'pickgo-phong-do.png', { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: `Thẻ Phong Độ PickGo — ${data.player_meta?.display_name ?? ''}`,
          });
          return;
        } catch {
          // fallback to download
        }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = `pickgo-phong-do-${Date.now()}.png`;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setExporting(false);
    }
  }

  const TopIcon = topRank === 1 ? Crown : topRank === 2 ? Award : Medal;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0B1210] p-4 text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-3">
          <div>
            <h3 className="text-sm font-bold text-white">Thẻ Phong Độ 9:16</h3>
            <p className="text-[11px] text-slate-400">
              {reducedMotion ? 'Chế độ tĩnh' : 'Chạm hoặc rê để nghiêng thẻ 3D'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 2 Compact Mode Pills */}
        <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-2xl bg-white/5 p-1">
          <button
            type="button"
            onClick={() => setSurfaceMode('tier_auto')}
            className={`min-h-[38px] rounded-xl px-2.5 text-xs font-bold transition-colors ${
              surfaceMode === 'tier_auto'
                ? 'bg-[#0F3D2E] text-white shadow-sm ring-1 ring-[#C9A227]/60'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            ✨ Theo Bậc Vợt
          </button>
          <button
            type="button"
            onClick={() => setSurfaceMode('snow_minimal')}
            className={`min-h-[38px] rounded-xl px-2.5 text-xs font-bold transition-colors ${
              surfaceMode === 'snow_minimal'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            ❄️ Sáng Tối Giản
          </button>
        </div>

        {/* 3D Interactive Card Preview */}
        <div className="flex justify-center py-1" style={{ perspective: '1100px' }}>
          <div
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            className="relative w-[278px] aspect-[9/16] select-none touch-none"
            style={{
              transformStyle: 'preserve-3d',
              transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
              transition: tilt.active
                ? 'transform 0.08s ease-out'
                : 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <div
              className="relative h-full w-full overflow-hidden rounded-[22px] shadow-2xl"
              style={{
                background: isSnow
                  ? 'linear-gradient(155deg, #F8FAFC 0%, #FFFFFF 50%, #E2E8F0 100%)'
                  : theme.bgGradient,
                boxShadow: `0 22px 48px -12px rgba(0,0,0,0.75), 0 0 28px ${theme.ambient}`,
              }}
            >
              {/* Court Lines Geometry */}
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full opacity-25"
                viewBox="0 0 320 568"
                preserveAspectRatio="none"
              >
                <g
                  stroke={isSnow ? '#0F3D2E' : theme.courtColor}
                  strokeWidth="1"
                  fill="none"
                  opacity={isSnow ? 0.14 : 0.4}
                >
                  <rect x="26" y="42" width="268" height="484" rx="4" />
                  <line x1="26" y1="284" x2="294" y2="284" strokeDasharray="4 4" />
                  <line x1="26" y1="204" x2="294" y2="204" />
                  <line x1="26" y1="364" x2="294" y2="364" />
                  <line x1="160" y1="42" x2="160" y2="204" />
                  <line x1="160" y1="364" x2="160" y2="526" />
                </g>
              </svg>

              {/* Sunburst Rays */}
              <svg
                className={`pointer-events-none absolute -top-14 left-1/2 h-[380px] w-[380px] -translate-x-1/2 opacity-15 ${
                  reducedMotion ? '' : 'motion-safe:animate-[spin_36s_linear_infinite]'
                }`}
                viewBox="0 0 400 400"
              >
                <g transform="translate(200,200)" fill={isSnow ? '#C9A227' : theme.sunburstColor}>
                  {Array.from({ length: 18 }).map((_, i) => (
                    <polygon
                      key={i}
                      points="0,0 -11,-195 11,-195"
                      transform={`rotate(${i * 20})`}
                    />
                  ))}
                </g>
              </svg>

              {/* Radial Spotlight */}
              <div
                className="pointer-events-none absolute top-4 left-1/2 h-60 w-60 -translate-x-1/2 rounded-full blur-xl"
                style={{
                  background: isSnow
                    ? 'radial-gradient(circle, rgba(201,162,39,0.22) 0%, transparent 70%)'
                    : theme.spotlight,
                }}
              />

              {/* Sparks */}
              {!isSnow &&
                SPARK_POSITIONS.map((s, idx) => (
                  <span
                    key={idx}
                    className={`pointer-events-none absolute rounded-full ${
                      reducedMotion ? 'opacity-60' : 'motion-safe:animate-pulse'
                    }`}
                    style={{
                      left: s.left,
                      top: s.top,
                      width: s.size,
                      height: s.size,
                      backgroundColor: theme.sparkColor,
                      boxShadow: `0 0 8px ${theme.sparkColor}`,
                    }}
                  />
                ))}

              {/* Sculpted 2-Layer Metallic Shield Frame SVG */}
              <svg
                className="pointer-events-none absolute inset-0 z-20 h-full w-full"
                viewBox="0 0 320 568"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id={`fgOut-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    {theme.frameOuter.map((col, i) => (
                      <stop
                        key={i}
                        offset={`${Math.round((i / (theme.frameOuter.length - 1)) * 100)}%`}
                        stopColor={col}
                      />
                    ))}
                  </linearGradient>
                  <linearGradient id={`fgIn-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor={theme.frameInner[0]} stopOpacity="0.85" />
                    <stop offset="50%" stopColor={theme.frameInner[1]} stopOpacity="0.35" />
                    <stop offset="100%" stopColor={theme.frameInner[2]} stopOpacity="0.7" />
                  </linearGradient>
                </defs>
                <path
                  d="M 28 8 L 292 8 L 312 28 L 312 536 L 288 560 L 160 564 L 32 560 L 8 536 L 8 28 Z"
                  fill="none"
                  stroke={`url(#fgOut-${uid})`}
                  strokeWidth="2.8"
                />
                <path
                  d="M 33 15 L 287 15 L 305 33 L 305 531 L 284 552 L 160 556 L 36 552 L 15 531 L 15 33 Z"
                  fill="none"
                  stroke={`url(#fgIn-${uid})`}
                  strokeWidth="1"
                />
                <line
                  x1="90"
                  y1="8"
                  x2="230"
                  y2="8"
                  stroke="#FFFFFF"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  opacity="0.85"
                />
                <polygon points="160,551 168,556 160,561 152,556" fill={`url(#fgOut-${uid})`} />
              </svg>

              {/* Holographic Foil & Glare */}
              {!isSnow && (
                <div
                  className="pointer-events-none absolute -inset-10 z-20 mix-blend-color-dodge transition-opacity duration-300"
                  style={{
                    opacity: tilt.active
                      ? Math.min(0.75, theme.holoOpacity + 0.25)
                      : theme.holoOpacity,
                    backgroundImage:
                      'linear-gradient(118deg, transparent 18%, rgba(103,232,249,0.45) 32%, rgba(196,181,253,0.45) 44%, rgba(253,224,71,0.35) 56%, rgba(110,231,183,0.4) 68%, transparent 82%)',
                    backgroundSize: '220% 220%',
                    backgroundPosition: `${tilt.gx}% ${tilt.gy}%`,
                  }}
                />
              )}

              {!reducedMotion && (
                <div
                  className="pointer-events-none absolute inset-0 z-20 mix-blend-overlay transition-opacity duration-200"
                  style={{
                    opacity: tilt.active ? 0.75 : 0,
                    background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.14) 30%, transparent 62%)`,
                  }}
                />
              )}

              {/* Card Foreground Content */}
              <div className="relative z-10 flex h-full flex-col items-center justify-between px-4 py-4 text-center">
                {/* Top Label & Club Top Crest */}
                <div className="flex flex-col items-center">
                  <div
                    className="text-[9px] font-extrabold tracking-[0.22em] uppercase"
                    style={{ color: isSnow ? '#0F3D2E' : theme.accentText }}
                  >
                    PICKGO • THẺ PHONG ĐỘ
                  </div>
                  {topMeta && (
                    <div
                      className="mt-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold shadow-md"
                      style={{ background: topMeta.bg, color: topMeta.text }}
                    >
                      <TopIcon className="h-3 w-3" />
                      <span>{data.status_card.club_top_title || topMeta.label}</span>
                    </div>
                  )}
                </div>

                {/* Portrait + Name + Tier + Club */}
                <div className="flex flex-col items-center">
                  <div className="relative flex h-24 w-24 items-center justify-center">
                    <div
                      className="absolute inset-0 rounded-full p-[3px] shadow-lg"
                      style={{
                        background: `linear-gradient(135deg, ${theme.ringStops.join(', ')})`,
                      }}
                    >
                      <div
                        className="flex h-full w-full items-center justify-center overflow-hidden rounded-full"
                        style={{ background: theme.avatarBg }}
                      >
                        {data.player_meta.avatar_url ? (
                          <img
                            src={resolveMediaUrl(data.player_meta.avatar_url) ?? undefined}
                            alt={data.player_meta.display_name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="text-2xl font-black text-white">
                            {(data.player_meta.display_name.trim()[0] || 'P').toUpperCase()}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <h4
                    className="mt-2.5 text-lg font-black tracking-tight"
                    style={{ color: isSnow ? '#0F172A' : '#FFFFFF' }}
                  >
                    {data.player_meta.display_name}
                  </h4>

                  <div
                    className="mt-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold"
                    style={{
                      backgroundColor: isSnow ? 'rgba(15,61,46,0.08)' : theme.pillBg,
                      borderColor: isSnow ? 'rgba(15,61,46,0.3)' : theme.pillBorder,
                      color: isSnow ? '#0F3D2E' : theme.accentText,
                    }}
                  >
                    <MetallicRacketIcon tierCode={tierCode} className="h-3.5 w-3.5" />
                    <span>{data.status_card.tier_name}</span>
                  </div>

                  <p
                    className="mt-1 text-[11px] font-semibold"
                    style={{ color: isSnow ? '#475569' : 'rgba(255,255,255,0.75)' }}
                  >
                    {clubName}
                  </p>
                </div>

                {/* 3-Column Glass Metallic Stat Strip */}
                <div
                  className="grid w-full grid-cols-3 rounded-2xl border px-1.5 py-2.5 backdrop-blur-md"
                  style={{
                    backgroundColor: isSnow ? 'rgba(255,255,255,0.88)' : theme.statBg,
                    borderColor: isSnow ? theme.frameOuter[1] : theme.statBorder,
                  }}
                >
                  <div className="px-1">
                    <div
                      className="text-[8px] font-bold tracking-wide"
                      style={{ color: isSnow ? '#64748B' : 'rgba(255,255,255,0.7)' }}
                    >
                      TỶ LỆ THẮNG
                    </div>
                    <div
                      className="mt-0.5 text-base font-black tabular-nums"
                      style={{ color: isSnow ? '#0F3D2E' : theme.accentText }}
                    >
                      {kpis.win_rate_pct}%
                    </div>
                    <div
                      className="text-[9px] font-semibold tabular-nums"
                      style={{ color: isSnow ? '#475569' : 'rgba(255,255,255,0.72)' }}
                    >
                      {kpis.matches_won}T–{kpis.matches_lost}B
                    </div>
                  </div>

                  <div
                    className="border-x px-1"
                    style={{ borderColor: isSnow ? 'rgba(15,23,42,0.12)' : theme.divider }}
                  >
                    <div
                      className="text-[8px] font-bold tracking-wide"
                      style={{ color: isSnow ? '#64748B' : 'rgba(255,255,255,0.7)' }}
                    >
                      HIỆU SỐ
                    </div>
                    <div
                      className="mt-0.5 text-base font-black tabular-nums"
                      style={{ color: isSnow ? '#0F172A' : '#FFFFFF' }}
                    >
                      {kpis.point_diff > 0 ? `+${kpis.point_diff}` : kpis.point_diff}
                    </div>
                    <div
                      className="text-[9px] font-semibold tabular-nums"
                      style={{ color: isSnow ? '#475569' : 'rgba(255,255,255,0.72)' }}
                    >
                      TB {kpis.avg_points_for}–{kpis.avg_points_against}
                    </div>
                  </div>

                  <div className="px-1">
                    <div
                      className="text-[8px] font-bold tracking-wide"
                      style={{ color: isSnow ? '#64748B' : 'rgba(255,255,255,0.7)' }}
                    >
                      VINH DANH
                    </div>
                    <div
                      className="mt-0.5 text-base font-black tabular-nums"
                      style={{ color: isSnow ? '#0F172A' : '#FFFFFF' }}
                    >
                      {kpis.podium_seasons_count}/{kpis.total_seasons_count}
                    </div>
                    <div
                      className="text-[9px] font-semibold tabular-nums"
                      style={{ color: isSnow ? '#475569' : 'rgba(255,255,255,0.72)' }}
                    >
                      🥇{kpis.gold_count} 🥈{kpis.silver_count} 🥉{kpis.bronze_count}
                    </div>
                  </div>
                </div>

                {/* 5 Form Orbs + Momentum */}
                <div className="flex flex-col items-center gap-2">
                  <div
                    className="text-[8px] font-extrabold tracking-widest uppercase"
                    style={{ color: isSnow ? '#475569' : 'rgba(255,255,255,0.7)' }}
                  >
                    PHONG ĐỘ 5 TRẬN GẦN NHẤT
                  </div>
                  <div className="flex items-center gap-2">
                    {data.status_card.form_last_5.map((d, idx) => {
                      const isWin = d.result === 'W';
                      const isLatest = idx === data.status_card!.form_last_5.length - 1;
                      return (
                        <span
                          key={d.match_id}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-extrabold text-white"
                          style={{
                            background: isWin
                              ? 'radial-gradient(circle at 30% 30%, #34D399, #15803D)'
                              : 'radial-gradient(circle at 30% 30%, #94A3B8, #334155)',
                            boxShadow: isLatest
                              ? `0 0 0 2px ${theme.latestHalo}, 0 0 10px ${theme.latestGlow}`
                              : undefined,
                          }}
                        >
                          {isWin ? 'T' : 'B'}
                        </span>
                      );
                    })}
                  </div>
                  <span
                    className="rounded-full border px-3 py-0.5 text-[10px] font-bold"
                    style={{
                      backgroundColor: isSnow ? 'rgba(15,61,46,0.08)' : theme.pillBg,
                      borderColor: isSnow ? 'rgba(15,61,46,0.2)' : theme.pillBorder,
                      color: isSnow ? '#0F3D2E' : '#FFFFFF',
                    }}
                  >
                    {data.status_card.form_mood_label}
                  </span>
                </div>

                {/* Footer */}
                <div
                  className="w-full border-t pt-2 text-[8px] font-medium"
                  style={{
                    borderColor: isSnow ? 'rgba(15,61,46,0.16)' : theme.divider,
                    color: isSnow ? '#64748B' : 'rgba(255,255,255,0.62)',
                  }}
                >
                  Xác thực từ kết quả thi đấu chính thức trên PickGo
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons (>= 48px height) */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={exporting}
            onClick={handleDownload}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15 disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Đang xuất...' : 'Tải ảnh PNG'}
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleShare}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white ring-1 ring-[#C9A227]/60 hover:bg-[#165B43] disabled:opacity-60"
          >
            <Share2 className="h-4 w-4 text-[#C9A227]" />
            Chia sẻ Zalo
          </button>
        </div>
      </div>
    </div>
  );
}
