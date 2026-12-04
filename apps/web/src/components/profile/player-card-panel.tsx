'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Crown,
  Download,
  Globe,
  Lock,
  Medal,
  Share2,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import {
  MetallicRacketIcon,
  type ClubTopHonorData,
  type PublicSkillTierCode,
} from '@/components/skill/skill-badges';
import { localizeTitleName } from '@/lib/prestige-vi';
import {
  computeClubNameFontSize,
  computeNextMilestoneProgress,
  formatDominantHandVi,
  formatPlayerSerial,
  isChampionGoldUnlocked,
  normalizePlayerCardSkin,
  resolveCollectibleCardTheme,
  resolveFormMomentumLabel,
  resolveSkillTierDisplay,
  type PlayerCardPodiumCounts,
  type PlayerCardRecentResult,
  type PlayerCardSkin,
  type PlayerCardTrophyBadge,
} from '@/lib/player-card-collectible';
import {
  renderPlayerCard9x16Blob,
  type PlayerCardBadgeItem,
} from '@/lib/player-card-export';

export type CardVariant = PlayerCardSkin;
export type CardPrivacy = 'club_only' | 'private' | 'public';

interface PlayerCardPanelProps {
  profileId: string;
  primaryPlayerId?: string | null;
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
  skillTierCode?: PublicSkillTierCode | null;
  skillTierLabel?: string | null;
  clubTopHonors?: ClubTopHonorData[];
  equippedFrame?: AvatarFrameInfo | null;
  dominantHand?: string | null;
  playStyle?: string | null;
  isVerified?: boolean;
  sponsorName?: string | null;
  initialVariant: string;
  initialPrivacy: CardPrivacy;
  featuredTitle?: string | null;
}

const DEFAULT_PODIUMS: PlayerCardPodiumCounts = { gold: 0, silver: 0, bronze: 0 };

export function PlayerCardPanel({
  profileId,
  primaryPlayerId = null,
  displayName,
  avatarUrl = null,
  clubName,
  clubSlug = null,
  tournamentsPlayed = 0,
  matchesWon,
  matchesPlayed,
  winRate,
  badges = [],
  skillTierCode = null,
  skillTierLabel = null,
  clubTopHonors = [],
  equippedFrame = null,
  dominantHand = null,
  isVerified = false,
  sponsorName = null,
  initialVariant,
  initialPrivacy,
  featuredTitle,
}: PlayerCardPanelProps) {
  const supabase = createClient();
  const cardRef = useRef<HTMLDivElement | null>(null);

  const [variant, setVariant] = useState<CardVariant>(() => normalizePlayerCardSkin(initialVariant));
  const [privacy, setPrivacy] = useState<CardPrivacy>(initialPrivacy);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [exporting, setExporting] = useState<'share' | 'download' | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Hydrated collectibles & form momentum
  const [prestigeTrophies, setPrestigeTrophies] = useState<PlayerCardTrophyBadge[]>([]);
  const [podiumCounts, setPodiumCounts] = useState<PlayerCardPodiumCounts>(DEFAULT_PODIUMS);
  const [recentResults, setRecentResults] = useState<PlayerCardRecentResult[]>([]);
  const [formMoodLabel, setFormMoodLabel] = useState<string | null>(null);
  const [hydratedTierCode, setHydratedTierCode] = useState<PublicSkillTierCode | null>(
    skillTierCode,
  );
  const [hydratedTierLabel, setHydratedTierLabel] = useState<string | null>(skillTierLabel);
  const [hydratedTopHonor, setHydratedTopHonor] = useState<{
    top_rank: 1 | 2 | 3;
    title_label: string;
  } | null>(() =>
    clubTopHonors.length > 0
      ? {
          top_rank: clubTopHonors[0]!.top_rank,
          title_label: clubTopHonors[0]!.title_label,
        }
      : null,
  );

  // Interactive 3D tilt & glare state
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 25, active: false });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setPrefersReducedMotion(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrateCardCollectibles() {
      let pids: string[] = primaryPlayerId ? [primaryPlayerId] : [];
      if (pids.length === 0) {
        const { data: myPlayers } = await supabase
          .from('players')
          .select('id')
          .eq('profile_id', profileId);
        pids = (myPlayers ?? []).map((p) => p.id);
      }

      const [awardsRes, ownershipRes, formRes] = await Promise.all([
        pids.length > 0
          ? supabase
              .from('title_awards')
              .select('id, title_definitions(key, name, rarity)')
              .in('player_id', pids)
              .eq('status', 'approved')
              .order('awarded_at', { ascending: false })
              .limit(12)
          : Promise.resolve({ data: [] }),
        pids.length > 0
          ? supabase
              .from('player_asset_ownership')
              .select('asset_key, prestige_asset_definitions(asset_key, asset_kind, name, rarity, asset_url)')
              .in('player_id', pids)
              .eq('status', 'active')
              .limit(12)
          : Promise.resolve({ data: [] }),
        pids.length > 0
          ? supabase.rpc('get_player_personal_form_stats', {
              p_player_id: pids[0]!,
              p_club_id: null,
              p_time_scope: 'all',
            })
          : Promise.resolve({ data: null }),
      ]);

      if (!active) return;

      const items: PlayerCardTrophyBadge[] = [];
      const nextPodiums: PlayerCardPodiumCounts = { gold: 0, silver: 0, bronze: 0 };

      for (const row of ownershipRes.data ?? []) {
        const def = (row as {
          prestige_asset_definitions?: {
            asset_key?: string | null;
            asset_kind?: string | null;
            name?: string | null;
            rarity?: string | null;
            asset_url?: string | null;
          } | null;
        }).prestige_asset_definitions;
        if (!def || def.asset_kind !== 'trophy' || !def.name) continue;
        const key = def.asset_key ?? '';
        if (key.includes('gold')) nextPodiums.gold += 1;
        else if (key.includes('silver')) nextPodiums.silver += 1;
        else if (key.includes('bronze')) nextPodiums.bronze += 1;
        items.push({
          id: `trophy-${key}-${items.length}`,
          key,
          name: def.name,
          rarity: def.rarity ?? 'rare',
          assetUrl: def.asset_url ?? null,
          kind: 'trophy',
        });
      }

      for (const a of awardsRes.data ?? []) {
        const def = (a as {
          id: string;
          title_definitions?: {
            key?: string | null;
            name?: string | null;
            rarity?: string | null;
          } | null;
        }).title_definitions;
        if (!def?.name) continue;
        items.push({
          id: `title-${a.id}`,
          key: def.key ?? null,
          name: localizeTitleName(def.key, def.name),
          rarity: def.rarity ?? 'common',
          kind: 'title',
        });
      }

      setPrestigeTrophies(items);
      setPodiumCounts(nextPodiums);

      const formPayload = formRes.data as unknown as {
        status_card?: {
          tier_code?: PublicSkillTierCode | null;
          tier_name?: string | null;
          club_top_rank?: 1 | 2 | 3 | null;
          club_top_title?: string | null;
          form_last_5?: Array<{ result?: string }>;
          form_mood_label?: string | null;
        };
      } | null;

      if (formPayload?.status_card) {
        const sc = formPayload.status_card;
        if (!hydratedTierCode && sc.tier_code) setHydratedTierCode(sc.tier_code);
        if (!hydratedTierLabel && sc.tier_name) setHydratedTierLabel(sc.tier_name);
        if (!hydratedTopHonor && sc.club_top_rank && sc.club_top_title) {
          setHydratedTopHonor({
            top_rank: sc.club_top_rank,
            title_label: sc.club_top_title,
          });
        }
        const dots = (sc.form_last_5 ?? [])
          .map((d) => (d.result === 'W' ? 'W' : d.result === 'L' ? 'L' : null))
          .filter((d): d is PlayerCardRecentResult => d !== null)
          .slice(-5);
        setRecentResults(dots);
        if (sc.form_mood_label) setFormMoodLabel(sc.form_mood_label);
      }
    }

    void hydrateCardCollectibles();
    return () => {
      active = false;
    };
  }, [profileId, primaryPlayerId, supabase, hydratedTierCode, hydratedTierLabel, hydratedTopHonor]);

  const { tierCode, tierLabel } = resolveSkillTierDisplay(
    hydratedTierCode ?? skillTierCode,
    hydratedTierLabel ?? skillTierLabel,
  );
  const theme = resolveCollectibleCardTheme(variant, tierCode);

  const combinedUnlockItems = useMemo(
    () => [
      ...prestigeTrophies,
      ...badges.map((b) => ({ key: b.id, name: b.name, rarity: b.rarity ?? null })),
    ],
    [prestigeTrophies, badges],
  );
  const championUnlocked = useMemo(
    () => isChampionGoldUnlocked(combinedUnlockItems, podiumCounts),
    [combinedUnlockItems, podiumCounts],
  );
  const isLockedPreview = variant === 'gold' && !championUnlocked;

  const displayedTrophies = useMemo<PlayerCardTrophyBadge[]>(() => {
    if (prestigeTrophies.length > 0) return prestigeTrophies.slice(0, 3);
    return badges.slice(0, 3).map((b) => ({
      id: b.id,
      name: b.name,
      rarity: b.rarity ?? 'common',
      kind: 'badge',
    }));
  }, [prestigeTrophies, badges]);

  const milestone = useMemo(
    () => computeNextMilestoneProgress(matchesPlayed, tournamentsPlayed),
    [matchesPlayed, tournamentsPlayed],
  );
  const momentumLabel = useMemo(
    () => resolveFormMomentumLabel(recentResults, formMoodLabel),
    [recentResults, formMoodLabel],
  );

  const serialCode = useMemo(() => formatPlayerSerial(profileId), [profileId]);
  const handVi = useMemo(() => formatDominantHandVi(dominantHand), [dominantHand]);
  const clubFontPx = useMemo(() => computeClubNameFontSize(clubName, 'preview'), [clubName]);
  const isRookie = matchesPlayed === 0;

  const handleSave = async (nextVariant: CardVariant, nextPrivacy: CardPrivacy) => {
    setVariant(nextVariant);
    setPrivacy(nextPrivacy);
    setStatusNote(null);

    if (nextVariant === 'gold' && !championUnlocked) {
      return;
    }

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
      profileId,
      variant,
      displayName,
      avatarUrl,
      clubName,
      clubSlug,
      seasonLabel: '2026',
      skillTierCode: tierCode,
      skillTierLabel: tierLabel,
      topHonor: hydratedTopHonor,
      featuredTitle,
      equippedFrame,
      dominantHand,
      isVerified,
      tournamentsPlayed,
      matchesPlayed,
      matchesWon,
      winRate,
      topBadges: badges.slice(0, 3),
      trophies: displayedTrophies,
      podiumCounts,
      recentResults,
      formMoodLabel: momentumLabel,
      sponsorName,
    });
  };

  const triggerDownload = (blob: Blob) => {
    const slug =
      displayName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'player';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pickgo-the-vdv-${slug}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadHd = async () => {
    if (exporting || isLockedPreview) return;
    setExporting('download');
    setStatusNote(null);
    try {
      const blob = await buildBlob();
      if (!blob) {
        setStatusNote('Không thể tạo ảnh PNG trên trình duyệt này.');
        return;
      }
      triggerDownload(blob);
      setStatusNote('Đã lưu ảnh HD 1080×1920px sắc nét!');
    } finally {
      setExporting(null);
    }
  };

  const handleShareNow = async () => {
    if (exporting || isLockedPreview) return;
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
          title: `Thẻ VĐV • ${displayName}`,
          text: `${displayName} — ${tierLabel} • ${clubName} trên PickGo`,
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

  const handlePointerTilt = (clientX: number, clientY: number) => {
    if (prefersReducedMotion || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const yPct = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const ry = Number(((xPct - 0.5) * 18).toFixed(2));
    const rx = Number(((0.5 - yPct) * 18).toFixed(2));
    setTilt({
      rx,
      ry,
      gx: Math.round(xPct * 100),
      gy: Math.round(yPct * 100),
      active: true,
    });
  };

  const resetTilt = () => {
    setTilt((prev) => ({ ...prev, rx: 0, ry: 0, active: false }));
  };

  const subIdentityParts = [
    handVi,
    equippedFrame?.name ? `Khung ${equippedFrame.name}` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-4 font-[family-name:var(--font-be-vietnam-pro)]">
      {/* 1. 3-Tier Collectible Skin Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
          <span>Chất liệu thẻ sưu tầm 9:16</span>
          {savedFlag && (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Check className="h-3.5 w-3.5" /> Đã lưu
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave('classic', privacy)}
            className={cn(
              'flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all',
              variant === 'classic'
                ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            <span className="text-[11px] font-extrabold leading-tight">✨ Theo Bậc Vợt</span>
            <span className="mt-0.5 text-[10px] font-semibold text-slate-500">{tierLabel}</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave('minimal', privacy)}
            className={cn(
              'flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all',
              variant === 'minimal'
                ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] ring-1 ring-[#0F3D2E]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            <span className="text-[11px] font-extrabold leading-tight">❄️ Sáng Tối Giản</span>
            <span className="mt-0.5 text-[10px] font-semibold text-slate-500">Ngoài trời</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave('gold', privacy)}
            className={cn(
              'flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all',
              variant === 'gold'
                ? championUnlocked
                  ? 'border-[#C9A227] bg-[#FEF3C7]/70 text-[#92400E] ring-1 ring-[#C9A227]'
                  : 'border-amber-400 bg-amber-50/70 text-amber-900 ring-1 ring-amber-400'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            <span className="text-[11px] font-extrabold leading-tight">
              {championUnlocked ? '👑 Champion Gold' : '🔒 Vô địch'}
            </span>
            <span className="mt-0.5 text-[10px] font-semibold text-slate-500">
              {championUnlocked ? 'Đã mở khóa' : 'Xem trước'}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Interactive 3D 9:16 FIFA-Style Collectible Shield Card */}
      <div className="mx-auto w-full max-w-[324px]" style={{ perspective: '1000px' }}>
        <div
          ref={cardRef}
          onMouseMove={(e) => handlePointerTilt(e.clientX, e.clientY)}
          onMouseLeave={resetTilt}
          onTouchMove={(e) => {
            if (e.touches[0]) handlePointerTilt(e.touches[0].clientX, e.touches[0].clientY);
          }}
          onTouchEnd={resetTilt}
          style={{
            background: `linear-gradient(155deg, ${theme.bgStops[0]} 0%, ${theme.bgStops[1]} 52%, ${theme.bgStops[2]} 100%)`,
            transform: prefersReducedMotion
              ? undefined
              : `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            transition: tilt.active ? 'transform 80ms ease-out' : 'transform 360ms ease-out',
            transformStyle: 'preserve-3d',
          }}
          className="relative flex aspect-[9/16] w-full flex-col justify-between overflow-hidden rounded-[28px] p-3.5 shadow-[0_22px_45px_rgba(15,23,42,0.42)] select-none"
        >
          {/* Outer + Inner Chamfered Metallic Rim */}
          <div
            aria-hidden
            style={{
              borderColor: theme.outerBorder,
              boxShadow: `inset 0 1px 0 ${theme.specularTop}`,
            }}
            className="pointer-events-none absolute inset-1.5 rounded-[22px] border-2"
          />
          <div
            aria-hidden
            style={{ borderColor: theme.innerBorder }}
            className="pointer-events-none absolute inset-[9px] rounded-[19px] border opacity-50"
          />

          {/* Champion Gold top Berry Crimson accent */}
          {theme.isChampionGold && (
            <div className="pointer-events-none absolute inset-x-12 top-1.5 h-1 rounded-b-full bg-[#C81E3A]" />
          )}

          {/* Sunburst Rays behind Portrait (opacity 14%) */}
          {theme.hasSunburst && (
            <div
              aria-hidden
              style={{
                background: `repeating-conic-gradient(from 0deg at 50% 28%, ${theme.accentHex}24 0deg 10deg, transparent 10deg 22deg)`,
              }}
              className="pointer-events-none absolute inset-0"
            />
          )}

          {/* Hero Spotlight Glow */}
          <div
            aria-hidden
            style={{
              background: `radial-gradient(circle at 50% 28%, ${theme.spotlightColor} 0%, transparent 62%)`,
              opacity: theme.spotlightOpacity,
            }}
            className="pointer-events-none absolute inset-0"
          />

          {/* 7-Color Holographic Foil Layer (Vợt Bạch Kim tier_4) */}
          {theme.hasHolographic && (
            <div
              aria-hidden
              style={{
                background:
                  'linear-gradient(125deg, rgba(34,211,238,0.18) 0%, rgba(167,139,250,0.16) 28%, rgba(244,114,182,0.14) 55%, rgba(250,204,21,0.12) 78%, rgba(52,211,153,0.18) 100%)',
              }}
              className="pointer-events-none absolute inset-0 mix-blend-screen"
            />
          )}

          {/* Pickleball Court Watermark (8% opacity) */}
          <svg
            aria-hidden
            viewBox="0 0 200 320"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.08]"
            fill="none"
          >
            <rect x="24" y="34" width="152" height="252" stroke={theme.accentHex} strokeWidth="1.4" />
            <line x1="24" y1="160" x2="176" y2="160" stroke={theme.accentHex} strokeWidth="1.4" />
            <line x1="24" y1="115" x2="176" y2="115" stroke={theme.accentHex} strokeWidth="1.1" />
            <line x1="24" y1="205" x2="176" y2="205" stroke={theme.accentHex} strokeWidth="1.1" />
            <line x1="100" y1="34" x2="100" y2="115" stroke={theme.accentHex} strokeWidth="1.1" />
            <line x1="100" y1="205" x2="100" y2="286" stroke={theme.accentHex} strokeWidth="1.1" />
          </svg>

          {/* Interactive Pointer Glare + Periodic 4.5s Sweep */}
          <div
            aria-hidden
            style={{
              background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,${tilt.active ? 0.24 : 0.08}) 0%, transparent 56%)`,
            }}
            className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-200"
          />
          {!prefersReducedMotion && (
            <div
              aria-hidden
              className="pickgo-card-sweep pointer-events-none absolute -inset-y-16 left-0 z-20 w-16 bg-gradient-to-r from-transparent via-white/30 to-transparent"
            />
          )}

          {/* LAYER 1: Top Club Top Crown + Club Header (zero truncation) */}
          <div className="relative z-10 space-y-1.5 pt-0.5 px-1.5">
            {hydratedTopHonor && (
              <div className="flex justify-center">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227] bg-[#0F172A]/90 px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#FDE047] shadow">
                  <Crown className="h-3 w-3 text-[#FDE047]" />
                  {hydratedTopHonor.title_label}
                </span>
              </div>
            )}

            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <div
                  style={{ borderColor: theme.accentHex }}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border bg-[#0F3D2E] shadow-xs"
                >
                  <Sparkles className="h-3 w-3 text-[#FDE047]" />
                </div>
                <span
                  style={{ fontSize: `${clubFontPx}px`, color: theme.textPrimary }}
                  className="line-clamp-2 font-extrabold uppercase leading-tight tracking-[0.06em]"
                >
                  {clubName}
                </span>
              </div>
              <span
                style={{
                  background: theme.pillBg,
                  color: theme.pillText,
                  borderColor: theme.pillBorder,
                }}
                className="shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold tabular-nums"
              >
                {serialCode}
              </span>
            </div>
            <div
              style={{ backgroundColor: theme.innerBorder }}
              className="h-px w-full opacity-40"
            />
          </div>

          {/* LAYER 2: Hero Portrait with Prestige AvatarWithFrame */}
          <div className="relative z-10 flex flex-col items-center px-1 text-center">
            <div className="relative mb-2">
              <AvatarWithFrame
                src={avatarUrl}
                name={displayName}
                size="xl"
                frame={equippedFrame}
              />
              {isVerified && (
                <span className="absolute -bottom-1.5 left-1/2 flex -translate-x-1/2 items-center gap-0.5 whitespace-nowrap rounded-full border border-white/80 bg-[#16A34A] px-2 py-0.5 text-[8.5px] font-extrabold text-white shadow">
                  <ShieldCheck className="h-2.5 w-2.5" /> CLB xác thực
                </span>
              )}
            </div>

            <h4
              style={{ color: theme.textPrimary }}
              className="mt-1 line-clamp-2 text-[19px] font-black leading-tight tracking-tight"
            >
              {displayName}
            </h4>

            {featuredTitle && (
              <span
                style={{
                  borderColor: theme.accentHex,
                  background: theme.isLight ? '#FEF3C7' : 'rgba(201, 162, 39, 0.2)',
                  color: theme.isLight ? '#92400E' : '#FDE68A',
                }}
                className="mt-1 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold"
              >
                <Crown className="h-2.5 w-2.5" />
                {featuredTitle}
              </span>
            )}

            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1">
              <span
                style={{
                  background: theme.pillBg,
                  color: theme.pillText,
                  borderColor: theme.pillBorder,
                }}
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold shadow-xs"
              >
                <MetallicRacketIcon tierCode={tierCode} className="h-3.5 w-3.5" />
                <span>{tierLabel}</span>
                {hydratedTopHonor && <span>• {hydratedTopHonor.title_label}</span>}
              </span>
            </div>

            {subIdentityParts.length > 0 && (
              <p
                style={{ color: theme.textSecondary }}
                className="mt-1 text-[10px] font-semibold opacity-90"
              >
                {subIdentityParts.join(' • ')}
              </p>
            )}
          </div>

          {/* LAYER 3: Glass Metallic Stat Strip */}
          <div
            style={{
              background: theme.statBg,
              borderColor: theme.statBorder,
            }}
            className="relative z-10 mx-1 grid grid-cols-3 rounded-2xl border px-1.5 py-2 text-center backdrop-blur-xs"
          >
            <div>
              <p
                style={{ color: theme.statValueColor }}
                className="text-base font-black tabular-nums leading-tight"
              >
                {tournamentsPlayed}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="mt-0.5 text-[8.5px] font-bold uppercase tracking-wide opacity-85"
              >
                Giải đấu
              </p>
            </div>
            <div
              style={{ borderColor: theme.statBorder }}
              className="border-x px-1"
            >
              <p
                style={{ color: theme.statValueColor }}
                className="text-base font-black tabular-nums leading-tight"
              >
                {matchesWon}/{matchesPlayed}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="mt-0.5 text-[8.5px] font-bold uppercase tracking-wide opacity-85"
              >
                Thắng/Trận
              </p>
            </div>
            <div>
              <p
                style={{ color: theme.statValueColor }}
                className={cn(
                  'font-black tabular-nums leading-tight',
                  isRookie ? 'pt-0.5 text-[11px]' : 'text-base',
                )}
              >
                {isRookie ? 'Tân binh CLB' : `${winRate}%`}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="mt-0.5 text-[8.5px] font-bold uppercase tracking-wide opacity-85"
              >
                Tỷ lệ thắng
              </p>
            </div>
          </div>

          {/* LAYER 4: Chiến Tích (Tủ Cúp / Mốc tiến độ) & Phong Độ 5 Trận */}
          <div className="relative z-10 mx-1 space-y-2">
            {displayedTrophies.length > 0 ? (
              <div className="space-y-1">
                {(podiumCounts.gold > 0 || podiumCounts.silver > 0 || podiumCounts.bronze > 0) && (
                  <div className="flex items-center justify-center gap-2 text-[10px] font-extrabold">
                    {podiumCounts.gold > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[#FDE047]">
                        <Trophy className="h-3 w-3" /> {podiumCounts.gold} Vàng
                      </span>
                    )}
                    {podiumCounts.silver > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-slate-200">
                        <Medal className="h-3 w-3" /> {podiumCounts.silver} Bạc
                      </span>
                    )}
                    {podiumCounts.bronze > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-amber-400">
                        <Award className="h-3 w-3" /> {podiumCounts.bronze} Đồng
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-1">
                  {displayedTrophies.map((t) => (
                    <span
                      key={t.id}
                      style={{
                        background: theme.statBg,
                        borderColor: theme.statBorder,
                        color: theme.textPrimary,
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-bold"
                    >
                      {t.assetUrl ? (
                        <img
                          src={resolveMediaUrl(t.assetUrl) ?? t.assetUrl}
                          alt=""
                          className="h-3.5 w-3.5 object-contain"
                        />
                      ) : t.kind === 'title' ? (
                        <PickleballTitleIcon
                          titleKey={t.key}
                          rarity={t.rarity}
                          inverted={!theme.isLight}
                          size={13}
                        />
                      ) : (
                        <Trophy className="h-3 w-3 text-[#C9A227]" />
                      )}
                      <span className="max-w-[115px] truncate">{t.name}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div
                style={{
                  background: theme.statBg,
                  borderColor: theme.statBorder,
                }}
                className="rounded-xl border px-2.5 py-2 text-center"
              >
                <p
                  style={{ color: theme.textPrimary }}
                  className="text-[10px] font-bold"
                >
                  {milestone.label}
                </p>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/20">
                  <div
                    style={{
                      width: `${milestone.progressPct}%`,
                      backgroundColor: theme.accentHex,
                    }}
                    className="h-full rounded-full transition-all"
                  />
                </div>
              </div>
            )}

            {/* 5 Trận Gần Nhất Gems + Nhịp Phong Độ */}
            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center justify-center gap-1.5">
                {Array.from({ length: 5 }).map((_, idx) => {
                  const res = recentResults[idx];
                  return (
                    <span
                      key={idx}
                      className={cn(
                        'flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-extrabold shadow-xs',
                        res === 'W'
                          ? 'border-emerald-300 bg-[#16A34A] text-white'
                          : res === 'L'
                            ? 'border-rose-300 bg-[#C81E3A] text-white'
                            : 'border-white/20 bg-white/10 text-slate-400',
                      )}
                    >
                      {res === 'W' ? 'T' : res === 'L' ? 'B' : '–'}
                    </span>
                  );
                })}
                <span
                  style={{ color: theme.pillText }}
                  className="ml-1 text-[9.5px] font-bold"
                >
                  {momentumLabel}
                </span>
              </div>
            </div>
          </div>

          {/* LAYER 5: Locked Preview Banner OR Footer Signature & QR */}
          <div className="relative z-10 mx-1 space-y-2 pb-0.5">
            {isLockedPreview && (
              <div className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300/60 bg-black/75 px-2.5 py-1.5 text-center text-[10px] font-bold text-[#FEF08A] backdrop-blur-sm">
                <Lock className="h-3.5 w-3.5 shrink-0 text-[#FDE047]" />
                <span>Đạt Cúp Vô địch hoặc MVP để mở khóa xuất thẻ này</span>
              </div>
            )}

            <div
              style={{ borderColor: theme.innerBorder }}
              className="flex items-center gap-2.5 border-t border-opacity-40 pt-2"
            >
              <div className="grid h-9 w-9 shrink-0 grid-cols-3 gap-0.5 rounded-lg bg-white p-1.5 shadow-xs">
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
                <p
                  style={{ color: theme.textPrimary }}
                  className="truncate text-[10px] font-extrabold"
                >
                  Verified • PickGo
                </p>
                <p
                  style={{ color: theme.textSecondary }}
                  className="truncate text-[9px] opacity-85"
                >
                  Lên sân, Kết nối &amp; Giải đấu Pickleball
                </p>
                {sponsorName && (
                  <p
                    style={{ color: theme.accentHex }}
                    className="truncate text-[9px] font-bold"
                  >
                    Đồng hành: {sponsorName}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Privacy Selector */}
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

      {/* 4. Two Large Export / Share Actions (min-h-[48px]) */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Button
          type="button"
          onClick={() => void handleShareNow()}
          disabled={exporting !== null || isLockedPreview}
          className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
        >
          <Share2 className="mr-2 h-4 w-4" />
          {isLockedPreview
            ? 'Mở khóa Vô địch để chia sẻ'
            : exporting === 'share'
              ? 'Đang chuẩn bị...'
              : 'Chia sẻ ngay'}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => void handleDownloadHd()}
          disabled={exporting !== null || isLockedPreview}
          className="min-h-[48px] w-full rounded-xl border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-50"
        >
          <Download className="mr-2 h-4 w-4" />
          {isLockedPreview
            ? 'Cần đạt Cúp / MVP'
            : exporting === 'download'
              ? 'Đang xuất PNG...'
              : 'Lưu ảnh HD (1080×1920)'}
        </Button>
      </div>

      {statusNote && (
        <p className="text-center text-xs font-medium text-[#0F3D2E]">{statusNote}</p>
      )}
    </div>
  );
}
