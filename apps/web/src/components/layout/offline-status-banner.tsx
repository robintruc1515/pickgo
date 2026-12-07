'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineStatusBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const syncStatus = () => {
      if (typeof navigator !== 'undefined') {
        setOffline(!navigator.onLine);
      }
    };
    syncStatus();
    window.addEventListener('online', syncStatus);
    window.addEventListener('offline', syncStatus);
    return () => {
      window.removeEventListener('online', syncStatus);
      window.removeEventListener('offline', syncStatus);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full flex items-center gap-2 rounded-none border-b border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900 md:mb-3 md:rounded-xl md:border md:px-3.5 md:shadow-xs"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
      <span>Mất kết nối mạng — dữ liệu mới có thể chưa được đồng bộ.</span>
    </div>
  );
}
