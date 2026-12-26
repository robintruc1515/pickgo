'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const DISMISS_STORAGE_KEY = 'pickgo_wrapped_2026_banner_dismissed';

export function WrappedEntryBanner({
  dismissible = false,
  className,
}: {
  dismissible?: boolean;
  className?: string;
}) {
  const [hidden, setHidden] = useState(dismissible);

  useEffect(() => {
    if (!dismissible) {
      setHidden(false);
      return;
    }
    try {
      setHidden(window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1');
    } catch {
      setHidden(false);
    }
  }, [dismissible]);

  if (hidden) return null;

  const handleDismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#0F3D2E] via-[#165B43] to-[#0F3D2E] p-3.5 text-white shadow-sm',
        className,
      )}
    >
      <div className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-[#C9A227]/20 blur-xl" />
      <div className="relative flex items-center gap-3">
        <Link
          href="/wrapped"
          className="flex min-h-[48px] flex-1 items-center gap-3 text-left"
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#C9A227]/50 bg-[#C9A227]/20 text-lg">
            <Sparkles className="h-5 w-5 text-[#FDE68A]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              Tổng kết năm 2026
            </p>
            <p className="truncate text-sm font-extrabold leading-tight text-white">
              Mở PickGo Wrapped của bạn
            </p>
            <p className="truncate text-xs text-emerald-100/85">
              Xem danh hiệu, cạ cứng &amp; tải ảnh khoe Zalo 9:16
            </p>
          </div>
          <span className="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-full bg-[#C9A227] px-3 text-xs font-extrabold text-[#0F3D2E]">
            Xem
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </Link>

        {dismissible && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Ẩn thông báo tổng kết năm"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
