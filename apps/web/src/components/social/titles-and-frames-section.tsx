'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Crown, Eye, Globe, Lock, Shield, Sparkles, Star, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Badge } from '@/components/ui/badge';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { getRarityMeta } from '@/lib/prestige-labels';
import { dispatchHonorReplay } from '@/lib/honor-reveal-logic';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import { GroupedTitleDetailSheet } from '@/components/prestige/GroupedTitleDetailSheet';
import {
  getRarityDotClass,
  getTitleCategoryGroup,
  groupEarnedTitles,
  localizeTitleName,
  type GroupedEarnedTitle,
} from '@/lib/prestige-vi';

interface UnlockedFrameItem {
  assetKey: string;
  name: string;
  rarity: string;
  assetUrl: string | null;
  cssFallbackRing: string | null;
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
  const [frames, setFrames] = useState<UnlockedFrameItem[]>([]);
  const [activeAssetKey, setActiveAssetKey] = useState<string | null>(null);
  const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
  const [userDisplayName, setUserDisplayName] = useState<string>('VĐV');
  const [featuredTitleId, setFeaturedTitleId] = useState<string | null>(null);
  const [cabinetVisibility, setCabinetVisibility] = useState<'public' | 'club_only' | 'private'>('club_only');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'tournament' | 'social_club'>('all');
  const [selectedTitleGroup, setSelectedTitleGroup] = useState<GroupedEarnedTitle<EarnedTitleItem> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [{ data: prof }, { data: activeFrameRow }] = await Promise.all([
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
    ]);

    if (prof) {
      setUserAvatarUrl(prof.avatar_url ?? null);
      setUserDisplayName(prof.display_name || prof.full_name || prof.name || 'VĐV');
      setFeaturedTitleId(prof.featured_title_award_id);
      setCabinetVisibility(prof.trophy_cabinet_visibility);
    }
    setActiveAssetKey(activeFrameRow?.asset_key ?? null);

    const defaultFrameItem: UnlockedFrameItem = {
      assetKey: 'frame_default',
      name: 'Khung Mặc Định',
      rarity: 'common',
      assetUrl: null,
      cssFallbackRing: 'ring-2 ring-slate-200',
    };

    if (playerIds.length === 0) {
      setTitles([]);
      setFrames([defaultFrameItem]);
      return;
    }

    const [{ data: awardRows }, { data: ownershipRows }] = await Promise.all([
      supabase
        .from('title_awards')
        .select('id, scope_type, awarded_at, reason, clubs(name), title_definitions(key, name, category, rarity, icon_asset)')
        .in('player_id', playerIds)
        .eq('status', 'approved')
        .order('awarded_at', { ascending: false }),
      supabase
        .from('player_asset_ownership')
        .select('asset_key, prestige_asset_definitions(asset_key, asset_kind, name, rarity, asset_url, css_fallback_ring)')
        .in('player_id', playerIds)
        .eq('status', 'active'),
    ]);

    setTitles(
      (awardRows ?? []).map((a) => {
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
      }),
    );

    const seen = new Set<string>(['frame_default']);
    const uniqueFrames: UnlockedFrameItem[] = [defaultFrameItem];
    for (const r of ownershipRows ?? []) {
      const def = r.prestige_asset_definitions as unknown as {
        asset_key: string;
        asset_kind: string;
        name: string;
        rarity: string;
        asset_url: string | null;
        css_fallback_ring: string | null;
      } | null;
      if (!def || def.asset_kind !== 'avatar_frame' || seen.has(def.asset_key)) continue;
      seen.add(def.asset_key);
      uniqueFrames.push({
        assetKey: def.asset_key,
        name: def.name,
        rarity: def.rarity,
        assetUrl: def.asset_url,
        cssFallbackRing: def.css_fallback_ring,
      });
    }
    setFrames(uniqueFrames);
  }, [currentUserId, playerIds, supabase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredTitles = useMemo(() => {
    if (scopeFilter === 'all') return titles;
    return titles.filter(
      (t) => getTitleCategoryGroup(t.titleKey, t.category) === scopeFilter,
    );
  }, [scopeFilter, titles]);

  const handleEquipFrame = async (assetKey: string | null) => {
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
      setMsg(targetKey ? 'Đã đeo khung Avatar Prestige mới!' : 'Đã chuyển về Khung Mặc Định.');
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

  return (
    <div className="space-y-4 rounded-2xl border border-[#C9A227]/30 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-bold text-[#0F3D2E]">
          <Crown className="h-4 w-4 text-[#C9A227]" />
          Danh hiệu &amp; Khung đại diện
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
        <p className="rounded-xl bg-[#ECFDF5] px-3 py-1.5 text-xs font-semibold text-[#0F3D2E]">{msg}</p>
      )}

      {/* Khung Avatar đã mở khóa */}
      <div className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Khung Avatar đã mở khóa ({frames.length})
        </p>
        {frames.length === 0 ? (
          <p className="text-xs text-slate-500">Đạt danh hiệu hoặc nhận vinh danh CLB để mở khóa khung Avatar.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {frames.map((f) => {
              const equipped =
                f.assetKey === 'frame_default'
                  ? !activeAssetKey || activeAssetKey === 'frame_default'
                  : activeAssetKey === f.assetKey;
              const rarityMeta = getRarityMeta(f.rarity);
              return (
                <div
                  key={f.assetKey}
                  className={`flex flex-col justify-between gap-2 rounded-2xl border p-3 text-left text-xs transition-all overflow-visible ${
                    equipped
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-[#C9A227]'
                  }`}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleEquipFrame(
                        f.assetKey === 'frame_default'
                          ? null
                          : equipped
                            ? null
                            : f.assetKey,
                      )
                    }
                    className="flex min-h-[60px] w-full items-center gap-3 text-left overflow-visible"
                  >
                    <div className="p-1.5 shrink-0 overflow-visible">
                      <AvatarWithFrame
                        src={userAvatarUrl}
                        name={userDisplayName}
                        size="preview"
                        frame={{
                          key: f.assetKey,
                          name: f.name,
                          rarity: f.rarity,
                          asset_url: f.assetUrl,
                          css_ring_class: f.cssFallbackRing,
                        }}
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-bold text-[#0F172A] truncate">{f.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${rarityMeta.badgeClass}`}
                        >
                          {rarityMeta.label}
                        </span>
                        {equipped && <Badge variant="success">Đang đeo</Badge>}
                      </div>
                    </div>
                  </button>
                  {f.assetKey !== 'frame_default' && (
                    <button
                      type="button"
                      onClick={() =>
                        dispatchHonorReplay({
                          notificationId: null,
                          kind: 'title_award',
                          awardId: f.assetKey,
                          titleName: f.name,
                          rarity: f.rarity,
                          clubName: 'PickGo Prestige v1.0',
                          reason: 'Khung Avatar Prestige đã mở khóa vĩnh viễn.',
                          unlockedFrame: {
                            assetKey: f.assetKey,
                            name: f.name,
                            rarity: f.rarity,
                            assetUrl: f.assetUrl,
                          },
                          isReplay: true,
                        })
                      }
                      className="inline-flex min-h-[36px] w-full items-center justify-center gap-1 rounded-xl border border-[#C9A227]/50 bg-[#FEF3C7]/40 px-2.5 text-[11px] font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
                      Xem lại khoảnh khắc vinh danh
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bộ sưu tập Danh hiệu vĩnh viễn */}
      <div className="space-y-2.5">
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
