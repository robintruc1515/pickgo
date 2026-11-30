'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Crown, Eye, Globe, Lock, Shield, Sparkles, Star, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Badge } from '@/components/ui/badge';

interface UnlockedFrameItem {
  frameId: string;
  key: string;
  name: string;
  rarity: string;
  cssRingClass: string;
  badgeIcon: string | null;
}

interface EarnedTitleItem {
  id: string;
  scopeType: 'global' | 'club';
  clubName: string | null;
  titleName: string;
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
  const [equippedFrameId, setEquippedFrameId] = useState<string | null>(null);
  const [featuredTitleId, setFeaturedTitleId] = useState<string | null>(null);
  const [cabinetVisibility, setCabinetVisibility] = useState<'public' | 'club_only' | 'private'>('club_only');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'club'>('all');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const { data: prof } = await supabase
      .from('profiles')
      .select('equipped_frame_id, featured_title_award_id, trophy_cabinet_visibility')
      .eq('id', currentUserId)
      .single();

    if (prof) {
      setEquippedFrameId(prof.equipped_frame_id);
      setFeaturedTitleId(prof.featured_title_award_id);
      setCabinetVisibility(prof.trophy_cabinet_visibility);
    }

    if (playerIds.length === 0) {
      setTitles([]);
      setFrames([]);
      return;
    }

    const [{ data: awardRows }, { data: frameRows }] = await Promise.all([
      supabase
        .from('title_awards')
        .select('id, scope_type, awarded_at, reason, clubs(name), title_definitions(name, rarity, icon_asset)')
        .in('player_id', playerIds)
        .eq('status', 'approved')
        .order('awarded_at', { ascending: false }),
      supabase
        .from('player_unlocked_frames')
        .select('frame_id, avatar_frame_definitions(id, key, name, rarity, css_ring_class, badge_icon)')
        .in('player_id', playerIds),
    ]);

    setTitles(
      (awardRows ?? []).map((a) => {
        const def = a.title_definitions as unknown as {
          name: string;
          rarity: string;
          icon_asset: string | null;
        } | null;
        const club = a.clubs as unknown as { name: string } | null;
        return {
          id: a.id,
          scopeType: a.scope_type,
          clubName: club?.name ?? null,
          titleName: def?.name ?? 'Danh hiệu',
          rarity: def?.rarity ?? 'common',
          iconAsset: def?.icon_asset ?? null,
          awardedAt: a.awarded_at,
          reason: a.reason,
        };
      }),
    );

    const seen = new Set<string>();
    const uniqueFrames: UnlockedFrameItem[] = [];
    for (const r of frameRows ?? []) {
      const fd = r.avatar_frame_definitions as unknown as {
        id: string;
        key: string;
        name: string;
        rarity: string;
        css_ring_class: string;
        badge_icon: string | null;
      } | null;
      if (!fd || seen.has(fd.id)) continue;
      seen.add(fd.id);
      uniqueFrames.push({
        frameId: fd.id,
        key: fd.key,
        name: fd.name,
        rarity: fd.rarity,
        cssRingClass: fd.css_ring_class,
        badgeIcon: fd.badge_icon,
      });
    }
    setFrames(uniqueFrames);
  }, [currentUserId, playerIds, supabase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredTitles = useMemo(() => {
    if (scopeFilter === 'all') return titles;
    return titles.filter((t) => t.scopeType === scopeFilter);
  }, [scopeFilter, titles]);

  const handleEquipFrame = async (frameId: string | null) => {
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.rpc('equip_avatar_frame', { p_frame_id: frameId });
    setBusy(false);
    if (error) {
      setMsg(`Lỗi đổi khung: ${error.message}`);
    } else {
      setEquippedFrameId(frameId);
      setMsg(frameId ? 'Đã đeo khung Avatar mới!' : 'Đã gỡ khung Avatar.');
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
          Danh hiệu &amp; Khung Avatar (PickGo Titles v1.0)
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
          <div className="flex flex-wrap gap-2">
            {frames.map((f) => {
              const equipped = equippedFrameId === f.frameId;
              return (
                <button
                  key={f.frameId}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEquipFrame(equipped ? null : f.frameId)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all ${
                    equipped
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-[#C9A227]'
                  }`}
                >
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs ${f.cssRingClass}`}>
                    {f.badgeIcon || '✨'}
                  </span>
                  <span>{f.name}</span>
                  {equipped && <Badge variant="success">Đang đeo</Badge>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bộ sưu tập Danh hiệu vĩnh viễn */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Danh hiệu sở hữu vĩnh viễn ({filteredTitles.length})
          </p>
          <div className="flex gap-1">
            {([
              { id: 'all', label: 'Tất cả' },
              { id: 'global', label: 'Global' },
              { id: 'club', label: 'CLB' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {filteredTitles.map((t) => {
              const isFeatured = featuredTitleId === t.id;
              return (
                <div
                  key={t.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-base shadow-sm">
                      {t.iconAsset || <Sparkles className="h-4 w-4 text-[#C9A227]" />}
                    </span>
                    <div className="min-w-0">
                      <p className="font-bold text-[#0F172A] truncate">{t.titleName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {t.scopeType === 'global' ? 'Global PickGo' : t.clubName ?? 'CLB'} • {t.rarity}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSetFeatured(t.id)}
                    title="Ghim làm Danh hiệu nổi bật"
                    className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold ${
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
    </div>
  );
}
