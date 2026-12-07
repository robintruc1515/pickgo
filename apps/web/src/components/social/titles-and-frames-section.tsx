'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Eye,
  Globe,
  Lock,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { getRarityMeta } from '@/lib/prestige-labels';
import { dispatchHonorReplay } from '@/lib/honor-reveal-logic';
import {
  computeFrameProgress,
  getFrameCatalogMeta,
  getFrameRarityLabelVi,
  PRESTIGE_FRAME_CATALOG,
  type PrestigeFrameKey,
} from '@/lib/prestige-frames';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import { GroupedTitleDetailSheet } from '@/components/prestige/GroupedTitleDetailSheet';
import {
  getRarityDotClass,
  getTitleCategoryGroup,
  groupEarnedTitles,
  localizeTitleName,
  type GroupedEarnedTitle,
} from '@/lib/prestige-vi';

interface FrameShowcaseItem {
  assetKey: PrestigeFrameKey;
  name: string;
  rarity: string;
  rarityLabel: string;
  description: string;
  unlockRequirement: string;
  shortHint: string;
  assetUrl: string | null;
  cssFallbackRing: string | null;
  isOwned: boolean;
  clubSharePct: number | null;
}

interface EarnedTitleItem {
  id: string;
  scopeType: 'global' | 'club';
  clubName: string | null;
  titleKey: string;
  titleName: string;
  category: string | null;
  rarity: string;
  iconAsset: string | null;
  awardedAt: string | null;
  reason: string | null;
}

const DARK_RARITY_PILL_STYLES: Record<string, string> = {
  common: 'border-slate-400/40 bg-slate-800/70 text-slate-200',
  uncommon: 'border-emerald-400/50 bg-emerald-950/75 text-emerald-200',
  rare: 'border-sky-400/55 bg-sky-950/75 text-sky-200',
  epic: 'border-purple-400/60 bg-purple-950/75 text-purple-200',
  legendary: 'border-[#C9A227]/75 bg-[#C9A227]/20 text-[#FDE68A]',
  mythic: 'border-rose-400/70 bg-rose-950/80 text-rose-200',
};

export function TitlesAndFramesSection({
  currentUserId,
  playerIds,
}: {
  currentUserId: string;
  playerIds: string[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const [titles, setTitles] = useState<EarnedTitleItem[]>([]);
  const [dbFrameMeta, setDbFrameMeta] = useState<
    Record<string, { name: string; rarity: string; description: string | null; assetUrl: string | null; cssFallbackRing: string | null }>
  >({});
  const [ownedKeys, setOwnedKeys] = useState<Set<string>>(() => new Set(['frame_default']));
  const [clubRarityMap, setClubRarityMap] = useState<Record<string, number>>({});
  const [careerStats, setCareerStats] = useState({
    matchesPlayed: 0,
    matchesWon: 0,
    championCount: 0,
    clubLegendCount: 0,
  });

  const [activeAssetKey, setActiveAssetKey] = useState<string | null>(null);
  const [previewFrameKey, setPreviewFrameKey] = useState<PrestigeFrameKey>('frame_default');
  const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
  const [userDisplayName, setUserDisplayName] = useState<string>('VĐV');
  const [featuredTitleId, setFeaturedTitleId] = useState<string | null>(null);
  const [cabinetVisibility, setCabinetVisibility] = useState<'public' | 'club_only' | 'private'>('club_only');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'tournament' | 'social_club'>('all');
  const [selectedTitleGroup, setSelectedTitleGroup] = useState<GroupedEarnedTitle<EarnedTitleItem> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [{ data: prof }, { data: activeFrameRow }, { data: frameDefs }, { data: myClubs }] =
      await Promise.all([
        supabase
          .from('profiles')
          .select('avatar_url, display_name, full_name, name, featured_title_award_id, trophy_cabinet_visibility')
          .eq('id', currentUserId)
          .single(),
        supabase
          .from('player_active_frame')
          .select('asset_key')
          .eq('user_id', currentUserId)
          .maybeSingle(),
        supabase
          .from('prestige_asset_definitions')
          .select('asset_key, name, rarity, description, asset_url, css_fallback_ring')
          .eq('asset_kind', 'avatar_frame')
          .eq('active', true),
        supabase
          .from('club_members')
          .select('club_id')
          .eq('user_id', currentUserId)
          .eq('status', 'active')
          .limit(1),
      ]);

    if (prof) {
      setUserAvatarUrl(prof.avatar_url ?? null);
      setUserDisplayName(prof.display_name || prof.full_name || prof.name || 'VĐV');
      setFeaturedTitleId(prof.featured_title_award_id);
      setCabinetVisibility(prof.trophy_cabinet_visibility);
    }

    const equipped = activeFrameRow?.asset_key ?? null;
    setActiveAssetKey(equipped);
    setPreviewFrameKey(
      equipped
        ? getFrameCatalogMeta(equipped).assetKey
        : 'frame_default',
    );

    const defMap: Record<
      string,
      { name: string; rarity: string; description: string | null; assetUrl: string | null; cssFallbackRing: string | null }
    > = {};
    for (const d of frameDefs ?? []) {
      defMap[d.asset_key] = {
        name: d.name,
        rarity: d.rarity,
        description: d.description,
        assetUrl: d.asset_url,
        cssFallbackRing: d.css_fallback_ring,
      };
    }
    setDbFrameMeta(defMap);

    // Optional club frame rarity %
    const primaryClubId = myClubs?.[0]?.club_id ?? null;
    if (primaryClubId) {
      const { data: clubMembers } = await supabase
        .from('club_members')
        .select('user_id')
        .eq('club_id', primaryClubId)
        .eq('status', 'active')
        .limit(300);
      const memberIds = (clubMembers ?? []).map((m) => m.user_id).filter(Boolean);
      if (memberIds.length > 0) {
        const { data: activeRows } = await supabase
          .from('player_active_frame')
          .select('asset_key')
          .in('user_id', memberIds);
        const counts = new Map<string, number>();
        for (const r of activeRows ?? []) {
          counts.set(r.asset_key, (counts.get(r.asset_key) ?? 0) + 1);
        }
        const pctMap: Record<string, number> = {};
        for (const [k, c] of counts.entries()) {
          pctMap[k] = Math.max(1, Math.round((c / memberIds.length) * 100));
        }
        setClubRarityMap(pctMap);
      }
    }

    if (playerIds.length === 0) {
      setTitles([]);
      setOwnedKeys(new Set(['frame_default']));
      setCareerStats({ matchesPlayed: 0, matchesWon: 0, championCount: 0, clubLegendCount: 0 });
      return;
    }

    const [{ data: awardRows }, { data: ownershipRows }, { data: statsRows }, { data: trophyRows }] =
      await Promise.all([
        supabase
          .from('title_awards')
          .select('id, scope_type, awarded_at, reason, clubs(name), title_definitions(key, name, category, rarity, icon_asset)')
          .in('player_id', playerIds)
          .eq('status', 'approved')
          .order('awarded_at', { ascending: false }),
        supabase
          .from('player_asset_ownership')
          .select('asset_key, prestige_asset_definitions(asset_key, asset_kind)')
          .in('player_id', playerIds)
          .eq('status', 'active'),
        supabase
          .from('v_player_career_stats')
          .select('matches_played, matches_won')
          .in('player_id', playerIds),
        supabase
          .from('trophy_awards')
          .select('id, placement')
          .in('player_id', playerIds)
          .eq('status', 'granted')
          .eq('placement', 1),
      ]);

    const mappedTitles: EarnedTitleItem[] = (awardRows ?? []).map((a) => {
      const def = a.title_definitions as unknown as {
        key?: string | null;
        name: string;
        category?: string | null;
        rarity: string;
        icon_asset: string | null;
      } | null;
      const club = a.clubs as unknown as { name: string } | null;
      const row = a as unknown as { award_note?: string | null };
      return {
        id: a.id,
        scopeType: a.scope_type,
        clubName: club?.name ?? null,
        titleKey: def?.key ?? '',
        titleName: localizeTitleName(def?.key, def?.name),
        category: def?.category ?? null,
        rarity: def?.rarity ?? 'common',
        iconAsset: def?.icon_asset ?? null,
        awardedAt: a.awarded_at,
        reason: row.award_note || a.reason,
      };
    });
    setTitles(mappedTitles);

    const owned = new Set<string>(['frame_default']);
    for (const r of ownershipRows ?? []) {
      const def = r.prestige_asset_definitions as unknown as {
        asset_key: string;
        asset_kind: string;
      } | null;
      if (def?.asset_kind === 'avatar_frame') {
        owned.add(def.asset_key);
      } else if (r.asset_key) {
        owned.add(r.asset_key);
      }
    }
    setOwnedKeys(owned);

    const totalPlayed = (statsRows ?? []).reduce(
      (sum, row) => sum + Number(row.matches_played ?? 0),
      0,
    );
    const totalWon = (statsRows ?? []).reduce(
      (sum, row) => sum + Number(row.matches_won ?? 0),
      0,
    );
    const champTitleCount = mappedTitles.filter(
      (t) => t.titleKey === 'champion' || t.titleKey === 'back_to_back',
    ).length;
    const clubLegendCount = mappedTitles.filter((t) => t.titleKey === 'club_legend').length;
    setCareerStats({
      matchesPlayed: totalPlayed,
      matchesWon: totalWon,
      championCount: Math.max((trophyRows ?? []).length, champTitleCount),
      clubLegendCount,
    });
  }, [currentUserId, playerIds, supabase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const catalogItems: FrameShowcaseItem[] = useMemo(() => {
    return PRESTIGE_FRAME_CATALOG.map((base) => {
      const db = dbFrameMeta[base.assetKey];
      const rarity = db?.rarity || base.rarity;
      return {
        assetKey: base.assetKey,
        name: base.name,
        rarity,
        rarityLabel: getFrameRarityLabelVi(rarity),
        description: base.description,
        unlockRequirement: base.unlockRequirement,
        shortHint: base.shortHint,
        assetUrl: db?.assetUrl ?? null,
        cssFallbackRing: db?.cssFallbackRing ?? null,
        isOwned: base.assetKey === 'frame_default' || ownedKeys.has(base.assetKey),
        clubSharePct: clubRarityMap[base.assetKey] ?? null,
      };
    });
  }, [clubRarityMap, dbFrameMeta, ownedKeys]);

  const previewItem = useMemo(
    () =>
      catalogItems.find((item) => item.assetKey === previewFrameKey) ?? catalogItems[0]!,
    [catalogItems, previewFrameKey],
  );

  const equippedKeyNormalized: PrestigeFrameKey = activeAssetKey
    ? getFrameCatalogMeta(activeAssetKey).assetKey
    : 'frame_default';

  const isPreviewEquipped = equippedKeyNormalized === previewItem.assetKey;
  const previewProgress = computeFrameProgress(previewItem.assetKey, {
    ...careerStats,
    isOwned: previewItem.isOwned,
  });

  const filteredTitles = useMemo(() => {
    if (scopeFilter === 'all') return titles;
    return titles.filter(
      (t) => getTitleCategoryGroup(t.titleKey, t.category) === scopeFilter,
    );
  }, [scopeFilter, titles]);

  const handleEquipFrame = async (assetKey: PrestigeFrameKey) => {
    if (!ownedKeys.has(assetKey) && assetKey !== 'frame_default') return;
    const targetKey = assetKey === 'frame_default' ? null : assetKey;
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.rpc('equip_prestige_frame', {
      p_asset_key: targetKey,
    });
    setBusy(false);
    if (error) {
      setMsg(`Lỗi đổi khung: ${error.message}`);
    } else {
      setActiveAssetKey(targetKey);
      setMsg(
        targetKey
          ? `Đã đeo khung ${getFrameCatalogMeta(targetKey).name} thành công!`
          : 'Đã chuyển về Nhôm Phay Tối Giản.',
      );
      router.refresh();
    }
  };

  const handleSetFeatured = async (awardId: string) => {
    const nextId = featuredTitleId === awardId ? null : awardId;
    setBusy(true);
    const { error } = await supabase.rpc('set_featured_title', { p_award_id: nextId });
    setBusy(false);
    if (!error) {
      setFeaturedTitleId(nextId);
      router.refresh();
    }
  };

  const handlePrivacyChange = async (vis: 'public' | 'club_only' | 'private') => {
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.rpc('update_trophy_privacy', { p_cabinet_visibility: vis });
    setBusy(false);
    if (error) {
      setMsg(`Không thể cập nhật quyền riêng tư: ${error.message}`);
    } else {
      setCabinetVisibility(vis);
      setMsg('Đã cập nhật quyền riêng tư Tủ Cúp!');
    }
  };

  const ownedCount = catalogItems.filter((f) => f.isOwned).length;

  return (
    <div className="space-y-4 rounded-2xl border border-[#C9A227]/30 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-bold text-[#0F3D2E]">
          <Crown className="h-4 w-4 text-[#C9A227]" />
          Danh hiệu &amp; Phòng Thử Khung
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
          {([
            { id: 'club_only', label: 'Cùng CLB', icon: Users },
            { id: 'public', label: 'Công khai', icon: Globe },
            { id: 'private', label: 'Riêng tư', icon: Lock },
          ] as const).map((opt) => {
            const Icon = opt.icon;
            const active = cabinetVisibility === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                onClick={() => void handlePrivacyChange(opt.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                  active ? 'bg-[#0F3D2E] text-white' : 'text-slate-600 hover:bg-white'
                }`}
              >
                <Icon className="h-3 w-3" />
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {msg && (
        <p className="rounded-xl bg-[#ECFDF5] px-3 py-1.5 text-xs font-semibold text-[#0F3D2E]">
          {msg}
        </p>
      )}

      {/* 1. Sân khấu Xem trước Trực tiếp (Live Preview-to-Unlock Stage) */}
      <div
        data-testid="frame-preview-stage"
        className="relative overflow-hidden rounded-2xl border border-[#C9A227]/45 p-4 text-white shadow-[0_14px_34px_rgba(7,29,21,0.32)]"
        style={{
          background:
            'radial-gradient(circle at 50% 26%, #165B43 0%, #0F3D2E 54%, #071D15 100%)',
        }}
      >
        {/* Subtle Champagne Backdrop Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-24 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-55 blur-2xl"
          style={{
            background:
              previewItem.rarity === 'mythic'
                ? 'radial-gradient(circle, rgba(200,30,58,0.45) 0%, rgba(201,162,39,0.35) 55%, transparent 100%)'
                : 'radial-gradient(circle, rgba(253,224,71,0.38) 0%, rgba(201,162,39,0.18) 60%, transparent 100%)',
          }}
        />

        {/* Top Badges */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
              DARK_RARITY_PILL_STYLES[previewItem.rarity] ?? DARK_RARITY_PILL_STYLES.common
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            {previewItem.rarityLabel}
          </span>

          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              isPreviewEquipped
                ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                : previewItem.isOwned
                  ? 'border border-[#C9A227]/50 bg-[#C9A227]/20 text-[#FDE68A]'
                  : 'border border-amber-300/45 bg-black/40 text-amber-200'
            }`}
          >
            {isPreviewEquipped ? (
              <>
                <CheckCircle2 className="h-3 w-3" />
                Đang đeo
              </>
            ) : previewItem.isOwned ? (
              <>
                <Sparkles className="h-3 w-3" />
                Đã mở khóa
              </>
            ) : (
              <>
                <Lock className="h-3 w-3" />
                Đang mặc thử
              </>
            )}
          </span>
        </div>

        {/* Live Large User Avatar Wearing Selected Frame (96-112px, unclipped) */}
        <div className="relative z-10 mt-5 flex flex-col items-center overflow-visible text-center">
          <div className="p-2 overflow-visible">
            <AvatarWithFrame
              src={userAvatarUrl}
              name={userDisplayName}
              size="showcase"
              frame={{
                key: previewItem.assetKey,
                name: previewItem.name,
                rarity: previewItem.rarity,
                asset_url: previewItem.assetUrl,
                css_ring_class: previewItem.cssFallbackRing,
              }}
              className="drop-shadow-[0_12px_24px_rgba(0,0,0,0.45)]"
            />
          </div>

          <h4 className="mt-3 text-[18px] font-extrabold tracking-tight text-white">
            {previewItem.name}
          </h4>

          {previewItem.clubSharePct !== null && (
            <p className="mt-0.5 text-[11px] font-bold text-[#FDE68A]">
              Chỉ {previewItem.clubSharePct}% thành viên CLB đang đeo khung này
            </p>
          )}

          <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-emerald-100/85">
            {previewItem.description}
          </p>
        </div>

        {/* Stage Action Area (min-h-[48px]) */}
        <div data-testid="frame-stage-action" className="relative z-10 mt-4 space-y-2">
          {previewItem.isOwned ? (
            <>
              {isPreviewEquipped ? (
                <div className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-emerald-400/45 bg-emerald-950/65 px-4 text-sm font-extrabold text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                  <span>Đang đeo khung này</span>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEquipFrame(previewItem.assetKey)}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] px-4 text-sm font-extrabold text-[#0F3D2E] shadow-[0_8px_20px_rgba(201,162,39,0.35)] transition hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>{busy ? 'Đang lưu...' : 'Đeo khung này'}</span>
                </button>
              )}

              {previewItem.assetKey !== 'frame_default' && (
                <button
                  type="button"
                  onClick={() =>
                    dispatchHonorReplay({
                      notificationId: null,
                      kind: 'title_award',
                      awardId: previewItem.assetKey,
                      titleName: previewItem.name,
                      rarity: previewItem.rarity,
                      clubName: 'PickGo Prestige',
                      reason: previewItem.description,
                      unlockedFrame: {
                        assetKey: previewItem.assetKey,
                        name: previewItem.name,
                        rarity: previewItem.rarity,
                        assetUrl: previewItem.assetUrl,
                      },
                      isReplay: true,
                    })
                  }
                  className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#C9A227]/45 bg-black/25 px-3 text-xs font-bold text-[#FDE68A] transition hover:bg-black/40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Xem lại khoảnh khắc vinh danh</span>
                </button>
              )}
            </>
          ) : (
            <div className="space-y-2 rounded-2xl border border-[#C9A227]/45 bg-black/35 p-3 text-left">
              <div className="flex items-start gap-2">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#FDE68A]" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
                    Điều kiện mở khóa vĩnh viễn
                  </p>
                  <p className="text-xs font-medium leading-snug text-white">
                    {previewItem.unlockRequirement}
                  </p>
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-100">
                  <span>{previewProgress.label}</span>
                  <span className="tabular-nums text-[#FDE68A]">{previewProgress.pct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#C9A227] to-[#FDE047] transition-all"
                    style={{ width: `${previewProgress.pct}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Lưới Chọn Đầy Đủ 7 Khung (Cả Đã mở & Chưa mở) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Bộ sưu tập Khung Avatar ({ownedCount}/{catalogItems.length} đã mở)
          </p>
          <span className="text-[11px] font-medium text-slate-500">
            Chạm để mặc thử
          </span>
        </div>

        <div
          data-testid="frame-catalog-grid"
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
        >
          {catalogItems.map((item) => {
            const isSelected = item.assetKey === previewItem.assetKey;
            const isEquipped = item.assetKey === equippedKeyNormalized;
            const tileProgress = computeFrameProgress(item.assetKey, {
              ...careerStats,
              isOwned: item.isOwned,
            });
            const rarityMeta = getRarityMeta(item.rarity);

            return (
              <button
                key={item.assetKey}
                type="button"
                data-testid={`frame-tile-${item.assetKey}`}
                onClick={() => setPreviewFrameKey(item.assetKey)}
                className={`relative flex flex-col items-center justify-between gap-2 overflow-visible rounded-2xl border px-2.5 pb-2.5 pt-2.5 text-center transition-all ${
                  isSelected
                    ? 'border-[#C9A227] bg-[#FFFDF5] ring-2 ring-[#C9A227]/40 shadow-sm'
                    : item.isOwned
                      ? 'border-slate-200 bg-white hover:border-[#0F3D2E]/45'
                      : 'border-slate-200/80 bg-slate-50/70 hover:border-[#C9A227]/60'
                }`}
              >
                {/* Dedicated top status row so badge never touches frame crown */}
                <div className="flex h-5 w-full items-center justify-end">
                  {isEquipped ? (
                    <span className="rounded-full bg-[#0F3D2E] px-2 py-0.5 text-[9px] font-extrabold text-white">
                      Đang đeo
                    </span>
                  ) : !item.isOwned ? (
                    <span
                      aria-label="Chưa mở khóa"
                      className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-xs"
                    >
                      <Lock className="h-3 w-3" />
                    </span>
                  ) : null}
                </div>

                {/* Mini 52px Avatar wearing real metallic frame */}
                <div className="p-1.5 overflow-visible">
                  <AvatarWithFrame
                    src={userAvatarUrl}
                    name={userDisplayName}
                    size="tile"
                    frame={{
                      key: item.assetKey,
                      name: item.name,
                      rarity: item.rarity,
                      asset_url: item.assetUrl,
                      css_ring_class: item.cssFallbackRing,
                    }}
                  />
                </div>

                <div className="w-full min-w-0 space-y-1">
                  <p className="line-clamp-2 text-[12px] font-bold leading-tight text-[#0F172A]">
                    {item.name}
                  </p>
                  <div className="flex items-center justify-center">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${rarityMeta.badgeClass}`}
                    >
                      {item.rarityLabel}
                    </span>
                  </div>
                </div>

                {!item.isOwned ? (
                  <div className="w-full space-y-1 pt-0.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#C9A227]"
                        style={{ width: `${tileProgress.pct}%` }}
                      />
                    </div>
                    <p className="truncate text-[10px] font-medium text-slate-500">
                      {item.shortHint}
                    </p>
                  </div>
                ) : (
                  <p className="text-[10px] font-semibold text-[#0F3D2E]">
                    {isEquipped ? 'Khung hiện tại' : 'Sẵn sàng đeo'}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bộ sưu tập Danh hiệu vĩnh viễn */}
      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Danh hiệu sở hữu vĩnh viễn ({groupEarnedTitles(filteredTitles, (t) => ({
              key: t.titleKey,
              name: t.titleName,
              category: t.category,
              rarity: t.rarity,
              scopeType: t.scopeType,
              clubName: t.clubName,
              awardedAt: t.awardedAt,
            })).length})
          </p>
          <div className="flex flex-wrap gap-1">
            {([
              { id: 'all', label: 'Tất cả' },
              { id: 'tournament', label: 'Giải đấu' },
              { id: 'social_club', label: 'Giao lưu & CLB' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                  scopeFilter === tab.id ? 'bg-[#0F3D2E] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredTitles.length === 0 ? (
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Eye className="h-3.5 w-3.5 text-slate-400" />
            Chưa có danh hiệu nào ở mục này.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {groupEarnedTitles(filteredTitles, (t) => ({
              key: t.titleKey,
              name: t.titleName,
              category: t.category,
              rarity: t.rarity,
              scopeType: t.scopeType,
              clubName: t.clubName,
              awardedAt: t.awardedAt,
            })).map((group) => {
              const latestItem = group.items[0]!;
              const isFeatured = group.items.some((it) => it.id === featuredTitleId);
              return (
                <div
                  key={group.groupKey}
                  className="flex flex-col justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedTitleGroup(group)}
                    className="flex flex-col items-start gap-2 text-left w-full"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F8F9FA] border border-slate-200/80">
                        <PickleballTitleIcon
                          titleKey={group.titleKey}
                          rarity={group.rarity}
                          size={20}
                        />
                      </span>
                      {group.count > 1 && (
                        <span className="rounded-full bg-[#C9A227] px-2 py-0.5 text-[10px] font-extrabold text-white">
                          ×{group.count}
                        </span>
                      )}
                    </div>
                    <div className="w-full min-w-0 space-y-1">
                      <p className="font-bold text-[#0F172A] line-clamp-2 leading-snug">
                        {group.titleName}
                      </p>
                      <p className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${getRarityDotClass(group.rarity)}`} />
                        <span className="truncate">{group.primaryScopeLabel}</span>
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSetFeatured(latestItem.id)}
                    title="Ghim làm Danh hiệu nổi bật"
                    className={`w-full rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      isFeatured ? 'bg-[#C9A227] text-[#0F172A]' : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    <Star className="inline h-3 w-3 mr-0.5" />
                    {isFeatured ? 'Đã ghim' : 'Ghim'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <GroupedTitleDetailSheet
        group={selectedTitleGroup}
        onClose={() => setSelectedTitleGroup(null)}
        extractInstance={(t) => ({
          id: t.id,
          scopeType: t.scopeType,
          clubName: t.clubName,
          awardedAt: t.awardedAt,
          reason: t.reason,
          titleKey: t.titleKey,
          titleName: t.titleName,
          rarity: t.rarity,
        })}
      />
    </div>
  );
}
