'use client';

import React, { useState } from 'react';
import { Download, Image as ImageIcon, Loader2, Share2, X } from 'lucide-react';
import type { BracketMatchItem, BracketTeamItem } from '@/lib/draw/group-draw-types';

export interface BracketExportModalProps {
  open: boolean;
  onClose: () => void;
  tournamentName: string;
  eventName: string;
  clubName: string | null;
  rngSeed: string | null;
  matches: BracketMatchItem[];
  teams: BracketTeamItem[];
}

export function BracketExportModal({
  open,
  onClose,
  tournamentName,
  eventName,
  clubName,
  rngSeed,
  matches,
  teams,
}: BracketExportModalProps) {
  const [busy, setBusy] = useState<'16:9' | '9:16' | null>(null);

  if (!open) return null;

  const teamNameMap = new Map(teams.map((t) => [t.id, t.name]));

  const exportPng = async (aspect: '16:9' | '9:16') => {
    setBusy(aspect);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = aspect === '16:9' ? 1920 : 1080;
      canvas.height = aspect === '16:9' ? 1080 : 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#0F3D2E');
      grad.addColorStop(1, '#071D15');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 4;
      ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);

      ctx.fillStyle = '#FDE68A';
      ctx.font = 'bold 26px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((clubName || 'PICKGO PICKLEBALL').toUpperCase(), canvas.width / 2, 95);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 44px "Be Vietnam Pro", sans-serif';
      ctx.fillText(tournamentName.slice(0, 48), canvas.width / 2, 150);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 26px "Be Vietnam Pro", sans-serif';
      ctx.fillText(`Sơ đồ Cây Thi đấu · ${eventName}`, canvas.width / 2, 195);

      const koMatches = matches.filter((m) => m.group_id === null);
      if (aspect === '16:9') {
        const rounds = Array.from(new Set(koMatches.map((m) => m.bracket_round ?? m.round))).sort(
          (a, b) => a - b,
        );
        const colW = Math.min(340, (canvas.width - 140) / Math.max(1, rounds.length));
        const startX = (canvas.width - colW * rounds.length) / 2;

        rounds.forEach((r, rIdx) => {
          const rMatches = koMatches
            .filter((m) => (m.bracket_round ?? m.round) === r)
            .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));
          const x = startX + rIdx * colW + 12;
          const availH = canvas.height - 320;
          const stepY = availH / Math.max(1, rMatches.length);

          rMatches.forEach((m, mIdx) => {
            const y = 250 + mIdx * stepY + Math.max(0, (stepY - 110) / 2);
            ctx.fillStyle = m.bracket_meta?.is_third_place ? '#1E293B' : '#FFFFFF';
            ctx.beginPath();
            ctx.roundRect(x, y, colW - 24, 102, 14);
            ctx.fill();

            ctx.fillStyle = '#C9A227';
            ctx.font = 'bold 16px "Be Vietnam Pro", sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(
              `${m.bracket_meta?.match_code ?? `T${m.match_index}`} · ${m.bracket_meta?.round_name ?? ''}`,
              x + 14,
              y + 24,
            );

            const n1 = m.team1_id ? teamNameMap.get(m.team1_id) ?? 'Đội 1' : m.bracket_meta?.source_label_a ?? 'Chờ xác định';
            const n2 = m.team2_id ? teamNameMap.get(m.team2_id) ?? 'Đội 2' : m.bracket_meta?.source_label_b ?? 'Chờ xác định';

            ctx.fillStyle = m.bracket_meta?.is_third_place ? '#FFFFFF' : '#0F172A';
            ctx.font = '700 20px "Be Vietnam Pro", sans-serif';
            ctx.fillText(n1.slice(0, 22), x + 14, y + 54);
            ctx.fillText(n2.slice(0, 22), x + 14, y + 84);
          });
        });
      } else {
        let y = 250;
        koMatches.slice(0, 12).forEach((m) => {
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.roundRect(72, y, canvas.width - 144, 114, 18);
          ctx.fill();

          ctx.fillStyle = '#0F3D2E';
          ctx.font = '800 20px "Be Vietnam Pro", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            `${m.bracket_meta?.match_code ?? ''} · ${m.bracket_meta?.round_name ?? ''}`,
            96,
            y + 30,
          );

          const n1 = m.team1_id ? teamNameMap.get(m.team1_id) ?? 'Đội 1' : m.bracket_meta?.source_label_a ?? 'Chờ xác định';
          const n2 = m.team2_id ? teamNameMap.get(m.team2_id) ?? 'Đội 2' : m.bracket_meta?.source_label_b ?? 'Chờ xác định';
          ctx.fillStyle = '#0F172A';
          ctx.font = '700 26px "Be Vietnam Pro", sans-serif';
          ctx.fillText(`${n1}  vs  ${n2}`, 96, y + 76);
          y += 128;
        });
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(253,230,138,0.8)';
      ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `PickGo Tournament OS${rngSeed ? ` · Seed: ${rngSeed}` : ''}`,
        canvas.width / 2,
        canvas.height - 54,
      );

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) return;

      const fileName = `pickgo-bracket-${aspect.replace(':', 'x')}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });
      if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Sơ đồ cây · ${tournamentName}`,
          files: [file],
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold text-[#0F3D2E] flex items-center gap-2">
            <ImageIcon className="h-5 w-5 text-[#C9A227]" />
            Xuất ảnh Sơ đồ Cây HD
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-xs text-slate-600">
          Chọn định dạng ảnh PNG sắc nét (có tên giải, CLB và mã đối chứng) để gửi nhóm Zalo hoặc đăng Facebook.
        </p>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void exportPng('16:9')}
            className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white flex items-center justify-center gap-2 hover:bg-[#165B43]"
          >
            {busy === '16:9' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-[#C9A227]" />}
            Ảnh Sơ đồ Cây Ngang 16:9 (1920×1080)
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void exportPng('9:16')}
            className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FACC15] via-[#C9A227] to-[#A68217] px-4 text-xs font-extrabold text-[#071D15] flex items-center justify-center gap-2"
          >
            {busy === '9:16' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            Ảnh Dọc Zalo / Story 9:16 (1080×1920)
          </button>
        </div>
      </div>
    </div>
  );
}
