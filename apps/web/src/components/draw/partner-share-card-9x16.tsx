'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Share2, X, Check } from 'lucide-react';
import { getSkillTierLabelVi, type PartnerDrawTeam } from '@tournament-os/engine';

export interface PartnerShareCard9x16Props {
  open: boolean;
  onClose: () => void;
  team: PartnerDrawTeam;
  selfPlayerId?: string | null;
  tournamentName: string;
  eventName: string;
  clubName?: string | null;
  rngSeed: string;
  drawVersion: number;
}

const WIDTH = 1080;
const HEIGHT = 1920;

function loadImageSafe(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 4500);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCircularAvatar(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  name: string,
  cx: number,
  cy: number,
  radius: number,
  ringColor: string,
) {
  ctx.save();
  // Outer gold glow ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 10, 0, Math.PI * 2);
  ctx.fillStyle = ringColor;
  ctx.fill();

  // Inner circle clip
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (img) {
    const scale = Math.max((radius * 2) / img.width, (radius * 2) / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
  } else {
    const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    grad.addColorStop(0, '#165B43');
    grad.addColorStop(1, '#0A291F');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

    const initials = (name.trim() || 'PG')
      .split(/\s+/)
      .slice(-2)
      .map((s) => s[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);

    ctx.fillStyle = '#FDE68A';
    ctx.font = '800 84px "Be Vietnam Pro", Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, cx, cy + 4);
  }
  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2,
): number {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  lines.slice(0, maxLines).forEach((line, i) => {
    ctx.fillText(line, x, y + i * lineHeight);
  });
  return y + lines.length * lineHeight;
}

export function PartnerShareCard9x16({
  open,
  onClose,
  team,
  selfPlayerId,
  tournamentName,
  eventName,
  clubName,
  rngSeed,
  drawVersion,
}: PartnerShareCard9x16Props) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pngBlob, setPngBlob] = useState<Blob | null>(null);
  const [rendering, setRendering] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const isSelfB = Boolean(selfPlayerId && team.playerB.id === selfPlayerId);
  const playerLeft = isSelfB ? team.playerB : team.playerA;
  const playerRight = isSelfB ? team.playerA : team.playerB;

  const renderPoster = useCallback(async () => {
    setRendering(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Nordic Pine Deep Gradient Background
      const bg = ctx.createRadialGradient(WIDTH / 2, 540, 120, WIDTH / 2, HEIGHT / 2, 1300);
      bg.addColorStop(0, '#165B43');
      bg.addColorStop(0.5, '#0F3D2E');
      bg.addColorStop(1, '#061912');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Subtle Pickleball Court Geometry Watermark
      ctx.strokeStyle = 'rgba(201, 162, 39, 0.11)';
      ctx.lineWidth = 3;
      ctx.strokeRect(72, 140, WIDTH - 144, HEIGHT - 320); // Respects 140px top / 180px bottom safe zones
      ctx.beginPath();
      ctx.moveTo(72, HEIGHT / 2);
      ctx.lineTo(WIDTH - 72, HEIGHT / 2);
      ctx.stroke();

      // Decorative Snow Sparkles
      ctx.fillStyle = 'rgba(253, 230, 138, 0.25)';
      const dots = [
        [160, 260, 6],
        [920, 310, 8],
        [210, 1520, 5],
        [880, 1460, 7],
        [540, 210, 4],
        [150, 820, 5],
        [940, 960, 6],
      ];
      for (const [dx, dy, dr] of dots) {
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Top Safe-Zone Brand Header (starts at y = 190, safely below 140px)
      drawRoundedRect(ctx, WIDTH / 2 - 210, 185, 420, 66, 33);
      ctx.fillStyle = 'rgba(201, 162, 39, 0.18)';
      ctx.fill();
      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#FDE68A';
      ctx.font = '800 30px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PICKGO • LIVE PARTNER DRAW', WIDTH / 2, 219);

      if (clubName) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.font = '700 32px "Be Vietnam Pro", Inter, system-ui, sans-serif';
        ctx.fillText(clubName.toUpperCase(), WIDTH / 2, 305);
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 54px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      const afterTitleY = wrapText(ctx, tournamentName, WIDTH / 2, 378, 860, 68, 2);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 34px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText(eventName, WIDTH / 2, afterTitleY + 18);

      // 3. Central Hero Card Container
      const cardX = 96;
      const cardY = 560;
      const cardW = WIDTH - 192;
      const cardH = 870;

      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
      const cardBg = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      cardBg.addColorStop(0, 'rgba(6, 25, 18, 0.92)');
      cardBg.addColorStop(1, 'rgba(15, 61, 46, 0.96)');
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 5;
      ctx.stroke();

      // Team Tag Pill
      drawRoundedRect(ctx, WIDTH / 2 - 220, cardY + 52, 440, 68, 34);
      ctx.fillStyle = '#C9A227';
      ctx.fill();
      ctx.fillStyle = '#071D15';
      ctx.font = '900 34px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText(
        team.isFixedPair
          ? `🔒 CẶP CỐ ĐỊNH #${team.teamNumber}`
          : `✨ CẶP ĐÔI CHÍNH THỨC #${team.teamNumber}`,
        WIDTH / 2,
        cardY + 87,
      );

      // Load both avatars cleanly
      const [imgLeft, imgRight] = await Promise.all([
        loadImageSafe(playerLeft.avatarUrl),
        loadImageSafe(playerRight.avatarUrl),
      ]);

      const avatarY = cardY + 310;
      const leftX = WIDTH / 2 - 230;
      const rightX = WIDTH / 2 + 230;
      drawCircularAvatar(ctx, imgLeft, playerLeft.displayName, leftX, avatarY, 132, '#34D399');
      drawCircularAvatar(ctx, imgRight, playerRight.displayName, rightX, avatarY, 132, '#C9A227');

      // Gold × Connector
      ctx.beginPath();
      ctx.arc(WIDTH / 2, avatarY, 52, 0, Math.PI * 2);
      ctx.fillStyle = '#C9A227';
      ctx.fill();
      ctx.fillStyle = '#071D15';
      ctx.font = '900 58px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText('×', WIDTH / 2, avatarY + 4);

      // Player Names
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 44px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      wrapText(ctx, playerLeft.displayName, leftX, avatarY + 205, 360, 54, 2);

      ctx.fillStyle = '#FDE68A';
      ctx.font = '800 44px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      wrapText(ctx, playerRight.displayName, rightX, avatarY + 205, 360, 54, 2);

      // Skill Tier Badges
      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 28px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText(getSkillTierLabelVi(playerLeft.skillTier), leftX, avatarY + 325);
      ctx.fillText(getSkillTierLabelVi(playerRight.skillTier), rightX, avatarY + 325);

      // Divider & Slogan inside card
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cardX + 64, cardY + cardH - 135);
      ctx.lineTo(cardX + cardW - 64, cardY + cardH - 135);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 34px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText('Hẹn gặp anh em trên sân PickGo! 🏓', WIDTH / 2, cardY + cardH - 72);

      // 4. Bottom Fairness Audit Badge (above 180px bottom safe zone -> y = 1580..1700)
      drawRoundedRect(ctx, 160, 1520, WIDTH - 320, 130, 28);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#34D399';
      ctx.font = '700 28px monospace';
      ctx.fillText(`SEED: ${rngSeed}  •  LẦN QUAY #${drawVersion}`, WIDTH / 2, 1568);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font = '600 26px "Be Vietnam Pro", Inter, system-ui, sans-serif';
      ctx.fillText('Bốc thăm ngẫu nhiên đồng bộ & minh bạch bởi PickGo', WIDTH / 2, 1618);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png', 1),
      );
      if (blob) {
        setPngBlob(blob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
      }
    } finally {
      setRendering(false);
    }
  }, [
    clubName,
    drawVersion,
    eventName,
    playerLeft.avatarUrl,
    playerLeft.displayName,
    playerLeft.skillTier,
    playerRight.avatarUrl,
    playerRight.displayName,
    playerRight.skillTier,
    rngSeed,
    team.isFixedPair,
    team.teamNumber,
    tournamentName,
  ]);

  useEffect(() => {
    if (open) {
      void renderPoster();
    }
  }, [open, renderPoster]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  const fileName = `pickgo-partner-cap-${team.teamNumber}.png`;

  const handleDownload = () => {
    if (!previewUrl) return;
    const a = document.createElement('a');
    a.href = previewUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setFeedback('Đã lưu ảnh 9:16 về máy!');
    window.setTimeout(() => setFeedback(null), 2400);
  };

  const handleNativeShare = async () => {
    if (!pngBlob) return;
    const file = new File([pngBlob], fileName, { type: 'image/png' });
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
    };
    if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
      try {
        await nav.share({
          files: [file],
          title: `Partner của tôi tại ${tournamentName}`,
          text: `Cặp #${team.teamNumber}: ${playerLeft.displayName} × ${playerRight.displayName} (Seed: ${rngSeed})`,
        });
        setFeedback('Đã mở bảng chia sẻ!');
        window.setTimeout(() => setFeedback(null), 2400);
        return;
      } catch {
        // User cancelled or share failed -> fallback to download
      }
    }
    handleDownload();
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Xuất ảnh 9:16 chia sẻ Partner"
    >
      <div className="flex max-h-[92dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[#C9A227]/40 bg-[#0A241B] text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
          <div>
            <h3 className="text-sm font-extrabold text-[#FDE68A]">Thẻ Khoe Partner 9:16</h3>
            <p className="text-[11px] text-emerald-200/75">Chuẩn 1080×1920 sắc nét cho Zalo / Story</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Preview */}
        <div className="flex flex-1 items-center justify-center overflow-auto bg-[#061710] p-4">
          {rendering || !previewUrl ? (
            <div className="flex aspect-[9/16] w-56 items-center justify-center rounded-2xl border border-white/15 bg-white/5 text-xs font-semibold text-emerald-200">
              Đang kết xuất ảnh 1080×1920...
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewUrl}
              alt={`Thẻ ghép cặp ${team.teamName}`}
              className="max-h-[55dvh] w-auto rounded-2xl border border-[#C9A227]/50 shadow-2xl"
            />
          )}
        </div>

        {/* Actions */}
        <div className="space-y-2 border-t border-white/10 p-4">
          {feedback && (
            <div className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-200">
              <Check className="h-3.5 w-3.5" />
              {feedback}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={!pngBlob || rendering}
              onClick={handleNativeShare}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl bg-[#C9A227] px-3 py-2.5 text-xs font-extrabold text-[#071D15] disabled:opacity-50"
            >
              <Share2 className="h-4 w-4" />
              Chia sẻ Zalo
            </button>
            <button
              type="button"
              disabled={!previewUrl || rendering}
              onClick={handleDownload}
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-white/20 bg-white/10 px-3 py-2.5 text-xs font-bold text-white disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Tải ảnh PNG
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
