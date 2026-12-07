'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, ShieldAlert } from 'lucide-react';
import { getWaterCapOptions, type WaterScoringMode } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface NormalizedEditorRules {
  scoringMode: WaterScoringMode;
  targetScore: number;
  winByTwo: boolean;
  bestOfSets: 1 | 3;
  capScore: number | null;
}

function parseInitialEditorRules(raw?: unknown): NormalizedEditorRules {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const isRally =
    r.rally_scoring === true ||
    r.rallyScoring === true ||
    r.scoring_mode === 'rally' ||
    r.scoring_type === 'rally';

  const rawTarget = Number(r.target_score ?? r.pointsToWin ?? r.points_to_win ?? 11);
  const targetScore = Number.isFinite(rawTarget) && rawTarget >= 5 ? Math.floor(rawTarget) : 11;

  const winByTwo =
    typeof r.win_by_two === 'boolean'
      ? r.win_by_two
      : typeof r.mustWinByTwo === 'boolean'
        ? r.mustWinByTwo
        : typeof r.must_win_by_two === 'boolean'
          ? r.must_win_by_two
          : false;

  const rawBestOf = Number(r.best_of_sets ?? r.gamesPerMatch ?? r.games_per_match ?? 1);
  const bestOfSets: 1 | 3 = rawBestOf >= 3 ? 3 : 1;

  const rawCapVal = r.cap_score ?? r.maxPoints ?? r.max_points ?? null;
  const rawCapNum =
    rawCapVal !== null && rawCapVal !== undefined && rawCapVal !== ''
      ? Number(rawCapVal)
      : null;
  const capScore =
    winByTwo && rawCapNum !== null && Number.isFinite(rawCapNum) && rawCapNum > targetScore
      ? Math.floor(rawCapNum)
      : null;

  return {
    scoringMode: isRally ? 'rally' : 'side_out',
    targetScore,
    winByTwo,
    bestOfSets,
    capScore,
  };
}

interface EventScoringRulesEditorProps {
  eventId: string;
  eventName?: string;
  initialRules?: unknown;
  onSaved?: (eventId: string, nextRules: Record<string, unknown>) => void;
  className?: string;
}

export function EventScoringRulesEditor({
  eventId,
  eventName,
  initialRules,
  onSaved,
  className,
}: EventScoringRulesEditorProps) {
  const supabase = useMemo(() => createClient(), []);
  const parsedInitial = useMemo(
    () => parseInitialEditorRules(initialRules),
    [initialRules],
  );

  const [scoringMode, setScoringMode] = useState<WaterScoringMode>(parsedInitial.scoringMode);
  const [targetScore, setTargetScore] = useState<number>(parsedInitial.targetScore);
  const [winByTwo, setWinByTwo] = useState<boolean>(parsedInitial.winByTwo);
  const [bestOfSets, setBestOfSets] = useState<1 | 3>(parsedInitial.bestOfSets);
  const [capScore, setCapScore] = useState<number | null>(parsedInitial.capScore);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setScoringMode(parsedInitial.scoringMode);
    setTargetScore(parsedInitial.targetScore);
    setWinByTwo(parsedInitial.winByTwo);
    setBestOfSets(parsedInitial.bestOfSets);
    setCapScore(parsedInitial.capScore);
    setFeedback(null);
  }, [eventId, parsedInitial]);

  const handleApply = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);

    try {
      const { data, error } = await supabase.rpc('update_event_scoring_rules', {
        p_event_id: eventId,
        p_scoring_rules: {
          rally_scoring: scoringMode === 'rally',
          target_score: targetScore,
          win_by_two: winByTwo,
          best_of_sets: bestOfSets,
          cap_score: winByTwo ? capScore : null,
        },
      });

      if (error) {
        const msg =
          error.message.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY') ||
          error.message.includes('row-level security')
            ? 'Chỉ Trưởng BTC, Điều phối viên hoặc Quản trị CLB mới có quyền cài đặt luật.'
            : error.message;
        setFeedback({ type: 'err', text: msg });
        return;
      }

      const payload = data as { scoring_rules?: Record<string, unknown> } | null;
      const nextRules = payload?.scoring_rules ?? {};
      setFeedback({
        type: 'ok',
        text: 'Đã lưu luật thi đấu! Áp dụng ngay cho các trận chưa chốt (trận đã xác nhận được giữ nguyên).',
      });
      onSaved?.(eventId, nextRules);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn('space-y-3.5', className)}>
      {eventName && (
        <p className="text-xs font-semibold text-slate-600">
          Nội dung: <span className="font-bold text-[#0F3D2E]">{eventName}</span>
        </p>
      )}

      {feedback && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2.5 text-xs font-medium leading-relaxed',
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* 1. Chế độ chơi */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">Chế độ chơi</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setScoringMode('side_out')}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              scoringMode === 'side_out'
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            🌍 Quốc tế (Side-out)
          </button>
          <button
            type="button"
            onClick={() => setScoringMode('rally')}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              scoringMode === 'rally'
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            ⚡ Rally
          </button>
        </div>
      </div>

      {/* 2. Mốc điểm */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">Mốc điểm</div>
        <div className="grid grid-cols-3 gap-2">
          {[11, 15, 21].map((pts) => (
            <button
              key={pts}
              type="button"
              onClick={() => {
                setTargetScore(pts);
                if (capScore && capScore <= pts) setCapScore(null);
              }}
              className={cn(
                'min-h-[44px] rounded-xl border px-2 text-xs font-bold transition-colors',
                targetScore === pts
                  ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
              )}
            >
              {pts} điểm
            </button>
          ))}
        </div>
      </div>

      {/* 3. Luật kết thúc */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">Luật kết thúc</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setWinByTwo(false);
              setCapScore(null);
            }}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              !winByTwo
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            Chạm điểm
          </button>
          <button
            type="button"
            onClick={() => setWinByTwo(true)}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              winByTwo
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            Cách 2 điểm
          </button>
        </div>

        {winByTwo && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {getWaterCapOptions(targetScore).map((capOpt) => (
              <button
                key={capOpt ?? 'none'}
                type="button"
                onClick={() => setCapScore(capOpt)}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors',
                  capScore === capOpt
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
                )}
              >
                {capOpt === null ? 'Không trần (∞)' : `Trần ${capOpt}`}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4. Số set */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">Số set</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setBestOfSets(1)}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              bestOfSets === 1
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            1 set (Bo1)
          </button>
          <button
            type="button"
            onClick={() => setBestOfSets(3)}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
              bestOfSets === 3
                ? 'border-[#C9A227] bg-[#0F3D2E] text-[#FDE68A]'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
            )}
          >
            3 set (Bo3)
          </button>
        </div>
      </div>

      <p className="flex items-start gap-1.5 rounded-xl bg-slate-50 px-3 py-2 text-[11px] leading-snug text-slate-500">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C9A227]" />
        <span>
          Luật mới áp dụng cho các trận chưa chốt; mọi trận đã xác nhận trước đó vẫn giữ nguyên kết quả.
        </span>
      </p>

      <button
        type="button"
        disabled={saving}
        onClick={() => void handleApply()}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-sm font-bold text-white transition-colors hover:bg-[#165B43] disabled:opacity-50"
      >
        {saving ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        <span>{saving ? 'Đang lưu luật...' : 'Áp dụng luật'}</span>
      </button>
    </div>
  );
}
