'use client';

import {
  formatWaterScoringRuleBadge,
  getWaterCapOptions,
  type ClubLiveRules,
} from '@/lib/club-live';

export function ClubLiveRulesFields({
  rules,
  onChange,
  compact = false,
}: {
  rules: ClubLiveRules;
  onChange: (next: ClubLiveRules) => void;
  compact?: boolean;
}) {
  const capOptions = getWaterCapOptions(rules.target_score);

  const updatePartial = (patch: Partial<ClubLiveRules>) => {
    const nextScoringMode =
      patch.scoring_mode ??
      (patch.rally_scoring !== undefined
        ? patch.rally_scoring
          ? 'rally'
          : 'side_out'
        : rules.scoring_mode);
    const nextTarget = patch.target_score ?? rules.target_score;
    const nextWinByTwo = patch.win_by_two ?? rules.win_by_two;
    let nextCap = patch.cap_score !== undefined ? patch.cap_score : rules.cap_score;
    if (!nextWinByTwo || (nextCap !== null && nextCap <= nextTarget)) {
      nextCap = null;
    }

    onChange({
      ...rules,
      ...patch,
      scoring_mode: nextScoringMode,
      rally_scoring: nextScoringMode === 'rally',
      target_score: nextTarget,
      win_by_two: nextWinByTwo,
      cap_score: nextCap,
    });
  };

  return (
    <div className="space-y-3" data-testid="club-live-rules-fields">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#0F3D2E]">
          ⚙️ Luật thi đấu Pickleball
        </span>
        <span
          data-testid="club-live-rule-preview-badge"
          className="rounded-full bg-[#0F3D2E] text-[#FDE68A] px-2.5 py-0.5 text-[10px] font-bold"
        >
          {rules.format === 'singles' ? 'Đơn' : 'Đôi'} · {formatWaterScoringRuleBadge(rules)}
        </span>
      </div>

      {/* Format & Scoring Mode */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-slate-600">Nội dung</p>
          <div className="grid grid-cols-2 gap-1">
            {([
              { id: 'doubles', label: 'Đôi 2v2' },
              { id: 'singles', label: 'Đơn 1v1' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updatePartial({ format: opt.id })}
                data-testid={`rule-format-${opt.id}`}
                className={`min-h-[38px] rounded-xl text-xs font-bold border transition ${
                  rules.format === opt.id
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-slate-600">Cách tính điểm</p>
          <div className="grid grid-cols-2 gap-1">
            {([
              { id: 'side_out', label: 'Side-out' },
              { id: 'rally', label: 'Rally' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => updatePartial({ scoring_mode: opt.id })}
                data-testid={`rule-mode-${opt.id}`}
                className={`min-h-[38px] rounded-xl text-xs font-bold border transition ${
                  rules.scoring_mode === opt.id
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Target score & Best of sets */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-slate-600">Điểm chạm set</p>
          <div className="grid grid-cols-3 gap-1">
            {[11, 15, 21].map((pts) => (
              <button
                key={pts}
                type="button"
                onClick={() => updatePartial({ target_score: pts })}
                data-testid={`rule-target-${pts}`}
                className={`min-h-[38px] rounded-xl text-xs font-bold tabular-nums border transition ${
                  rules.target_score === pts
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {pts}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-slate-600">Số set thắng</p>
          <div className="grid grid-cols-2 gap-1">
            {([
              { val: 1, label: '1 Set' },
              { val: 3, label: 'Bo3' },
            ] as const).map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => updatePartial({ best_of_sets: opt.val })}
                data-testid={`rule-bestof-${opt.val}`}
                className={`min-h-[38px] rounded-xl text-xs font-bold border transition ${
                  rules.best_of_sets === opt.val
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Win by 2 toggle + Cap score */}
      <div className={compact ? 'space-y-2' : 'rounded-xl border border-slate-200 bg-white p-2.5 space-y-2'}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-slate-800">Cách 2 điểm (Win by 2)</p>
            <p className="text-[11px] text-slate-500">Bắt buộc hơn 2 điểm khi hòa sát nút</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={rules.win_by_two}
            data-testid="rule-winbytwo-switch"
            onClick={() => updatePartial({ win_by_two: !rules.win_by_two })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              rules.win_by_two ? 'bg-[#0F3D2E]' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                rules.win_by_two ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {rules.win_by_two && (
          <div className="space-y-1 pt-1 border-t border-slate-100">
            <p className="text-[11px] font-semibold text-slate-600">Điểm trần (Cap)</p>
            <div className="grid grid-cols-3 gap-1">
              {capOptions.map((cap) => (
                <button
                  key={String(cap)}
                  type="button"
                  onClick={() => updatePartial({ cap_score: cap })}
                  data-testid={`rule-cap-${cap ?? 'none'}`}
                  className={`min-h-[36px] rounded-xl text-xs font-bold tabular-nums border transition ${
                    rules.cap_score === cap
                      ? 'bg-[#C9A227] border-[#C9A227] text-[#071D15]'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cap === null ? 'Không trần' : `Trần ${cap}`}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
