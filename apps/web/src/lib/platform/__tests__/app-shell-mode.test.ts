import { describe, expect, it } from 'vitest';
import { detectAndroidTwaFromSignals } from '../app-shell-mode';

describe('app-shell-mode (Android TWA detection)', () => {
  it('detects ?source=twa query parameter', () => {
    expect(detectAndroidTwaFromSignals({ search: '?source=twa' })).toBe(true);
    expect(detectAndroidTwaFromSignals({ search: '?foo=1&source=twa' })).toBe(true);
    expect(detectAndroidTwaFromSignals({ search: '?source=web' })).toBe(false);
  });

  it('detects android-app:// referrer', () => {
    expect(detectAndroidTwaFromSignals({ referrer: 'android-app://live.pickgo.app' })).toBe(true);
    expect(detectAndroidTwaFromSignals({ referrer: 'https://pickgo.live/' })).toBe(false);
  });

  it('detects persisted sessionStorage and cookie flags', () => {
    expect(detectAndroidTwaFromSignals({ sessionValue: '1' })).toBe(true);
    expect(detectAndroidTwaFromSignals({ sessionValue: '0' })).toBe(false);
    expect(detectAndroidTwaFromSignals({ cookieHeader: 'foo=bar; pickgo_android_twa=1' })).toBe(true);
    expect(detectAndroidTwaFromSignals({ cookieHeader: 'pickgo_android_twa=10' })).toBe(false);
    expect(detectAndroidTwaFromSignals({})).toBe(false);
  });
});
