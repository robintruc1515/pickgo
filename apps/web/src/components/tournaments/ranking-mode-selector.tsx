'use client';

import {
  DEFAULT_ROTATING_TIEBREAK_NOTE,
  ROTATING_RANKING_MODE_META,
  type RotatingRankingMode,
} from '@tournament-os/engine';
import { Check } from 'lucide-react';

const RANKING_MODE_ORDER: readonly RotatingRankingMode[] = [
  'hybrid_mixer',
  'mixer',
  'americano',
];

export interface RankingModeSelectorProps {
  value: RotatingRankingMode;
  onChange: (mode: RotatingRankingMode) => void;
  tieBreakNote?: string;
  onTieBreakNoteChange?: (note: string) => void;
  showTieBreakNoteInput?: boolean;
  disabled?: boolean;
  label?: string;
  testIdPrefix?: string;
}

export function RankingModeSelector({
  value,
  onChange,
  tieBreakNote = '',
  onTieBreakNoteChange,
  showTieBreakNoteInput = false,
  disabled = false,
  label = 'Phương thức tính điểm & Xếp hạng cá nhân',
  testIdPrefix = 'ranking-mode',
}: RankingModeSelectorProps) {
  return (
    <div className="space-y-2" data-testid={`${testIdPrefix}-group`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-extrabold text-[#0F3D2E]">{label}</span>
      </div>

      <div role="radiogroup" aria-label={label} className="space-y-2">
        {RANKING_MODE_ORDER.map((modeKey) => {
          const meta = ROTATING_RANKING_MODE_META[modeKey];
          const selected = value === modeKey;
          return (
            <button
              key={modeKey}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              data-testid={`${testIdPrefix}-${modeKey}`}
              onClick={() => onChange(modeKey)}
              className={`w-full min-h-[64px] rounded-xl border px-3 py-2.5 text-left transition flex items-start gap-2.5 disabled:opacity-60 ${
                selected
                  ? 'border-[#0F3D2E] bg-white ring-2 ring-[#0F3D2E]/25 shadow-xs'
                  : 'border-slate-200 bg-white/90 hover:border-[#0F3D2E]/40 hover:bg-white'
              }`}
            >
              <span
                className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition ${
                  selected
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                    : 'border-slate-300 bg-white text-transparent'
                }`}
              >
                <Check className="w-3 h-3 stroke-[3]" />
              </span>

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                    {meta.emoji} {meta.title}
                  </span>
                  {meta.badge && (
                    <span className="inline-flex items-center rounded-full border border-[#C9A227]/45 bg-[#C9A227]/15 px-2 py-0.5 text-[10px] font-extrabold text-[#8A690E]">
                      {meta.badge}
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-bold text-[#165B43]">{meta.shortRule}</p>
                <p className="text-[11px] text-slate-500 leading-snug">{meta.description}</p>
              </div>
            </button>
          );
        })}
      </div>

      {showTieBreakNoteInput && onTieBreakNoteChange && (
        <div className="pt-1 space-y-1">
          <label className="block text-[11px] font-bold text-slate-600">
            Tiêu chí phụ BTC (khi đồng hạng mọi chỉ số)
          </label>
          <input
            type="text"
            value={tieBreakNote}
            disabled={disabled}
            onChange={(e) => onTieBreakNoteChange(e.target.value)}
            placeholder={DEFAULT_ROTATING_TIEBREAK_NOTE}
            data-testid={`${testIdPrefix}-tiebreak-input`}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
          />
        </div>
      )}
    </div>
  );
}
