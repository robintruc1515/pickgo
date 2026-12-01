'use client';

import { useEffect, useState } from 'react';

interface VisualViewportState {
  height: number | null;
  offsetTop: number;
  isKeyboardOpen: boolean;
}

/**
 * Tracks window.visualViewport on iOS Safari / PWA standalone so full-screen
 * Messenger chat rooms stay pinned above the virtual keyboard without clipping
 * the bottom composer bar.
 */
export function useVisualViewportHeight(enabled = true): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>({
    height: null,
    offsetTop: 0,
    isKeyboardOpen: false,
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      // Only lock fixed height on mobile viewports (< 1024px)
      if (window.innerWidth >= 1024) {
        setState({ height: null, offsetTop: 0, isKeyboardOpen: false });
        return;
      }
      const nextHeight = Math.round(vv.height);
      const nextOffsetTop = Math.max(0, Math.round(vv.offsetTop));
      const keyboardOpen = window.innerHeight - vv.height > 120;
      setState({
        height: nextHeight,
        offsetTop: nextOffsetTop,
        isKeyboardOpen: keyboardOpen,
      });
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update);

    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [enabled]);

  return state;
}
