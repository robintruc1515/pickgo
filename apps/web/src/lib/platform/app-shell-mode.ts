'use client';

import { useEffect, useState } from 'react';

export const TWA_SESSION_KEY = 'pickgo_android_twa';
export const TWA_COOKIE_NAME = 'pickgo_android_twa';

export interface TwaSignalInput {
  search?: string;
  referrer?: string;
  sessionValue?: string | null;
  cookieHeader?: string;
}

/**
 * Pure detector determining whether the current app shell is running inside
 * the PickGo Android Play Store Trusted Web Activity (TWA).
 */
export function detectAndroidTwaFromSignals(signals: TwaSignalInput): boolean {
  const search = signals.search ?? '';
  if (search) {
    try {
      const qs = search.startsWith('?') ? search : `?${search}`;
      const params = new URLSearchParams(qs);
      if (params.get('source') === 'twa') return true;
    } catch {
      // ignore malformed query strings
    }
  }

  const referrer = signals.referrer ?? '';
  if (referrer.startsWith('android-app://')) return true;

  if (signals.sessionValue === '1') return true;

  const cookieHeader = signals.cookieHeader ?? '';
  if (cookieHeader && /(?:^|;\s*)pickgo_android_twa=1(?:;|$)/.test(cookieHeader)) {
    return true;
  }

  return false;
}

/**
 * Detects Android TWA launch signals and persists `pickgo_android_twa=1`
 * into both `sessionStorage` and a SameSite=Lax cookie so subsequent route
 * transitions keep TWA billing-safe / install-banner-free behavior intact.
 */
export function detectAndPersistAndroidTwaMode(): boolean {
  if (typeof window === 'undefined') return false;

  let sessionValue: string | null = null;
  try {
    sessionValue = window.sessionStorage.getItem(TWA_SESSION_KEY);
  } catch {
    sessionValue = null;
  }

  const isTwa = detectAndroidTwaFromSignals({
    search: window.location.search,
    referrer: typeof document !== 'undefined' ? document.referrer : '',
    sessionValue,
    cookieHeader: typeof document !== 'undefined' ? document.cookie : '',
  });

  if (isTwa) {
    try {
      window.sessionStorage.setItem(TWA_SESSION_KEY, '1');
    } catch {
      // ignore storage errors
    }
    try {
      document.cookie = `${TWA_COOKIE_NAME}=1; path=/; SameSite=Lax`;
    } catch {
      // ignore cookie errors
    }
  }

  return isTwa;
}

export function isAndroidPlayApp(): boolean {
  if (typeof window === 'undefined') return false;
  return detectAndPersistAndroidTwaMode();
}

export function useIsAndroidPlayApp(): boolean {
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    setIsAndroid(detectAndPersistAndroidTwaMode());
  }, []);

  return isAndroid;
}
