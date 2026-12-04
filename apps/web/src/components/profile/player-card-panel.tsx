'use client';

import { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Globe,
  Lock,
  Share2,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { resolveRankFromXp } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  renderPlayerCard9x16Blob,
  type PlayerCardBadgeItem,
  type PlayerCardTheme,
} from '@/lib/player-card-export';

export type CardVariant = PlayerCardTheme;
export type CardPrivacy = 'club_only' | 'private' | 'public';

interface PlayerCardPanelProps {
  profileId: string;
  displayName: string;
  avatarUrl?: string | null;
  clubName: string;
  clubSlug?: string | null;
  careerXp: number;
  tournamentsPlayed?: number;
  matchesWon: number;
  matchesPlayed: number;
  winRate: number;
  badgeCount?: number;
  badges?: PlayerCardBadgeItem[];
  skillTierLabel?: string | null;
  dominantHand?: string | null;
  playStyle?: string | null;
  isVerified?: boolean;
  sponsorName?: string | null;
  initialVariant: string;
  initialPrivacy: CardPrivacy;
  featuredTitle?: string | null;
}

function normalizeVariant(raw: string | null | undefined): CardVariant {
  if (raw === 'minimal' || raw === 'gold' || raw === 'classic') return raw;
  return 'classic';
}

function isChampionBadge(badge: PlayerCardBadgeItem): boolean {
  const hay = `${badge.name} ${badge.rarity ?? ''}`.toLowerCase();
  return hay.includes('vô địch') || hay.includes('mvp') || hay.includes('champion');
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'PG';
}

const VARIANT_META: Record<
  CardVariant,
  {
    label: string;
    subtitle: string;
    cardClass: string;
    textPrimary: string;
    textSecondary: string;
    statBg: string;
    pillBg: string;
  }
> = {
  classic: {
    label: 'Nordic Pine',
    subtitle: 'Mặc định',
    cardClass: 'bg-gradient-to-b from-[#0F3D2E] to-[#09241B] border border-[#C9A227]/35',
    textPrimary: 'text-white',
    textSecondary: 'text-emerald-100/75',
    statBg: 'bg-white/10 border-white/15',
    pillBg: 'bg-white/10 text-white border-white/15',
  },
  minimal: {
    label: 'Snow Minimal',
    subtitle: 'Sáng tối giản',
    cardClass:
      'bg-gradient-to-b from-[#F8F9FA] to-[#FFFFFF] border-2 border-[#0F3D2E] ring-1 ring-inset ring-[#C9A227]/60',
    textPrimary: 'text-[#0F172A]',
    textSecondary: 'text-[#64748B]',
    statBg: 'bg-[#0F3D2E]/[0.05] border-[#0F3D2E]/15',
    pillBg: 'bg-slate-100 text-[#0F172A] border-slate-200',
  },
  gold: {
    label: 'Champion Gold',
    subtitle: 'Vô địch',
    cardClass: 'bg-[#071D15] border border-[#C9A227]/50',
    textPrimary: 'text-white',
    textSecondary: 'text-amber-100/75',
    statBg: 'bg-[#C9A227]/15 border-[#C9A227]/30',
    pillBg: 'bg-[#C9A227]/20 text-amber-100 border-[#C9A227]/40',
  },
};

export function PlayerCardPanel({
  profileId,
  displayName,
  avatarUrl = null,
  clubName,
  clubSlug = null,
  careerXp,
  tournamentsPlayed = 0,
  matchesWon,
  matchesPlayed,
  winRate,
  badges = [],
  skillTierLabel = null,
  dominantHand = null,
  playStyle = null,
  isVerified = false,
  sponsorName = null,
  initialVariant,
  initialPrivacy,
  featuredTitle,
}: PlayerCardPanelProps) {
  const supabase = createClient();
  const [variant, setVariant] = useState<CardVariant>(() => normalizeVariant(initialVariant));
  const [privacy, setPrivacy] = useState<CardPrivacy>(initialPrivacy);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [exporting, setExporting] = useState<'share' | 'download' | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const rankInfo = resolveRankFromXp(careerXp);
  const hasChampionBadge = useMemo(() => badges.some(isChampionBadge), [badges]);
  const topBadges = useMemo(() => badges.slice(0, 3), [badges]);
  const meta = VARIANT_META[variant];
  const isLight = variant === 'minimal';
  const isRookie = matchesPlayed === 0;

  const handleSave = async (nextVariant: CardVariant, nextPrivacy: CardPrivacy) => {
    setVariant(nextVariant);
    setPrivacy(nextPrivacy);
    setSaving(true);
    setSavedFlag(false);
    try {
      await supabase.from('player_cards').upsert(
        {
          profile_id: profileId,
          variant: nextVariant,
          privacy_level: nextPrivacy,
        },
        { onConflict: 'profile_id' },
      );
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const buildBlob = async () => {
    return renderPlayerCard9x16Blob({
      variant,
      displayName,
      avatarUrl,
      clubName,
      clubSlug,
      seasonLabel: '❄️ 2026',
      rankLabel: rankInfo.label,
      rankLevel: rankInfo.level,
      skillTierLabel,
      dominantHand,
      playStyle,
      isVerified,
      tournamentsPlayed,
      matchesPlayed,
      matchesWon,
      winRate,
      topBadges,
      sponsorName,
    });
  };

  const triggerDownload = (blob: Blob) => {
    const slug = displayName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'player';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pickgo-player-card-${slug}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadHd = async () => {
    if (exporting) return;
    setExporting('download');
    setStatusNote(null);
    try {
      const blob = await buildBlob();
      if (!blob) {
        setStatusNote('Không thể tạo ảnh PNG trên trình duyệt này.');
        return;
      }
      triggerDownload(blob);
      setStatusNote('Đã lưu ảnh HD 1080×1920px!');
    } finally {
      setExporting(null);
    }
  };

  const handleShareNow = async () => {
    if (exporting) return;
    setExporting('share');
    setStatusNote(null);
    try {
      const blob = await buildBlob();
      if (!blob) {
        setStatusNote('Không thể tạo ảnh để chia sẻ.');
        return;
      }
      const file = new File([blob], 'pickgo-player-card.png', { type: 'image/png' });
      const canShareFiles =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }));

      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: `Player Card • ${displayName}`,
          text: `${displayName} — ${clubName} trên PickGo`,
        });
        setStatusNote('Đã mở hộp thoại chia sẻ!');
      } else {
        triggerDownload(blob);
        setStatusNote('Thiết bị chưa hỗ trợ chia sẻ file trực tiếp — đã tải ảnh PNG.');
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setStatusNote('Chia sẻ bị hủy hoặc không khả dụng.');
      }
    } finally {
      setExporting(null);
    }
  };

  const identitySub = [dominantHand, playStyle].filter(Boolean).join(' • ');

  return (
    <div className="space-y-4">
      {/* Variant Selector (3 Nordic Sporty Christmas themes) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
          <span>Chọn phong cách thẻ 9:16</span>
          {savedFlag && (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Check className="h-3.5 w-3.5" /> Đã lưu
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(['classic', 'minimal', 'gold'] as CardVariant[]).map((key) => {
            const item = VARIANT_META[key];
            const active = variant === key;
            const showSuggest = key === 'gold' && hasChampionBadge;
            return (
              <button
                key={key}
                type="button"
                disabled={saving}
                onClick={() => void handleSave(key, privacy)}
                className={cn(
                  'relative flex min-h-[48px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all',
                  active
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                {showSuggest && (
                  <span className="mb-0.5 rounded-full bg-[#C81E3A] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                    Gợi ý
                  </span>
                )}
                <span className="text-xs font-bold leading-tight">{item.label}</span>
                <span className="text-[10px] text-slate-500">{item.subtitle}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 9:16 Live Preview Card */}
      <div
        className={cn(
          'relative mx-auto flex aspect-[9/16] w-full max-w-[310px] flex-col justify-between overflow-hidden rounded-[28px] p-5 shadow-xl transition-colors',
          meta.cardClass,
          meta.textPrimary,
        )}
      >
        {/* Champion Gold top radial glow + Berry Crimson ribbon */}
        {variant === 'gold' && (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute -top-20 left-1/2 h-56 w-56 -translate-x-1/2 rounded-full bg-[#C9A227]/30 blur-2xl"
            />
            <div className="absolute inset-x-0 top-0 h-1.5 bg-[#C81E3A]" />
          </>
        )}

        {/* Pickleball Court Watermark (8% opacity) */}
        <svg
          aria-hidden
          viewBox="0 0 200 320"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.08]"
          fill="none"
        >
          <rect x="22" y="30" width="156" height="260" stroke="#C9A227" strokeWidth="1.5" />
          <line x1="22" y1="160" x2="178" y2="160" stroke="#C9A227" strokeWidth="1.5" />
          <line x1="22" y1="115" x2="178" y2="115" stroke="#C9A227" strokeWidth="1.2" />
          <line x1="22" y1="205" x2="178" y2="205" stroke="#C9A227" strokeWidth="1.2" />
          <line x1="100" y1="30" x2="100" y2="115" stroke="#C9A227" strokeWidth="1.2" />
          <line x1="100" y1="205" x2="100" y2="290" stroke="#C9A227" strokeWidth="1.2" />
        </svg>

        {/* LAYER 1: Header CLB */}
        <div className="relative z-10 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F3D2E] ring-1 ring-[#C9A227]/60">
                <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              </div>
              <span className="truncate text-[11px] font-extrabold uppercase tracking-[0.14em]">
                {clubName}
              </span>
            </div>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                isLight ? 'bg-[#0F3D2E] text-white' : 'bg-white/15 text-white',
              )}
            >
              ❄️ 2026
            </span>
          </div>
          <div className="h-px w-full bg-[#C9A227]/65" />
        </div>

        {/* LAYER 2: Portrait & Identity */}
        <div className="relative z-10 flex flex-col items-center text-center">
          <div className="relative mb-2.5">
            {avatarUrl ? (
              <img
                src={resolveMediaUrl(avatarUrl) ?? undefined}
                alt={displayName}
                className="h-24 w-24 rounded-full border-[3px] border-[#C9A227] object-cover shadow-md"
              />
            ) : (
              <div className="flex h-24 w-24 items-center justify-center rounded-full border-[3px] border-[#C9A227] bg-[#165B43] text-2xl font-black text-white shadow-md">
                {getInitials(displayName)}
              </div>
            )}
            {isVerified && (
              <span className="absolute -bottom-1 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-[#16A34A] px-2 py-0.5 text-[9px] font-bold text-white shadow">
                <ShieldCheck className="h-3 w-3" /> CLB xác thực
              </span>
            )}
          </div>

          <h4 className="mt-1 line-clamp-2 text-lg font-black tracking-tight">{displayName}</h4>
          {featuredTitle && (
            <p className="mt-0.5 text-[11px] font-semibold text-[#C9A227]">{featuredTitle}</p>
          )}

          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            <span className="rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[10px] font-extrabold text-[#0F172A]">
              {skillTierLabel || `${rankInfo.label} • Lv.${rankInfo.level}`}
            </span>
            {identitySub && (
              <span className={cn('text-[10px] font-medium', meta.textSecondary)}>
                {identitySub}
              </span>
            )}
          </div>
        </div>

        {/* LAYER 3: Career Stats (3 columns) */}
        <div
          className={cn(
            'relative z-10 grid grid-cols-3 gap-1.5 rounded-2xl border px-2 py-2.5 text-center',
            meta.statBg,
          )}
        >
          <div>
            <p className="text-base font-black tabular-nums leading-tight">{tournamentsPlayed}</p>
            <p className={cn('mt-0.5 text-[9px] font-semibold uppercase', meta.textSecondary)}>
              Giải đấu
            </p>
          </div>
          <div className="border-x border-current/15 px-1">
            <p className="text-base font-black tabular-nums leading-tight">
              {matchesWon}/{matchesPlayed}
            </p>
            <p className={cn('mt-0.5 text-[9px] font-semibold uppercase', meta.textSecondary)}>
              Thắng/Trận
            </p>
          </div>
          <div>
            <p
              className={cn(
                'font-black tabular-nums leading-tight',
                isRookie ? 'text-[11px] pt-0.5' : 'text-base',
              )}
            >
              {isRookie ? 'Tân binh CLB' : `${winRate}%`}
            </p>
            <p className={cn('mt-0.5 text-[9px] font-semibold uppercase', meta.textSecondary)}>
              Tỷ lệ thắng
            </p>
          </div>
        </div>

        {/* LAYER 4: Top 3 Badges */}
        <div className="relative z-10 flex flex-wrap items-center justify-center gap-1.5">
          {topBadges.length > 0 ? (
            topBadges.map((b) => {
              const champ = isChampionBadge(b);
              return (
                <span
                  key={b.id}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                    champ
                      ? 'border-[#C9A227] bg-[#C9A227]/20 text-[#C9A227]'
                      : meta.pillBg,
                  )}
                >
                  <span>{b.icon}</span>
                  <span className="max-w-[110px] truncate">{b.name}</span>
                </span>
              );
            })
          ) : (
            <span className={cn('text-[10px] italic', meta.textSecondary)}>
              Sẵn sàng chinh phục giải đấu 2026
            </span>
          )}
        </div>

        {/* LAYER 5: Footer Brand & QR */}
        <div className="relative z-10 flex items-center gap-2.5 border-t border-current/15 pt-2.5">
          <div className="grid h-10 w-10 shrink-0 grid-cols-3 gap-0.5 rounded-lg bg-white p-1.5">
            <span className="bg-[#0F3D2E]" />
            <span className="bg-transparent" />
            <span className="bg-[#0F3D2E]" />
            <span className="bg-transparent" />
            <span className="bg-[#0F3D2E]" />
            <span className="bg-[#0F3D2E]" />
            <span className="bg-[#0F3D2E]" />
            <span className="bg-[#0F3D2E]" />
            <span className="bg-transparent" />
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="truncate text-[10px] font-bold">Verified • PickGo</p>
            <p className={cn('truncate text-[9px]', meta.textSecondary)}>
              Lên sân, Kết nối & Giải đấu Pickleball
            </p>
            {sponsorName && (
              <p className="truncate text-[9px] font-bold text-[#C9A227]">
                Đồng hành: {sponsorName}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Privacy Selector */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-600">Quyền riêng tư thẻ</p>
        <div className="grid grid-cols-3 gap-2">
          {[
            { key: 'club_only' as const, label: 'CLB', icon: Users },
            { key: 'private' as const, label: 'Riêng tư', icon: Lock },
            { key: 'public' as const, label: 'Công khai', icon: Globe },
          ].map(({ key, label, icon: Icon }) => {
            const active = privacy === key;
            return (
              <button
                key={key}
                type="button"
                disabled={saving}
                onClick={() => void handleSave(variant, key)}
                className={cn(
                  'flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-all',
                  active
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2 Large Action Buttons (min-h-[48px]) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Button
          type="button"
          onClick={() => void handleShareNow()}
          disabled={exporting !== null}
          className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
        >
          <Share2 className="mr-2 h-4 w-4" />
          {exporting === 'share' ? 'Đang chuẩn bị...' : 'Chia sẻ ngay'}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => void handleDownloadHd()}
          disabled={exporting !== null}
          className="min-h-[48px] w-full rounded-xl border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
        >
          <Download className="mr-2 h-4 w-4" />
          {exporting === 'download' ? 'Đang xuất PNG...' : 'Lưu ảnh HD (PNG 9:16)'}
        </Button>
      </div>

      {statusNote && (
        <p className="text-center text-xs font-medium text-[#0F3D2E]">{statusNote}</p>
      )}
    </div>
  );
}
