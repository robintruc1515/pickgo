'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  FireworksCanvas,
  type FireworksCanvasHandle,
} from '@/components/FireworksCanvas';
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
  resolveFormMomentumLabel,
  resolveSkillTierDisplay,
  type PlayerCardPodiumCounts,
  type PlayerCardRecentResult,
  type PlayerCardTrophyBadge,
} from '@/lib/player-card-collectible';
import {
  CARD_COLLECTION_ORDER,
  CARD_THEME_METADATA,
  evaluateRareCardUnlocks,
  formatClubRarityLabel,
  isRareCardKey,
  normalizeCardCollectionKey,
  normalizeRareCardProgressItem,
  resolveCardVisualSpec,
  type PlayerCardCollectionKey,
  type RareCardKey,
  type RareCardNewlyUnlockedItem,
  type RareCardProgressItem,
  type RareCardStatusPayload,
} from '@/lib/player-card/rare-card-themes';
import {
  renderPlayerCard9x16Blob,
  type PlayerCardBadgeItem,
} from '@/lib/player-card-export';

export type CardVariant = PlayerCardCollectionKey;
export type CardPrivacy = 'club_only' | 'private' | 'public';

export interface PlayerCardFormKpis {
  matches_played?: number;
  matches_won?: number;
  matches_lost?: number;
  win_rate_pct?: number;
  point_diff?: number;
  avg_points_for?: number;
  avg_points_against?: number;
  podium_seasons_count?: number;
  total_seasons_count?: number;
  gold_count?: number;
  silver_count?: number;
  bronze_count?: number;
}

interface PlayerCardPanelProps {
  profileId: string;
  primaryClubId?: string | null;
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
  initialOpenCard?: string | null;
  featuredTitle?: string | null;
  initialFormKpis?: PlayerCardFormKpis | null;
  initialRecentResults?: PlayerCardRecentResult[];
  initialFormMoodLabel?: string | null;
}

const DEFAULT_PODIUMS: PlayerCardPodiumCounts = { gold: 0, silver: 0, bronze: 0 };

const CELEBRATION_EMBERS = [
  { left: '12%', delay: '0s', size: 4 },
  { left: '26%', delay: '0.5s', size: 3 },
  { left: '42%', delay: '1.1s', size: 5 },
  { left: '58%', delay: '0.3s', size: 4 },
  { left: '74%', delay: '1.4s', size: 3 },
  { left: '86%', delay: '0.8s', size: 4 },
] as const;

export function PlayerCardPanel({
  profileId,
  primaryClubId = null,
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
  initialOpenCard = null,
  featuredTitle,
  initialFormKpis = null,
  initialRecentResults,
  initialFormMoodLabel = null,
}: PlayerCardPanelProps) {
  const uid = useId().replace(/:/g, '');
  const supabase = createClient();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rareFireworksRef = useRef<FireworksCanvasHandle | null>(null);

  const [variant, setVariant] = useState<CardVariant>(() =>
    normalizeCardCollectionKey(initialOpenCard || initialVariant),
  );
  const [privacy, setPrivacy] = useState<CardPrivacy>(initialPrivacy);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [exporting, setExporting] = useState<'share' | 'download' | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [rareCardsStatus, setRareCardsStatus] = useState<RareCardProgressItem[]>(() =>
    evaluateRareCardUnlocks({
      bestStreak: 0,
      matchesCount: matchesPlayed,
      winsCount: matchesWon,
      clutchWins: 0,
      morningAttendance: 0,
      totalAttendance: 0,
      championsCount: 0,
    }),
  );
  const [celebrationQueue, setCelebrationQueue] = useState<RareCardNewlyUnlockedItem[]>([]);
  const [markingCelebration, setMarkingCelebration] = useState(false);

  // Hydrated collectibles & form momentum
  const [prestigeTrophies, setPrestigeTrophies] = useState<PlayerCardTrophyBadge[]>([]);
  const [podiumCounts, setPodiumCounts] = useState<PlayerCardPodiumCounts>(() => ({
    gold: initialFormKpis?.gold_count ?? 0,
    silver: initialFormKpis?.silver_count ?? 0,
    bronze: initialFormKpis?.bronze_count ?? 0,
  }));
  const [formKpis, setFormKpis] = useState<PlayerCardFormKpis | null>(initialFormKpis);
  const [recentResults, setRecentResults] = useState<PlayerCardRecentResult[]>(
    () => (initialRecentResults ?? []).slice(-5),
  );
  const [formMoodLabel, setFormMoodLabel] = useState<string | null>(initialFormMoodLabel);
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

  // Interactive 3D tilt, glare & holo-angle state
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 25, holoDeg: 135, active: false });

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

      const [awardsRes, ownershipRes, formRes, rareRes] = await Promise.all([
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
        supabase.rpc('get_player_rare_card_status', {
          p_player_id: profileId,
          p_club_id: primaryClubId ?? null,
        }),
      ]);

      if (!active) return;

      const rarePayload = rareRes.data as unknown as RareCardStatusPayload | null;
      if (rarePayload?.cards && Array.isArray(rarePayload.cards)) {
        const normalizedCards = rarePayload.cards
          .map((row) => normalizeRareCardProgressItem(row as unknown as Record<string, unknown>))
          .filter((item): item is RareCardProgressItem => item !== null);
        if (normalizedCards.length > 0) {
          setRareCardsStatus(normalizedCards);
        }
        const rawNewly = Array.isArray(rarePayload.newly_unlocked)
          ? rarePayload.newly_unlocked.filter((n) => isRareCardKey(n.card_key))
          : normalizedCards
              .filter((c) => c.newly_unlocked)
              .map((c) => ({
                card_key: c.card_key,
                unlocked_at: c.unlocked_at ?? new Date().toISOString(),
                club_rarity_pct: c.club_rarity_pct,
                progress_label: c.progress_label,
              }));
        if (rawNewly.length > 0) {
          setCelebrationQueue(rawNewly);
        }
      }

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
        kpis?: PlayerCardFormKpis;
        status_card?: {
          tier_code?: PublicSkillTierCode | null;
          tier_name?: string | null;
          club_top_rank?: 1 | 2 | 3 | null;
          club_top_title?: string | null;
          form_last_5?: Array<{ result?: string }>;
          form_mood_label?: string | null;
        };
      } | null;

      if (formPayload?.kpis) {
        setFormKpis(formPayload.kpis);
        if (
          typeof formPayload.kpis.gold_count === 'number' ||
          typeof formPayload.kpis.silver_count === 'number' ||
          typeof formPayload.kpis.bronze_count === 'number'
        ) {
          setPodiumCounts({
            gold: formPayload.kpis.gold_count ?? 0,
            silver: formPayload.kpis.silver_count ?? 0,
            bronze: formPayload.kpis.bronze_count ?? 0,
          });
        }
      }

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
  }, [
    profileId,
    primaryClubId,
    primaryPlayerId,
    supabase,
    hydratedTierCode,
    hydratedTierLabel,
    hydratedTopHonor,
  ]);

  const { tierCode, tierLabel } = resolveSkillTierDisplay(
    hydratedTierCode ?? skillTierCode,
    hydratedTierLabel ?? skillTierLabel,
  );
  const theme = resolveCardVisualSpec(variant, tierCode);

  const rareProgressMap = useMemo(() => {
    const map = new Map<RareCardKey, RareCardProgressItem>();
    for (const item of rareCardsStatus) {
      map.set(item.card_key, item);
    }
    return map;
  }, [rareCardsStatus]);

  const activeRareProgress = isRareCardKey(variant)
    ? rareProgressMap.get(variant) ?? null
    : null;
  const isLockedPreview = Boolean(
    isRareCardKey(variant) && !activeRareProgress?.is_unlocked,
  );
  const unlockedRareCount = useMemo(
    () => rareCardsStatus.filter((c) => c.is_unlocked).length,
    [rareCardsStatus],
  );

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
  const effectiveMatchesPlayed = formKpis?.matches_played ?? matchesPlayed;
  const effectiveMatchesWon = formKpis?.matches_won ?? matchesWon;
  const effectiveMatchesLost =
    formKpis?.matches_lost ?? Math.max(0, effectiveMatchesPlayed - effectiveMatchesWon);
  const effectiveWinRate = formKpis?.win_rate_pct ?? winRate;
  const effectivePointDiff =
    typeof formKpis?.point_diff === 'number' ? formKpis.point_diff : null;
  const effectiveAvgFor =
    typeof formKpis?.avg_points_for === 'number' ? formKpis.avg_points_for : null;
  const effectiveAvgAgainst =
    typeof formKpis?.avg_points_against === 'number' ? formKpis.avg_points_against : null;
  const effectivePodiumSeasons = formKpis?.podium_seasons_count ?? 0;
  const effectiveTotalSeasons = formKpis?.total_seasons_count ?? tournamentsPlayed;
  const isRookie = effectiveMatchesPlayed === 0;

  const activeCelebration = celebrationQueue[0] ?? null;
  const activeCelebrationMeta = activeCelebration
    ? CARD_THEME_METADATA[activeCelebration.card_key]
    : null;
  const activeCelebrationSpec = activeCelebration
    ? resolveCardVisualSpec(activeCelebration.card_key, tierCode)
    : null;

  const handleCelebrationAction = async (selectUnlockedCard: boolean) => {
    if (!activeCelebration || markingCelebration) return;
    const targetKey = activeCelebration.card_key;
    setMarkingCelebration(true);
    try {
      await supabase.rpc('mark_rare_card_celebrated', {
        p_card_key: targetKey,
      });
      setCelebrationQueue((prev) => prev.slice(1));
      setRareCardsStatus((prev) =>
        prev.map((c) =>
          c.card_key === targetKey
            ? { ...c, newly_unlocked: false, celebrated_at: new Date().toISOString() }
            : c,
        ),
      );
      if (selectUnlockedCard) {
        await handleSave(targetKey, privacy);
      }
    } finally {
      setMarkingCelebration(false);
    }
  };

  const handleSave = async (nextVariant: CardVariant, nextPrivacy: CardPrivacy) => {
    setVariant(nextVariant);
    setPrivacy(nextPrivacy);
    setStatusNote(null);

    const nextLocked =
      isRareCardKey(nextVariant) && !(rareProgressMap.get(nextVariant)?.is_unlocked ?? false);
    if (nextLocked) {
      return;
    }

    setSaving(true);
    setSavedFlag(false);
    try {
      const { error } = await supabase.from('player_cards').upsert(
        {
          profile_id: profileId,
          variant: nextVariant,
          privacy_level: nextPrivacy,
        },
        { onConflict: 'profile_id' },
      );
      if (!error) {
        setSavedFlag(true);
        setTimeout(() => setSavedFlag(false), 1800);
      }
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
      tournamentsPlayed: effectiveTotalSeasons,
      matchesPlayed: effectiveMatchesPlayed,
      matchesWon: effectiveMatchesWon,
      matchesLost: effectiveMatchesLost,
      winRate: effectiveWinRate,
      pointDiff: effectivePointDiff,
      avgPointsFor: effectiveAvgFor,
      avgPointsAgainst: effectiveAvgAgainst,
      podiumSeasonsCount: effectivePodiumSeasons,
      totalSeasonsCount: effectiveTotalSeasons,
      topBadges: badges.slice(0, 3),
      trophies: displayedTrophies,
      podiumCounts,
      recentResults,
      formMoodLabel: momentumLabel,
      sponsorName,
      rareCardRarityPct: activeRareProgress?.club_rarity_pct ?? null,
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
    const ry = Number(((xPct - 0.5) * 20).toFixed(2));
    const rx = Number(((0.5 - yPct) * 20).toFixed(2));
    const holoDeg = Math.round(90 + xPct * 120 + (yPct - 0.5) * 45);
    setTilt({
      rx,
      ry,
      gx: Math.round(xPct * 100),
      gy: Math.round(yPct * 100),
      holoDeg,
      active: true,
    });
  };

  const resetTilt = () => {
    setTilt((prev) => ({ ...prev, rx: 0, ry: 0, holoDeg: 135, active: false }));
  };

  const frameLabelVi = equippedFrame?.name
    ? /^khung\s/i.test(equippedFrame.name.trim())
      ? equippedFrame.name.trim()
      : `Khung ${equippedFrame.name.trim()}`
    : null;
  const subIdentityParts = [handVi, frameLabelVi].filter(Boolean);

  return (
    <div className="space-y-4 font-[family-name:var(--font-be-vietnam-pro)]">
      {/* 1. 9-Card Collectible Album Strip (2 Base + 7 Unlockable Rare Cards) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
          <span>Bộ sưu tập Thẻ 9:16 ({unlockedRareCount}/7 mẫu hiếm)</span>
          {savedFlag && (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Check className="h-3.5 w-3.5" /> Đã lưu thẻ
            </span>
          )}
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1.5 snap-x snap-mandatory [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {CARD_COLLECTION_ORDER.map((cardKey) => {
            const meta = CARD_THEME_METADATA[cardKey];
            const prog = isRareCardKey(cardKey) ? rareProgressMap.get(cardKey) : null;
            const unlocked = !isRareCardKey(cardKey) || Boolean(prog?.is_unlocked);
            const selected = variant === cardKey;
            const currentVal = prog?.current_value ?? prog?.current ?? 0;
            const targetVal = prog?.target_value ?? prog?.target ?? meta.defaultTarget;

            return (
              <button
                key={cardKey}
                type="button"
                disabled={saving}
                onClick={() => void handleSave(cardKey, privacy)}
                className={cn(
                  'relative flex min-h-[44px] min-w-[94px] shrink-0 snap-start flex-col items-center justify-between rounded-xl border px-2 py-2 text-center transition-all',
                  selected
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-2 ring-[#0F3D2E]/30 shadow-xs'
                    : 'border-slate-200 bg-white hover:bg-slate-50',
                  !unlocked && !selected && 'opacity-85',
                )}
              >
                <div
                  style={{
                    background: meta.chipGradient,
                    borderColor: meta.chipBorder,
                  }}
                  className="relative flex h-9 w-9 items-center justify-center rounded-xl border text-base shadow-xs"
                >
                  <span>{meta.badgeEmoji}</span>
                  {!unlocked && (
                    <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-slate-900 text-amber-300 ring-1 ring-white">
                      <Lock className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>
                <span className="mt-1.5 line-clamp-1 text-[10.5px] font-extrabold text-slate-900">
                  {meta.shortName}
                </span>
                <span className="mt-0.5 text-[9.5px] font-semibold text-slate-500 tabular-nums">
                  {unlocked
                    ? meta.isRare
                      ? 'Đã mở'
                      : cardKey === 'tier_auto'
                        ? tierLabel
                        : 'Cơ bản'
                    : `${Math.min(currentVal, targetVal)}/${targetVal}`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Interactive 3D 9:16 Collectible Shield Card */}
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
            boxShadow: `0 24px 48px rgba(15,23,42,0.45), 0 0 28px ${theme.meta.glowColor}30`,
            transform: prefersReducedMotion
              ? undefined
              : `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            transition: tilt.active ? 'transform 80ms ease-out' : 'transform 360ms ease-out',
            transformStyle: 'preserve-3d',
          }}
          className="relative flex aspect-[9/16] w-full flex-col justify-between overflow-hidden rounded-[24px] p-4 select-none"
        >
          {/* Sculpted 2-Layer Chamfered Metallic Shield Frame SVG */}
          <svg
            aria-hidden
            viewBox="0 0 320 568"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
          >
            <defs>
              <linearGradient id={`shield-out-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={theme.outerBorder} />
                <stop offset="50%" stopColor={theme.innerBorder} />
                <stop offset="100%" stopColor={theme.outerBorder} />
              </linearGradient>
            </defs>
            <path
              d="M 28 8 L 292 8 L 312 28 L 312 536 L 288 558 L 160 563 L 32 558 L 8 536 L 8 28 Z"
              fill="none"
              stroke={`url(#shield-out-${uid})`}
              strokeWidth="2.8"
            />
            <path
              d="M 33 14 L 287 14 L 305 32 L 305 531 L 283 551 L 160 555 L 37 551 L 15 531 L 15 32 Z"
              fill="none"
              stroke={theme.innerBorder}
              strokeWidth="1"
              strokeOpacity="0.65"
            />
            <line
              x1="92"
              y1="8"
              x2="228"
              y2="8"
              stroke={theme.specularTop}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <polygon
              points="160,550 168,555 160,560 152,555"
              fill={theme.outerBorder}
            />
          </svg>

          {/* Champion / Epic top crimson accent */}
          {theme.isChampionGold && (
            <div className="pointer-events-none absolute inset-x-14 top-2 h-1 rounded-b-full bg-[#C81E3A]" />
          )}

          {/* Sunburst Rays behind Portrait (Tier 3/4 / Golden / Sunrise / Mythic) */}
          {theme.hasSunburst && (
            <div
              aria-hidden
              style={{
                background: `repeating-conic-gradient(from 0deg at 50% 28%, ${theme.accentHex}24 0deg 10deg, transparent 10deg 22deg)`,
              }}
              className={cn(
                'pointer-events-none absolute inset-0',
                !prefersReducedMotion && theme.meta.isRare && 'pickgo-fx-sunburst',
              )}
            />
          )}

          {/* Rare FX Layers */}
          {theme.meta.fxKind === 'embers' && (
            <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
              <div
                style={{
                  background:
                    'radial-gradient(ellipse at 50% 100%, rgba(249,115,22,0.36) 0%, transparent 65%)',
                }}
                className="absolute inset-x-0 bottom-0 h-56"
              />
              {!prefersReducedMotion &&
                [14, 28, 44, 62, 78, 88].map((leftPct, i) => (
                  <span
                    key={leftPct}
                    style={{
                      left: `${leftPct}%`,
                      bottom: `${10 + (i % 3) * 14}%`,
                      animationDelay: `${i * 0.45}s`,
                    }}
                    className="pickgo-fx-ember absolute h-1.5 w-1.5 rounded-full bg-orange-400 blur-[0.5px]"
                  />
                ))}
            </div>
          )}

          {theme.meta.fxKind === 'lightning' && (
            <svg
              aria-hidden
              viewBox="0 0 200 320"
              fill="none"
              className={cn(
                'pointer-events-none absolute inset-0 h-full w-full',
                !prefersReducedMotion && 'pickgo-fx-lightning',
              )}
            >
              <path
                d="M18 44 L36 74 L24 80 L44 116"
                stroke="#7DD3FC"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M184 52 L164 84 L176 90 L156 128"
                stroke="#38BDF8"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          )}

          {theme.meta.fxKind === 'carbon_100' && (
            <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(45deg, rgba(255,255,255,0.03) 0px, rgba(255,255,255,0.03) 2px, transparent 2px, transparent 10px)',
                }}
                className="absolute inset-0"
              />
              <span className="text-[112px] font-black tracking-tighter text-white/[0.06] select-none">
                100
              </span>
            </div>
          )}

          {theme.meta.fxKind === 'golden_laurel' && (
            <svg
              aria-hidden
              viewBox="0 0 200 320"
              fill="none"
              className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
            >
              {[0, 1, 2, 3, 4].map((step) => (
                <g key={step}>
                  <ellipse
                    cx={42 - step * 2}
                    cy={96 + step * 11}
                    rx="7"
                    ry="3"
                    transform={`rotate(-32 ${42 - step * 2} ${96 + step * 11})`}
                    stroke="#FDE047"
                    strokeWidth="1.1"
                  />
                  <ellipse
                    cx={158 + step * 2}
                    cy={96 + step * 11}
                    rx="7"
                    ry="3"
                    transform={`rotate(32 ${158 + step * 2} ${96 + step * 11})`}
                    stroke="#FDE047"
                    strokeWidth="1.1"
                  />
                </g>
              ))}
            </svg>
          )}

          {theme.meta.fxKind === 'frost' && (
            <svg
              aria-hidden
              viewBox="0 0 200 320"
              fill="none"
              className={cn(
                'pointer-events-none absolute inset-0 h-full w-full opacity-50',
                !prefersReducedMotion && 'pickgo-fx-frost',
              )}
            >
              <circle cx="28" cy="64" r="2.2" fill="#A5F3FC" />
              <circle cx="172" cy="70" r="2.5" fill="#67E8F9" />
              <circle cx="32" cy="215" r="2" fill="#CFFAFE" />
              <circle cx="168" cy="222" r="2.4" fill="#A5F3FC" />
            </svg>
          )}

          {theme.meta.fxKind === 'sunrise' && (
            <div
              aria-hidden
              style={{
                background:
                  'radial-gradient(circle at 50% 68%, rgba(253,186,116,0.34) 0%, rgba(251,113,133,0.14) 38%, transparent 68%)',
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

          {/* Dynamic Holographic Foil Layer (mix-blend-color-dodge + pointer angle) */}
          {theme.hasHolographic && (
            <div
              aria-hidden
              style={{
                background: `linear-gradient(${tilt.holoDeg}deg, rgba(34,211,238,0.28) 0%, rgba(167,139,250,0.24) 24%, rgba(244,114,182,0.22) 50%, rgba(250,204,21,0.2) 74%, rgba(52,211,153,0.28) 100%)`,
              }}
              className={cn(
                'pointer-events-none absolute inset-0 mix-blend-color-dodge',
                theme.isMythic && !prefersReducedMotion && 'pickgo-fx-holo',
              )}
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

          {/* Interactive Pointer Glare (mix-blend-overlay) + Periodic 4.5s Sweep */}
          <div
            aria-hidden
            style={{
              background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,${tilt.active ? 0.36 : 0.1}) 0%, transparent 56%)`,
            }}
            className="pointer-events-none absolute inset-0 z-20 mix-blend-overlay transition-opacity duration-200"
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
          <div className="relative z-10 flex flex-col items-center overflow-visible px-1 text-center">
            <div className="relative mb-2 p-2.5 overflow-visible">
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

          {/* LAYER 3: Glass Metallic Stat Strip (Tỷ lệ thắng • Hiệu số • Vinh danh) */}
          <div
            style={{
              background: theme.statBg,
              borderColor: theme.statBorder,
            }}
            className="relative z-10 mx-1 grid grid-cols-3 rounded-2xl border px-1.5 py-2 text-center backdrop-blur-xs"
          >
            <div className="px-0.5">
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8px] font-bold uppercase tracking-wide opacity-85"
              >
                Tỷ lệ thắng
              </p>
              <p
                style={{ color: theme.statValueColor }}
                className={cn(
                  'mt-0.5 font-black tabular-nums leading-tight',
                  isRookie ? 'text-[11px]' : 'text-base',
                )}
              >
                {isRookie ? 'Tân binh CLB' : `${effectiveWinRate}%`}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8.5px] font-semibold tabular-nums opacity-80"
              >
                {effectiveMatchesWon}T–{effectiveMatchesLost}B
              </p>
            </div>
            <div
              style={{ borderColor: theme.statBorder }}
              className="border-x px-0.5"
            >
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8px] font-bold uppercase tracking-wide opacity-85"
              >
                Hiệu số
              </p>
              <p
                style={{ color: theme.statValueColor }}
                className="mt-0.5 text-base font-black tabular-nums leading-tight"
              >
                {effectivePointDiff !== null
                  ? effectivePointDiff > 0
                    ? `+${effectivePointDiff}`
                    : `${effectivePointDiff}`
                  : `${effectiveMatchesPlayed} trận`}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8.5px] font-semibold tabular-nums opacity-80"
              >
                {effectiveAvgFor !== null && effectiveAvgAgainst !== null
                  ? `TB ${effectiveAvgFor}–${effectiveAvgAgainst}`
                  : `${effectiveMatchesPlayed} trận giải`}
              </p>
            </div>
            <div className="px-0.5">
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8px] font-bold uppercase tracking-wide opacity-85"
              >
                Vinh danh
              </p>
              <p
                style={{ color: theme.statValueColor }}
                className="mt-0.5 text-base font-black tabular-nums leading-tight"
              >
                {effectiveTotalSeasons > 0
                  ? `${effectivePodiumSeasons}/${effectiveTotalSeasons}`
                  : `${displayedTrophies.length}`}
              </p>
              <p
                style={{ color: theme.textSecondary }}
                className="text-[8.5px] font-semibold tabular-nums opacity-80"
              >
                🥇{podiumCounts.gold} 🥈{podiumCounts.silver} 🥉{podiumCounts.bronze}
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

          {/* LAYER 5: Footer Signature & QR (Clean on card face) */}
          <div className="relative z-10 mx-1 space-y-2 pb-0.5">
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
                  {theme.meta.isRare
                    ? `${theme.meta.badgeEmoji} ${theme.meta.title}`
                    : 'Xác thực PickGo'}
                </p>
                <p
                  style={{ color: theme.textSecondary }}
                  className="truncate text-[9px] opacity-85"
                >
                  {theme.meta.isRare
                    ? formatClubRarityLabel(activeRareProgress?.club_rarity_pct)
                    : 'Lên sân, Kết nối & Giải đấu Pickleball'}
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

      {/* 2b. Rare Card Rarity & Progress Strip below card */}
      {theme.meta.isRare && activeRareProgress && (
        <div
          data-testid="rare-card-progress-panel"
          className={cn(
            'rounded-2xl border p-3.5 space-y-2',
            isLockedPreview
              ? 'border-amber-200 bg-amber-50/70'
              : 'border-emerald-200 bg-[#ECFDF5]',
          )}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
            <span className="inline-flex items-center gap-1.5 text-[#0F172A]">
              {isLockedPreview ? (
                <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-[#0F3D2E] shrink-0" />
              )}
              <span>{theme.meta.rarityLabel}</span>
            </span>
            <span className="tabular-nums text-[#0F3D2E]">
              {Math.min(
                activeRareProgress.current_value ?? activeRareProgress.current,
                activeRareProgress.target_value ?? activeRareProgress.target,
              )}
              /{activeRareProgress.target_value ?? activeRareProgress.target} (
              {activeRareProgress.progress_pct ??
                Math.min(
                  100,
                  Math.round(
                    (Math.min(activeRareProgress.current, activeRareProgress.target) /
                      Math.max(1, activeRareProgress.target)) *
                      100,
                  ),
                )}
              %)
            </span>
          </div>
          <p className="text-xs font-semibold text-slate-700">
            {activeRareProgress.progress_label}
          </p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/80 border border-slate-200/70">
            <div
              style={{
                width: `${
                  activeRareProgress.progress_pct ??
                  Math.min(
                    100,
                    Math.round(
                      (Math.min(activeRareProgress.current, activeRareProgress.target) /
                        Math.max(1, activeRareProgress.target)) *
                        100,
                    ),
                  )
                }%`,
              }}
              className={cn(
                'h-full rounded-full transition-all',
                isLockedPreview ? 'bg-[#C9A227]' : 'bg-[#0F3D2E]',
              )}
            />
          </div>
          <p className="text-[11px] font-semibold text-slate-600">
            {formatClubRarityLabel(activeRareProgress.club_rarity_pct)}
          </p>
        </div>
      )}

      {/* 3-Beat Unlock Celebration Overlay when newly_unlocked = true */}
      {activeCelebration && activeCelebrationMeta && activeCelebrationSpec && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chúc mừng mở khóa thẻ hiếm"
          data-testid="rare-card-celebration-overlay"
          onClick={(e) => {
            if (prefersReducedMotion) return;
            if ((e.target as HTMLElement).closest('[data-no-firework-tap]')) return;
            rareFireworksRef.current?.launchBurstAt(e.clientX, e.clientY);
          }}
          className="fixed inset-0 z-[70] flex flex-col justify-between overflow-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white"
          style={{
            background:
              'radial-gradient(circle at 50% 34%, #165B43 0%, #0F3D2E 52%, #071D15 100%)',
          }}
        >
          {/* Layer z-0 & z-10: Twin Spotlights, Shockwave, Sunburst & Golden Embers */}
          {!prefersReducedMotion && (
            <>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
              >
                <div
                  className="pickgo-stage-spotlight-left absolute -top-24 -left-16 h-[560px] w-[220px] origin-top"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(253,230,138,0.34) 0%, rgba(201,162,39,0.14) 55%, transparent 100%)',
                    clipPath: 'polygon(42% 0%, 58% 0%, 100% 100%, 0% 100%)',
                  }}
                />
                <div
                  className="pickgo-stage-spotlight-right absolute -top-24 -right-16 h-[560px] w-[220px] origin-top"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(253,230,138,0.34) 0%, rgba(201,162,39,0.14) 55%, transparent 100%)',
                    clipPath: 'polygon(42% 0%, 58% 0%, 100% 100%, 0% 100%)',
                  }}
                />
                <div
                  className="pickgo-stage-sunburst absolute left-1/2 top-[38%] h-[620px] w-[620px] -translate-x-1/2 -translate-y-1/2"
                  style={{
                    background:
                      'repeating-conic-gradient(from 0deg, rgba(201,162,39,0.18) 0deg 10deg, transparent 10deg 24deg)',
                    maskImage:
                      'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.38) 46%, transparent 72%)',
                    WebkitMaskImage:
                      'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.38) 46%, transparent 72%)',
                  }}
                />
                {CELEBRATION_EMBERS.map((c, idx) => (
                  <span
                    key={idx}
                    style={{
                      left: c.left,
                      bottom: '10%',
                      width: c.size,
                      height: c.size,
                      animationDelay: c.delay,
                      boxShadow: '0 0 8px rgba(253,224,71,0.8)',
                    }}
                    className="pickgo-stage-ember pointer-events-none absolute rounded-full bg-[#FDE047]"
                  />
                ))}
              </div>
              <div aria-hidden className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
                <div className="pickgo-stage-shockwave absolute left-1/2 top-[41%] h-48 w-48 rounded-full border-2 border-[#FDE047]/80" />
              </div>
            </>
          )}

          {/* Layer z-20: Multi-Layer Canvas Fireworks */}
          <FireworksCanvas
            ref={rareFireworksRef}
            rarity={activeCelebrationMeta.rarityTier}
            kind="rare_card_unlock"
            reducedMotion={prefersReducedMotion}
            triggerKey={activeCelebration.card_key}
          />

          <div
            data-no-firework-tap="true"
            className="relative z-30 mx-auto flex w-full max-w-md items-center justify-between"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/50 bg-black/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#FDE047]" />
              Mở khóa thẻ mới
            </span>
            <button
              type="button"
              disabled={markingCelebration}
              onClick={() => void handleCelebrationAction(false)}
              aria-label="Đóng chúc mừng"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Beat 2: Animated Rare Card Emblem & Identity */}
          <div
            data-no-firework-tap="true"
            className="relative z-30 mx-auto my-auto flex w-full max-w-sm flex-col items-center text-center space-y-3"
          >
            <div
              style={{
                background: `linear-gradient(155deg, ${activeCelebrationSpec.bgStops[0]} 0%, ${activeCelebrationSpec.bgStops[1]} 52%, ${activeCelebrationSpec.bgStops[2]} 100%)`,
                borderColor: activeCelebrationSpec.outerBorder,
                boxShadow: `0 24px 60px rgba(0,0,0,0.65), 0 0 42px ${activeCelebrationMeta.glowColor}88`,
              }}
              className={cn(
                'flex aspect-[9/16] w-40 flex-col items-center justify-between rounded-3xl border-2 p-4',
                !prefersReducedMotion && 'pickgo-stage-card-reveal',
              )}
            >
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-white/85">
                PICKGO • 9:16
              </span>
              <span className="text-5xl leading-none">{activeCelebrationMeta.badgeEmoji}</span>
              <div className="space-y-1">
                <p className="text-xs font-black text-white">{activeCelebrationMeta.title}</p>
                <p className="text-[10px] font-semibold text-amber-200">
                  {activeCelebrationMeta.rarityLabel}
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <h3 className="text-xl font-extrabold text-white">
                {activeCelebrationMeta.badgeEmoji} {activeCelebrationMeta.title}
              </h3>
              <p className="text-xs font-medium text-emerald-100">
                {activeCelebration.progress_label || activeCelebrationMeta.unlockRequirement}
              </p>
              <p className="text-[11px] font-bold text-[#FDE68A]">
                {formatClubRarityLabel(activeCelebration.club_rarity_pct)}
              </p>
            </div>

            {!prefersReducedMotion && (
              <button
                type="button"
                onClick={() => rareFireworksRef.current?.triggerSalvoSequence()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#C9A227]/50 bg-black/35 px-3.5 py-1.5 text-xs font-bold text-[#FDE68A] backdrop-blur-md transition hover:bg-black/50 active:scale-[0.97]"
              >
                <span>🎆 Bắn lại pháo hoa</span>
              </button>
            )}
          </div>

          {/* Beat 3: Two Large Action Buttons */}
          <div
            data-no-firework-tap="true"
            className="relative z-30 mx-auto w-full max-w-md space-y-2.5"
          >
            <button
              type="button"
              disabled={markingCelebration}
              onClick={() => void handleCelebrationAction(true)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] px-4 text-sm font-extrabold text-[#0F3D2E] shadow-lg active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4" />
              <span>✨ Xem &amp; Chia sẻ thẻ ngay</span>
            </button>
            <button
              type="button"
              disabled={markingCelebration}
              onClick={() => void handleCelebrationAction(false)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white hover:bg-white/20 active:scale-[0.98]"
            >
              <span>Để sau</span>
            </button>
          </div>
        </div>
      )}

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
            ? `🔒 Cần mở khóa (${Math.min(activeRareProgress?.current ?? 0, activeRareProgress?.target ?? 1)}/${activeRareProgress?.target ?? 1})`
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
            ? 'Hoàn thành mốc để xuất PNG'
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
