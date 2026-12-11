import type {
  RotatingRankingMode,
  ScarExpenseItem,
  ScarRotationTopStandingItem,
  ScarSplitResult,
} from '@tournament-os/engine';

function drawRoundRect(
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

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

/**
 * Generates a 1080×1920 (9:16) Story-ready PNG summary card for a settled Scar Session
 * in Nordic Sporty Christmas styling (#0F3D2E, #165B43, #C9A227, #C81E3A).
 */
export async function renderScarSettlementCardPng(params: {
  sessionTitle: string;
  location?: string | null;
  playedDateLabel: string;
  totalMatches: number;
  expenseItems?: ScarExpenseItem[];
  split: ScarSplitResult;
  rotationTopStandings?: ScarRotationTopStandingItem[];
  rankingMode?: RotatingRankingMode | null;
  rankingModeLabel?: string | null;
}): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const font = '"Be Vietnam Pro", "Inter", system-ui, sans-serif';

  // Background gradient (Nordic Pine deep forest)
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#09241B');
  bg.addColorStop(0.35, '#0F3D2E');
  bg.addColorStop(1, '#081D16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle gold frame
  ctx.strokeStyle = 'rgba(201, 162, 39, 0.35)';
  ctx.lineWidth = 3;
  drawRoundRect(ctx, 42, 42, W - 84, H - 84, 42);
  ctx.stroke();

  // Header Badge
  ctx.fillStyle = 'rgba(201, 162, 39, 0.16)';
  drawRoundRect(ctx, 84, 96, 440, 56, 28);
  ctx.fill();
  ctx.fillStyle = '#F4D77B';
  ctx.font = `700 22px ${font}`;
  ctx.textAlign = 'left';
  ctx.fillText('GIAO LƯU KIẾM SẸO • PICKGO', 114, 132);

  // Session Title & Meta
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 50px ${font}`;
  ctx.fillText(params.sessionTitle.slice(0, 32), 84, 224);

  ctx.fillStyle = '#A7F3D0';
  ctx.font = `600 26px ${font}`;
  const metaText = [params.playedDateLabel, params.location || 'Sân CLB', `${params.totalMatches} trận`]
    .filter(Boolean)
    .join('  •  ');
  ctx.fillText(metaText.slice(0, 54), 84, 274);

  // Cost Summary Card
  ctx.fillStyle = '#FFFFFF';
  drawRoundRect(ctx, 84, 326, W - 168, 226, 32);
  ctx.fill();

  ctx.fillStyle = '#64748B';
  ctx.font = `700 22px ${font}`;
  ctx.fillText('TỔNG CHI PHÍ CHIA SÂN', 124, 382);

  ctx.fillStyle = '#0F3D2E';
  ctx.font = `900 62px ${font}`;
  ctx.fillText(formatVnd(params.split.totalCostVnd), 124, 456);

  ctx.fillStyle = '#475569';
  ctx.font = `600 24px ${font}`;
  const rateSummary =
    params.split.mode === 'even_fallback'
      ? `Không phát sinh sẹo • Chia đều ${params.split.participants.length} người`
      : `Tổng ${params.split.totalScars} sẹo  •  Đơn giá ~${formatVnd(params.split.costPerScarRoundedVnd)} / sẹo`;
  ctx.fillText(rateSummary, 124, 512);

  const hasTop3 = Boolean(params.rotationTopStandings && params.rotationTopStandings.length > 0);
  let boardY = 590;

  if (hasTop3) {
    const podiumY = 582;
    const podiumH = 228;
    ctx.fillStyle = 'rgba(201, 162, 39, 0.14)';
    drawRoundRect(ctx, 84, podiumY, W - 168, podiumH, 30);
    ctx.fill();
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#F4D77B';
    ctx.font = `800 22px ${font}`;
    ctx.fillText(
      params.rankingModeLabel
        ? `TOP 3 BXH CÁ NHÂN (${params.rankingModeLabel.toUpperCase()})`
        : 'TOP 3 BXH CÁ NHÂN (XOAY VÒNG)',
      120,
      podiumY + 42,
    );

    const top3 = params.rotationTopStandings!.slice(0, 3);
    top3.forEach((row, idx) => {
      const ry = podiumY + 62 + idx * 52;
      const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : '🥉';
      const slotTag = row.slotCode ? `[${row.slotCode}] ` : '';
      const diffTxt = row.pointDiff > 0 ? `+${row.pointDiff}` : `${row.pointDiff}`;
      const scoreLead =
        params.rankingMode === 'americano' && typeof row.pointsFor === 'number'
          ? `${row.pointsFor}đ • ${row.wins}T–${row.losses}B`
          : `${row.wins}T–${row.losses}B`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 23px ${font}`;
      ctx.fillText(`${medal} ${slotTag}${row.name.slice(0, 18)}`, 120, ry + 32);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#A7F3D0';
      ctx.font = `700 21px ${font}`;
      ctx.fillText(
        `${scoreLead} (HS ${diffTxt}) • ${row.totalScars} sẹo`,
        W - 120,
        ry + 32,
      );
    });

    boardY = podiumY + podiumH + 26;
  }

  // Main Board Card
  const boardH = 1760 - boardY;
  ctx.fillStyle = '#F8FAFC';
  drawRoundRect(ctx, 84, boardY, W - 168, boardH, 34);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 30px ${font}`;
  ctx.fillText('SỔ SẸO & PHÂN BỔ CHI PHÍ', 124, boardY + 66);

  const rowGap = hasTop3 ? 74 : 78;
  const maxRows = Math.max(6, Math.floor((boardH - 130) / rowGap));
  const visibleRows = params.split.participants.slice(0, maxRows);
  const rowStartY = boardY + 102;

  visibleRows.forEach((row, idx) => {
    const ry = rowStartY + idx * rowGap;
    ctx.fillStyle = '#FFFFFF';
    drawRoundRect(ctx, 114, ry, W - 228, 66, 20);
    ctx.fill();

    ctx.strokeStyle = row.totalScars === 0 ? 'rgba(15, 61, 46, 0.25)' : 'rgba(226, 232, 240, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Rank / Status pill
    ctx.fillStyle = row.totalScars === 0 ? '#ECFDF5' : '#FEF2F2';
    drawRoundRect(ctx, 132, ry + 13, 134, 40, 14);
    ctx.fill();

    ctx.fillStyle = row.totalScars === 0 ? '#0F3D2E' : '#C81E3A';
    ctx.font = `800 20px ${font}`;
    ctx.textAlign = 'center';
    ctx.fillText(row.totalScars === 0 ? '0 SẸO' : `${row.totalScars} SẸO`, 199, ry + 40);

    // Name
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 24px ${font}`;
    ctx.fillText(row.name.slice(0, 22), 286, ry + 42);

    // Amount
    ctx.textAlign = 'right';
    ctx.fillStyle = row.amountDueVnd === 0 ? '#16A34A' : '#0F3D2E';
    ctx.font = `800 26px ${font}`;
    ctx.fillText(row.amountDueVnd === 0 ? '0đ (Bất bại)' : formatVnd(row.amountDueVnd), W - 138, ry + 42);
  });

  if (params.split.participants.length > visibleRows.length) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748B';
    ctx.font = `600 22px ${font}`;
    ctx.fillText(
      `... và ${params.split.participants.length - visibleRows.length} người tham gia khác`,
      W / 2,
      boardY + boardH - 36,
    );
  }

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#C9A227';
  ctx.font = `700 24px ${font}`;
  ctx.fillText('PickGo • Chia chi phí sân bóng minh bạch theo trận giao lưu', W / 2, H - 102);

  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
