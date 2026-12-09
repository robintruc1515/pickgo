'use client';

import { startTransition, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Home, Loader2, RotateCcw, Users } from 'lucide-react';
import {
  formatDiagnosticErrorCode,
  isChunkLoadError,
  tryAutoRecoverChunkError,
} from '@/lib/resilience/error-recovery';

interface ResilientErrorViewProps {
  error: Error & { digest?: string };
  reset: () => void;
  title: string;
  description: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  fullScreen?: boolean;
  scopeLabel?: string;
}

export function ResilientErrorView({
  error,
  reset,
  title,
  description,
  secondaryHref = '/clubs',
  secondaryLabel = 'Danh sách CLB',
  fullScreen = false,
  scopeLabel = 'Error boundary caught:',
}: ResilientErrorViewProps) {
  const router = useRouter();
  const [autoReloading, setAutoReloading] = useState(false);

  const chunkError = isChunkLoadError(error);
  const diagnosticCode = formatDiagnosticErrorCode(error);

  useEffect(() => {
    console.error(scopeLabel, error);
    if (isChunkLoadError(error) && tryAutoRecoverChunkError(window.sessionStorage)) {
      setAutoReloading(true);
      window.location.reload();
    }
  }, [error, scopeLabel]);

  const handleRetry = () => {
    if (chunkError) {
      window.location.reload();
      return;
    }
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  if (autoReloading) {
    return (
      <div
        className={
          fullScreen
            ? 'min-h-[100dvh] bg-[#F8F9FA] flex items-center justify-center px-4 py-10'
            : 'mx-auto max-w-md py-12 px-4'
        }
      >
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm space-y-3">
          <Loader2 className="mx-auto h-7 w-7 animate-spin text-[#0F3D2E]" />
          <p className="text-sm font-bold text-[#0F3D2E]">
            Đang cập nhật phiên bản mới của PickGo...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        fullScreen
          ? 'min-h-[100dvh] bg-[#F8F9FA] flex items-center justify-center px-4 py-10'
          : 'mx-auto max-w-md py-12 px-4'
      }
    >
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-[#C81E3A] border border-rose-100">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 justify-center pt-1">
          <button
            type="button"
            data-testid="error-retry-btn"
            onClick={handleRetry}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white hover:bg-[#165B43] transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
            Thử lại
          </button>
          <Link
            href={secondaryHref}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {fullScreen ? <Home className="h-4 w-4" /> : <Users className="h-4 w-4" />}
            {secondaryLabel}
          </Link>
        </div>
        <p
          data-testid="error-diagnostic-code"
          className="pt-1 text-[10px] leading-tight text-slate-400/80 font-mono break-all"
        >
          Mã lỗi: {diagnosticCode}
        </p>
      </div>
    </div>
  );
}
