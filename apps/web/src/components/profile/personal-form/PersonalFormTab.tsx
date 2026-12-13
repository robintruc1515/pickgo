'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera, Lock, Sprout } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { SkillTierBadge } from '@/components/skill/skill-badges';
import { FormContextFilterBar } from './FormContextFilterBar';
import { HeroFormCard } from './HeroFormCard';
import { FormKpiGrid } from './FormKpiGrid';
import { SeasonWinRateChart } from './SeasonWinRateChart';
import { PartnerSynergyCard } from './PartnerSynergyCard';
import { RecentMatchesSection } from './RecentMatchesSection';
import { FormCardExportModal } from './FormCardExportModal';
import type {
  FormMode,
  PersonalFormStatsPayload,
  ScarFormStatsPayload,
  ViewerH2HSummary,
  WaterFormStatsPayload,
} from './types';

export function PersonalFormTab({
  targetUserId,
  targetPlayerId,
  isOwnProfile,
}: {
  targetUserId?: string | null;
  targetPlayerId?: string | null;
  isOwnProfile: boolean;
}) {
  const [resolvedPlayerId, setResolvedPlayerId] = useState<string | null>(
    targetPlayerId ?? null,
  );
  const [mode, setMode] = useState<FormMode>('tournament');
  const [clubId, setClubId] = useState<string | null>(null);
  const [timeScope, setTimeScope] = useState<string>('all');
  const [loading, setLoading] = useState(true);

  const [formStats, setFormStats] = useState<PersonalFormStatsPayload | null>(null);
  const [waterStats, setWaterStats] = useState<WaterFormStatsPayload | null>(null);
  const [scarStats, setScarStats] = useState<ScarFormStatsPayload | null>(null);
  const [h2hTour, setH2hTour] = useState<ViewerH2HSummary | null>(null);
  const [h2hWater, setH2hWater] = useState<ViewerH2HSummary | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Resolve primary player_id from userId when not passed explicitly
  useEffect(() => {
    let active = true;
    async function resolvePlayer() {
      if (targetPlayerId) {
        setResolvedPlayerId(targetPlayerId);
        return;
      }
      if (!targetUserId) {
        setLoading(false);
        return;
      }
      const supabase = createClient();
      const { data } = await supabase
        .from('players')
        .select('id, is_archived')
        .eq('profile_id', targetUserId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (active) {
        setResolvedPlayerId(data?.id ?? null);
        if (!data?.id) setLoading(false);
      }
    }
    resolvePlayer();
    return () => {
      active = false;
    };
  }, [targetPlayerId, targetUserId]);

  useEffect(() => {
    if (!resolvedPlayerId) return;
    let active = true;
    const supabase = createClient();

    async function fetchStats() {
      setLoading(true);
      try {
        const [{ data: formRes }, { data: waterRes }, { data: scarRes }] = await Promise.all([
          supabase.rpc('get_player_personal_form_stats', {
            p_player_id: resolvedPlayerId!,
            p_club_id: clubId,
            p_time_scope: timeScope,
          }),
          supabase.rpc('get_player_water_form_stats', {
            p_player_id: resolvedPlayerId!,
            p_club_id: clubId,
            p_time_scope: timeScope,
          }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supabase as any).rpc('get_player_scar_stats', {
            p_user_id: targetUserId ?? null,
            p_player_id: resolvedPlayerId!,
          }),
        ]);

        if (!active) return;
        setFormStats((formRes as unknown as PersonalFormStatsPayload) ?? null);
        setWaterStats((waterRes as unknown as WaterFormStatsPayload) ?? null);
        setScarStats((scarRes as unknown as ScarFormStatsPayload) ?? null);

        if (!isOwnProfile && targetUserId) {
          const [{ data: hTour }, { data: hWater }] = await Promise.all([
            supabase.rpc('get_viewer_h2h_with_player', {
              p_target_user_id: targetUserId,
              p_mode: 'tournament',
            }),
            supabase.rpc('get_viewer_h2h_with_player', {
              p_target_user_id: targetUserId,
              p_mode: 'water',
            }),
          ]);
          if (active) {
            setH2hTour((hTour as unknown as ViewerH2HSummary) ?? null);
            setH2hWater((hWater as unknown as ViewerH2HSummary) ?? null);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    fetchStats();
    return () => {
      active = false;
    };
  }, [resolvedPlayerId, clubId, timeScope, isOwnProfile, targetUserId]);

  if (loading && !formStats) {
    return (
      <div className="space-y-3 py-2">
        <div className="h-12 animate-pulse rounded-2xl bg-slate-200" />
        <div className="h-44 animate-pulse rounded-[20px] bg-slate-200" />
        <div className="grid grid-cols-2 gap-2.5">
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
        </div>
      </div>
    );
  }

  // No linked player yet (Rookie account)
  if (!resolvedPlayerId) {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-[#0F3D2E]">
          <Sprout className="h-6 w-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">
          🌱 Tân binh đang khởi sân
        </h3>
        <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
          Hoàn thành 3 trận giải đấu chính thức để mở khóa đầy đủ biểu đồ phong độ &amp; BXH Top CLB.
        </p>
        <Link
          href="/tournaments"
          className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]"
        >
          Xem giải đấu &amp; Lịch sân đang mở →
        </Link>
      </div>
    );
  }

  // Private outside club
  if (formStats?.access_state === 'private_outside_club') {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
          <Lock className="h-6 w-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">
          🔒 Thống kê nội bộ CLB
        </h3>
        <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
          Chỉ thành viên cùng CLB (hoặc khi chính chủ bật công khai hồ sơ) mới có thể xem chi tiết phong độ thi đấu.
        </p>
      </div>
    );
  }

  if (!formStats) return null;

  const isRookieTournament = mode === 'tournament' && Boolean(formStats.is_rookie);

  return (
    <div className="space-y-3.5 pb-6">
      <FormContextFilterBar
        mode={mode}
        onModeChange={(m) => {
          setMode(m);
          if (m === 'water' && (timeScope === 'last_10' || timeScope.startsWith('season:'))) {
            setTimeScope('all');
          }
        }}
        clubs={formStats.player_meta?.available_clubs ?? []}
        selectedClubId={clubId}
        onClubChange={setClubId}
        seasons={formStats.player_meta?.available_seasons ?? []}
        timeScope={timeScope}
        onTimeScopeChange={setTimeScope}
      />

      {isRookieTournament ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-[#0F3D2E]">
            <Sprout className="h-6 w-6" />
          </div>
          <div className="mb-2 flex justify-center">
            <SkillTierBadge
              tierCode={formStats.status_card?.tier_code}
              tierName={formStats.status_card?.tier_name}
              size="md"
            />
          </div>
          <h3 className="text-base font-bold text-slate-900">
            🌱 Tân binh đang khởi sân
          </h3>
          <div className="mx-auto mt-3 max-w-xs">
            <div className="flex justify-between text-[11px] font-semibold text-slate-600 mb-1">
              <span>Tiến độ mở khóa</span>
              <span className="tabular-nums">
                {formStats.verified_matches_count ?? 0} / 3 trận giải đấu
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#0F3D2E]"
                style={{
                  width: `${Math.min(100, ((formStats.verified_matches_count ?? 0) / 3) * 100)}%`,
                }}
              />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-600 leading-relaxed">
            Hoàn thành 3 trận giải đấu chính thức để mở khóa đầy đủ biểu đồ phong độ &amp; BXH Top CLB.
          </p>
          <Link
            href="/tournaments"
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]"
          >
            Xem giải đấu &amp; Lịch sân đang mở →
          </Link>
        </div>
      ) : (
        <>
          {mode === 'tournament' && formStats.status_card && (
            <HeroFormCard statusCard={formStats.status_card} />
          )}

          <FormKpiGrid
            mode={mode}
            tournamentKpis={formStats.kpis}
            waterStats={waterStats}
            scarStats={scarStats}
          />

          {mode === 'tournament' && (
            <SeasonWinRateChart seasons={formStats.season_bars ?? []} />
          )}

          {mode === 'tournament' && (
            <PartnerSynergyCard
              isOwnProfile={isOwnProfile}
              partners={formStats.top_partners ?? []}
              opponents={formStats.frequent_opponents ?? []}
              viewerH2hTournament={h2hTour}
              viewerH2hWater={h2hWater}
              targetName={formStats.player_meta?.display_name ?? 'VĐV'}
            />
          )}

          <RecentMatchesSection
            mode={mode}
            matches={formStats.recent_matches ?? []}
            totalCount={formStats.total_matches_count ?? 0}
            hasMore={Boolean(formStats.has_more)}
            waterChains={waterStats?.recent_chains ?? []}
            scarSessions={scarStats?.recent_sessions ?? []}
          />

          {mode === 'tournament' && (
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-[#C9A227]/50 bg-[#FFFDF5] px-4 py-3 text-sm font-bold text-[#0F3D2E] shadow-sm hover:bg-amber-50"
            >
              <Camera className="h-4 w-4 text-[#C9A227]" />
              <span>📸 Xuất Thẻ Phong Độ 9:16 khoe Zalo</span>
            </button>
          )}
        </>
      )}

      <FormCardExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        data={formStats}
      />
    </div>
  );
}
