'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Award, Crown, Medal, Users } from 'lucide-react';
import {
  ClubTopBadge,
  PUBLIC_SKILL_TIERS,
  SkillTierBadge,
  type PublicSkillTierCode,
} from './skill-badges';

export interface ClubTopHonorItem {
  top_rank: 1 | 2 | 3;
  title_label: string;
  tier_code: PublicSkillTierCode;
  tier_name: string;
  player_id: string;
  profile_id: string | null;
  player_name: string;
}

export interface ClubPlayerBadgeItem {
  player_id: string;
  profile_id: string | null;
  player_name: string;
  tier_code: PublicSkillTierCode;
  tier_name: string;
  tier_order: number;
}

export function ClubSkillShowcase({
  topHonors,
  playerBadges,
}: {
  topHonors: ClubTopHonorItem[];
  playerBadges: ClubPlayerBadgeItem[];
}) {
  const [tierFilter, setTierFilter] = useState<'all' | PublicSkillTierCode>('all');

  const tierCounts = useMemo(() => {
    const counts: Record<PublicSkillTierCode, number> = {
      tier_1: 0,
      tier_2: 0,
      tier_3: 0,
      tier_4: 0,
    };
    for (const p of playerBadges) {
      if (p.tier_code in counts) {
        counts[p.tier_code] += 1;
      }
    }
    return counts;
  }, [playerBadges]);

  const filteredPlayers = useMemo(() => {
    const list =
      tierFilter === 'all'
        ? playerBadges
        : playerBadges.filter((p) => p.tier_code === tierFilter);
    return [...list].sort(
      (a, b) =>
        b.tier_order - a.tier_order || a.player_name.localeCompare(b.player_name, 'vi'),
    );
  }, [playerBadges, tierFilter]);

  if (topHonors.length === 0 && playerBadges.length === 0) {
    return null;
  }

  return (
    <section className="mx-auto max-w-5xl space-y-2 md:space-y-4 px-0 md:px-1 pb-6">
      {/* Top 3 Đỉnh Bảng CLB */}
      {topHonors.length > 0 && (
        <div className="w-full rounded-none border-x-0 border-y border-[#C9A227]/30 bg-gradient-to-br from-[#FFFDF7] to-white px-3.5 py-4 md:rounded-2xl md:border md:p-4 md:shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#C9A227]/15">
                <Crown className="h-4 w-4 text-[#C9A227]" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0F3D2E]">
                  Top 3 Đỉnh Bảng CLB
                </h3>
                <p className="text-[11px] text-slate-500">
                  Cập nhật tự động từ các trận đấu xác minh tại CLB
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {topHonors.map((honor) => {
              const Icon =
                honor.top_rank === 1 ? Crown : honor.top_rank === 2 ? Award : Medal;
              const nameNode = honor.profile_id ? (
                <Link
                  href={`/members/${honor.profile_id}`}
                  className="font-bold text-slate-900 hover:text-[#0F3D2E] hover:underline truncate"
                >
                  {honor.player_name}
                </Link>
              ) : (
                <span className="font-bold text-slate-900 truncate">
                  {honor.player_name}
                </span>
              );

              return (
                <div
                  key={`${honor.top_rank}-${honor.player_id}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0F3D2E]/8 text-xs font-extrabold text-[#0F3D2E]">
                      <Icon className="h-4 w-4 text-[#C9A227]" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm">{nameNode}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        <ClubTopBadge
                          topRank={honor.top_rank}
                          titleLabel={honor.title_label}
                          size="xs"
                        />
                      </div>
                    </div>
                  </div>
                  <SkillTierBadge
                    tierCode={honor.tier_code}
                    tierName={honor.tier_name}
                    size="xs"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Phân hạng 4 Bậc Vợt Kim Loại */}
      {playerBadges.length > 0 && (
        <div className="w-full rounded-none border-x-0 border-y border-slate-200 bg-white px-3.5 py-4 md:rounded-2xl md:border md:p-4 md:shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0F3D2E]" />
              <h3 className="text-sm font-bold text-slate-900">
                Bậc Vợt thành viên ({playerBadges.length})
              </h3>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTierFilter('all')}
              className={`min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                tierFilter === 'all'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Tất cả ({playerBadges.length})
            </button>
            {[...PUBLIC_SKILL_TIERS].reverse().map((tier) => (
              <button
                key={tier.code}
                type="button"
                onClick={() => setTierFilter(tier.code)}
                className={`min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  tierFilter === tier.code
                    ? 'bg-[#0F3D2E] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tier.name} ({tierCounts[tier.code]})
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredPlayers.map((p) => (
              <div
                key={p.player_id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
              >
                {p.profile_id ? (
                  <Link
                    href={`/members/${p.profile_id}`}
                    className="truncate text-sm font-semibold text-slate-900 hover:text-[#0F3D2E] hover:underline"
                  >
                    {p.player_name}
                  </Link>
                ) : (
                  <span className="truncate text-sm font-semibold text-slate-800">
                    {p.player_name}
                  </span>
                )}
                <SkillTierBadge
                  tierCode={p.tier_code}
                  tierName={p.tier_name}
                  size="xs"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
