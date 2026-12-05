'use client';

import { useState } from 'react';
import { Check, Download, Loader2, Send, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { publishClubPost } from '@/lib/social/club-post-share';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/AvatarWithFrame';
import { getRarityMeta } from '@/lib/prestige-labels';
import type { HonorRevealItem } from '@/lib/honor-reveal-logic';

type CardTheme = 'pine' | 'snow' | 'gold';

const THEME_CONFIG: Record<
  CardTheme,
  {
    label: string;
    bgStyle: string;
    canvasTop: string;
    canvasBottom: string;
    textMain: string;
    textSub: string;
    borderColor: string;
  }
> = {
  pine: {
    label: 'Nordic Pine',
    bgStyle: 'linear-gradient(165deg, #0F3D2E 0%, #071D15 100%)',
    canvasTop: '#0F3D2E',
    canvasBottom: '#071D15',
    textMain: '#FFFFFF',
    textSub: '#D1FAE5',
    borderColor: '#C9A227',
  },
  snow: {
    label: 'Snow Minimal',
    bgStyle: 'linear-gradient(165deg, #FFFFFF 0%, #ECFDF5 100%)',
    canvasTop: '#FFFFFF',
    canvasBottom: '#ECFDF5',
    textMain: '#0F3D2E',
    textSub: '#475569',
    borderColor: '#165B43',
  },
  gold: {
    label: 'Champion Gold',
    bgStyle: 'linear-gradient(165deg, #78350F 0%, #0F3D2E 55%, #071D15 100%)',
    canvasTop: '#78350F',
    canvasBottom: '#071D15',
    textMain: '#FEF08A',
    textSub: '#FDE68A',
    borderColor: '#FDE68A',
  },
};

export function HonorShare916Sheet({
  open,
  honor,
  playerName,
  playerAvatar,
  frame,
  currentUserId,
  onClose,
}: {
  open: boolean;
  honor: HonorRevealItem;
  playerName: string;
  playerAvatar: string | null;
  frame: AvatarFrameInfo | null;
  currentUserId: string;
  onClose: () => void;
}) {
  const supabase = createClient();
  const [theme, setTheme] = useState<CardTheme>('pine');
  const [exporting, setExporting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!open) return null;

  const cfg = THEME_CONFIG[theme];
  const rarityMeta = getRarityMeta(honor.rarity);

  const generatePngBlob = async (): Promise<Blob | null> => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 1080, 1920);
    grad.addColorStop(0, cfg.canvasTop);
    grad.addColorStop(1, cfg.canvasBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1920);

    // Pickleball court lines watermark
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.16)';
    ctx.lineWidth = 4;
    ctx.strokeRect(72, 160, 936, 1600);
    ctx.beginPath();
    ctx.moveTo(72, 960);
    ctx.lineTo(1008, 960);
    ctx.stroke();

    // Outer gold border
    ctx.strokeStyle = cfg.borderColor;
    ctx.lineWidth = 10;
    ctx.strokeRect(36, 36, 1008, 1848);

    // Club header
    ctx.fillStyle = cfg.borderColor;
    ctx.font = '800 38px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText((honor.clubName || 'PICKGO PICKLEBALL').toUpperCase(), 540, 140);

    // Rarity badge
    ctx.fillStyle = 'rgba(201, 162, 39, 0.22)';
    ctx.fillRect(300, 260, 480, 68);
    ctx.fillStyle = cfg.borderColor;
    ctx.font = '800 30px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(`★ ${rarityMeta.label.toUpperCase()}`, 540, 306);

    // Avatar circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(540, 620, 165, 0, Math.PI * 2);
    ctx.fillStyle = '#ECFDF5';
    ctx.fill();
    ctx.lineWidth = 18;
    ctx.strokeStyle = cfg.borderColor;
    ctx.stroke();
    ctx.clip();

    if (playerAvatar) {
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('avatar load failed'));
          img.src = playerAvatar;
        });
        ctx.drawImage(img, 375, 455, 330, 330);
      } catch {
        ctx.fillStyle = '#0F3D2E';
        ctx.font = '800 110px "Be Vietnam Pro", system-ui, sans-serif';
        ctx.fillText(playerName.slice(0, 2).toUpperCase(), 540, 660);
      }
    } else {
      ctx.fillStyle = '#0F3D2E';
      ctx.font = '800 110px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText(playerName.slice(0, 2).toUpperCase(), 540, 660);
    }
    ctx.restore();

    // Player Name
    ctx.fillStyle = cfg.textMain;
    ctx.font = '800 68px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(playerName, 540, 910);

    // Honor Title
    ctx.fillStyle = cfg.borderColor;
    ctx.font = '800 54px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(honor.titleName, 540, 1040, 900);

    // Unlocked Frame label
    if (honor.unlockedFrame?.name) {
      ctx.fillStyle = cfg.textSub;
      ctx.font = '600 34px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText(`Khung mở khóa: ${honor.unlockedFrame.name}`, 540, 1130, 900);
    }

    // Verified footer
    ctx.fillStyle = cfg.textSub;
    ctx.font = '600 32px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText('Sở hữu vĩnh viễn • Đã xác minh bởi PickGo', 540, 1680);
    ctx.fillStyle = cfg.borderColor;
    ctx.font = '800 34px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText('PICKGO • Lên sân, Kết nối & Giải đấu', 540, 1750);

    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
  };

  const handleDownloadOrShare = async () => {
    setExporting(true);
    setStatusMsg(null);
    try {
      const blob = await generatePngBlob();
      if (!blob) throw new Error('Không thể xuất ảnh');
      const file = new File([blob], `pickgo-vinh-danh-${honor.awardId.slice(0, 8)}.png`, {
        type: 'image/png',
      });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title: `PickGo Vinh Danh — ${honor.titleName}`,
          text: `${playerName} vừa đạt "${honor.titleName}" trên PickGo!`,
          files: [file],
        });
        setStatusMsg('Đã chia sẻ thẻ Vinh danh 9:16!');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        a.click();
        URL.revokeObjectURL(url);
        setStatusMsg('Đã lưu ảnh PNG 9:16 vào thiết bị!');
      }
    } catch {
      setStatusMsg('Đã sẵn sàng chia sẻ ảnh PNG 9:16.');
    } finally {
      setExporting(false);
    }
  };

  const handlePostToClubFeed = async () => {
    setPosting(true);
    setStatusMsg(null);
    try {
      let targetClubId = honor.clubId ?? null;
      if (!targetClubId) {
        const { data: mem } = await supabase
          .from('club_members')
          .select('club_id')
          .eq('user_id', currentUserId)
          .eq('status', 'active')
          .limit(1)
          .maybeSingle();
        targetClubId = mem?.club_id ?? null;
      }
      if (!targetClubId) {
        setStatusMsg('Hãy tham gia một CLB để đăng bài chúc mừng lên Tường nhà.');
        return;
      }
      const res = await publishClubPost(supabase, {
        clubId: targetClubId,
        postType: 'post',
        visibility: 'public_community',
        content: `🏆 Vừa nhận vinh danh "${honor.titleName}" (${rarityMeta.label})${
          honor.unlockedFrame ? ` cùng ${honor.unlockedFrame.name}` : ''
        } trên PickGo! Hẹn anh em kèo cuối tuần nhé 🏓✨`,
      });
      if (!res.ok) {
        setStatusMsg(`Không thể đăng bài: ${res.error}`);
      } else {
        setStatusMsg('Đã đăng thẻ chúc mừng lên Tường nhà CLB!');
      }
    } finally {
      setPosting(false);
    }
  };

  const isLight = theme === 'snow';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xuất Thẻ Vinh Danh 9:16"
      className="fixed inset-0 z-[60] flex flex-col justify-between bg-black/85 backdrop-blur-md px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      onClick={onClose}
    >
      <div
        className="mx-auto flex h-full w-full max-w-md flex-col justify-between"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between text-white">
          <span className="text-[15px] font-bold">Thẻ Vinh Danh 9:16 (Zalo / Story)</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng khung xuất thẻ 9:16"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 3 Theme Selector */}
        <div className="my-2 grid grid-cols-3 gap-1.5 rounded-xl bg-white/10 p-1">
          {(['pine', 'snow', 'gold'] as CardTheme[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTheme(t)}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                theme === t
                  ? 'bg-[#0F3D2E] text-[#FDE68A] border border-[#C9A227]/60'
                  : 'text-white/80 hover:bg-white/10'
              }`}
            >
              {THEME_CONFIG[t].label}
            </button>
          ))}
        </div>

        {/* 9:16 Preview Card */}
        <div className="flex flex-1 items-center justify-center min-h-0 py-1">
          <div
            className="relative flex h-[430px] w-[242px] flex-col justify-between overflow-hidden rounded-[24px] border-2 p-4 shadow-2xl transition-all"
            style={{
              background: cfg.bgStyle,
              borderColor: cfg.borderColor,
            }}
          >
            <div
              className="relative z-10 flex items-center justify-between border-b pb-2"
              style={{ borderColor: `${cfg.borderColor}55` }}
            >
              <span
                className="truncate text-[10px] font-extrabold uppercase tracking-widest"
                style={{ color: isLight ? '#0F3D2E' : '#FDE68A' }}
              >
                {honor.clubName || 'PICKGO CLUB'}
              </span>
              <span className="rounded-full bg-[#C81E3A] px-2 py-0.5 text-[10px] font-bold text-white">
                PickGo
              </span>
            </div>

            <div className="relative z-10 my-auto flex flex-col items-center text-center">
              <div className="mb-3 p-1.5 overflow-visible">
                <AvatarWithFrame
                  src={playerAvatar}
                  name={playerName}
                  size="xl"
                  frame={frame}
                />
              </div>
              <div
                className="text-[17px] font-extrabold leading-tight"
                style={{ color: cfg.textMain }}
              >
                {playerName}
              </div>
              <div
                className="mt-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase"
                style={{
                  borderColor: `${cfg.borderColor}80`,
                  color: isLight ? '#0F3D2E' : '#FDE68A',
                  backgroundColor: isLight ? '#ECFDF5' : 'rgba(201,162,39,0.2)',
                }}
              >
                ★ {rarityMeta.label}
              </div>
              <div
                className="mt-2.5 text-[15px] font-extrabold leading-snug"
                style={{ color: cfg.textMain }}
              >
                {honor.titleName}
              </div>
              {honor.unlockedFrame?.name && (
                <p
                  className="mt-1 text-[11px] font-medium"
                  style={{ color: cfg.textSub }}
                >
                  {honor.unlockedFrame.name}
                </p>
              )}
            </div>

            <div
              className="relative z-10 border-t pt-2 text-center"
              style={{ borderColor: `${cfg.borderColor}55` }}
            >
              <div
                className="text-[10px] font-extrabold"
                style={{ color: isLight ? '#0F3D2E' : '#FDE68A' }}
              >
                Verified • PickGo
              </div>
              <div className="text-[9px]" style={{ color: cfg.textSub }}>
                Sở hữu vĩnh viễn • Lên sân &amp; Giải đấu
              </div>
            </div>
          </div>
        </div>

        {statusMsg && (
          <p className="mb-2 rounded-xl bg-emerald-950/80 border border-emerald-400/40 px-3 py-2 text-center text-xs font-semibold text-emerald-200 flex items-center justify-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-[#FDE68A]" />
            {statusMsg}
          </p>
        )}

        {/* 2 One-Tap Share Buttons */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={posting}
            onClick={() => void handlePostToClubFeed()}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-[#C9A227]/50 bg-[#0F3D2E] px-3 text-[13px] font-bold text-white transition active:scale-95 disabled:opacity-60"
          >
            {posting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 text-[#FDE68A]" />}
            Đăng Tường nhà
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleDownloadOrShare()}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-[13px] font-extrabold text-[#071D15] transition active:scale-95 disabled:opacity-60"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Lưu / Chia sẻ Zalo
          </button>
        </div>
      </div>
    </div>
  );
}
