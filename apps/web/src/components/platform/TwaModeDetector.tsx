'use client';

import { useEffect } from 'react';
import { detectAndPersistAndroidTwaMode } from '@/lib/platform/app-shell-mode';

/**
 * Headless detector mounted in the root layout so `?source=twa` or
 * `android-app://` referrer is captured on whichever route opens first.
 */
export function TwaModeDetector() {
  useEffect(() => {
    detectAndPersistAndroidTwaMode();
  }, []);

  return null;
}
