'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, BellOff, Loader2, CheckCircle2 } from 'lucide-react';
import { usePushNotifications } from '@/hooks/use-push-notifications';

const PUSH_BANNER_DISMISSED_KEY = 'pickgo_push_banner_dismissed_v1';

export function PushNotificationBanner() {
  const pathname = usePathname();
  const { isSupported, isSubscribed, permission, isLoading, error, subscribe } =
    usePushNotifications();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(PUSH_BANNER_DISMISSED_KEY) === '1') {
        setDismissed(true);
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(PUSH_BANNER_DISMISSED_KEY, '1');
    } catch {
      // ignore storage access issues
    }
  };

  // /notifications already renders its own in-card push prompt with iOS guide
  if (
    !isSupported ||
    dismissed ||
    pathname.startsWith('/notifications') ||
    pathname.startsWith('/onboarding') ||
    pathname.includes('/chat')
  ) {
    return null;
  }

  // If already granted and subscribed, don't show the prompt banner
  if (permission === 'granted' && isSubscribed) {
    return null;
  }

  return (
    <div
      data-testid="push-notification-banner"
      className="w-full rounded-none border-x-0 border-t-0 border-b border-[#0F3D2E]/15 bg-[#ECFDF5] px-3 py-2.5 md:mb-4 md:rounded-2xl md:border md:px-4 md:py-3 md:shadow-xs"
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-[#C9A227] shadow-xs">
            <Bell className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold leading-tight text-[#0F172A] truncate">
              Bật thông báo tức thì PickGo
            </p>
            <p className="mt-0.5 text-[11.5px] font-medium leading-snug text-[#334155] line-clamp-2">
              {permission === 'denied'
                ? 'Quyền thông báo đang tắt — bật lại trong Cài đặt trình duyệt.'
                : error
                  ? error
                  : 'Nhận ngay lịch gọi sân, tỷ số Live & lời mời giải đấu.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleDismiss}
            className="min-h-[40px] rounded-xl px-2.5 text-[12px] font-semibold text-[#475569] hover:bg-white/80 hover:text-[#0F172A] transition whitespace-nowrap"
          >
            Để sau
          </button>
          <button
            type="button"
            onClick={subscribe}
            disabled={isLoading || permission === 'denied'}
            className="inline-flex items-center gap-1.5 min-h-[40px] rounded-xl bg-[#0F3D2E] px-3 text-[12px] font-bold text-white shadow-xs hover:bg-[#165B43] transition disabled:opacity-50 whitespace-nowrap"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang xử lý...</span>
              </>
            ) : (
              <>
                <Bell className="h-3.5 w-3.5 text-[#C9A227] shrink-0" />
                <span>Bật thông báo</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function PushNotificationSetting() {
  const { isSupported, isSubscribed, permission, isLoading, error, subscribe, unsubscribe } =
    usePushNotifications();

  if (!isSupported) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
        Trình duyệt này không hỗ trợ Web Push Notifications.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
              isSubscribed ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {isSubscribed ? <CheckCircle2 className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Thông báo đẩy (Web Push)</h4>
            <p className="text-xs text-slate-500">
              {isSubscribed
                ? 'Đang nhận thông báo đẩy trên thiết bị này'
                : 'Nhận thông báo giải đấu, lời mời và kết quả trực tiếp'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={isSubscribed ? unsubscribe : subscribe}
          disabled={isLoading || (!isSubscribed && permission === 'denied')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
            isSubscribed
              ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              : 'bg-[#0F3D2E] text-white hover:bg-[#165B43] shadow-sm'
          }`}
        >
          {isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isSubscribed ? (
            'Tắt thông báo'
          ) : (
            'Bật thông báo'
          )}
        </button>
      </div>
      {permission === 'denied' ? (
        <p className="mt-2 rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-xs text-slate-600 border border-amber-200/70">
          Trình duyệt đang từ chối quyền thông báo. Vui lòng mở Cài đặt trang web trên trình duyệt để cho phép lại.
        </p>
      ) : error ? (
        <p className="mt-2 text-xs text-amber-800">{error}</p>
      ) : null}
    </div>
  );
}
