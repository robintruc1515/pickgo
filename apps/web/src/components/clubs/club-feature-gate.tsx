'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { Crown, Eye, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { useClubEntitlements } from '@/hooks/use-club-entitlements';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import {
  CLUB_FEATURE_META_MAP,
  type ClubEffectiveEntitlements,
  type ClubFeatureKey,
} from '@/lib/clubs/club-entitlements';
import { cn } from '@/lib/utils';

const ClubUpgradeModal = dynamic(
  () => import('@/components/clubs/ClubUpgradeModal').then((m) => m.ClubUpgradeModal),
  { ssr: false },
);

interface ClubFeatureGateProps {
  clubId: string;
  feature: ClubFeatureKey;
  initialEntitlements?: ClubEffectiveEntitlements | null;
  allowReadOnlyHistory?: boolean;
  historyButtonLabel?: string;
  compact?: boolean;
  children: ReactNode;
}

export function ClubFeatureGate({
  clubId,
  feature,
  initialEntitlements = null,
  allowReadOnlyHistory = false,
  historyButtonLabel = 'Xem lại dữ liệu lịch sử',
  compact = false,
  children,
}: ClubFeatureGateProps) {
  const { entitlements, loading, hasFeature } = useClubEntitlements(
    clubId,
    initialEntitlements,
  );
  const isAndroidApp = useIsAndroidPlayApp();
  const [viewingHistory, setViewingHistory] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const meta = CLUB_FEATURE_META_MAP[feature];

  // If still loading without initialEntitlements and no data yet, show minimal skeleton instead of flashing lock
  if (loading && !entitlements) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 text-xs text-slate-500 animate-pulse">
        Đang kiểm tra quyền tính năng {meta.label}...
      </div>
    );
  }

  if (hasFeature(feature)) {
    return <>{children}</>;
  }

  return (
    <div className="space-y-3">
      <div
        data-testid={`club-feature-gate-locked-${feature}`}
        className={cn(
          'relative overflow-hidden rounded-2xl border border-[#C9A227]/45 bg-gradient-to-br from-[#FFFDF7] via-white to-[#ECFDF5]/60 shadow-xs',
          compact ? 'p-4' : 'p-5',
        )}
      >
        <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-[#C9A227]/12 blur-2xl" />
        <div className="relative flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#C9A227]/40 bg-[#0F3D2E] text-[#C9A227] shadow-xs">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/15 px-2.5 py-0.5 text-[11px] font-extrabold text-[#8A6D0B] border border-[#C9A227]/35">
                <Crown className="h-3 w-3" />
                <span>
                  {entitlements?.is_expired
                    ? 'Gói CLB Pro đã hết hạn'
                    : '🔒 Tính năng dành cho CLB Pro'}
                </span>
              </div>
              <h3 className="text-[15px] font-extrabold text-[#0F172A] leading-snug">
                {meta.label}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {meta.description}
              </p>
              {entitlements?.is_expired && (
                <p className="text-[11px] font-semibold text-[#C81E3A]">
                  Dữ liệu lịch sử của CLB vẫn được bảo toàn nguyên vẹn. Gia hạn Pro để mở khóa lại thao tác mới.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isAndroidApp ? (
              <p
                data-testid="android-play-billing-notice"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700"
              >
                Gói hiện tại: <strong>CLB Miễn phí</strong> — Tính năng này thuộc gói <strong>CLB Pro</strong>. Quản lý gói CLB trên trình duyệt web.
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setUpgradeOpen(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs sm:text-sm font-bold text-white hover:bg-[#165B43] transition-colors"
              >
                <Sparkles className="h-4 w-4 text-[#C9A227]" />
                <span>💎 Nâng cấp CLB Pro</span>
              </button>
            )}

            {allowReadOnlyHistory && (
              <button
                type="button"
                onClick={() => setViewingHistory((v) => !v)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Eye className="h-4 w-4 text-[#0F3D2E]" />
                <span>
                  {viewingHistory ? 'Ẩn dữ liệu lịch sử' : historyButtonLabel}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {allowReadOnlyHistory && viewingHistory && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#C9A227]" />
            <span>
              Chế độ chỉ đọc dữ liệu lịch sử — nâng cấp gói CLB Pro để tạo mới hoặc chỉnh sửa.
            </span>
          </div>
          {children}
        </div>
      )}

      {!isAndroidApp && upgradeOpen && (
        <ClubUpgradeModal
          open={upgradeOpen}
          onClose={() => setUpgradeOpen(false)}
          clubId={clubId}
        />
      )}
    </div>
  );
}
