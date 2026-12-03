import type { PublicSkillTierCode } from '@/components/skill/skill-badges';
import type { PersonalFormStatsPayload } from './types';

export type CardSurfaceMode = 'tier_auto' | 'snow_minimal';

export interface FifaCardThemeConfig {
  code: PublicSkillTierCode;
  name: string;
  shortLabel: string;
  badgeDot: string;
  ambient: string;
  bgGradient: string;
  canvasStops: string[];
  frameOuter: string[];
  frameInner: string[];
  ringStops: string[];
  spotlight: string;
  sunburstColor: string;
  sparkColor: string;
  courtColor: string;
  textPrimary: string;
  accentText: string;
  pillBg: string;
  pillBorder: string;
  statBg: string;
  statBorder: string;
  divider: string;
  holoOpacity: number;
  latestHalo: string;
  latestGlow: string;
  avatarBg: string;
}

export const TIER_CARD_THEMES: Record<PublicSkillTierCode, FifaCardThemeConfig> = {
  tier_1: {
    code: 'tier_1',
    name: 'Vợt Đồng',
    shortLabel: 'Đồng',
    badgeDot: '#F59E0B',
    ambient: 'rgba(217, 119, 6, 0.22)',
    bgGradient: 'linear-gradient(155deg, #2C170B 0%, #542B14 45%, #231209 100%)',
    canvasStops: ['#2C170B', '#542B14', '#231209'],
    frameOuter: ['#92400E', '#F59E0B', '#FDE68A', '#D97706', '#78350F'],
    frameInner: ['#FDE68A', '#D97706', '#92400E'],
    ringStops: ['#FDE68A', '#D97706', '#78350F'],
    spotlight: 'radial-gradient(circle, rgba(245, 158, 11, 0.42) 0%, transparent 70%)',
    sunburstColor: '#F59E0B',
    sparkColor: '#FCD34D',
    courtColor: '#F59E0B',
    textPrimary: '#FFFBEB',
    accentText: '#FCD34D',
    pillBg: 'rgba(217, 119, 6, 0.25)',
    pillBorder: 'rgba(251, 191, 36, 0.55)',
    statBg: 'rgba(28, 14, 7, 0.55)',
    statBorder: 'rgba(245, 158, 11, 0.38)',
    divider: 'rgba(251, 191, 36, 0.35)',
    holoOpacity: 0.08,
    latestHalo: '#F59E0B',
    latestGlow: 'rgba(245, 158, 11, 0.65)',
    avatarBg: 'linear-gradient(135deg, #78350F, #451A03)',
  },
  tier_2: {
    code: 'tier_2',
    name: 'Vợt Bạc',
    shortLabel: 'Bạc',
    badgeDot: '#CBD5E1',
    ambient: 'rgba(148, 163, 184, 0.22)',
    bgGradient: 'linear-gradient(155deg, #0F172A 0%, #334155 48%, #1E293B 100%)',
    canvasStops: ['#0F172A', '#334155', '#1E293B'],
    frameOuter: ['#64748B', '#E2E8F0', '#FFFFFF', '#94A3B8', '#475569'],
    frameInner: ['#FFFFFF', '#94A3B8', '#CBD5E1'],
    ringStops: ['#FFFFFF', '#CBD5E1', '#64748B'],
    spotlight: 'radial-gradient(circle, rgba(226, 232, 240, 0.34) 0%, transparent 70%)',
    sunburstColor: '#E2E8F0',
    sparkColor: '#F8FAFC',
    courtColor: '#CBD5E1',
    textPrimary: '#F8FAFC',
    accentText: '#E2E8F0',
    pillBg: 'rgba(148, 163, 184, 0.22)',
    pillBorder: 'rgba(226, 232, 240, 0.55)',
    statBg: 'rgba(15, 23, 42, 0.52)',
    statBorder: 'rgba(203, 213, 225, 0.38)',
    divider: 'rgba(226, 232, 240, 0.35)',
    holoOpacity: 0.14,
    latestHalo: '#E2E8F0',
    latestGlow: 'rgba(226, 232, 240, 0.65)',
    avatarBg: 'linear-gradient(135deg, #475569, #1E293B)',
  },
  tier_3: {
    code: 'tier_3',
    name: 'Vợt Vàng',
    shortLabel: 'Vàng',
    badgeDot: '#FDE047',
    ambient: 'rgba(201, 162, 39, 0.25)',
    bgGradient:
      'linear-gradient(155deg, #071D15 0%, #0F3D2E 42%, #165B43 76%, #09241B 100%)',
    canvasStops: ['#071D15', '#0F3D2E', '#165B43', '#09241B'],
    frameOuter: ['#A16207', '#FDE047', '#FEF08A', '#C9A227', '#854D0E'],
    frameInner: ['#FEF08A', '#C9A227', '#FDE047'],
    ringStops: ['#FEF08A', '#FDE047', '#A16207'],
    spotlight: 'radial-gradient(circle, rgba(253, 224, 71, 0.42) 0%, transparent 70%)',
    sunburstColor: '#FDE047',
    sparkColor: '#FEF08A',
    courtColor: '#C9A227',
    textPrimary: '#FFFFFF',
    accentText: '#FDE047',
    pillBg: 'rgba(201, 162, 39, 0.22)',
    pillBorder: 'rgba(253, 224, 71, 0.62)',
    statBg: 'rgba(7, 29, 21, 0.58)',
    statBorder: 'rgba(253, 224, 71, 0.42)',
    divider: 'rgba(253, 224, 71, 0.38)',
    holoOpacity: 0.22,
    latestHalo: '#FDE047',
    latestGlow: 'rgba(253, 224, 71, 0.72)',
    avatarBg: 'linear-gradient(135deg, #165B43, #071D15)',
  },
  tier_4: {
    code: 'tier_4',
    name: 'Vợt Bạch Kim',
    shortLabel: 'Bạch Kim',
    badgeDot: '#67E8F9',
    ambient: 'rgba(103, 232, 249, 0.24)',
    bgGradient:
      'linear-gradient(155deg, #05161A 0%, #0C353D 38%, #132A4A 74%, #071318 100%)',
    canvasStops: ['#05161A', '#0C353D', '#132A4A', '#071318'],
    frameOuter: ['#E2E8F0', '#67E8F9', '#FFFFFF', '#C4B5FD', '#94A3B8'],
    frameInner: ['#FFFFFF', '#67E8F9', '#C4B5FD'],
    ringStops: ['#FFFFFF', '#67E8F9', '#C4B5FD'],
    spotlight:
      'radial-gradient(circle, rgba(103, 232, 249, 0.44) 0%, rgba(196, 181, 253, 0.2) 45%, transparent 72%)',
    sunburstColor: '#67E8F9',
    sparkColor: '#A5F3FC',
    courtColor: '#67E8F9',
    textPrimary: '#FFFFFF',
    accentText: '#67E8F9',
    pillBg: 'rgba(103, 232, 249, 0.16)',
    pillBorder: 'rgba(165, 243, 252, 0.65)',
    statBg: 'rgba(5, 22, 26, 0.56)',
    statBorder: 'rgba(165, 243, 252, 0.42)',
    divider: 'rgba(165, 243, 252, 0.4)',
    holoOpacity: 0.46,
    latestHalo: '#67E8F9',
    latestGlow: 'rgba(103, 232, 249, 0.78)',
    avatarBg: 'linear-gradient(135deg, #164E63, #0F172A)',
  },
};

export const TOP_RANK_META: Record<
  1 | 2 | 3,
  { label: string; bg: string; text: string }
> = {
  1: {
    label: 'Đỉnh Bảng CLB',
    bg: 'linear-gradient(90deg, #C9A227, #FDE047, #C9A227)',
    text: '#422006',
  },
  2: {
    label: 'Nhì Bảng CLB',
    bg: 'linear-gradient(90deg, #CBD5E1, #FFFFFF, #94A3B8)',
    text: '#0F172A',
  },
  3: {
    label: 'Top 3 Bảng CLB',
    bg: 'linear-gradient(90deg, #D97706, #FBBF24, #B45309)',
    text: '#451A03',
  },
};

async function loadCorsSafeImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    });
  } catch {
    return null;
  }
}

export async function generateFifaCardPngBlob(
  data: PersonalFormStatsPayload,
  surfaceMode: CardSurfaceMode,
): Promise<Blob | null> {
  if (typeof document === 'undefined' || !data.player_meta || !data.status_card || !data.kpis) {
    return null;
  }

  await document.fonts.ready;

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const tierCode = (data.status_card.tier_code in TIER_CARD_THEMES
    ? data.status_card.tier_code
    : 'tier_3') as PublicSkillTierCode;
  const theme = TIER_CARD_THEMES[tierCode];
  const isSnow = surfaceMode === 'snow_minimal';

  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx!.beginPath();
    ctx!.moveTo(x + r, y);
    ctx!.arcTo(x + w, y, x + w, y + h, r);
    ctx!.arcTo(x + w, y + h, x, y + h, r);
    ctx!.arcTo(x, y + h, x, y, r);
    ctx!.arcTo(x, y, x + w, y, r);
    ctx!.closePath();
  }

  // 1. Background Gradient
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.6, H);
  if (isSnow) {
    bgGrad.addColorStop(0, '#F8FAFC');
    bgGrad.addColorStop(0.5, '#FFFFFF');
    bgGrad.addColorStop(1, '#E2E8F0');
  } else {
    theme.canvasStops.forEach((col, i) =>
      bgGrad.addColorStop(i / (theme.canvasStops.length - 1), col),
    );
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Pickleball Court Geometry
  ctx.save();
  ctx.strokeStyle = isSnow ? 'rgba(15, 61, 46, 0.08)' : theme.courtColor;
  ctx.globalAlpha = isSnow ? 1 : 0.14;
  ctx.lineWidth = 3;
  ctx.strokeRect(86, 140, W - 172, H - 280);
  ctx.beginPath();
  ctx.moveTo(86, 690);
  ctx.lineTo(W - 86, 690);
  ctx.moveTo(86, 1230);
  ctx.lineTo(W - 86, 1230);
  ctx.moveTo(W / 2, 140);
  ctx.lineTo(W / 2, 690);
  ctx.moveTo(W / 2, 1230);
  ctx.lineTo(W / 2, H - 140);
  ctx.stroke();
  ctx.setLineDash([14, 14]);
  ctx.beginPath();
  ctx.moveTo(86, H / 2);
  ctx.lineTo(W - 86, H / 2);
  ctx.stroke();
  ctx.restore();

  // 3. Sunburst Rays & Radial Spotlight behind Portrait
  ctx.save();
  ctx.translate(W / 2, 540);
  ctx.fillStyle = isSnow ? '#C9A227' : theme.sunburstColor;
  ctx.globalAlpha = isSnow ? 0.06 : 0.12;
  for (let i = 0; i < 18; i++) {
    ctx.rotate((20 * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-32, -620);
    ctx.lineTo(32, -620);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const spotGrad = ctx.createRadialGradient(W / 2, 540, 20, W / 2, 540, 440);
  spotGrad.addColorStop(0, isSnow ? 'rgba(201,162,39,0.18)' : `${theme.badgeDot}66`);
  spotGrad.addColorStop(1, 'transparent');
  ctx.fillStyle = spotGrad;
  ctx.fillRect(0, 80, W, 920);

  // 4. Diagonal Foil Light Beam (Baked FIFA Card Lighting)
  ctx.save();
  ctx.globalCompositeOperation = isSnow ? 'source-over' : 'screen';
  const beam1 = ctx.createLinearGradient(0, 200, W, 900);
  beam1.addColorStop(0, 'transparent');
  beam1.addColorStop(
    0.45,
    isSnow ? 'rgba(201,162,39,0.06)' : 'rgba(255,255,255,0.12)',
  );
  beam1.addColorStop(
    0.55,
    isSnow
      ? 'rgba(255,255,255,0.15)'
      : tierCode === 'tier_4'
        ? 'rgba(103,232,249,0.22)'
        : 'rgba(253,224,71,0.14)',
  );
  beam1.addColorStop(1, 'transparent');
  ctx.fillStyle = beam1;
  ctx.beginPath();
  ctx.moveTo(0, 320);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, 240);
  ctx.lineTo(0, 620);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 5. Bokeh Sparkles
  const sparks: Array<[number, number, number]> = [
    [170, 310, 7],
    [890, 420, 9],
    [140, 660, 5],
    [920, 710, 8],
    [750, 320, 6],
    [230, 840, 6],
    [340, 220, 5],
    [840, 920, 5],
  ];
  sparks.forEach(([sx, sy, sr]) => {
    ctx.save();
    ctx.fillStyle = isSnow ? '#C9A227' : theme.sparkColor;
    ctx.shadowColor = isSnow ? '#C9A227' : theme.sparkColor;
    ctx.shadowBlur = 18;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // 6. Sculpted 2-Layer Metallic Shield Frame
  const frameGrad = ctx.createLinearGradient(0, 0, W, H);
  theme.frameOuter.forEach((c, i) =>
    frameGrad.addColorStop(i / (theme.frameOuter.length - 1), c),
  );

  ctx.save();
  ctx.strokeStyle = frameGrad;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(96, 30);
  ctx.lineTo(W - 96, 30);
  ctx.lineTo(W - 30, 96);
  ctx.lineTo(W - 30, H - 108);
  ctx.lineTo(W - 108, H - 30);
  ctx.lineTo(W / 2, H - 18);
  ctx.lineTo(108, H - 30);
  ctx.lineTo(30, H - 108);
  ctx.lineTo(30, 96);
  ctx.closePath();
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.moveTo(112, 54);
  ctx.lineTo(W - 112, 54);
  ctx.lineTo(W - 54, 112);
  ctx.lineTo(W - 54, H - 124);
  ctx.lineTo(W - 124, H - 54);
  ctx.lineTo(W / 2, H - 42);
  ctx.lineTo(124, H - 54);
  ctx.lineTo(54, H - 124);
  ctx.lineTo(54, 112);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // 7. Top Header Label + Top 1-2-3 CLB Badge
  ctx.textAlign = 'center';
  ctx.fillStyle = isSnow ? '#0F3D2E' : theme.accentText;
  ctx.font = '800 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('PICKGO • THẺ PHONG ĐỘ', W / 2, 146);

  const topRank = data.status_card.club_top_rank;
  if (topRank && TOP_RANK_META[topRank]) {
    const rm = TOP_RANK_META[topRank];
    const badgeText = (data.status_card.club_top_title || rm.label).toUpperCase();
    const bw = 380;
    const bh = 54;
    const bx = (W - bw) / 2;
    const by = 178;
    const rGrad = ctx.createLinearGradient(bx, by, bx + bw, by);
    if (topRank === 1) {
      rGrad.addColorStop(0, '#C9A227');
      rGrad.addColorStop(0.5, '#FDE047');
      rGrad.addColorStop(1, '#C9A227');
    } else if (topRank === 2) {
      rGrad.addColorStop(0, '#CBD5E1');
      rGrad.addColorStop(0.5, '#FFFFFF');
      rGrad.addColorStop(1, '#94A3B8');
    } else {
      rGrad.addColorStop(0, '#D97706');
      rGrad.addColorStop(0.5, '#FBBF24');
      rGrad.addColorStop(1, '#B45309');
    }
    roundRect(bx, by, bw, bh, 27);
    ctx.fillStyle = rGrad;
    ctx.fill();
    ctx.fillStyle = rm.text;
    ctx.font = '800 28px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(`★  ${badgeText}`, W / 2, by + 37);
  }

  // 8. Avatar + Prestige Ring
  const avX = W / 2;
  const avY = 500;
  const avR = 148;
  ctx.save();
  ctx.strokeStyle = frameGrad;
  ctx.lineWidth = 6;
  ctx.setLineDash([36, 16]);
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.arc(avX, avY, avR + 34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = frameGrad;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(avX, avY, avR + 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const avatarImg = data.player_meta.avatar_url
    ? await loadCorsSafeImage(data.player_meta.avatar_url)
    : null;

  ctx.save();
  ctx.beginPath();
  ctx.arc(avX, avY, avR, 0, Math.PI * 2);
  ctx.clip();
  if (avatarImg) {
    const ratio = Math.max((avR * 2) / avatarImg.width, (avR * 2) / avatarImg.height);
    const dw = avatarImg.width * ratio;
    const dh = avatarImg.height * ratio;
    ctx.drawImage(avatarImg, avX - dw / 2, avY - dh / 2, dw, dh);
  } else {
    const avGrad = ctx.createLinearGradient(avX - avR, avY - avR, avX + avR, avY + avR);
    avGrad.addColorStop(0, theme.canvasStops[1] || '#1E293B');
    avGrad.addColorStop(1, '#0F172A');
    ctx.fillStyle = avGrad;
    ctx.fillRect(avX - avR, avY - avR, avR * 2, avR * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 116px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const initial = (data.player_meta.display_name.trim()[0] || 'P').toUpperCase();
    ctx.fillText(initial, avX, avY + 6);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Bottom crest on ring
  ctx.save();
  ctx.fillStyle = '#0F172A';
  ctx.strokeStyle = frameGrad;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(avX, avY + avR + 14, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = frameGrad;
  ctx.beginPath();
  ctx.arc(avX, avY + avR + 14, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 9. Player Name, Tier Pill & Club
  ctx.fillStyle = isSnow ? '#0F172A' : '#FFFFFF';
  ctx.font = '900 74px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(data.player_meta.display_name || 'VĐV PickGo', W / 2, 770);

  const pillW = 340;
  const pillH = 58;
  const pillX = (W - pillW) / 2;
  const pillY = 804;
  roundRect(pillX, pillY, pillW, pillH, 29);
  ctx.fillStyle = isSnow ? 'rgba(15, 61, 46, 0.1)' : theme.pillBg;
  ctx.fill();
  ctx.strokeStyle = isSnow ? 'rgba(15, 61, 46, 0.35)' : theme.pillBorder;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = isSnow ? '#0F3D2E' : theme.accentText;
  ctx.font = '800 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(data.status_card.tier_name || theme.name, W / 2, pillY + 40);

  const clubName =
    data.status_card.club_top_club_name ||
    data.player_meta.available_clubs[0]?.name ||
    'CLB PickGo';
  ctx.fillStyle = isSnow ? '#475569' : 'rgba(255,255,255,0.78)';
  ctx.font = '600 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(clubName, W / 2, 916);

  // 10. 3-Column Glass Metallic Stat Strip
  const kpis = data.kpis;
  const sx = 76;
  const sy = 985;
  const sw = W - 152;
  const sh = 248;
  roundRect(sx, sy, sw, sh, 40);
  ctx.fillStyle = isSnow ? 'rgba(255, 255, 255, 0.88)' : theme.statBg;
  ctx.fill();
  ctx.strokeStyle = isSnow ? theme.frameOuter[1] : theme.statBorder;
  ctx.lineWidth = 3;
  ctx.stroke();

  const colW = sw / 3;
  ctx.strokeStyle = isSnow ? 'rgba(15,23,42,0.14)' : theme.divider;
  ctx.lineWidth = 2;
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(sx + colW * i, sy + 40);
    ctx.lineTo(sx + colW * i, sy + sh - 40);
    ctx.stroke();
  }

  const diffSign = kpis.point_diff > 0 ? '+' : '';
  const stats = [
    {
      label: 'TỶ LỆ THẮNG',
      val: `${kpis.win_rate_pct}%`,
      sub: `${kpis.matches_won}T – ${kpis.matches_lost}B`,
      color: isSnow ? '#0F3D2E' : theme.accentText,
    },
    {
      label: 'HIỆU SỐ ĐIỂM',
      val: `${diffSign}${kpis.point_diff}`,
      sub: `TB ${kpis.avg_points_for}–${kpis.avg_points_against}`,
      color: isSnow ? '#0F172A' : '#FFFFFF',
    },
    {
      label: 'BỤC VINH DANH',
      val: `${kpis.podium_seasons_count}/${kpis.total_seasons_count}`,
      sub: `V:${kpis.gold_count}  B:${kpis.silver_count}  Đ:${kpis.bronze_count}`,
      color: isSnow ? '#0F172A' : '#FFFFFF',
    },
  ];

  stats.forEach((st, idx) => {
    const cx = sx + colW * idx + colW / 2;
    ctx.fillStyle = isSnow ? '#64748B' : 'rgba(255,255,255,0.72)';
    ctx.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(st.label, cx, sy + 64);

    ctx.fillStyle = st.color;
    ctx.font = '900 62px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(st.val, cx, sy + 148);

    ctx.fillStyle = isSnow ? '#475569' : 'rgba(255,255,255,0.75)';
    ctx.font = '600 26px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(st.sub, cx, sy + 206);
  });

  // 11. 5 Matches Form Strip
  ctx.fillStyle = isSnow ? '#475569' : 'rgba(255,255,255,0.75)';
  ctx.font = '800 28px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('PHONG ĐỘ 5 TRẬN GẦN NHẤT', W / 2, 1368);

  const dots = data.status_card.form_last_5;
  const orbR = 46;
  const orbGap = 132;
  const totalDotsW = (dots.length - 1) * orbGap;
  const startX = W / 2 - totalDotsW / 2;
  const orbY = 1460;

  dots.forEach((d, idx) => {
    const ox = startX + idx * orbGap;
    const isWin = d.result === 'W';
    const isLatest = idx === dots.length - 1;

    if (isLatest) {
      ctx.save();
      ctx.strokeStyle = theme.latestHalo;
      ctx.shadowColor = theme.latestHalo;
      ctx.shadowBlur = 24;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(ox, orbY, orbR + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const oGrad = ctx.createRadialGradient(ox - 14, orbY - 14, 6, ox, orbY, orbR);
    if (isWin) {
      oGrad.addColorStop(0, '#34D399');
      oGrad.addColorStop(1, '#15803D');
    } else {
      oGrad.addColorStop(0, '#94A3B8');
      oGrad.addColorStop(1, '#334155');
    }

    ctx.fillStyle = oGrad;
    ctx.beginPath();
    ctx.arc(ox, orbY, orbR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 38px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(isWin ? 'T' : 'B', ox, orbY + 2);
    ctx.textBaseline = 'alphabetic';
  });

  // Momentum Pill
  const mpW = 420;
  const mpH = 64;
  const mpX = (W - mpW) / 2;
  const mpY = 1554;
  roundRect(mpX, mpY, mpW, mpH, 32);
  ctx.fillStyle = isSnow ? 'rgba(15, 61, 46, 0.08)' : theme.pillBg;
  ctx.fill();
  ctx.strokeStyle = isSnow ? 'rgba(15, 61, 46, 0.2)' : theme.pillBorder;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = isSnow ? '#0F3D2E' : '#FFFFFF';
  ctx.font = '700 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(data.status_card.form_mood_label || 'Phong độ ổn định', W / 2, mpY + 43);

  // 12. Footer
  ctx.strokeStyle = isSnow ? 'rgba(15,61,46,0.2)' : theme.divider;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(220, 1742);
  ctx.lineTo(W - 220, 1742);
  ctx.stroke();

  ctx.fillStyle = isSnow ? '#64748B' : 'rgba(255,255,255,0.68)';
  ctx.font = '500 28px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('Xác thực từ kết quả thi đấu chính thức trên PickGo', W / 2, 1800);

  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
