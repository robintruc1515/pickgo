'use client';

import { CheckCircle2, Crown, Lock, Sparkles } from 'lucide-react';
import {
  CLUB_FEATURE_CATALOG,
  formatClubExpiryDateVN,
  getRemainingDays,
  type ClubEffectiveEntitlements,
} from '@/lib/clubs/club-entitlements';
import { cn } from '@/lib/utils';

export function ClubPlanStatusCard({
  entitlements,
}: {
  entitlements: ClubEffectiveEntitlements | null;
}) {
  if (!entitlements) return null;

  const isProEffective =
    entitlements.effective_plan === 'pro' ||
    entitlements.effective_plan === 'enterprise';
  const remainingDays = getRemainingDays(entitlements.expires_at);
  const enabledCount = CLUB_FEATURE_CATALOG.filter(
    (f) => entitlements.features?.[f.key] === true,
  ).length;

  return (
    <div
      id="club-plan-card"
      data-testid="club-plan-status-card"
      className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <Crown className={cn('h-3.5 w-3.5', isProEffective ? 'text-[#C9A227]' : 'text-slate-400')} />
            <span>Gói hiện tại của CLB</span>
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-[#0F172A] flex flex-wrap items-center gap-2">
            <span>
              {isProEffective
                ? entitlements.display_name || '💎 CLB Pro'
                : '🆓 CLB Miễn phí (Free)'}
            </span>
            {entitlements.status === 'trial' && !entitlements.is_expired && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-200">
                Dùng thử
              </span>
            )}
            {entitlements.is_expired && (
              <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-[#C81E3A] border border-rose-200">
                Đã hết hạn Pro
              </span>
            )}
          </h3>
          <p className="text-xs text-slate-500">
            {isProEffective && entitlements.expires_at
              ? `Hạn sử dụng đến ${formatClubExpiryDateVN(entitlements.expires_at)}${remainingDays !== null && remainingDays >= 0 ? ` (còn ${remainingDays} ngày)` : ''}`
              : isProEffective
                ? 'Hiệu lực vĩnh viễn • Không giới hạn thời gian'
                : `Đang mở ${enabledCount}/${CLUB_FEATURE_CATALOG.length} tính năng trên PickGo`}
          </p>
        </div>

        <span
          className={cn(
            'rounded-full px-3 py-1 text-xs font-extrabold border shrink-0',
            isProEffective
              ? 'bg-[#C9A227]/15 text-[#8A6D0B] border-[#C9A227]/40'
              : 'bg-slate-100 text-slate-700 border-slate-200',
          )}
        >
          {isProEffective ? '💎 CLB PRO' : '🆓 CLB FREE'}
        </span>
      </div>

      {/* Feature Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {CLUB_FEATURE_CATALOG.map((f) => {
          const enabled = entitlements.features?.[f.key] === true;
          const hasOverride = Object.prototype.hasOwnProperty.call(
            entitlements.feature_overrides ?? {},
            f.key,
          );
          return (
            <div
              key={f.key}
              className={cn(
                'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs',
                enabled
                  ? 'border-emerald-200/80 bg-[#ECFDF5]/60 text-[#0F3D2E]'
                  : 'border-slate-200/80 bg-slate-50/70 text-slate-500',
              )}
            >
              {enabled ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0F3D2E]" />
              ) : (
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-bold leading-snug">
                  {f.label}
                  {hasOverride && (
                    <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-800">
                      <Sparkles className="h-2.5 w-2.5" />
                      Riêng
                    </span>
                  )}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
