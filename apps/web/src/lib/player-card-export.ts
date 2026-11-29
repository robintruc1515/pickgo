export type PlayerCardTheme = 'classic' | 'minimal' | 'gold';

export interface PlayerCardBadgeItem {
  id: string;
  name: string;
  icon: string;
  rarity?: string;
}

export interface PlayerCardExportData {
  variant: PlayerCardTheme;
  displayName: string;
  avatarUrl: string | null;
  clubName: string;
  clubSlug?: string | null;
  seasonLabel?: string;
  rankLabel: string;
  rankLevel: number;
  skillTierLabel?: string | null;
  dominantHand?: string | null;
  playStyle?: string | null;
  isVerified: boolean;
  tournamentsPlayed: number;
  matchesPlayed: number;
  matchesWon: number;
  winRate: number;
  topBadges: PlayerCardBadgeItem[];
  sponsorName?: string | null;
}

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

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  fill: string,
) {
  const innerR = outerR * 0.34;
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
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

  const isLight = data.variant === 'minimal';
  const isGold = data.variant === 'gold';

  // Background
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  if (isLight) {
    grad.addColorStop(0, '#F8F9FA');
    grad.addColorStop(1, '#FFFFFF');
  } else if (isGold) {
    grad.addColorStop(0, '#071D15');
    grad.addColorStop(1, '#0D2F22');
  } else {
    grad.addColorStop(0, '#0F3D2E');
    grad.addColorStop(1, '#09241B');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Champion Gold radial top glow
  if (isGold) {
    const glow = ctx.createRadialGradient(540, 260, 40, 540, 260, 540);
    glow.addColorStop(0, 'rgba(201, 162, 39, 0.34)');
    glow.addColorStop(1, 'rgba(201, 162, 39, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, 900);

    // Berry Crimson top ribbon
    ctx.fillStyle = '#C81E3A';
    ctx.fillRect(0, 0, W, 26);
  }

  // Snow Minimal double border
  if (isLight) {
    ctx.strokeStyle = '#0F3D2E';
    ctx.lineWidth = 6;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.strokeStyle = '#C9A227';
    ctx.lineWidth = 2;
    ctx.strokeRect(50, 50, W - 100, H - 100);
  }

  // Geometric Pickleball court watermark (opacity 8%, #C9A227)
  ctx.save();
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.12)';
  ctx.lineWidth = 3;
  ctx.strokeRect(120, 400, 840, 580);
  ctx.beginPath();
  ctx.moveTo(120, 690);
  ctx.lineTo(960, 690);
  ctx.moveTo(390, 400);
  ctx.lineTo(390, 980);
  ctx.moveTo(690, 400);
  ctx.lineTo(690, 980);
  ctx.stroke();
  ctx.restore();

  const textPrimary = isLight ? '#0F172A' : '#FFFFFF';
  const textSecondary = isLight ? '#475569' : 'rgba(255,255,255,0.78)';
  const fontFamily = '"Inter", system-ui, -apple-system, sans-serif';

  // LAYER 1: Header CLB (Safe zone top 140px, left/right 72px)
  ctx.fillStyle = '#0F3D2E';
  ctx.beginPath();
  ctx.roundRect(72, 132, 68, 68, 18);
  ctx.fill();
  ctx.strokeStyle = '#C9A227';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  drawFourPointStar(ctx, 106, 166, 18, '#C9A227');

  ctx.fillStyle = textPrimary;
  ctx.font = `700 30px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.fillText(data.clubName.toUpperCase().slice(0, 26), 160, 176);

  // Season pill on right
  const seasonTxt = `❄️ ${data.seasonLabel || '2026'}`;
  ctx.fillStyle = isLight ? '#ECFDF5' : 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.roundRect(W - 72 - 168, 138, 168, 54, 27);
  ctx.fill();
  ctx.fillStyle = isLight ? '#0F3D2E' : '#FEF3C7';
  ctx.font = `700 24px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(seasonTxt, W - 72 - 84, 174);

  // Gold hairline
  ctx.strokeStyle = '#C9A227';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 232);
  ctx.lineTo(W - 72, 232);
  ctx.stroke();

  // LAYER 2: Portrait & Identity (Avatar 320x320)
  const avatarCx = 540;
  const avatarCy = 460;
  const avatarR = 160;

  if (data.avatarUrl) {
    const img = await loadCorsSafeImage(data.avatarUrl);
    if (img) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = isLight ? '#ECFDF5' : '#165B43';
      ctx.beginPath();
      ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isLight ? '#0F3D2E' : '#FFFFFF';
      ctx.font = `800 120px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText(data.displayName.charAt(0).toUpperCase(), avatarCx, avatarCy + 42);
    }
  } else {
    ctx.fillStyle = isLight ? '#ECFDF5' : '#165B43';
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isLight ? '#0F3D2E' : '#FFFFFF';
    ctx.font = `800 120px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(data.displayName.charAt(0).toUpperCase(), avatarCx, avatarCy + 42);
  }

  // Gold ring around avatar
  ctx.strokeStyle = '#C9A227';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR + 4, 0, Math.PI * 2);
  ctx.stroke();

  // Verified badge below avatar
  if (data.isVerified) {
    ctx.fillStyle = '#16A34A';
    ctx.beginPath();
    ctx.roundRect(410, 600, 260, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 22px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText('✓ CLB xác thực', 540, 632);
  }

  // Display name
  ctx.fillStyle = textPrimary;
  ctx.font = `800 66px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.fillText(data.displayName.slice(0, 22), 540, 745);

  // Rank & Skill pill
  const tierText =
    data.matchesPlayed === 0
      ? `Tân binh CLB • Lv.${data.rankLevel} ${data.rankLabel}`
      : `${data.skillTierLabel || 'Thành viên CLB'} • Lv.${data.rankLevel} ${data.rankLabel}`;
  ctx.fillStyle = isLight ? '#ECFDF5' : 'rgba(201, 162, 39, 0.2)';
  ctx.beginPath();
  ctx.roundRect(140, 785, 800, 62, 31);
  ctx.fill();
  ctx.fillStyle = isLight ? '#0F3D2E' : '#FEF3C7';
  ctx.font = `700 28px ${fontFamily}`;
  ctx.fillText(tierText, 540, 826);

  if (data.dominantHand || data.playStyle) {
    const subMeta = [
      data.dominantHand === 'left' ? 'Tay trái' : data.dominantHand === 'right' ? 'Tay phải' : null,
      data.playStyle || null,
    ]
      .filter(Boolean)
      .join(' • ');
    ctx.fillStyle = textSecondary;
    ctx.font = `500 26px ${fontFamily}`;
    ctx.fillText(subMeta, 540, 895);
  }

  // LAYER 3: Career Stats (3 columns)
  ctx.fillStyle = isLight ? '#FFFFFF' : 'rgba(255, 255, 255, 0.08)';
  ctx.strokeStyle = isLight ? '#E5E7EB' : 'rgba(201, 162, 39, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(72, 955, W - 144, 240, 32);
  ctx.fill();
  ctx.stroke();

  const cols = [
    { label: 'GIẢI ĐÃ ĐẤU', value: String(data.tournamentsPlayed) },
    { label: 'TRẬN XÁC NHẬN', value: `${data.matchesWon}/${data.matchesPlayed}` },
    {
      label: 'TỶ LỆ THẮNG',
      value: data.matchesPlayed === 0 ? 'Tân binh' : `${data.winRate}%`,
    },
  ];
  cols.forEach((col, i) => {
    const cx = 72 + ((W - 144) / 3) * (i + 0.5);
    ctx.fillStyle = textPrimary;
    ctx.font = `800 ${col.value.length > 6 ? 40 : 54}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(col.value, cx, 1075);

    ctx.fillStyle = textSecondary;
    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillText(col.label, cx, 1138);
  });

  // LAYER 4: Top 3 Badges
  if (data.topBadges.length > 0) {
    ctx.fillStyle = textSecondary;
    ctx.font = `700 22px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText('DANH HIỆU TIÊU BIỂU', 540, 1270);

    const visibleBadges = data.topBadges.slice(0, 3);
    visibleBadges.forEach((b, idx) => {
      const yPos = 1300 + idx * 72;
      const isChamp = b.rarity === 'legendary' || b.name.toLowerCase().includes('vô địch');
      ctx.fillStyle = isChamp
        ? 'rgba(201, 162, 39, 0.22)'
        : isLight
          ? '#F1F5F9'
          : 'rgba(255,255,255,0.1)';
      ctx.beginPath();
      ctx.roundRect(140, yPos, 800, 58, 29);
      ctx.fill();
      ctx.fillStyle = textPrimary;
      ctx.font = `700 26px ${fontFamily}`;
      ctx.fillText(`${b.icon}  ${b.name}`, 540, yPos + 38);
    });
  }

  // LAYER 5: Footer Brand & QR (Safe zone bottom 180px)
  const footerY = H - 180 - 150;
  const qrSeed = `https://pickgo-eight.vercel.app/clubs/${data.clubSlug || ''}`;
  drawQrMatrix(ctx, 72, footerY, 150, qrSeed, '#0F3D2E');

  ctx.textAlign = 'left';
  ctx.fillStyle = textPrimary;
  ctx.font = `700 26px ${fontFamily}`;
  ctx.fillText(`Verified • PickGo (${new Date().toLocaleDateString('vi-VN')})`, 246, footerY + 46);

  ctx.fillStyle = textSecondary;
  ctx.font = `500 23px ${fontFamily}`;
  ctx.fillText('Lên sân, Kết nối & Giải đấu Pickleball', 246, footerY + 90);

  if (data.sponsorName) {
    ctx.fillStyle = '#C9A227';
    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillText(`Đồng hành: ${data.sponsorName}`, 246, footerY + 132);
  }

  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
