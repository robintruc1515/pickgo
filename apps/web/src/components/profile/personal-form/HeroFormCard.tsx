'use client';

import React, { useState } from 'react';
import { Flame } from 'lucide-react';
import {
  ClubTopBadge,
  SkillTierBadge,
} from '@/components/skill/skill-badges';
import type { FormDotMatch, PersonalFormStatsPayload } from './types';

export function HeroFormCard({
  statusCard,
}: {
  statusCard: NonNullable<PersonalFormStatsPayload['status_card']>;
}) {
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const selectedMatch: FormDotMatch | undefined = statusCard.form_last_5.find(
    (m) => m.match_id === selectedMatchId,
  );

  const hasWinStreak =
    statusCard.streak.type === 'win' && statusCard.streak.count >= 3;

  const moodDotColor =
    statusCard.form_mood_label === 'Đang vào phom'
      ? 'bg-emerald-400'
      : statusCard.form_mood_label === 'Phong độ ổn định'
        ? 'bg-amber-300'
        : 'bg-slate-300';

  return (
    <div
      className="rounded-[20px] border border-[#C9A227]/40 p-4 text-white shadow-md"
      style={{
        background: 'linear-gradient(135deg, #0F3D2E 0%, #165B43 100%)',
      }}
    >
      {/* Row 1: Tier Badge + Club Top Badge */}
      <div className="flex flex-wrap items-center gap-2">
        <SkillTierBadge
          tierCode={statusCard.tier_code}
          tierName={statusCard.tier_name}
          size="sm"
          className="bg-white/95 shadow-sm"
        />
        {statusCard.club_top_rank && (
          <ClubTopBadge
            topRank={statusCard.club_top_rank}
            titleLabel={
              statusCard.club_top_club_name
                ? `${statusCard.club_top_title} • ${statusCard.club_top_club_name}`
                : statusCard.club_top_title
            }
            size="sm"
            className="bg-white/95 shadow-sm"
          />
        )}
      </div>

      {/* Row 2: Subtitle + Streak */}
      <div className="mt-3.5 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-emerald-100/85">
          Phong độ 5 trận gần nhất
        </span>
        {hasWinStreak && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/25 border border-[#C9A227]/50 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
            <Flame className="h-3.5 w-3.5 text-amber-300" />
            Chuỗi {statusCard.streak.count} Thắng
          </span>
        )}
      </div>

      {/* Row 3: 5 Interactive Form Dots */}
      <div className="mt-2.5 flex items-center gap-2.5">
        {statusCard.form_last_5.map((dot, idx) => {
          const isLatest = idx === statusCard.form_last_5.length - 1;
          const isSelected = selectedMatchId === dot.match_id;
          const isWin = dot.result === 'W';

          return (
            <button
              key={dot.match_id}
              type="button"
              onClick={() =>
                setSelectedMatchId((prev) =>
                  prev === dot.match_id ? null : dot.match_id,
                )
              }
              aria-label={`${dot.short_season_label} ${isWin ? 'Thắng' : 'Thua'} ${dot.score_text}`}
              className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-extrabold transition-transform active:scale-95 ${
                isWin
                  ? 'bg-[#16A34A] text-white'
                  : 'bg-slate-500/80 text-white'
              } ${
                isLatest ? 'ring-2 ring-[#C9A227] ring-offset-2 ring-offset-[#124E3A]' : ''
              } ${isSelected ? 'scale-110 ring-2 ring-white' : ''}`}
            >
              {isWin ? 'T' : 'B'}
            </button>
          );
        })}
      </div>

      {/* Tap caption */}
      {selectedMatch && (
        <div className="mt-2.5 rounded-xl bg-black/25 px-3 py-2 text-xs text-emerald-50">
          <span className="font-semibold">{selectedMatch.short_season_label}</span>
          {selectedMatch.partner_name ? ` • Cùng ${selectedMatch.partner_name}` : ''}
          {` ${selectedMatch.result === 'W' ? 'thắng' : 'thua'} `}
          <span className="font-medium">{selectedMatch.opponent_names || 'Đối thủ'}</span>{' '}
          <span className="font-bold tabular-nums">{selectedMatch.score_text}</span>
        </div>
      )}

      {/* Row 4: Mood + Last Updated */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-100/80">
        <span className={`inline-block h-2 w-2 rounded-full ${moodDotColor}`} />
        <span className="font-semibold text-white">{statusCard.form_mood_label}</span>
        {statusCard.last_updated_label && (
          <span>• Cập nhật sau {statusCard.last_updated_label}</span>
        )}
      </div>
    </div>
  );
}
