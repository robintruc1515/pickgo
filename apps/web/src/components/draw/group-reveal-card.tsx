'use client';

import React, { useState } from 'react';
import { Download, Loader2, Share2, Sparkles, Trophy } from 'lucide-react';
import type { GroupDrawGroupWithMatches } from '@/lib/draw/group-draw-types';

export interface GroupRevealCardProps {
  tournamentName: string;
  eventName: string;
  clubName: string | null;
  teamName: string;
  slotCode: string;
  group: GroupDrawGroupWithMatches | null;
  wingLabel?: string | null;
  rngSeed: string;
  onViewBracket: () => void;
}

export function GroupRevealCard({
  tournamentName,
  eventName,
  clubName,
  teamName,
  slotCode,
  group,
  wingLabel,
  rngSeed,
  onViewBracket,
}: GroupRevealCardProps) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [exporting, setExporting] = useState(false);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Math.max(-10, Math.min(10, -y * 16)),
      ry: Math.max(-10, Math.min(10, x * 16)),
    });
  };

  const handleSharePng = async () => {
    setExporting(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const grad = ctx.createLinearGradient(0, 0, 0, 1920);
      grad.addColorStop(0, '#0F3D2E');
      grad.addColorStop(1, '#071D15');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1080, 1920);

      // Gold border frame (Safe zone)
      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 6;
      ctx.strokeRect(56, 110, 968, 1700);

      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 34px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((clubName || 'PICKGO PICKLEBALL').toUpperCase(), 540, 210);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 52px "Be Vietnam Pro", sans-serif';
      ctx.fillText(tournamentName.slice(0, 34), 540, 290);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 32px "Be Vietnam Pro", sans-serif';
      ctx.fillText(eventName, 540, 350);

      // Group Hero Badge
      ctx.fillStyle = '#C9A227';
      ctx.beginPath();
      ctx.roundRect(220, 440, 640, 150, 36);
      ctx.fill();

      ctx.fillStyle = '#071D15';
      ctx.font = '900 72px "Be Vietnam Pro", sans-serif';
      ctx.fillText(group ? `${group.name.toUpperCase()} · ${slotCode}` : wingLabel || slotCode, 540, 536);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 54px "Be Vietnam Pro", sans-serif';
      ctx.fillText(teamName, 540, 690);

      if (group) {
        ctx.fillStyle = '#FDE68A';
        ctx.font = '700 32px "Be Vietnam Pro", sans-serif';
        ctx.fillText('DANH SÁCH CÁC ĐỘI CÙNG BẢNG', 540, 810);

        ctx.textAlign = 'left';
        group.teams.forEach((t, idx) => {
          const y = 890 + idx * 110;
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.beginPath();
          ctx.roundRect(120, y, 840, 86, 20);
          ctx.fill();
          ctx.fillStyle = '#FDE68A';
          ctx.font = '800 30px "Be Vietnam Pro", sans-serif';
          ctx.fillText(t.slotCode, 155, y + 54);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 32px "Be Vietnam Pro", sans-serif';
          ctx.fillText(t.name.slice(0, 32), 245, y + 54);
        });
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(253, 230, 138, 0.75)';
      ctx.font = '500 26px "Be Vietnam Pro", sans-serif';
      ctx.fillText(`Mã đối chứng: ${rngSeed}`, 540, 1730);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) return;

      const file = new File([blob], `pickgo-bang-dau-${slotCode}.png`, { type: 'image/png' });
      if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `${teamName} — ${group?.name ?? wingLabel}`,
          files: [file],
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pickgo-bang-dau-${slotCode}.png`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setTilt({ rx: 0, ry: 0 })}
        style={{
          transform: `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: 'transform 180ms ease-out',
        }}
        className="mx-auto w-full max-w-sm rounded-3xl border-2 border-[#C9A227] bg-gradient-to-br from-[#0F3D2E] via-[#165B43] to-[#071D15] p-5 text-white shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/20 border border-[#C9A227]/60 px-2.5 py-1 text-[11px] font-bold text-[#FDE68A]">
            <Sparkles className="h-3.5 w-3.5" />
            Kết quả Bốc thăm Chính thức
          </span>
          <span className="text-[11px] font-mono text-emerald-200/80">{slotCode}</span>
        </div>

        <div className="text-center space-y-1.5 py-2 border-y border-white/10">
          <p className="text-xs font-semibold text-emerald-200/90 truncate">{tournamentName}</p>
          <div className="inline-flex items-center gap-2 rounded-2xl bg-[#C9A227] px-5 py-2 text-[#071D15] shadow-lg">
            <Trophy className="h-5 w-5" />
            <span className="text-xl font-black tracking-wide">
              {group ? `${group.name} · ${slotCode}` : wingLabel || slotCode}
            </span>
          </div>
          <p className="text-base font-extrabold text-white pt-1">{teamName}</p>
        </div>

        {group && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              Các đội cùng {group.name} ({group.teams.length} đội · {group.matches.length} trận vòng bảng)
            </p>
            <div className="space-y-1.5">
              {group.teams.map((t) => {
                const isSelf = t.name === teamName;
                return (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs ${
                      isSelf
                        ? 'bg-[#C9A227]/25 border border-[#C9A227]/70 font-bold text-white'
                        : 'bg-black/25 text-emerald-50'
                    }`}
                  >
                    <span className="truncate">{t.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-[#FDE68A]">
                      {t.slotCode}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <p className="text-center text-[11px] font-mono text-emerald-200/70">
          Seed: {rngSeed}
        </p>
      </div>

      <div className="mx-auto w-full max-w-sm space-y-2">
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleSharePng()}
          className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FACC15] via-[#C9A227] to-[#A68217] px-4 text-sm font-extrabold text-[#071D15] shadow-lg flex items-center justify-center gap-2"
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Share2 className="h-4 w-4" />
          )}
          Lưu / Chia sẻ Thẻ Bảng Đấu 9:16 (Zalo)
          <Download className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onViewBracket}
          className="w-full min-h-[48px] rounded-2xl border border-[#C9A227]/50 bg-[#0F3D2E] px-4 text-sm font-bold text-white hover:bg-[#165B43] flex items-center justify-center gap-2"
        >
          Xem Sơ đồ Cây Thi đấu
        </button>
      </div>
    </div>
  );
}
