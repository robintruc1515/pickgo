'use client';

import type { PickGoWrappedStats, WrappedPersonaResult } from '@tournament-os/engine';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function tryLoadCorsSafeBitmap(url: string | null): Promise<ImageBitmap | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

function drawInitialAvatar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  displayName: string,
) {
  const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  grad.addColorStop(0, '#165B43');
  grad.addColorStop(1, '#0B2B20');
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#C9A227';
  ctx.stroke();

  const initial = (displayName.trim().charAt(0) || 'P').toUpperCase();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 96px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initial, cx, cy + 4);
  ctx.restore();
}

/**
 * Renders a 9:16 (1080×1920) PNG Blob of the user's PickGo Wrapped card.
 * Always CORS-safe: falls back to an initial-letter avatar circle so toBlob()
 * never throws SecurityError: Tainted canvas.
 */
export async function renderWrappedPosterPng(
  stats: PickGoWrappedStats,
  persona: WrappedPersonaResult,
  avatarDisplayUrl?: string | null,
): Promise<Blob> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_UNAVAILABLE');

  // Deep Nordic Sporty background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#072219');
  bg.addColorStop(0.5, '#0F3D2E');
  bg.addColorStop(1, '#165B43');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative festive glows
  const glowTop = ctx.createRadialGradient(900, 260, 20, 900, 260, 480);
  glowTop.addColorStop(0, 'rgba(201, 162, 39, 0.28)');
  glowTop.addColorStop(1, 'rgba(201, 162, 39, 0)');
  ctx.fillStyle = glowTop;
  ctx.fillRect(0, 0, W, H);

  const glowBottom = ctx.createRadialGradient(180, 1660, 20, 180, 1660, 520);
  glowBottom.addColorStop(0, 'rgba(200, 30, 58, 0.22)');
  glowBottom.addColorStop(1, 'rgba(200, 30, 58, 0)');
  ctx.fillStyle = glowBottom;
  ctx.fillRect(0, 0, W, H);

  // Outer gilded border frame
  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 48);
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Top brand pill
  drawRoundedRect(ctx, W / 2 - 220, 118, 440, 74, 37);
  ctx.fillStyle = 'rgba(201, 162, 39, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#FDE68A';
  ctx.font = '800 30px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`PICKGO • TỔNG KẾT ${stats.year}`, W / 2, 155);

  // Avatar (CORS-safe bitmap fetch with initial circle fallback)
  const avatarRadius = 118;
  const avatarCx = W / 2;
  const avatarCy = 390;
  const bitmap = await tryLoadCorsSafeBitmap(avatarDisplayUrl ?? stats.avatar_url);
  if (bitmap) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
    ctx.clip();
    const scale = Math.max((avatarRadius * 2) / bitmap.width, (avatarRadius * 2) / bitmap.height);
    const dw = bitmap.width * scale;
    const dh = bitmap.height * scale;
    ctx.drawImage(bitmap, avatarCx - dw / 2, avatarCy - dh / 2, dw, dh);
    ctx.restore();
    bitmap.close();
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#C9A227';
    ctx.stroke();
  } else {
    drawInitialAvatar(ctx, avatarCx, avatarCy, avatarRadius, stats.display_name);
  }

  // Player Name & Club
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 58px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(stats.display_name.slice(0, 24), W / 2, 578);

  if (stats.primary_club_name || stats.skill_tier_name) {
    const meta = [stats.primary_club_name, stats.skill_tier_name].filter(Boolean).join(' • ');
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(meta.slice(0, 40), W / 2, 636);
  }

  // Persona Card
  drawRoundedRect(ctx, 88, 696, W - 176, 250, 36);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#FDE68A';
  ctx.font = '700 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('DANH HIỆU CỦA BẠN TRONG NĂM', W / 2, 754);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${persona.badgeEmoji} ${persona.title}`, W / 2, 828);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 27px system-ui, -apple-system, sans-serif';
  const subLines = wrapText(ctx, persona.subtitle, W - 240);
  subLines.slice(0, 2).forEach((ln, idx) => {
    ctx.fillText(ln, W / 2, 888 + idx * 36);
  });

  // 2×2 Metrics Grid
  const metrics = [
    {
      label: 'TRẬN CHÍNH THỨC',
      value: String(stats.matches_played),
      sub: stats.matches_played > 0 ? `${stats.matches_won} thắng (${Math.round(stats.win_rate)}%)` : 'Sẵn sàng mở màn',
    },
    {
      label: 'GIẢI ĐẤU & BỤC VINH QUANG',
      value: String(stats.tournaments_played),
      sub:
        stats.podium_gold + stats.podium_silver + stats.podium_bronze > 0
          ? `${stats.podium_gold} Vàng • ${stats.podium_silver} Bạc • ${stats.podium_bronze} Đồng`
          : 'Chờ ngôi đầu tiên',
    },
    {
      label: 'CA XÉ VÉ GIAO LƯU',
      value: String(stats.social_sessions_count),
      sub: stats.social_games_played > 0 ? `${stats.social_games_played} trận trên sân` : 'Giao lưu cuối năm',
    },
    {
      label: 'KÈO NƯỚC & LY THƯỞNG',
      value: String(stats.water_matches_played),
      sub: stats.water_drinks_earned > 0 ? `Nhận ${stats.water_drinks_earned} phần nước` : 'Giải khát vui vẻ',
    },
  ];

  const cardW = 432;
  const cardH = 216;
  const gap = 36;
  const startX = (W - (cardW * 2 + gap)) / 2;
  const startY = 1004;

  metrics.forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = startX + col * (cardW + gap);
    const y = startY + row * (cardH + gap);

    drawRoundedRect(ctx, x, y, cardW, cardH, 32);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#A7F3D0';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(m.label, x + cardW / 2, y + 54);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 72px system-ui, -apple-system, sans-serif';
    ctx.fillText(m.value, x + cardW / 2, y + 122);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(m.sub, x + cardW / 2, y + 178);
  });

  // Partner / Rival Highlight Strip
  const highlightY = 1496;
  drawRoundedRect(ctx, 88, highlightY, W - 176, 178, 32);
  ctx.fillStyle = 'rgba(201, 162, 39, 0.12)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.4)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (stats.top_partner) {
    ctx.fillStyle = '#FDE68A';
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.fillText('CẠ CỨNG ĂN Ý NHẤT NĂM', W / 2, highlightY + 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 42px system-ui, -apple-system, sans-serif';
    ctx.fillText(stats.top_partner.name.slice(0, 26), W / 2, highlightY + 110);
    ctx.fillStyle = '#D1FAE5';
    ctx.font = '600 25px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `Đánh chung ${stats.top_partner.matches} trận • Thắng ${stats.top_partner.wins} trận`,
      W / 2,
      highlightY + 152,
    );
  } else {
    ctx.fillStyle = '#FDE68A';
    ctx.font = '700 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('HẸN GẶP TRÊN SÂN NĂM 2027', W / 2, highlightY + 68);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('Cứ cầm vợt lên sân — PickGo ghi lại từng khoảnh khắc!', W / 2, highlightY + 122);
  }

  // Footer Branding
  ctx.fillStyle = '#FDE68A';
  ctx.font = '800 32px system-ui, -apple-system, sans-serif';
  ctx.fillText('pickgo.live/wrapped', W / 2, 1762);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
  ctx.font = '500 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('Nền tảng Pickleball & CLB Cộng đồng Việt Nam', W / 2, 1812);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('CANVAS_EXPORT_FAILED'));
    }, 'image/png');
  });
}
