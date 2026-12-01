'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, BellOff, Loader2, CheckCircle2 } from 'lucide-react';
import { usePushNotifications } from '@/hooks/use-push-notifications';

export function PushNotificationBanner() {
  const pathname = usePathname();
  const { isSupported, isSubscribed, permission, isLoading, error, subscribe, unsubscribe } =
    usePushNotifications();
  const [dismissed, setDismissed] = useState(false);

  // /notifications already renders its own in-card push prompt with iOS guide
  if (!isSupported || dismissed || pathname.startsWith('/notifications')) {
    return null;
  }

  // If already granted and subscribed, don't show the prompt banner (or show quiet status)
  if (permission === 'granted' && isSubscribed) {
    return null;
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#0F3D2E]/15 bg-gradient-to-r from-[#ECFDF5] via-emerald-50/40 to-white p-4 shadow-sm mb-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-[#C9A227] shadow-sm">
            <Bell className="h-5 w-5" />
          </div>
          <div>
            <h4 className="font-semibold text-[#0F172A] text-sm">
              Bật thông báo tức thì PickGo
            </h4>
            <p className="text-xs text-slate-600 mt-0.5">
              Nhận thông báo giải đấu, kết quả trận đấu, xác nhận tham gia CLB và điểm danh theo thời gian thực.
            </p>
            {permission === 'denied' ? (
              <p className="text-xs text-slate-600 mt-1">
                Trình duyệt đang tắt quyền thông báo. Bạn có thể bật lại trong phần Cài đặt trang web của trình duyệt.
              </p>
            ) : error ? (
              <p className="text-xs text-amber-800 mt-1">{error}</p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="min-h-[44px] px-3 text-xs font-medium text-slate-500 hover:text-slate-700 transition"
          >
            Để sau
          </button>
          <button
            type="button"
            onClick={subscribe}
            disabled={isLoading || permission === 'denied'}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#165B43] transition disabled:opacity-50"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Đang xử lý...
              </>
            ) : (
              <>
                <Bell className="h-3.5 w-3.5 text-[#C9A227]" />
                Bật thông báo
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
