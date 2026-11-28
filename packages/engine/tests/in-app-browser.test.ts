import { describe, it, expect } from 'vitest';
import { detectBrowserEnvironment } from '../../../apps/web/src/lib/in-app-browser.js';

describe('detectBrowserEnvironment', () => {
  it('detects Zalo iOS WebView', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/24.04.01 ZaloTheme/light';
    const env = detectBrowserEnvironment(ua);
    expect(env.isInAppBrowser).toBe(true);
    expect(env.appName).toBe('zalo');
    expect(env.os).toBe('ios');
  });

  it('detects Zalo Android WebView', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.6312.80 Mobile Safari/537.36 ZaloLanguage/vi ZaloTheme/light';
    const env = detectBrowserEnvironment(ua);
    expect(env.isInAppBrowser).toBe(true);
    expect(env.appName).toBe('zalo');
    expect(env.os).toBe('android');
  });

  it('detects Facebook iOS WebView', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 [FBAN/FBIOS;FBAV/435.0.0.42.112;]';
    const env = detectBrowserEnvironment(ua);
    expect(env.isInAppBrowser).toBe(true);
    expect(env.appName).toBe('facebook');
    expect(env.os).toBe('ios');
  });

  it('detects regular iOS Safari as non-WebView', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
    const env = detectBrowserEnvironment(ua);
    expect(env.isInAppBrowser).toBe(false);
    expect(env.appName).toBeNull();
    expect(env.os).toBe('ios');
  });

  it('detects regular Android Chrome as non-WebView', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';
    const env = detectBrowserEnvironment(ua);
    expect(env.isInAppBrowser).toBe(false);
    expect(env.appName).toBeNull();
    expect(env.os).toBe('android');
  });
});
