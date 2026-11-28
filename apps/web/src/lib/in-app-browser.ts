// ============================================================================
// In-App Browser (Zalo / Facebook / Messenger) & PWA Standalone Detection
// ============================================================================

export type InAppBrowserName = 'zalo' | 'facebook' | 'messenger' | 'instagram' | 'other' | null;
export type DeviceOS = 'ios' | 'android' | 'other';

export interface BrowserEnvironment {
  isInAppBrowser: boolean;
  appName: InAppBrowserName;
  os: DeviceOS;
  isStandalonePwa: boolean;
}

/**
 * Pure detector for embedded WebViews (Zalo, Facebook, Messenger, Instagram) and OS.
 */
export function detectBrowserEnvironment(
  userAgent: string,
  options: { isStandalonePwa?: boolean } = {},
): BrowserEnvironment {
  const ua = userAgent || '';

  let os: DeviceOS = 'other';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    os = 'ios';
  } else if (/Android/i.test(ua)) {
    os = 'android';
  }

  let appName: InAppBrowserName = null;
  if (/Zalo|ZaloTheme|ZaloLanguage/i.test(ua)) {
    appName = 'zalo';
  } else if (/Messenger|FB_IAB\/MESSENGER/i.test(ua)) {
    appName = 'messenger';
  } else if (/FBAN|FBAV|FB_IAB/i.test(ua)) {
    appName = 'facebook';
  } else if (/Instagram/i.test(ua)) {
    appName = 'instagram';
  } else if (os === 'ios' && /AppleWebKit/i.test(ua) && !/Safari/i.test(ua)) {
    appName = 'other';
  } else if (os === 'android' && /; wv\)/i.test(ua)) {
    appName = 'other';
  }

  return {
    isInAppBrowser: appName !== null,
    appName,
    os,
    isStandalonePwa: Boolean(options.isStandalonePwa),
  };
}

/**
 * Client-side helper checking `navigator.userAgent`, `display-mode: standalone`,
 * and `navigator.standalone` (iOS Safari).
 */
export function getClientBrowserEnvironment(): BrowserEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isInAppBrowser: false,
      appName: null,
      os: 'other',
      isStandalonePwa: false,
    };
  }

  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone,
  );

  return detectBrowserEnvironment(navigator.userAgent, {
    isStandalonePwa: standaloneMedia || iosStandalone,
  });
}

/**
 * Copy text to clipboard with textarea + execCommand('copy') fallback for iOS Safari & Zalo WebView.
 */
export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
