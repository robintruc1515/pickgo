'use client';

import React, { useState } from 'react';
import { Download, Image as ImageIcon, Loader2, Share2, X } from 'lucide-react';
import type { BracketMatchItem, BracketTeamItem } from '@/lib/draw/group-draw-types';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  buildBracketWingColumns,
  formatBracketParticipantBadge,
  isFestiveBracketTournament,
  resolveBracketCardTier,
  sanitizeBracketSlotLabel,
  type BracketCardTier,
} from '@/lib/bracket/premium-bracket';

export interface BracketExportModalProps {
  open: boolean;
  onClose: () => void;
  tournamentName: string;
  eventName: string;
  clubName: string | null;
  rngSeed: string | null;
  tournamentLogoUrl?: string | null;
  clubLogoUrl?: string | null;
  startDate?: string | null;
  teamSize?: number | null;
  categoryType?: string | null;
  isTeamBattle?: boolean;
  matches: BracketMatchItem[];
  teams: BracketTeamItem[];
}

function loadImageSafe(rawUrl: string | null | undefined): Promise<HTMLImageElement | null> {
  const url = resolveMediaUrl(rawUrl);
  if (!url || typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 3000);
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

function getCanvasScorePair(m: BracketMatchItem): { s1: string; s2: string } {
  if (!m.game_scores || m.game_scores.length === 0) return { s1: '—', s2: '—' };
  if (m.game_scores.length === 1) {
    return {
      s1: String(m.game_scores[0]!.team1_score),
      s2: String(m.game_scores[0]!.team2_score),
    };
  }
  const w1 = m.game_scores.filter((g) => g.team1_score > g.team2_score).length;
  const w2 = m.game_scores.filter((g) => g.team2_score > g.team1_score).length;
  return { s1: String(w1), s2: String(w2) };
}

function drawArenaBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spotY: number,
  isFestive: boolean,
) {
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, '#050D1E');
  bgGrad.addColorStop(0.5, '#0A1A3A');
  bgGrad.addColorStop(1, '#071329');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Center championship radial spotlight
  const spotGrad = ctx.createRadialGradient(w / 2, spotY, 20, w / 2, spotY, Math.max(w, h) * 0.45);
  spotGrad.addColorStop(0, 'rgba(245, 197, 66, 0.22)');
  spotGrad.addColorStop(0.45, 'rgba(99, 102, 241, 0.14)');
  spotGrad.addColorStop(1, 'rgba(5, 13, 30, 0)');
  ctx.fillStyle = spotGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle Pickleball court floor silhouette
  ctx.save();
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.12, h - 40);
  ctx.lineTo(w * 0.24, h - 180);
  ctx.lineTo(w * 0.76, h - 180);
  ctx.lineTo(w * 0.88, h - 40);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w / 2, h - 180);
  ctx.lineTo(w / 2, h - 40);
  ctx.stroke();
  ctx.restore();

  if (isFestive) {
    const pts = [
      [0.06, 0.08],
      [0.14, 0.15],
      [0.86, 0.14],
      [0.93, 0.08],
    ];
    for (const [rx, ry] of pts) {
      ctx.fillStyle = 'rgba(253, 230, 138, 0.65)';
      ctx.beginPath();
      ctx.arc(w * rx!, h * ry!, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Outer gold frame
  ctx.strokeStyle = 'rgba(245, 197, 66, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, w - 48, h - 48);
}

function drawTrophyIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#F5C542';
  ctx.strokeStyle = '#FFF7CC';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-14, -14);
  ctx.lineTo(14, -14);
  ctx.lineTo(11, 2);
  ctx.quadraticCurveTo(0, 11, -11, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillRect(-3, 7, 6, 8);
  ctx.fillRect(-10, 15, 20, 4);
  ctx.restore();
}

function drawTierPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  text: string,
  tier: BracketCardTier,
) {
  ctx.save();
  ctx.font = '800 15px "Be Vietnam Pro", system-ui, sans-serif';
  const tw = ctx.measureText(text).width + 36;
  const h = 28;
  const x = cx - tw / 2;

  ctx.beginPath();
  ctx.roundRect(x, y, tw, h, 14);
  if (tier === 'final') {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#C81E3A');
    g.addColorStop(1, '#7F0E22');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#F5C542';
  } else if (tier === 'semifinal') {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#1E88E5');
    g.addColorStop(1, '#0D47A1');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#7DD3FC';
  } else if (tier === 'third_place') {
    ctx.fillStyle = '#5C220E';
    ctx.strokeStyle = '#D4934A';
  } else {
    ctx.fillStyle = '#0E2448';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  }
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = tier === 'third_place' ? '#FDE68A' : '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y + h / 2 + 1);
  ctx.restore();
}

function drawCanvasMatchCard(
  ctx: CanvasRenderingContext2D,
  m: BracketMatchItem,
  x: number,
  y: number,
  w: number,
  h: number,
  tier: BracketCardTier,
  teamNameMap: Map<string, string>,
) {
  ctx.save();
  if (tier === 'final') {
    ctx.shadowColor = 'rgba(245, 197, 66, 0.45)';
    ctx.shadowBlur = 24;
  } else if (tier === 'semifinal') {
    ctx.shadowColor = 'rgba(56, 189, 248, 0.32)';
    ctx.shadowBlur = 16;
  } else if (tier === 'third_place') {
    ctx.shadowColor = 'rgba(212, 147, 74, 0.25)';
    ctx.shadowBlur = 14;
  }

  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 16);
  if (tier === 'final') {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#541118');
    g.addColorStop(1, '#1E080D');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#F5C542';
    ctx.lineWidth = 2.5;
  } else if (tier === 'semifinal') {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#0E2A56');
    g.addColorStop(1, '#071836');
    ctx.fillStyle = g;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2;
  } else if (tier === 'third_place') {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#2E1E16');
    g.addColorStop(1, '#1A120E');
    ctx.fillStyle = g;
    ctx.strokeStyle = 'rgba(212, 147, 74, 0.85)';
    ctx.lineWidth = 2;
  } else {
    ctx.fillStyle = 'rgba(11, 28, 56, 0.9)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.5;
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.stroke();

  // Header metadata
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = '800 13px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillStyle =
    tier === 'final' ? '#FDE68A' : tier === 'third_place' ? '#FDBA74' : '#BAE6FD';
  const code = m.bracket_meta?.match_code ?? `T${m.match_index}`;
  const headerLeft = `${code}${m.court_name ? ` · ${m.court_name}` : ''}`;
  ctx.fillText(headerLeft, x + 14, y + 24);

  const isDone = m.status === 'completed' || m.status === 'walkover';
  const statusStr = m.status === 'in_progress' ? 'Đang đấu' : isDone ? '✓ Xong' : 'Chờ đấu';
  ctx.textAlign = 'right';
  ctx.fillStyle = isDone ? '#86EFAC' : 'rgba(226, 232, 240, 0.72)';
  ctx.fillText(statusStr, x + w - 14, y + 24);

  // Team rows
  const { s1, s2 } = getCanvasScorePair(m);
  const labelA = sanitizeBracketSlotLabel(
    m.team1_id ? teamNameMap.get(m.team1_id) : m.bracket_meta?.source_label_a,
    'Chờ xác định',
  );
  const labelB = sanitizeBracketSlotLabel(
    m.team2_id ? teamNameMap.get(m.team2_id) : m.bracket_meta?.source_label_b,
    'Chờ xác định',
  );

  const rowH = 34;
  const row1Y = y + 36;
  const row2Y = y + 76;

  const drawRow = (ry: number, label: string, score: string, teamId: string | null) => {
    const isWinner = isDone && Boolean(teamId) && m.winner_id === teamId;
    const isLoser = isDone && Boolean(m.winner_id) && m.winner_id !== teamId;

    ctx.fillStyle = isWinner ? 'rgba(245, 197, 66, 0.16)' : 'rgba(255, 255, 255, 0.05)';
    ctx.beginPath();
    ctx.roundRect(x + 12, ry, w - 24, rowH, 8);
    ctx.fill();

    if (isWinner) {
      ctx.fillStyle = '#F5C542';
      ctx.fillRect(x + 12, ry + 4, 4, rowH - 8);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = tier === 'final' ? '700 17px "Be Vietnam Pro", system-ui, sans-serif' : '700 15px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillStyle = isLoser ? 'rgba(148, 163, 184, 0.7)' : '#FFFFFF';
    ctx.fillText(label.slice(0, 22), x + 24, ry + rowH / 2 + 1);

    // Recessed score box
    ctx.fillStyle = isWinner ? '#F5C542' : '#061126';
    ctx.beginPath();
    ctx.roundRect(x + w - 58, ry + 4, 40, rowH - 8, 6);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = isWinner ? '#050D1E' : '#FDE68A';
    ctx.font = '800 15px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(score, x + w - 38, ry + rowH / 2 + 1);
  };

  drawRow(row1Y, labelA, s1, m.team1_id);
  drawRow(row2Y, labelB, s2, m.team2_id);

  // Resolution / Champion footer
  if (tier === 'final' && isDone && m.winner_id) {
    const winnerName = sanitizeBracketSlotLabel(teamNameMap.get(m.winner_id), 'Đội vô địch');
    ctx.fillStyle = '#F5C542';
    ctx.beginPath();
    ctx.roundRect(x + 12, y + h - 34, w - 24, 24, 8);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#050D1E';
    ctx.font = '800 13px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(`🏆 VÔ ĐỊCH: ${winnerName.slice(0, 24)}`, x + w / 2, y + h - 22);
  } else if (m.resolution_note) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FDE68A';
    ctx.font = '700 12px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(m.resolution_note.slice(0, 34), x + w / 2, y + h - 14);
  }

  ctx.restore();
}

function drawCanvasElbowConnector(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cStart: string,
  cEnd: string,
) {
  ctx.save();
  const grad = ctx.createLinearGradient(x1, y1, x2, y2);
  grad.addColorStop(0, cStart);
  grad.addColorStop(1, cEnd);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = cEnd;
  ctx.shadowBlur = 10;

  const midX = (x1 + x2) / 2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(midX, y1);
  ctx.lineTo(midX, y2);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

export function BracketExportModal({
  open,
  onClose,
  tournamentName,
  eventName,
  clubName,
  rngSeed,
  tournamentLogoUrl = null,
  clubLogoUrl = null,
  startDate = null,
  teamSize = null,
  categoryType = null,
  isTeamBattle = false,
  matches,
  teams,
}: BracketExportModalProps) {
  const [busy, setBusy] = useState<'16:9' | '9:16' | null>(null);

  if (!open) return null;

  const teamNameMap = new Map(teams.map((t) => [t.id, t.name]));

  const exportPng = async (aspect: '16:9' | '9:16') => {
    setBusy(aspect);
    try {
      const w = aspect === '16:9' ? 1920 : 1080;
      const h = aspect === '16:9' ? 1080 : 1920;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const koMatches = matches.filter((m) => m.group_id === null);
      const layout = buildBracketWingColumns(koMatches);
      const isFestive = isFestiveBracketTournament(tournamentName, startDate);
      const badgeText = formatBracketParticipantBadge(teams, {
        teamSize,
        isTeamBattle,
        categoryType,
      });

      const logoImg =
        (await loadImageSafe(tournamentLogoUrl)) ?? (await loadImageSafe(clubLogoUrl));

      drawArenaBackdrop(ctx, w, h, aspect === '16:9' ? h * 0.48 : h * 0.28, isFestive);

      // Broadcast Header
      if (aspect === '16:9') {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'italic 900 40px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('SƠ ĐỒ THI ĐẤU', 64, 96);

        ctx.fillStyle = '#F5C542';
        ctx.beginPath();
        ctx.roundRect(64, 110, 196, 30, 6);
        ctx.fill();
        ctx.fillStyle = '#0A1628';
        ctx.font = '900 15px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('VÒNG KNOCK-OUT', 162, 126);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#BAE6FD';
        ctx.font = '600 18px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(eventName.slice(0, 42), 64, 166);

        // Center logo + tournament name
        if (logoImg) {
          const maxH = 92;
          const ratio = Math.min(maxH / logoImg.height, 220 / logoImg.width);
          const lw = logoImg.width * ratio;
          const lh = logoImg.height * ratio;
          ctx.drawImage(logoImg, w / 2 - lw / 2, 46, lw, lh);
        } else {
          drawTrophyIcon(ctx, w / 2, 86, 1.8);
        }
        ctx.textAlign = 'center';
        ctx.fillStyle = '#FDE68A';
        ctx.font = '800 20px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(tournamentName.slice(0, 48).toUpperCase(), w / 2, 168);

        // Right glass badge
        ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.strokeStyle = 'rgba(245, 197, 66, 0.7)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(w - 340, 66, 276, 46, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FDE68A';
        ctx.textBaseline = 'middle';
        ctx.font = '800 18px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(`👥 ${badgeText}`, w - 202, 90);
      } else {
        // 9:16 Header
        if (logoImg) {
          const maxH = 110;
          const ratio = Math.min(maxH / logoImg.height, 240 / logoImg.width);
          const lw = logoImg.width * ratio;
          const lh = logoImg.height * ratio;
          ctx.drawImage(logoImg, w / 2 - lw / 2, 56, lw, lh);
        } else {
          drawTrophyIcon(ctx, w / 2, 108, 2);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'italic 900 44px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText('SƠ ĐỒ THI ĐẤU', w / 2, 214);
        ctx.fillStyle = '#FDE68A';
        ctx.font = '800 22px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(tournamentName.slice(0, 42).toUpperCase(), w / 2, 252);
        ctx.fillStyle = '#BAE6FD';
        ctx.font = '600 19px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(`${eventName} · ${badgeText}`, w / 2, 286);
      }

      // Draw Tree
      if (aspect === '16:9') {
        const totalCols =
          layout.leftWingRounds.length + 1 + layout.rightWingRounds.length;
        const marginX = 72;
        const availW = w - marginX * 2;
        const colStep = availW / Math.max(1, totalCols);
        const cardW = Math.min(310, colStep - 44);
        const finalW = Math.min(350, colStep - 24);
        const cardH = 136;
        const finalH = 160;
        const topY = 230;
        const areaH = h - 320;

        const positions = new Map<string, { x: number; y: number; w: number; h: number }>();

        // Left Wing columns
        layout.leftWingRounds.forEach((col, cIdx) => {
          const cx = marginX + cIdx * colStep + colStep / 2;
          const x = cx - cardW / 2;
          const tier = col.matches[0]
            ? resolveBracketCardTier(col.matches[0], layout.finalRound)
            : 'early';
          const title = tier === 'semifinal' ? 'BÁN KẾT' : col.matches[0]?.bracket_meta?.round_name ?? `Vòng ${col.round}`;
          drawTierPill(ctx, cx, topY - 12, title.toUpperCase(), tier);

          const stepY = areaH / Math.max(1, col.matches.length);
          col.matches.forEach((m, mIdx) => {
            const y = topY + 34 + mIdx * stepY + Math.max(0, (stepY - cardH) / 2);
            positions.set(m.id, { x, y, w: cardW, h: cardH });
          });
        });

        // Center column (Final + 3rd place below)
        const centerColIdx = layout.leftWingRounds.length;
        const centerX = marginX + centerColIdx * colStep + colStep / 2;
        if (layout.finalMatch) {
          const fx = centerX - finalW / 2;
          const fy = topY + (layout.thirdPlaceMatch ? areaH * 0.14 : (areaH - finalH) / 2);
          drawTrophyIcon(ctx, centerX, fy - 42, 1.15);
          drawTierPill(ctx, centerX, fy - 24, 'CHUNG KẾT', 'final');
          positions.set(layout.finalMatch.id, { x: fx, y: fy + 10, w: finalW, h: finalH });

          if (layout.thirdPlaceMatch) {
            const ty = fy + finalH + 88;
            // Dashed separator line
            ctx.save();
            ctx.strokeStyle = 'rgba(245, 197, 66, 0.55)';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 6]);
            ctx.beginPath();
            ctx.moveTo(centerX, fy + finalH + 18);
            ctx.lineTo(centerX, ty - 34);
            ctx.stroke();
            ctx.restore();

            drawTierPill(ctx, centerX, ty - 28, 'TRANH HẠNG 3', 'third_place');
            positions.set(layout.thirdPlaceMatch.id, {
              x: centerX - (cardW * 0.96) / 2,
              y: ty + 6,
              w: cardW * 0.96,
              h: cardH,
            });
          }
        }

        // Right Wing columns
        layout.rightWingRounds.forEach((col, cIdx) => {
          const absIdx = centerColIdx + 1 + cIdx;
          const cx = marginX + absIdx * colStep + colStep / 2;
          const x = cx - cardW / 2;
          const tier = col.matches[0]
            ? resolveBracketCardTier(col.matches[0], layout.finalRound)
            : 'early';
          const title = tier === 'semifinal' ? 'BÁN KẾT' : col.matches[0]?.bracket_meta?.round_name ?? `Vòng ${col.round}`;
          drawTierPill(ctx, cx, topY - 12, title.toUpperCase(), tier);

          const stepY = areaH / Math.max(1, col.matches.length);
          col.matches.forEach((m, mIdx) => {
            const y = topY + 34 + mIdx * stepY + Math.max(0, (stepY - cardH) / 2);
            positions.set(m.id, { x, y, w: cardW, h: cardH });
          });
        });

        // Connectors
        for (let i = 0; i < layout.leftWingRounds.length - 1; i++) {
          const curr = layout.leftWingRounds[i]!;
          const next = layout.leftWingRounds[i + 1]!;
          curr.matches.forEach((src, idx) => {
            const dst =
              next.matches.find((c) => c.feeder_match1_id === src.id || c.feeder_match2_id === src.id) ??
              next.matches[Math.floor(idx / 2)];
            if (!dst) return;
            const p1 = positions.get(src.id);
            const p2 = positions.get(dst.id);
            if (p1 && p2) {
              drawCanvasElbowConnector(ctx, p1.x + p1.w, p1.y + p1.h / 2, p2.x, p2.y + p2.h / 2, '#38BDF8', '#38BDF8');
            }
          });
        }
        if (layout.finalMatch && layout.leftWingRounds.length > 0) {
          const sfCol = layout.leftWingRounds[layout.leftWingRounds.length - 1]!;
          const pF = positions.get(layout.finalMatch.id);
          if (pF) {
            sfCol.matches.forEach((m) => {
              const pS = positions.get(m.id);
              if (pS) {
                drawCanvasElbowConnector(ctx, pS.x + pS.w, pS.y + pS.h / 2, pF.x, pF.y + pF.h / 2, '#38BDF8', '#F5C542');
              }
            });
          }
        }
        if (layout.finalMatch && layout.rightWingRounds.length > 0) {
          const sfCol = layout.rightWingRounds[0]!;
          const pF = positions.get(layout.finalMatch.id);
          if (pF) {
            sfCol.matches.forEach((m) => {
              const pS = positions.get(m.id);
              if (pS) {
                drawCanvasElbowConnector(ctx, pF.x + pF.w, pF.y + pF.h / 2, pS.x, pS.y + pS.h / 2, '#F5C542', '#38BDF8');
              }
            });
          }
        }
        for (let i = 0; i < layout.rightWingRounds.length - 1; i++) {
          const inner = layout.rightWingRounds[i]!;
          const outer = layout.rightWingRounds[i + 1]!;
          outer.matches.forEach((src, idx) => {
            const dst =
              inner.matches.find((c) => c.feeder_match1_id === src.id || c.feeder_match2_id === src.id) ??
              inner.matches[Math.floor(idx / 2)];
            if (!dst) return;
            const pD = positions.get(dst.id);
            const pS = positions.get(src.id);
            if (pD && pS) {
              drawCanvasElbowConnector(ctx, pD.x + pD.w, pD.y + pD.h / 2, pS.x, pS.y + pS.h / 2, '#38BDF8', '#38BDF8');
            }
          });
        }

        // Draw cards on top of connectors
        koMatches.forEach((m) => {
          const pos = positions.get(m.id);
          if (!pos) return;
          const tier = resolveBracketCardTier(m, layout.finalRound);
          drawCanvasMatchCard(ctx, m, pos.x, pos.y, pos.w, pos.h, tier, teamNameMap);
        });
      } else {
        // 9:16 Vertical Esports Poster
        const finW = 540;
        const finH = 172;
        const finX = (w - finW) / 2;
        const finY = 390;

        if (layout.finalMatch) {
          drawTrophyIcon(ctx, w / 2, finY - 46, 1.3);
          drawTierPill(ctx, w / 2, finY - 26, 'CHUNG KẾT', 'final');
          drawCanvasMatchCard(ctx, layout.finalMatch, finX, finY + 12, finW, finH, 'final', teamNameMap);
        }

        const sfMatches = koMatches
          .filter((m) => resolveBracketCardTier(m, layout.finalRound) === 'semifinal')
          .sort((a, b) => (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));

        const sfY = finY + finH + 92;
        const sfW = 440;
        const sfH = 144;
        if (sfMatches.length > 0) {
          drawTierPill(ctx, w / 2, sfY - 38, 'BÁN KẾT', 'semifinal');
          sfMatches.slice(0, 2).forEach((m, idx) => {
            const sx = sfMatches.length === 1 ? (w - sfW) / 2 : idx === 0 ? 72 : w - 72 - sfW;
            if (layout.finalMatch) {
              ctx.save();
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 3;
              ctx.shadowColor = '#F5C542';
              ctx.shadowBlur = 10;
              ctx.beginPath();
              ctx.moveTo(sx + sfW / 2, sfY);
              ctx.lineTo(sx + sfW / 2, finY + finH + 34);
              ctx.lineTo(w / 2, finY + finH + 34);
              ctx.lineTo(w / 2, finY + finH + 12);
              ctx.stroke();
              ctx.restore();
            }
            drawCanvasMatchCard(ctx, m, sx, sfY, sfW, sfH, 'semifinal', teamNameMap);
          });
        }

        let nextY = sfY + sfH + 54;
        if (layout.thirdPlaceMatch) {
          drawTierPill(ctx, w / 2, nextY, 'TRANH HẠNG 3', 'third_place');
          drawCanvasMatchCard(
            ctx,
            layout.thirdPlaceMatch,
            (w - 500) / 2,
            nextY + 36,
            500,
            142,
            'third_place',
            teamNameMap,
          );
          nextY += 206;
        }

        const earlyMatches = koMatches
          .filter((m) => resolveBracketCardTier(m, layout.finalRound) === 'early')
          .sort((a, b) => (a.bracket_round ?? a.round) - (b.bracket_round ?? b.round) || (a.bracket_position ?? a.match_index) - (b.bracket_position ?? b.match_index));

        if (earlyMatches.length > 0 && nextY < h - 220) {
          const title = earlyMatches[0]?.bracket_meta?.round_name ?? 'VÒNG LOẠI SỚM';
          drawTierPill(ctx, w / 2, nextY, title.toUpperCase(), 'early');
          nextY += 40;
          const ew = 440;
          const eh = 132;
          earlyMatches.slice(0, 6).forEach((m, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const ex = col === 0 ? 72 : w - 72 - ew;
            const ey = nextY + row * (eh + 20);
            if (ey + eh < h - 90) {
              drawCanvasMatchCard(ctx, m, ex, ey, ew, eh, 'early', teamNameMap);
            }
          });
        }
      }

      // Footer
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
      ctx.font = '600 19px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText(
        `${clubName ? `${clubName.toUpperCase()} · ` : ''}PickGo Tournament OS${rngSeed ? ` · Seed: ${rngSeed}` : ''}`,
        w / 2,
        h - 46,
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-[#F5C542]/40 bg-gradient-to-b from-[#0A1A3A] to-[#050D1E] text-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <ImageIcon className="h-5 w-5 text-[#F5C542]" />
            Xuất ảnh Sơ đồ Cây HD
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-slate-300 hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-xs text-slate-300">
          Xuất ảnh PNG chuẩn <strong className="text-[#FDE68A]">Premium Sports Arena</strong> (đủ logo, đường nối phát sáng, tỷ số &amp; tên giải thực tế) để đăng Zalo hoặc Facebook.
        </p>

        <div className="space-y-2.5">
          <button
            type="button"
            data-testid="export-bracket-16x9-btn"
            disabled={busy !== null}
            onClick={() => void exportPng('16:9')}
            className="w-full min-h-[48px] rounded-2xl border border-sky-400/50 bg-[#0E2A56] px-4 text-xs font-extrabold text-white flex items-center justify-center gap-2 hover:bg-[#153B75]"
          >
            {busy === '16:9' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-[#38BDF8]" />}
            Ảnh Sơ đồ Cây Ngang 16:9 (1920×1080)
          </button>

          <button
            type="button"
            data-testid="export-bracket-9x16-btn"
            disabled={busy !== null}
            onClick={() => void exportPng('9:16')}
            className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FACC15] via-[#F5C542] to-[#D99B16] px-4 text-xs font-extrabold text-[#050D1E] flex items-center justify-center gap-2 shadow-[0_0_16px_rgba(245,197,66,0.35)]"
          >
            {busy === '9:16' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            Ảnh Dọc Zalo / Story 9:16 (1080×1920)
          </button>
        </div>
      </div>
    </div>
  );
}
