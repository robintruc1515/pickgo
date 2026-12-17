'use client';

import { useEffect, useRef, useState } from 'react';
import { computeAutoStartTriggerDelayMs } from '@/lib/draw/lobby-countdown';

export interface UseAutoStartCountdownTriggerOptions {
  eventId: string | null | undefined;
  drawId: string | null | undefined;
  revealStatus: string | null | undefined;
  scheduledStartAt: string | null | undefined;
  autoStartOnCountdown: boolean;
  clockOffsetMs: number;
  isPriorityClient: boolean;
  onRefreshState?: () => Promise<unknown> | void;
}

export function useAutoStartCountdownTrigger({
  eventId,
  drawId,
  revealStatus,
  scheduledStartAt,
  autoStartOnCountdown,
  clockOffsetMs,
  isPriorityClient,
  onRefreshState,
}: UseAutoStartCountdownTriggerOptions): { isAutoStarting: boolean } {
  const [isAutoStarting, setIsAutoStarting] = useState(false);
  const triggeredKeysRef = useRef<Set<string>>(new Set());

  const revealStatusRef = useRef(revealStatus);
  revealStatusRef.current = revealStatus;
  const autoStartRef = useRef(autoStartOnCountdown);
  autoStartRef.current = autoStartOnCountdown;
  const scheduledStartRef = useRef(scheduledStartAt);
  scheduledStartRef.current = scheduledStartAt;
  const drawIdRef = useRef(drawId);
  drawIdRef.current = drawId;
  const onRefreshRef = useRef(onRefreshState);
  onRefreshRef.current = onRefreshState;

  useEffect(() => {
    if (!eventId || !drawId || revealStatus !== 'lobby' || !autoStartOnCountdown || !scheduledStartAt) {
      setIsAutoStarting(false);
      return;
    }

    const targetMs = Date.parse(scheduledStartAt);
    if (!Number.isFinite(targetMs)) {
      setIsAutoStarting(false);
      return;
    }

    const attemptKey = `${drawId}:${scheduledStartAt}`;
    let staggerTimer: number | null = null;
    let fallbackTimer: number | null = null;
    let checkTimer: number | null = null;
    let cancelled = false;

    const triggerOnce = () => {
      if (cancelled || triggeredKeysRef.current.has(attemptKey)) return;
      triggeredKeysRef.current.add(attemptKey);
      setIsAutoStarting(true);

      const delayMs = computeAutoStartTriggerDelayMs(isPriorityClient);
      staggerTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (
          revealStatusRef.current !== 'lobby' ||
          !autoStartRef.current ||
          drawIdRef.current !== drawId ||
          scheduledStartRef.current !== scheduledStartAt
        ) {
          return;
        }

        void fetch(`/api/tournaments/${eventId}/group-draw/auto-start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
        })
          .catch(() => null)
          .finally(() => {
            if (cancelled) return;
            fallbackTimer = window.setTimeout(() => {
              if (
                !cancelled &&
                revealStatusRef.current === 'lobby' &&
                drawIdRef.current === drawId
              ) {
                void onRefreshRef.current?.();
              }
            }, 1500);
          });
      }, delayMs);
    };

    const evaluateNow = () => {
      if (cancelled) return;
      const serverNowMs = Date.now() + clockOffsetMs;
      if (serverNowMs >= targetMs) {
        if (checkTimer !== null) {
          window.clearInterval(checkTimer);
          checkTimer = null;
        }
        triggerOnce();
      } else {
        setIsAutoStarting(false);
      }
    };

    evaluateNow();
    checkTimer = window.setInterval(evaluateNow, 200);

    return () => {
      cancelled = true;
      if (checkTimer !== null) window.clearInterval(checkTimer);
      if (staggerTimer !== null) window.clearTimeout(staggerTimer);
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    };
  }, [
    eventId,
    drawId,
    revealStatus,
    scheduledStartAt,
    autoStartOnCountdown,
    clockOffsetMs,
    isPriorityClient,
  ]);

  return { isAutoStarting };
}
