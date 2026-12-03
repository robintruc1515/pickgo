'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, Share2, X } from 'lucide-react';
import type { PersonalFormStatsPayload } from './types';

type FormCardThemeId = 'pine_gold' | 'snow_minimal' | 'midnight_top';

const THEMES: Array<{
  id: FormCardThemeId;
  label: string;
  bgStart: string;
  bgEnd: string;
  textPrimary: string;
  textMuted: string;
  cardBg: string;
  accent: string;
}> = [
  {
    id: 'pine_gold',
    label: 'Xanh Thông Hoàng Kim',
    bgStart: '#0F3D2E',
    bgEnd: '#09241B',
    textPrimary: '#FFFFFF',
    textMuted: '#A7F3D0',
    cardBg: 'rgba(255,255,255,0.10)',
    accent: '#C9A227',
  },
  {
    id: 'snow_minimal',
    label: 'Tuyết Trắng Tinh Tế',
    bgStart: '#F8FAFC',
    bgEnd: '#E2E8F0',
    textPrimary: '#0F172A',
    textMuted: '#475569',
    cardBg: 'rgba(15,61,46,0.06)',
    accent: '#0F3D2E',
  },
  {
    id: 'midnight_top',
    label: 'Đêm Đỉnh Bảng',
    bgStart: '#0F172A',
    bgEnd: '#1E293B',
    textPrimary: '#FFFFFF',
    textMuted: '#CBD5E1',
    cardBg: 'rgba(201,162,39,0.14)',
    accent: '#FACC15',
  },
];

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

export function FormCardExportModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: PersonalFormStatsPayload;
}) {
  const [themeId, setThemeId] = useState<FormCardThemeId>('pine_gold');
  const [rendering, setRendering] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open || !data.player_meta || !data.status_card || !data.kpis) return;
    let cancelled = false;

    async function draw() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      setRendering(true);
      const theme = THEMES.find((t) => t.id === themeId) ?? THEMES[0];
      const W = 1080;
      const H = 1920;
      canvas.width = W;
      canvas.height = H;

      // Background gradient
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, theme.bgStart);
      grad.addColorStop(1, theme.bgEnd);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Decorative accent ring
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(40, 40, W - 80, H - 80, 48);
      ctx.stroke();

      // Header: PickGo Brand
      ctx.fillStyle = theme.accent;
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PICKGO • PHONG ĐỘ VĐV', W / 2, 130);

      // Avatar circle
      const cx = W / 2;
      const cy = 320;
      const r = 120;
      const avatarImg = data.player_meta?.avatar_url
        ? await loadCorsSafeImage(data.player_meta.avatar_url)
        : null;
      if (cancelled) return;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      if (avatarImg) {
        ctx.drawImage(avatarImg, cx - r, cy - r, r * 2, r * 2);
      } else {
        ctx.fillStyle = theme.cardBg;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = theme.textPrimary;
        ctx.font = 'bold 76px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          (data.player_meta?.display_name ?? 'PG').slice(0, 2).toUpperCase(),
          cx,
          cy,
        );
      }
      ctx.restore();

      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
      ctx.stroke();

      // Player Name
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = theme.textPrimary;
      ctx.font = '800 62px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(data.player_meta?.display_name ?? 'Thành viên PickGo', W / 2, 520);

      // Tier + Club Top Honor
      const tierText = data.status_card?.tier_name ?? 'Vợt Vàng';
      const topText = data.status_card?.club_top_title
        ? ` • ${data.status_card.club_top_title}`
        : '';
      ctx.fillStyle = theme.accent;
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${tierText}${topText}`, W / 2, 580);

      // Club Name
      const clubLabel =
        data.status_card?.club_top_club_name ||
        data.player_meta?.available_clubs[0]?.name ||
        'CLB PickGo';
      ctx.fillStyle = theme.textMuted;
      ctx.font = '600 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(clubLabel, W / 2, 635);

      // 3 Stat Cards
      const kpis = data.kpis!;
      const cardY = 720;
      const cardW = 290;
      const cardH = 220;
      const gap = 35;
      const startX = (W - (cardW * 3 + gap * 2)) / 2;

      const cards = [
        { label: 'TỶ LỆ THẮNG', val: `${kpis.win_rate_pct}%`, sub: `${kpis.matches_won}T – ${kpis.matches_lost}B` },
        {
          label: 'HIỆU SỐ ĐIỂM',
          val: `${kpis.point_diff > 0 ? '+' : ''}${kpis.point_diff}`,
          sub: `TB ${kpis.avg_points_for}–${kpis.avg_points_against}`,
        },
        {
          label: 'BỤC VINH DANH',
          val: `${kpis.podium_seasons_count}/${kpis.total_seasons_count}`,
          sub: `Vàng:${kpis.gold_count} Bạc:${kpis.silver_count} Đồng:${kpis.bronze_count}`,
        },
      ];

      cards.forEach((c, idx) => {
        const x = startX + idx * (cardW + gap);
        ctx.fillStyle = theme.cardBg;
        ctx.beginPath();
        ctx.roundRect(x, cardY, cardW, cardH, 28);
        ctx.fill();

        ctx.fillStyle = theme.textMuted;
        ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(c.label, x + cardW / 2, cardY + 58);

        ctx.fillStyle = theme.textPrimary;
        ctx.font = '800 58px system-ui, -apple-system, sans-serif';
        ctx.fillText(c.val, x + cardW / 2, cardY + 135);

        ctx.fillStyle = theme.textMuted;
        ctx.font = '600 22px system-ui, -apple-system, sans-serif';
        ctx.fillText(c.sub, x + cardW / 2, cardY + 185);
      });

      // 5 Form Dots
      ctx.fillStyle = theme.textMuted;
      ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('PHONG ĐỘ 5 TRẬN GẦN NHẤT', W / 2, 1080);

      const dots = data.status_card?.form_last_5 ?? [];
      const dotR = 48;
      const dotGap = 28;
      const dotsTotalW = dots.length * (dotR * 2) + Math.max(0, dots.length - 1) * dotGap;
      let dotX = (W - dotsTotalW) / 2 + dotR;
      const dotY = 1180;

      dots.forEach((d, idx) => {
        const isWin = d.result === 'W';
        ctx.fillStyle = isWin ? '#16A34A' : '#64748B';
        ctx.beginPath();
        ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
        ctx.fill();

        if (idx === dots.length - 1) {
          ctx.strokeStyle = theme.accent;
          ctx.lineWidth = 6;
          ctx.stroke();
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 40px system-ui, -apple-system, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(isWin ? 'T' : 'B', dotX, dotY + 2);
        dotX += dotR * 2 + dotGap;
      });

      // Mood & Footer
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = theme.textPrimary;
      ctx.font = 'bold 36px system-ui, -apple-system, sans-serif';
      ctx.fillText(data.status_card?.form_mood_label ?? 'Phong độ ổn định', W / 2, 1340);

      ctx.fillStyle = theme.textMuted;
      ctx.font = '500 26px system-ui, -apple-system, sans-serif';
      ctx.fillText('Xác thực từ kết quả thi đấu chính thức trên PickGo', W / 2, 1780);

      setRendering(false);
    }

    draw();
    return () => {
      cancelled = true;
    };
  }, [open, themeId, data]);

  if (!open) return null;

  function handleDownload() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `pickgo-phong-do-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async function handleShare() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], 'pickgo-phong-do.png', { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: 'Thẻ Phong Độ PickGo',
          });
          return;
        } catch {
          // fallback to download
        }
      }
      handleDownload();
    }, 'image/png');
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white p-4 shadow-2xl">
        <div className="flex items-center justify-between pb-3">
          <h3 className="text-sm font-bold text-slate-900">
            Thẻ Phong Độ 9:16
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Theme Pills */}
        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setThemeId(t.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                themeId === t.id
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Canvas Preview (scaled cleanly to 9:16) */}
        <div className="mx-auto aspect-[9/16] max-h-[52vh] overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
          <canvas
            ref={canvasRef}
            className="h-full w-full object-contain"
          />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={rendering}
            onClick={handleDownload}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Tải ảnh PNG
          </button>
          <button
            type="button"
            disabled={rendering}
            onClick={handleShare}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-bold text-white hover:bg-[#165B43]"
          >
            <Share2 className="h-4 w-4" />
            Chia sẻ Zalo
          </button>
        </div>
      </div>
    </div>
  );
}
