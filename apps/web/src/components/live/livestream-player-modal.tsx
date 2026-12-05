'use client';

import { ExternalLink, Radio, Tv, X } from 'lucide-react';
import { parseLivestreamEmbed } from '@/lib/livestream-embed';

export interface LivestreamPlayerMatchInfo {
  team1Name: string;
  team2Name: string;
  status: string;
  servingSide?: 'a' | 'b' | null;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
  categoryName?: string | null;
  round?: number | null;
}

export function LivestreamPlayerModal({
  open,
  courtName,
  livestreamUrl,
  match,
  onClose,
}: {
  open: boolean;
  courtName: string;
  livestreamUrl: string | null;
  match?: LivestreamPlayerMatchInfo | null;
  onClose: () => void;
}) {
  if (!open || !livestreamUrl) return null;

  const embed = parseLivestreamEmbed(livestreamUrl);
  const externalLabel =
    embed.platform === 'youtube'
      ? 'Mở trên YouTube ↗'
      : embed.platform === 'facebook'
        ? 'Mở trên Facebook ↗'
        : 'Mở luồng phát gốc ↗';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="livestream-player-title"
      data-testid="livestream-player-modal"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-[#071D15] text-white border border-[#C9A227]/60 shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 bg-[#0F3D2E]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              <span>TRỰC TIẾP</span>
            </span>
            <h2
              id="livestream-player-title"
              className="text-sm sm:text-base font-extrabold text-[#FDE68A] truncate"
            >
              {courtName}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            data-testid="close-livestream-player-btn"
            aria-label="Đóng trình phát Livestream"
            className="w-9 h-9 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 16:9 Embedded Player */}
        <div className="p-3 sm:p-4 space-y-3">
          <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/15 shadow-inner">
            {embed.valid && !embed.externalOnly && embed.embedUrl ? (
              <iframe
                src={embed.embedUrl}
                title={`Livestream ${courtName}`}
                data-testid="livestream-player-iframe"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                className="absolute inset-0 w-full h-full border-0"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center gap-3">
                <Tv className="w-9 h-9 text-[#C9A227]" />
                <p className="text-xs sm:text-sm text-emerald-100 max-w-sm">
                  Nguồn phát này cần mở trực tiếp ở tab ngoài để xem đầy đủ chất lượng.
                </p>
                <a
                  href={embed.originalUrl || livestreamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-4 rounded-xl bg-[#C9A227] text-[#071D15] text-xs font-black inline-flex items-center gap-1.5"
                >
                  <Radio className="w-4 h-4" />
                  <span>{externalLabel}</span>
                </a>
              </div>
            )}
          </div>

          {/* Live Court Scoreboard Strip */}
          {match && (
            <div className="rounded-xl border border-[#C9A227]/40 bg-[#0F3D2E]/90 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-emerald-200/80">
                <span className="truncate">
                  {match.categoryName ? `${match.categoryName}` : 'Trận trên sân'}
                  {match.round ? ` • Vòng ${match.round}` : ''}
                </span>
                <span className="font-bold text-[#FDE68A] shrink-0">
                  {match.status === 'in_progress'
                    ? 'Đang đấu'
                    : match.status === 'calling'
                      ? 'Đang gọi sân'
                      : 'Sắp đấu'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      match.servingSide === 'a' ? 'bg-[#C9A227]' : 'bg-white/20'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold text-white truncate">
                    {match.team1Name}
                  </span>
                </div>
                <span className="font-mono text-sm sm:text-base font-black text-emerald-300 tabular-nums shrink-0">
                  {match.scores.map((s) => s.team1_score).join(' | ') || '0'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      match.servingSide === 'b' ? 'bg-[#C9A227]' : 'bg-white/20'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold text-white truncate">
                    {match.team2Name}
                  </span>
                </div>
                <span className="font-mono text-sm sm:text-base font-black text-amber-300 tabular-nums shrink-0">
                  {match.scores.map((s) => s.team2_score).join(' | ') || '0'}
                </span>
              </div>
            </div>
          )}

          {/* Secondary external launch button (helpful if Facebook restricts private embeds) */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-emerald-100/70">
              {embed.platform === 'facebook'
                ? 'Nếu video riêng tư không hiện trong khung, bấm mở trực tiếp:'
                : 'Xem toàn màn hình hoặc mở trực tiếp trên ứng dụng:'}
            </span>
            <a
              href={embed.originalUrl || livestreamUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="livestream-external-link"
              className="shrink-0 min-h-[38px] px-3 rounded-xl border border-[#C9A227]/60 bg-[#0F3D2E] hover:bg-[#165B43] text-[#FDE68A] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <span>{externalLabel}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
