'use client';

import { useEffect, useState } from 'react';
import { Download, Smartphone, X, Share, PlusSquare, CheckCircle2, MoreVertical } from 'lucide-react';
import { getClientBrowserEnvironment, type BrowserEnvironment } from '@/lib/in-app-browser';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import { Button } from '@/components/ui/button';

const SNOOZE_KEY = 'tournamentos_pwa_snooze_until';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PwaInstallGuide({
  forceOpenSignal,
  hideFloatingBanner = false,
  offsetForBottomNav = false,
}: {
  forceOpenSignal?: number;
  hideFloatingBanner?: boolean;
  offsetForBottomNav?: boolean;
}) {
  const isAndroidApp = useIsAndroidPlayApp();
  const [env, setEnv] = useState<BrowserEnvironment | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showSheet, setShowSheet] = useState(false);

  useEffect(() => {
    const detected = getClientBrowserEnvironment();
    setEnv(detected);

    // Hide completely if already standalone or inside Zalo/FB WebView (Module 1 takes priority)
    if (detected.isStandalonePwa || detected.isInAppBrowser) {
      setShowBanner(false);
      return;
    }

    const snoozeUntil = Number(localStorage.getItem(SNOOZE_KEY) || '0');
    if (Date.now() >= snoozeUntil) {
      setShowBanner(true);
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  useEffect(() => {
    if (forceOpenSignal && forceOpenSignal > 0) {
      setShowSheet(true);
    }
  }, [forceOpenSignal]);

  const handleSnooze = () => {
    setShowBanner(false);
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SEVEN_DAYS_MS));
  };

  const handleAndroidInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setShowBanner(false);
      }
      setDeferredPrompt(null);
    } else {
      setShowSheet(true);
    }
  };

  if (!env || env.isStandalonePwa || env.isInAppBrowser || isAndroidApp) return null;

  return (
    <>
      {showBanner && !showSheet && !hideFloatingBanner && (
        <div
          className={`fixed inset-x-3 max-w-lg mx-auto rounded-2xl border border-[#0F3D2E]/20 bg-white p-3.5 shadow-xl ${
            offsetForBottomNav
              ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-3 z-30'
              : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40'
          }`}
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#0F3D2E] text-white flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0F172A] truncate">Cài App PickGo</p>
                <p className="text-xs text-slate-500 truncate">Mở 1 chạm, nhận lịch gọi sân</p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                onClick={() => (env.os === 'ios' ? setShowSheet(true) : void handleAndroidInstall())}
                className="min-h-[44px] px-3 text-xs font-bold whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                {env.os === 'ios' ? 'Cài ra MH chính' : 'Cài App'}
              </Button>
              <button
                type="button"
                onClick={handleSnooze}
                aria-label="Để sau 7 ngày"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visual Bottom Sheet for iOS 3-step or Android manual 2-step */}
      {showSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
          onClick={() => setShowSheet(false)}
        >
          <div
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#0F172A]">
                  Cài App ra Màn hình chính
                </h3>
                <p className="text-sm text-slate-600">
                  {env.os === 'ios'
                    ? 'Làm theo 3 bước đơn giản trên Safari:'
                    : 'Làm theo 2 bước trên Chrome / Edge:'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSheet(false)}
                aria-label="Đóng"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {env.os === 'ios' ? (
              <div className="space-y-3 text-sm text-gray-800">
                <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border">
                  <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
                    <Share className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold">Bước 1: Bấm biểu tượng Chia sẻ (Share)</div>
                    <div className="text-xs text-gray-500">Nằm ở thanh dưới cùng của trình duyệt Safari.</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border">
                  <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
                    <PlusSquare className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold">Bước 2: Chọn &ldquo;Thêm vào MH chính&rdquo;</div>
                    <div className="text-xs text-gray-500">Kéo xuống trong menu chia sẻ để thấy dấu +.</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold">Bước 3: Bấm &ldquo;Thêm&rdquo; ở góc trên phải</div>
                    <div className="text-xs text-gray-500">
                      Mở app trực tiếp như Zalo và nhận thông báo gọi sân/kèo mới.
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-gray-800">
                <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border">
                  <div className="w-10 h-10 rounded-xl bg-gray-200 text-gray-800 flex items-center justify-center shrink-0">
                    <MoreVertical className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold">Bước 1: Bấm biểu tượng ⋮ góc trên phải</div>
                    <div className="text-xs text-gray-500">Mở menu tùy chọn của Chrome / Edge.</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 border">
                  <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
                    <Download className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold">Bước 2: Chọn &ldquo;Cài đặt ứng dụng / Thêm vào MH chính&rdquo;</div>
                    <div className="text-xs text-gray-500">Xác nhận để thêm biểu tượng PickGo.</div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowSheet(false);
                  handleSnooze();
                }}
                className="flex-1 min-h-[48px]"
              >
                Để sau
              </Button>
              <Button
                type="button"
                onClick={() => setShowSheet(false)}
                className="flex-1 min-h-[48px]"
              >
                Đã hiểu
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function PwaInstallTriggerButton({
  onClick,
  className = '',
}: {
  onClick: () => void;
  className?: string;
}) {
  const isAndroidApp = useIsAndroidPlayApp();
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const env = getClientBrowserEnvironment();
    setHidden(env.isStandalonePwa);
  }, []);

  if (hidden || isAndroidApp) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[44px] flex items-center gap-2 text-sm font-medium text-[#0F3D2E] hover:bg-[#ECFDF5] rounded-xl px-3 py-2 transition ${className}`}
    >
      <Smartphone className="w-4 h-4 shrink-0" />
      Cài App ra Màn hình chính
    </button>
  );
}
