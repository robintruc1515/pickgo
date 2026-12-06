'use client';

import { useEffect, useState } from 'react';
import { Copy, Check, X, ArrowUpRight, ExternalLink, Mail } from 'lucide-react';
import {
  getClientBrowserEnvironment,
  copyTextWithFallback,
  type BrowserEnvironment,
} from '@/lib/in-app-browser';
import { Button } from '@/components/ui/button';
import { getCanonicalCurrentPageUrl } from '@/lib/app-url';

const DISMISS_KEY = 'tournamentos_webview_banner_dismissed';

export function InAppBrowserGuard() {
  const [env, setEnv] = useState<BrowserEnvironment | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const detected = getClientBrowserEnvironment();
    setEnv(detected);
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DISMISS_KEY) === '1') {
      setDismissed(true);
    }
  }, []);

  if (!env || !env.isInAppBrowser || dismissed) return null;

  const appLabel =
    env.appName === 'zalo'
      ? 'Zalo'
      : env.appName === 'facebook'
        ? 'Facebook'
        : env.appName === 'messenger'
          ? 'Messenger'
          : 'ứng dụng';

  const targetBrowser = env.os === 'ios' ? 'Mở bằng Safari' : 'Mở bằng Chrome';

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(getCanonicalCurrentPageUrl());
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleDismiss = () => {
    setDismissed(true);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(DISMISS_KEY, '1');
    }
  };

  return (
    <div className="sticky top-0 z-50 w-full bg-amber-50 border-b border-amber-300 px-3 py-2.5 shadow-sm">
      <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
        <div className="text-xs sm:text-sm text-amber-950 leading-snug flex-1">
          Đang mở trong <strong>{appLabel}</strong> — Bấm{' '}
          <span className="inline-block px-1.5 py-0.5 rounded bg-amber-200 font-bold">⋯</span> góc trên phải →{' '}
          <strong>{targetBrowser}</strong> để xem mượt &amp; cài app
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleCopy}
            className="min-h-[40px] px-3 bg-white border-amber-400 text-amber-950 text-xs font-semibold"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Đã copy' : 'Copy link'}
          </Button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Đóng thông báo"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-amber-800 hover:bg-amber-200/70"
          >
            <X className="w-4 h-4" />
          </button>
          <ArrowUpRight className="w-4 h-4 text-amber-700 hidden sm:block" />
        </div>
      </div>
    </div>
  );
}

export function InAppOAuthModal({
  open,
  os,
  onClose,
  onSwitchToMagicLink,
}: {
  open: boolean;
  os: 'ios' | 'android' | 'other';
  onClose: () => void;
  onSwitchToMagicLink?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const browserName = os === 'ios' ? 'Safari' : 'Chrome';

  const handleCopyUrl = async () => {
    const ok = await copyTextWithFallback(getCanonicalCurrentPageUrl());
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-gray-900">
              Google chặn đăng nhập trong Zalo/FB
            </h3>
            <p className="text-sm text-gray-600 mt-1">
              Bạn chỉ cần mở trang này bằng <strong>{browserName}</strong> là đăng nhập Google được ngay.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-950">
          <div className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-amber-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
              1
            </span>
            <span>Bấm nút <strong>Copy đường dẫn đăng nhập</strong> bên dưới.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-amber-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
              2
            </span>
            <span>
              Bấm nút <span className="px-1.5 py-0.5 rounded bg-amber-200 font-bold">⋯</span> ở góc trên phải → chọn{' '}
              <strong>Mở bằng {browserName}</strong> (hoặc mở {browserName} và dán link).
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <Button
            type="button"
            onClick={handleCopyUrl}
            className="w-full min-h-[48px] text-base font-semibold"
          >
            {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
            {copied ? 'Đã copy! Mở ' + browserName + ' và dán ngay' : 'Copy đường dẫn đăng nhập'}
          </Button>

          {onSwitchToMagicLink && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                onSwitchToMagicLink();
              }}
              className="w-full min-h-[48px] text-sm font-semibold"
            >
              <Mail className="w-4 h-4" />
              Hoặc dùng mã OTP 6 số qua Email
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
