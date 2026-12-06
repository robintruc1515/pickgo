'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Calendar, ExternalLink, MapPin, Share2, ShieldCheck, Users, X } from 'lucide-react';
import { TrophyMetallicSvg } from '@/components/prestige/PickleballTitleIcon';
import { formatMonthYearVi, getPlacementMeta, getTierViLabel } from '@/lib/prestige-vi';
import { getCanonicalCurrentPageUrl } from '@/lib/app-url';

export interface TournamentTrophyData {
  id: string;
  tournament_id?: string;
  tournament_slug?: string | null;
  tournament_name: string;
  tier_key?: string | null;
  tier_name?: string | null;
  placement: number;
  asset_key?: string | null;
  asset_name: string;
  asset_url?: string | null;
  rarity?: string | null;
  awarded_at?: string | null;
  club_name?: string | null;
  partner_name?: string | null;
}

interface TournamentTrophyCardProps {
  trophy: TournamentTrophyData;
  onSelect?: (trophy: TournamentTrophyData) => void;
}

export function TournamentTrophyCard({ trophy, onSelect }: TournamentTrophyCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const placementMeta = getPlacementMeta(trophy.placement);
  const tierLabel = getTierViLabel(trophy.tier_key, trophy.tier_name);
  const dateLabel = formatMonthYearVi(trophy.awarded_at);

  const metaParts = [
    trophy.club_name?.trim() ? `📍 ${trophy.club_name.trim()}` : null,
    dateLabel,
    trophy.partner_name ? `🤝 Đồng đội: ${trophy.partner_name}` : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={() => onSelect?.(trophy)}
      className={`w-full rounded-2xl border p-3.5 flex items-center gap-3.5 text-left shadow-sm transition hover:shadow-md active:scale-[0.99] ${placementMeta.cardClass}`}
    >
      <div className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-xl border border-[#C9A227]/30 bg-white/95 p-1.5 shadow-inner">
        {trophy.asset_url && !imgFailed ? (
          <img
            src={trophy.asset_url}
            alt={trophy.asset_name}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <TrophyMetallicSvg placement={trophy.placement} size={46} />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold tracking-wide ${placementMeta.badgeClass}`}
          >
            {placementMeta.label}
          </span>
          <span className="inline-flex items-center rounded-full border border-[#0F3D2E]/20 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#0F3D2E]">
            {tierLabel}
          </span>
        </div>

        <h4 className="text-base font-bold leading-snug text-[#0F3D2E] line-clamp-2">
          {trophy.tournament_name}
        </h4>

        <p className="text-[13px] font-medium text-slate-700 truncate">
          {trophy.asset_name}
        </p>

        {metaParts.length > 0 && (
          <p className="text-xs text-slate-500 truncate">{metaParts.join(' · ')}</p>
        )}
      </div>
    </button>
  );
}

interface TrophyCertificateSheetProps {
  trophy: TournamentTrophyData | null;
  playerName?: string | null;
  onClose: () => void;
}

export function TrophyCertificateSheet({
  trophy,
  playerName,
  onClose,
}: TrophyCertificateSheetProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  if (!trophy) return null;

  const placementMeta = getPlacementMeta(trophy.placement);
  const tierLabel = getTierViLabel(trophy.tier_key, trophy.tier_name);
  const fullDate = trophy.awarded_at
    ? new Date(trophy.awarded_at).toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : null;
  const standingsHref = trophy.tournament_slug
    ? `/live/${trophy.tournament_slug}`
    : trophy.tournament_id
      ? `/tournaments/${trophy.tournament_id}`
      : null;

  const handleShare = async () => {
    const text = `${playerName ? `${playerName} — ` : ''}${placementMeta.label} tại ${trophy.tournament_name} (${trophy.asset_name}) trên PickGo!`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `${placementMeta.label} · ${trophy.tournament_name}`,
          text,
          url: getCanonicalCurrentPageUrl(),
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setShareNote('Đã sao chép thông tin chứng nhận cúp!');
      }
    } catch {
      // User cancelled share dialog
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
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl border-t-4 border-[#C9A227]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${placementMeta.badgeClass}`}
            >
              {placementMeta.label}
            </span>
            <span className="inline-flex items-center rounded-full border border-[#0F3D2E]/20 bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F3D2E]">
              {tierLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chứng nhận cúp"
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-4 rounded-2xl border border-[#E6D5A7] bg-[#FFFDF5] p-3.5">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-white border border-[#C9A227]/25 p-2 shadow-sm">
            {trophy.asset_url && !imgFailed ? (
              <img
                src={trophy.asset_url}
                alt={trophy.asset_name}
                onError={() => setImgFailed(true)}
                className="h-full w-full object-contain"
              />
            ) : (
              <TrophyMetallicSvg placement={trophy.placement} size={50} />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold text-[#C9A227] uppercase tracking-wide">
              Chứng nhận Cúp Giải Đấu
            </p>
            <h3 className="text-base font-extrabold text-[#0F3D2E] leading-snug">
              {trophy.tournament_name}
            </h3>
            <p className="text-sm font-medium text-slate-700">{trophy.asset_name}</p>
          </div>
        </div>

        <div className="space-y-2 rounded-2xl bg-[#F8F9FA] p-3.5 text-xs text-slate-700">
          {playerName && (
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0F3D2E] shrink-0" />
              <span>
                VĐV được vinh danh: <strong className="text-[#0F172A]">{playerName}</strong>
              </span>
            </div>
          )}
          {trophy.club_name && (
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-[#0F3D2E] shrink-0" />
              <span>
                Đơn vị tổ chức: <strong className="text-[#0F172A]">{trophy.club_name}</strong>
              </span>
            </div>
          )}
          {trophy.partner_name && (
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#C9A227] shrink-0" />
              <span>
                Đồng đội: <strong className="text-[#0F172A]">{trophy.partner_name}</strong>
              </span>
            </div>
          )}
          {fullDate && (
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
              <span>Ngày trao cúp: {fullDate}</span>
            </div>
          )}
        </div>

        {shareNote && (
          <p className="text-center text-xs font-medium text-[#0F3D2E]">{shareNote}</p>
        )}

        <div className="space-y-2">
          {standingsHref && (
            <Link
              href={standingsHref}
              onClick={onClose}
              className="w-full min-h-[42px] rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] px-4 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1.5 hover:bg-[#D1FAE5] transition"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Xem BXH giải đấu
            </Link>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="flex-1 min-h-[44px] rounded-xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] px-4 text-xs font-extrabold text-[#0F3D2E] flex items-center justify-center gap-1.5"
            >
              <Share2 className="h-4 w-4" />
              Chia sẻ thành tích
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-5 text-xs font-bold text-white"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
