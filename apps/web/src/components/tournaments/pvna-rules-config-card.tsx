'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, ShieldCheck, Target } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  DEFAULT_PVNA_TIER_BUCKETS,
  parsePvnaRules,
  type PvnaRulesConfig,
  type PvnaTierBucket,
} from '@/lib/pvna/tier-evaluator';
import { cn } from '@/lib/utils';

interface PvnaRulesConfigCardProps {
  categoryId: string;
  categoryName?: string;
  categoryType?: string | null;
  initialPvnaRules?: unknown;
  onSaved?: (categoryId: string, nextRules: PvnaRulesConfig) => void;
  className?: string;
}

export function PvnaRulesConfigCard({
  categoryId,
  categoryName,
  categoryType,
  initialPvnaRules,
  onSaved,
  className,
}: PvnaRulesConfigCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const parsed = useMemo(
    () => parsePvnaRules(initialPvnaRules, categoryType),
    [initialPvnaRules, categoryType],
  );

  const [enabled, setEnabled] = useState(parsed.enabled);
  const [ratingMode, setRatingMode] = useState<'doubles' | 'singles'>(parsed.rating_mode);
  const [maxIndividual, setMaxIndividual] = useState(
    parsed.max_individual_rating !== null ? String(parsed.max_individual_rating) : '',
  );
  const [maxPair, setMaxPair] = useState(
    parsed.max_pair_rating !== null ? String(parsed.max_pair_rating) : '',
  );
  const [tolerance, setTolerance] = useState(String(parsed.tolerance ?? 0.1));
  const [autoCheckOnRegister, setAutoCheckOnRegister] = useState(parsed.auto_check_on_register);
  const [buckets, setBuckets] = useState<PvnaTierBucket[]>(
    parsed.tier_buckets.length > 0 ? parsed.tier_buckets : DEFAULT_PVNA_TIER_BUCKETS,
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setEnabled(parsed.enabled);
    setRatingMode(parsed.rating_mode);
    setMaxIndividual(
      parsed.max_individual_rating !== null ? String(parsed.max_individual_rating) : '',
    );
    setMaxPair(parsed.max_pair_rating !== null ? String(parsed.max_pair_rating) : '');
    setTolerance(String(parsed.tolerance ?? 0.1));
    setAutoCheckOnRegister(parsed.auto_check_on_register);
    setBuckets(parsed.tier_buckets.length > 0 ? parsed.tier_buckets : DEFAULT_PVNA_TIER_BUCKETS);
    setFeedback(null);
  }, [categoryId, parsed]);

  const isSingles = categoryType === 'singles';

  const handleBucketMaxChange = (index: number, raw: string) => {
    const num = Number(raw);
    setBuckets((prev) =>
      prev.map((b, i) =>
        i === index ? { ...b, max_rating: Number.isFinite(num) && num > 0 ? num : b.max_rating } : b,
      ),
    );
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);

    const payload: PvnaRulesConfig = {
      enabled,
      rating_mode: ratingMode,
      max_individual_rating: maxIndividual.trim() ? Number(maxIndividual) : null,
      max_pair_rating: !isSingles && maxPair.trim() ? Number(maxPair) : null,
      tolerance: tolerance.trim() ? Math.max(0, Number(tolerance) || 0) : 0,
      auto_check_on_register: autoCheckOnRegister,
      tier_buckets: buckets,
    };

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_category_pvna_rules', {
        p_category_id: categoryId,
        p_pvna_rules: payload,
      });

      if (error) {
        setFeedback({
          type: 'err',
          text: error.message.includes('FORBIDDEN')
            ? 'Chỉ Trưởng BTC, Điều phối viên hoặc Super Admin mới có quyền cấu hình PVNA.'
            : error.message,
        });
        return;
      }

      setFeedback({
        type: 'ok',
        text: 'Đã lưu cấu hình giới hạn trình độ PVNA cho nội dung này.',
      });
      onSaved?.(categoryId, payload);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="pvna-rules-config-card"
      className={cn(
        'rounded-2xl border border-[#0F3D2E]/15 bg-white p-3.5 sm:p-4 space-y-3.5',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h4 className="text-sm font-bold text-[#0F3D2E] flex items-center gap-1.5">
            <Target className="w-4 h-4 text-[#C9A227]" />
            Giới hạn trình độ PVNA (Phân trình)
          </h4>
          {categoryName && (
            <p className="text-xs text-slate-500">
              Nội dung: <span className="font-semibold text-slate-700">{categoryName}</span>
            </p>
          )}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() => setEnabled((v) => !v)}
          className={cn(
            'min-h-[36px] px-3 rounded-full text-xs font-bold transition-colors shrink-0 border',
            enabled
              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
              : 'bg-slate-100 text-slate-600 border-slate-200',
          )}
        >
          {enabled ? 'Đang bật' : 'Đang tắt'}
        </button>
      </div>

      {feedback && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-medium',
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {feedback.text}
        </div>
      )}

      {enabled && (
        <div className="space-y-3">
          {/* Chế độ điểm */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Chế độ điểm PVNA áp dụng</label>
            <div className="grid grid-cols-2 gap-2">
              {(['doubles', 'singles'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setRatingMode(mode)}
                  className={cn(
                    'min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors',
                    ratingMode === mode
                      ? 'border-[#0F3D2E] bg-[#0F3D2E]/10 text-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  {mode === 'doubles' ? 'Điểm Đôi (Doubles)' : 'Điểm Đơn (Singles)'}
                </button>
              ))}
            </div>
          </div>

          {/* Trần điểm */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">
                Trần cá nhân (Max)
              </label>
              <input
                type="number"
                step="0.05"
                min="1"
                max="8"
                inputMode="decimal"
                placeholder="VD: 3.50"
                value={maxIndividual}
                onChange={(e) => setMaxIndividual(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
            </div>

            {!isSingles && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Trần tổng cặp (Max)
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="2"
                  max="15"
                  inputMode="decimal"
                  placeholder="VD: 6.50"
                  value={maxPair}
                  onChange={(e) => setMaxPair(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">
                Dung sai cảnh báo
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                inputMode="decimal"
                placeholder="0.10"
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Gợi ý phân trình A / B / C */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">
              Mốc gợi ý phân trình tự động (điểm tối đa mỗi trình)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {buckets.map((b, idx) => (
                <div
                  key={b.code}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-2 space-y-1"
                >
                  <div className="text-[11px] font-bold text-[#0F3D2E]">Trình {b.code}</div>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    max="10"
                    inputMode="decimal"
                    value={b.max_rating}
                    onChange={(e) => handleBucketMaxChange(idx, e.target.value)}
                    className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2 text-base font-bold tabular-nums text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Auto check toggle */}
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 cursor-pointer min-h-[44px]">
            <div className="text-xs font-medium text-slate-700">
              Tự động tra cứu PVNA chạy nền khi VĐV đăng ký mới
            </div>
            <input
              type="checkbox"
              checked={autoCheckOnRegister}
              onChange={(e) => setAutoCheckOnRegister(e.target.checked)}
              className="w-4 h-4 accent-[#0F3D2E] rounded"
            />
          </label>
        </div>
      )}

      <button
        type="button"
        disabled={saving}
        onClick={handleSave}
        className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
      >
        {saving ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <ShieldCheck className="w-4 h-4 text-[#C9A227]" />
        )}
        {saving ? 'Đang lưu cấu hình PVNA...' : 'Lưu giới hạn trình độ PVNA'}
        {!saving && <Check className="w-3.5 h-3.5 opacity-80" />}
      </button>
    </div>
  );
}
