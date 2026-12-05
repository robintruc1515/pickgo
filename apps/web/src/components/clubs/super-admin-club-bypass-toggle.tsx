'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Shield } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  SUPER_ADMIN_BYPASS_OFF_DESC,
  SUPER_ADMIN_BYPASS_ON_DESC,
  SUPER_ADMIN_BYPASS_TITLE,
} from '@/lib/clubs/club-access';
import { cn } from '@/lib/utils';

interface SuperAdminClubBypassToggleProps {
  initialEnabled: boolean;
  variant?: 'card' | 'inline';
  onToast?: (kind: 'success' | 'error', message: string) => void;
  onToggled?: (nextEnabled: boolean) => void;
  className?: string;
}

export function SuperAdminClubBypassToggle({
  initialEnabled,
  variant = 'card',
  onToast,
  onToggled,
  className,
}: SuperAdminClubBypassToggleProps) {
  const router = useRouter();
  const supabase = createClient();
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [saving, setSaving] = useState(false);
  const [inlineToast, setInlineToast] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setEnabled(initialEnabled);
  }, [initialEnabled]);

  const notify = (kind: 'success' | 'error', message: string) => {
    if (onToast) {
      onToast(kind, message);
      return;
    }
    setInlineToast({ kind, message });
    setTimeout(() => {
      setInlineToast((cur) => (cur?.message === message ? null : cur));
    }, 3200);
  };

  const handleToggle = async () => {
    if (saving) return;
    const nextVal = !enabled;
    setSaving(true);
    setEnabled(nextVal);

    try {
      const { error } = await (
        supabase as unknown as {
          rpc: (
            name: string,
            params: { p_enabled: boolean },
          ) => Promise<{ data: unknown; error: { message: string } | null }>;
        }
      ).rpc('set_super_admin_club_bypass', { p_enabled: nextVal });

      if (error) {
        setEnabled(!nextVal);
        notify('error', `Không lưu được cài đặt: ${error.message}`);
        return;
      }

      notify(
        'success',
        nextVal
          ? 'Đã bật chế độ vào mọi CLB không cần duyệt.'
          : 'Đã tắt chế độ bypass — đang xem CLB như người dùng thường.',
      );
      onToggled?.(nextVal);
      router.refresh();
    } catch (err) {
      setEnabled(!nextVal);
      notify(
        'error',
        `Lỗi kết nối: ${err instanceof Error ? err.message : 'Vui lòng thử lại.'}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const switchButton = (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={SUPER_ADMIN_BYPASS_TITLE}
      data-testid="super-admin-club-bypass-switch"
      disabled={saving}
      onClick={() => void handleToggle()}
      className={cn(
        'inline-flex min-h-[44px] min-w-[60px] shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F3D2E] disabled:opacity-70',
        className,
      )}
    >
      <span
        className={cn(
          'relative inline-flex h-7 w-12 items-center rounded-full transition-colors',
          enabled ? 'bg-[#0F3D2E]' : 'bg-slate-300',
        )}
      >
        <span
          className={cn(
            'inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform',
            enabled ? 'translate-x-6' : 'translate-x-1',
          )}
        >
          {saving && <Loader2 className="h-3 w-3 animate-spin text-[#0F3D2E]" />}
        </span>
      </span>
    </button>
  );

  if (variant === 'inline') {
    return (
      <div className={cn('space-y-1.5', className)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="text-xs font-semibold text-[#0F3D2E]">
              {SUPER_ADMIN_BYPASS_TITLE}
            </span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold',
                enabled
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-200 text-slate-700',
              )}
            >
              {enabled ? 'Đang bật' : 'Đang tắt'}
            </span>
          </div>
          {switchButton}
        </div>
        {inlineToast && (
          <p
            className={cn(
              'text-[11px] font-semibold',
              inlineToast.kind === 'success' ? 'text-[#0F3D2E]' : 'text-[#C81E3A]',
            )}
          >
            {inlineToast.message}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="super-admin-club-bypass-card"
      className={cn(
        'rounded-2xl border border-[#C9A227]/45 bg-gradient-to-br from-[#FFFBEB] via-white to-white p-4 shadow-xs space-y-2',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-[#C9A227] shadow-2xs">
            <Shield className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-[#0F172A]">
                {SUPER_ADMIN_BYPASS_TITLE}
              </h3>
              <span
                className={cn(
                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold',
                  enabled
                    ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-[#0F3D2E]/20'
                    : 'bg-slate-100 text-slate-600 border border-slate-200',
                )}
              >
                {enabled ? 'Đang bật' : 'Đang tắt'}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              {enabled ? SUPER_ADMIN_BYPASS_ON_DESC : SUPER_ADMIN_BYPASS_OFF_DESC}
            </p>
          </div>
        </div>
        {switchButton}
      </div>
      {inlineToast && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-semibold',
            inlineToast.kind === 'success'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-red-200 bg-red-50 text-[#C81E3A]',
          )}
        >
          {inlineToast.message}
        </div>
      )}
    </div>
  );
}
