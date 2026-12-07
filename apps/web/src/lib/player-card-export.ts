import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { getPublicAppUrl } from '@/lib/app-url';
import type { AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import {
  computeClubNameFontSize,
  computeNextMilestoneProgress,
  formatDominantHandVi,
  formatPlayerSerial,
  resolveFormMomentumLabel,
  resolveSkillTierDisplay,
  type PlayerCardPodiumCounts,
  type PlayerCardRecentResult,
  type PlayerCardTierCode,
  type PlayerCardTrophyBadge,
} from '@/lib/player-card-collectible';
import {
  formatClubRarityLabel,
  normalizeCardCollectionKey,
  resolveCardVisualSpec,
  type PlayerCardCollectionKey,
  type RareCardFxKind,
} from '@/lib/player-card/rare-card-themes';

export type PlayerCardTheme = PlayerCardCollectionKey | 'classic' | 'minimal' | 'gold';

export interface PlayerCardBadgeItem {
  id: string;
  name: string;
  icon: string;
  rarity?: string;
}

export interface PlayerCardExportData {
  profileId?: string;
  variant: PlayerCardTheme;
  displayName: string;
  avatarUrl: string | null;
  clubName: string;
  clubSlug?: string | null;
  seasonLabel?: string;
  rankLabel?: string;
  rankLevel?: number;
  skillTierCode?: PlayerCardTierCode | string | null;
  skillTierLabel?: string | null;
  topHonor?: {
    top_rank: 1 | 2 | 3;
    title_label: string;
  } | null;
  featuredTitle?: string | null;
  equippedFrame?: AvatarFrameInfo | null;
  dominantHand?: string | null;
  playStyle?: string | null;
  isVerified: boolean;
  tournamentsPlayed: number;
  matchesPlayed: number;
  matchesWon: number;
  matchesLost?: number;
  winRate: number;
  pointDiff?: number | null;
  avgPointsFor?: number | null;
  avgPointsAgainst?: number | null;
  podiumSeasonsCount?: number;
  totalSeasonsCount?: number;
  topBadges: PlayerCardBadgeItem[];
  trophies?: PlayerCardTrophyBadge[];
  podiumCounts?: PlayerCardPodiumCounts;
  recentResults?: PlayerCardRecentResult[];
  formMoodLabel?: string | null;
  sponsorName?: string | null;
  rareCardRarityPct?: number | null;
}

async function loadCorsSafeImage(rawUrl: string): Promise<HTMLImageElement | null> {
  const url = resolveMediaUrl(rawUrl) ?? rawUrl;
  if (!url) return null;

  // Attempt 1: Fetch as Blob (cleanest cross-origin path for iOS Safari Canvas)
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (res.ok) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => {
          URL.revokeObjectURL(objUrl);
          resolve(el);
        };
        el.onerror = () => {
          URL.revokeObjectURL(objUrl);
          resolve(null);
        };
        el.src = objUrl;
      });
      if (img) return img;
    }
  } catch {
    // Fallback to Image element with crossOrigin="anonymous"
  }

  return await new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function buildShieldPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  topChamfer: number,
  bottomChamfer: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + topChamfer, y);
  ctx.lineTo(x + w - topChamfer, y);
  ctx.lineTo(x + w, y + topChamfer);
  ctx.lineTo(x + w, y + h - bottomChamfer);
  ctx.lineTo(x + w / 2, y + h);
  ctx.lineTo(x, y + h - bottomChamfer);
  ctx.lineTo(x, y + topChamfer);
  ctx.closePath();
}

function drawMetallicTrophyGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cup bowl
  ctx.beginPath();
  ctx.moveTo(7, 4);
  ctx.lineTo(17, 4);
  ctx.lineTo(16, 11);
  ctx.quadraticCurveTo(15.5, 15, 12, 15);
  ctx.quadraticCurveTo(8.5, 15, 8, 11);
  ctx.closePath();
  ctx.globalAlpha = 0.25;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
  // Handles + stem + base
  ctx.beginPath();
  ctx.moveTo(7, 6);
  ctx.lineTo(4.5, 6);
  ctx.quadraticCurveTo(4, 10, 7.5, 11);
  ctx.moveTo(17, 6);
  ctx.lineTo(19.5, 6);
  ctx.quadraticCurveTo(20, 10, 16.5, 11);
  ctx.moveTo(12, 15);
  ctx.lineTo(12, 19);
  ctx.moveTo(8, 20);
  ctx.lineTo(16, 20);
  ctx.stroke();
  ctx.restore();
}

function drawPickleballPaddleGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 6);
  ctx.translate(-size / 2, -size / 2);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(6, 3, 12, 14, 5);
  ctx.globalAlpha = 0.22;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(12, 17);
  ctx.lineTo(12, 22);
  ctx.stroke();
  ctx.restore();
}

function drawQrMatrix(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  seedText: string,
  fg: string,
) {
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 16);
  ctx.fill();

  const pad = 12;
  const inner = size - pad * 2;
  const cells = 15;
  const cell = inner / cells;

  const drawFinder = (cx: number, cy: number) => {
    ctx.fillStyle = fg;
    ctx.fillRect(x + pad + cx * cell, y + pad + cy * cell, cell * 4, cell * 4);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x + pad + (cx + 0.8) * cell, y + pad + (cy + 0.8) * cell, cell * 2.4, cell * 2.4);
    ctx.fillStyle = fg;
    ctx.fillRect(x + pad + (cx + 1.4) * cell, y + pad + (cy + 1.4) * cell, cell * 1.2, cell * 1.2);
  };

  drawFinder(0, 0);
  drawFinder(cells - 4, 0);
  drawFinder(0, cells - 4);

  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  ctx.fillStyle = fg;
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const inFinder =
        (r < 5 && c < 5) || (r < 5 && c >= cells - 5) || (r >= cells - 5 && c < 5);
      if (inFinder) continue;
      hash = Math.imul(hash ^ (r * 31 + c), 16777619);
      if ((hash >>> 0) % 3 === 0) {
        ctx.fillRect(x + pad + c * cell, y + pad + r * cell, cell * 0.9, cell * 0.9);
      }
    }
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['PICKGO'];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  // Handle remaining words on final line gracefully by shrinking caller or appending
  return lines;
}

function drawRareCanvasFx(
  ctx: CanvasRenderingContext2D,
  fxKind: RareCardFxKind,
  W: number,
  H: number,
  accentHex: string,
) {
  if (fxKind === 'none') return;

  if (fxKind === 'embers') {
    ctx.save();
    const glow = ctx.createRadialGradient(540, H - 180, 40, 540, H - 180, 720);
    glow.addColorStop(0, 'rgba(200, 30, 58, 0.42)');
    glow.addColorStop(0.55, 'rgba(249, 115, 22, 0.18)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, H - 940, W, 940);
    const embers = [
      [140, 1520, 7, 0.78], [240, 1280, 5, 0.65], [890, 1410, 6, 0.7],
      [790, 1620, 8, 0.8], [160, 680, 4, 0.55], [930, 540, 5, 0.6],
      [330, 320, 4, 0.5], [760, 290, 5, 0.55], [520, 1740, 6, 0.65],
    ];
    for (const [ex, ey, er, ea] of embers) {
      ctx.fillStyle = er >= 7 ? '#FB7185' : '#FB923C';
      ctx.globalAlpha = ea;
      ctx.beginPath();
      ctx.arc(ex, ey, er, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (fxKind === 'lightning') {
    ctx.save();
    const bolts = [
      [[120, 260], [185, 390], [140, 420], [215, 580]],
      [[960, 290], [890, 430], [935, 460], [855, 620]],
      [[150, 1150], [210, 1260], [175, 1290], [240, 1410]],
      [[920, 1180], [860, 1300], [900, 1330], [840, 1460]],
    ];
    ctx.strokeStyle = '#A78BFA';
    ctx.shadowColor = '#38BDF8';
    ctx.shadowBlur = 22;
    ctx.lineWidth = 4.5;
    ctx.globalAlpha = 0.68;
    for (const pts of bolts) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (fxKind === 'carbon_100') {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 6;
    for (let x = -H; x < W + H; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + H, H);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(201, 162, 39, 0.13)';
    ctx.font = '900 320px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('100', W / 2, 740);
    ctx.restore();
    return;
  }

  if (fxKind === 'golden_laurel') {
    ctx.save();
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 3.5;
    ctx.globalAlpha = 0.34;
    for (const side of [-1, 1]) {
      for (let step = 0; step < 6; step++) {
        const y = 320 + step * 44;
        const x = 540 + side * (198 + Math.sin(step * 0.45) * 32);
        ctx.beginPath();
        ctx.ellipse(x, y, 26, 11, side * -0.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (fxKind === 'frost') {
    ctx.save();
    const flakes = [
      [155, 310, 22], [925, 330, 24], [175, 860, 18],
      [905, 890, 20], [165, 1460, 18], [915, 1480, 20],
    ];
    ctx.strokeStyle = '#BAE6FD';
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.56;
    for (const [fx, fy, fr] of flakes) {
      for (let a = 0; a < 3; a++) {
        const rad = (a * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(fx - Math.cos(rad) * fr, fy - Math.sin(rad) * fr);
        ctx.lineTo(fx + Math.cos(rad) * fr, fy + Math.sin(rad) * fr);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (fxKind === 'sunrise') {
    ctx.save();
    const horizon = ctx.createRadialGradient(540, 1280, 30, 540, 1280, 760);
    horizon.addColorStop(0, 'rgba(245, 158, 11, 0.38)');
    horizon.addColorStop(0.5, 'rgba(253, 230, 138, 0.16)');
    horizon.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = horizon;
    ctx.fillRect(0, 300, W, 1400);
    ctx.restore();
    return;
  }

  if (fxKind === 'mythic_holo') {
    ctx.save();
    const shards = [
      [120, 240, 260, 180],
      [780, 260, 960, 420],
      [110, 1120, 290, 1320],
      [790, 1180, 960, 1420],
    ];
    for (const [x1, y1, x2, y2] of shards) {
      const prism = ctx.createLinearGradient(x1, y1, x2, y2);
      prism.addColorStop(0, 'rgba(244, 184, 168, 0.28)');
      prism.addColorStop(0.5, 'rgba(200, 30, 58, 0.24)');
      prism.addColorStop(1, 'rgba(250, 204, 21, 0.2)');
      ctx.fillStyle = prism;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y1 + 40);
      ctx.lineTo(x2 - 30, y2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = accentHex;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(72, 98, W - 144, H - 196);
    ctx.restore();
  }
}

export async function renderPlayerCard9x16Blob(
  data: PlayerCardExportData,
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  await document.fonts.ready;

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const { tierCode, tierLabel } = resolveSkillTierDisplay(
    data.skillTierCode,
    data.skillTierLabel,
  );
  const collectionKey = normalizeCardCollectionKey(data.variant);
  const theme = resolveCardVisualSpec(collectionKey, tierCode);
  const fontFamily = '"Be Vietnam Pro", "Inter", system-ui, sans-serif';

  // 1. Multi-stop Metallic Background Gradient
  const grad = ctx.createLinearGradient(0, 0, W * 0.35, H);
  grad.addColorStop(0, theme.bgStops[0]);
  grad.addColorStop(0.5, theme.bgStops[1]);
  grad.addColorStop(1, theme.bgStops[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 2. Hero Portrait Spotlight
  const spotlight = ctx.createRadialGradient(540, 440, 30, 540, 440, 560);
  spotlight.addColorStop(0, theme.spotlightColor);
  spotlight.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.globalAlpha = theme.spotlightOpacity;
  ctx.fillStyle = spotlight;
  ctx.fillRect(0, 0, W, 1100);
  ctx.restore();

  // 3. Sunburst Rays (Tier 3 / Tier 4 / Champion Gold)
  if (theme.hasSunburst) {
    ctx.save();
    ctx.translate(540, 445);
    const rayCount = 18;
    for (let i = 0; i < rayCount; i++) {
      ctx.rotate((Math.PI * 2) / rayCount);
      ctx.fillStyle = theme.accentHex;
      ctx.globalAlpha = i % 2 === 0 ? 0.14 : 0.04;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-44, -760);
      ctx.lineTo(44, -760);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 4. Holographic 7-Color Foil Sweep (Vợt Bạch Kim tier_4)
  if (theme.hasHolographic) {
    ctx.save();
    const holo = ctx.createLinearGradient(0, 120, W, H - 120);
    holo.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
    holo.addColorStop(0.25, 'rgba(167, 139, 250, 0.14)');
    holo.addColorStop(0.5, 'rgba(244, 114, 182, 0.12)');
    holo.addColorStop(0.75, 'rgba(250, 204, 21, 0.12)');
    holo.addColorStop(1, 'rgba(52, 211, 153, 0.16)');
    ctx.fillStyle = holo;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 5. Diagonal Metallic Foil Sheen
  if (theme.hasDiagonalSheen) {
    ctx.save();
    const sheen = ctx.createLinearGradient(80, 140, 960, 1480);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.09)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 6. Metallic Dust Particles (Tier 3 / Tier 4 / Champion Gold)
  if (theme.hasGoldDust) {
    ctx.save();
    const seedPoints = [
      [140, 290, 4], [910, 320, 5], [210, 520, 3], [860, 590, 4],
      [180, 810, 3], [920, 850, 4], [280, 240, 2.5], [780, 260, 3.5],
      [165, 1180, 3], [915, 1210, 3.5], [240, 1490, 2.5], [840, 1520, 3],
    ];
    for (const [px, py, pr] of seedPoints) {
      ctx.fillStyle = theme.accentHex;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 6b. Brushed Metal Texture (Vợt Đồng tier_1) & Rare Collectible FX Overlay
  if (theme.id === 'tier_1') {
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.045)';
    ctx.lineWidth = 2;
    for (let y = 80; y < H - 80; y += 14) {
      ctx.beginPath();
      ctx.moveTo(60, y);
      ctx.lineTo(W - 60, y + 6);
      ctx.stroke();
    }
    ctx.restore();
  }
  drawRareCanvasFx(ctx, theme.meta.fxKind, W, H, theme.accentHex);

  // 7. Pickleball Court Watermark (8% opacity)
  ctx.save();
  ctx.strokeStyle = theme.isLight ? 'rgba(15, 61, 46, 0.08)' : 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 3;
  ctx.strokeRect(130, 360, 820, 560);
  ctx.beginPath();
  ctx.moveTo(130, 640);
  ctx.lineTo(950, 640);
  ctx.moveTo(395, 360);
  ctx.lineTo(395, 920);
  ctx.moveTo(685, 360);
  ctx.lineTo(685, 920);
  ctx.stroke();
  ctx.restore();

  // 8. Sculpted 2-Layer Chamfered Metallic Shield Frame
  const shieldX = 48;
  const shieldY = 74;
  const shieldW = W - 96;
  const shieldH = H - 152;
  ctx.save();
  buildShieldPath(ctx, shieldX, shieldY, shieldW, shieldH, 38, 44);
  const rimGrad = ctx.createLinearGradient(shieldX, shieldY, shieldX + shieldW, shieldY + shieldH);
  rimGrad.addColorStop(0, theme.outerBorder);
  rimGrad.addColorStop(0.5, theme.innerBorder);
  rimGrad.addColorStop(1, theme.outerBorder);
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 6;
  ctx.stroke();

  buildShieldPath(ctx, shieldX + 14, shieldY + 14, shieldW - 28, shieldH - 28, 30, 36);
  ctx.strokeStyle = theme.innerBorder;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Top Specular Glint
  ctx.save();
  const specGrad = ctx.createLinearGradient(220, shieldY, W - 220, shieldY);
  specGrad.addColorStop(0, 'rgba(255,255,255,0)');
  specGrad.addColorStop(0.5, theme.specularTop);
  specGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = specGrad;
  ctx.fillRect(220, shieldY - 2, W - 440, 5);
  ctx.restore();

  if (theme.isChampionGold) {
    ctx.fillStyle = '#C81E3A';
    ctx.fillRect(360, shieldY + 2, 360, 10);
  }

  // 9. Top Club Top-1/2/3 Crown Crest
  if (data.topHonor) {
    const rankColor =
      data.topHonor.top_rank === 1
        ? '#FACC15'
        : data.topHonor.top_rank === 2
          ? '#E2E8F0'
          : '#F59E0B';
    ctx.save();
    ctx.fillStyle = '#0F172A';
    ctx.strokeStyle = rankColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(380, 44, 320, 56, 28);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = rankColor;
    ctx.font = `800 24px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(`★ ${data.topHonor.title_label.toUpperCase()}`, 540, 81);
    ctx.restore();
  }

  // 10. Header: Auto-scaled Full Club Name (left) + Unique Serial Badge (right)
  const serialText = formatPlayerSerial(data.profileId || data.displayName);
  const serialW = 248;
  const clubMaxW = W - 180 - serialW - 24;
  const clubFontSize = computeClubNameFontSize(data.clubName, 'canvas');
  ctx.fillStyle = theme.textPrimary;
  ctx.font = `800 ${clubFontSize}px ${fontFamily}`;
  ctx.textAlign = 'left';
  const clubLines = wrapTextLines(ctx, data.clubName.toUpperCase(), clubMaxW, 2);
  const clubStartY = clubLines.length === 1 ? 172 : 156;
  clubLines.forEach((line, idx) => {
    ctx.fillText(line, 92, clubStartY + idx * (clubFontSize + 8));
  });

  // Serial pill
  ctx.fillStyle = theme.pillBg;
  ctx.strokeStyle = theme.pillBorder;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(W - 92 - serialW, 134, serialW, 52, 26);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = theme.pillText;
  ctx.font = `700 22px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(serialText, W - 92 - serialW / 2, 168);

  // Header divider hairline
  ctx.strokeStyle = theme.innerBorder;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(92, 218);
  ctx.lineTo(W - 92, 218);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // 11. Hero Portrait & Prestige Frame (center 540, 445)
  const avatarCx = 540;
  const avatarCy = 445;
  const avatarR = 148;

  const avatarImg = data.avatarUrl ? await loadCorsSafeImage(data.avatarUrl) : null;
  const frameImgUrl =
    data.equippedFrame?.asset_url && /\.(png|webp)(\?.*)?$/i.test(data.equippedFrame.asset_url)
      ? data.equippedFrame.asset_url
      : null;
  const frameImg = frameImgUrl ? await loadCorsSafeImage(frameImgUrl) : null;

  // Outer metallic ring glow
  ctx.save();
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR + 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = theme.innerBorder;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR + 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  if (avatarImg) {
    const coverScale = Math.max(
      (avatarR * 2) / avatarImg.width,
      (avatarR * 2) / avatarImg.height,
    );
    const drawW = avatarImg.width * coverScale;
    const drawH = avatarImg.height * coverScale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatarImg, avatarCx - drawW / 2, avatarCy - drawH / 2, drawW, drawH);
    ctx.restore();
  } else {
    ctx.fillStyle = theme.isLight ? '#ECFDF5' : '#165B43';
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.isLight ? '#0F3D2E' : '#FFFFFF';
    ctx.font = `900 112px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(data.displayName.charAt(0).toUpperCase(), avatarCx, avatarCy + 38);
  }

  if (frameImg) {
    const frameSize = avatarR * 2.48;
    ctx.drawImage(
      frameImg,
      avatarCx - frameSize / 2,
      avatarCy - frameSize / 2,
      frameSize,
      frameSize,
    );
  }

  if (data.isVerified) {
    ctx.fillStyle = '#16A34A';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(416, 580, 248, 44, 22);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 20px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText('✓ CLB XÁC THỰC', 540, 609);
  }

  // 12. Display Name + Featured Title Ribbon + Metallic Paddle Tier Pill + Top CLB / Hand
  const nameFont = data.displayName.trim().length > 18 ? 54 : 62;
  ctx.fillStyle = theme.textPrimary;
  ctx.font = `900 ${nameFont}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(data.displayName.trim().slice(0, 26), 540, 704);

  let nextIdentityY = 740;
  if (data.featuredTitle) {
    ctx.save();
    ctx.fillStyle = theme.isLight ? '#FEF3C7' : 'rgba(201, 162, 39, 0.2)';
    ctx.strokeStyle = theme.accentHex;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(220, nextIdentityY, 640, 48, 24);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.isLight ? '#92400E' : '#FDE68A';
    ctx.font = `800 24px ${fontFamily}`;
    ctx.fillText(`★ ${data.featuredTitle}`, 540, nextIdentityY + 33);
    ctx.restore();
    nextIdentityY += 64;
  } else {
    nextIdentityY += 14;
  }

  // Metallic Paddle Tier Pill (or Rare Card Achievement Pill)
  const handVi = formatDominantHandVi(data.dominantHand);
  const pillText = theme.meta.isRare
    ? `${theme.meta.badgeEmoji} ${theme.meta.title} • ${tierLabel}`
    : data.topHonor
      ? `${tierLabel} • ${data.topHonor.title_label}`
      : tierLabel;
  ctx.font = `800 28px ${fontFamily}`;
  const measuredPill = Math.min(780, Math.max(360, ctx.measureText(pillText).width + 130));
  const pillX = 540 - measuredPill / 2;
  ctx.fillStyle = theme.pillBg;
  ctx.strokeStyle = theme.pillBorder;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(pillX, nextIdentityY, measuredPill, 60, 30);
  ctx.fill();
  ctx.stroke();

  drawPickleballPaddleGlyph(ctx, pillX + 46, nextIdentityY + 30, 30, theme.accentHex);
  ctx.fillStyle = theme.pillText;
  ctx.textAlign = 'center';
  ctx.fillText(pillText, 540 + 14, nextIdentityY + 40);

  const frameLabelVi = data.equippedFrame?.name
    ? /^khung\s/i.test(data.equippedFrame.name.trim())
      ? data.equippedFrame.name.trim()
      : `Khung ${data.equippedFrame.name.trim()}`
    : null;
  const subParts = [handVi, frameLabelVi].filter(Boolean);
  if (subParts.length > 0) {
    ctx.fillStyle = theme.textSecondary;
    ctx.font = `600 24px ${fontFamily}`;
    ctx.fillText(subParts.join(' • '), 540, nextIdentityY + 98);
  }

  // 13. Glass Metallic 3-Stat Strip
  const statsY = 955;
  ctx.save();
  ctx.fillStyle = theme.statBg;
  ctx.strokeStyle = theme.statBorder;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(88, statsY, W - 176, 200, 30);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const lostCount = data.matchesLost ?? Math.max(0, data.matchesPlayed - data.matchesWon);
  const podiumSeasons = data.podiumSeasonsCount ?? 0;
  const totalSeasons = data.totalSeasonsCount ?? data.tournamentsPlayed;
  const gCount = data.podiumCounts?.gold ?? 0;
  const sCount = data.podiumCounts?.silver ?? 0;
  const bCount = data.podiumCounts?.bronze ?? 0;
  const pointDiffVal = typeof data.pointDiff === 'number' ? data.pointDiff : null;

  const statCols = [
    {
      label: 'TỶ LỆ THẮNG',
      value: data.matchesPlayed === 0 ? 'Tân binh CLB' : `${data.winRate}%`,
      sub: `${data.matchesWon}T – ${lostCount}B`,
    },
    {
      label: 'HIỆU SỐ',
      value:
        pointDiffVal !== null
          ? pointDiffVal > 0
            ? `+${pointDiffVal}`
            : `${pointDiffVal}`
          : `${data.matchesPlayed} trận`,
      sub:
        typeof data.avgPointsFor === 'number' && typeof data.avgPointsAgainst === 'number'
          ? `TB ${data.avgPointsFor}–${data.avgPointsAgainst}`
          : `${data.matchesPlayed} trận giải`,
    },
    {
      label: 'VINH DANH',
      value: totalSeasons > 0 ? `${podiumSeasons}/${totalSeasons}` : `${data.topBadges.length}`,
      sub: `V:${gCount} B:${sCount} Đ:${bCount}`,
    },
  ];
  statCols.forEach((col, idx) => {
    const colW = (W - 176) / 3;
    const cx = 88 + colW * (idx + 0.5);
    if (idx > 0) {
      ctx.strokeStyle = theme.statBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(88 + colW * idx, statsY + 30);
      ctx.lineTo(88 + colW * idx, statsY + 170);
      ctx.stroke();
    }
    ctx.fillStyle = theme.textSecondary;
    ctx.font = `700 18px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(col.label, cx, statsY + 46);

    ctx.fillStyle = theme.statValueColor;
    ctx.font = `900 ${col.value.length > 7 ? 32 : 50}px ${fontFamily}`;
    ctx.fillText(col.value, cx, statsY + 114);

    ctx.fillStyle = theme.textSecondary;
    ctx.font = `600 20px ${fontFamily}`;
    ctx.fillText(col.sub, cx, statsY + 162);
  });

  // 14. Chiến Tích & Phong Độ (y = 1190..1585)
  const trophies =
    data.trophies && data.trophies.length > 0
      ? data.trophies.slice(0, 3)
      : data.topBadges.slice(0, 3).map((b) => ({
          id: b.id,
          name: b.name,
          rarity: b.rarity,
          kind: 'badge' as const,
        }));

  ctx.fillStyle = theme.textSecondary;
  ctx.font = `800 21px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    trophies.length > 0 ? 'KỆ VINH DANH & CHIẾN TÍCH' : 'MỤC TIÊU CỘT MỐC TIẾP THEO',
    540,
    1215,
  );

  if (trophies.length > 0) {
    trophies.forEach((t, idx) => {
      const cardY = 1238 + idx * 62;
      ctx.fillStyle = theme.statBg;
      ctx.strokeStyle = theme.statBorder;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(108, cardY, W - 216, 52, 26);
      ctx.fill();
      ctx.stroke();

      drawMetallicTrophyGlyph(ctx, 150, cardY + 26, 28, theme.accentHex);
      ctx.fillStyle = theme.textPrimary;
      ctx.font = `700 24px ${fontFamily}`;
      ctx.textAlign = 'left';
      ctx.fillText(t.name.slice(0, 38), 182, cardY + 35);
    });
  } else {
    const milestone = computeNextMilestoneProgress(
      data.matchesPlayed,
      data.tournamentsPlayed,
    );
    ctx.fillStyle = theme.statBg;
    ctx.strokeStyle = theme.statBorder;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(108, 1244, W - 216, 118, 26);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.textPrimary;
    ctx.font = `800 25px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(milestone.label, 540, 1292);

    // Progress bar track
    const barX = 160;
    const barY = 1318;
    const barW = W - 320;
    ctx.fillStyle = theme.isLight ? '#E2E8F0' : 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 20, 10);
    ctx.fill();

    ctx.fillStyle = theme.accentHex;
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(24, (barW * milestone.progressPct) / 100), 20, 10);
    ctx.fill();
  }

  // Dải 5 Trận Gần Nhất (y = 1465..1580)
  const recent = (data.recentResults ?? []).slice(-5);
  const momentumLabel = resolveFormMomentumLabel(recent, data.formMoodLabel);
  ctx.fillStyle = theme.textSecondary;
  ctx.font = `700 20px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText('PHONG ĐỘ 5 TRẬN GẦN NHẤT', 540, 1466);

  const gemSpacing = 74;
  const gemStartX = 540 - (4 * gemSpacing) / 2;
  for (let i = 0; i < 5; i++) {
    const gx = gemStartX + i * gemSpacing;
    const gy = 1512;
    const res = recent[i];
    ctx.save();
    ctx.beginPath();
    ctx.arc(gx, gy, 24, 0, Math.PI * 2);
    if (res === 'W') {
      ctx.fillStyle = '#16A34A';
      ctx.strokeStyle = '#86EFAC';
    } else if (res === 'L') {
      ctx.fillStyle = '#C81E3A';
      ctx.strokeStyle = '#FCA5A5';
    } else {
      ctx.fillStyle = theme.isLight ? '#E2E8F0' : 'rgba(255,255,255,0.12)';
      ctx.strokeStyle = theme.statBorder;
    }
    ctx.lineWidth = 2.5;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = res ? '#FFFFFF' : theme.textSecondary;
    ctx.font = `800 21px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(res === 'W' ? 'T' : res === 'L' ? 'B' : '–', gx, gy + 8);
    ctx.restore();
  }

  ctx.fillStyle = theme.pillText;
  ctx.font = `700 23px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(momentumLabel, 540, 1574);

  // 15. Footer Signature & QR (Story Safe Zone)
  const footerY = H - 118 - 148;
  ctx.strokeStyle = theme.innerBorder;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(92, footerY - 26);
  ctx.lineTo(W - 92, footerY - 26);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const appOrigin = getPublicAppUrl();
  const qrSeed = `${appOrigin}/clubs/${data.clubSlug || ''}`;
  drawQrMatrix(ctx, 92, footerY, 148, qrSeed, '#0F3D2E');

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.textPrimary;
  ctx.font = `800 26px ${fontFamily}`;
  ctx.fillText(`Xác thực PickGo • ${new Date().toLocaleDateString('vi-VN')}`, 264, footerY + 46);

  ctx.fillStyle = theme.textSecondary;
  ctx.font = `500 22px ${fontFamily}`;
  const footerSub = theme.meta.isRare
    ? formatClubRarityLabel(data.rareCardRarityPct)
    : 'Lên sân, Kết nối & Cộng đồng Pickleball Việt Nam';
  ctx.fillText(footerSub, 264, footerY + 90);

  if (data.sponsorName) {
    ctx.fillStyle = theme.accentHex;
    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillText(`Đồng hành: ${data.sponsorName}`, 264, footerY + 130);
  }

  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
