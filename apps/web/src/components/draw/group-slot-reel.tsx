'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { REVEAL_PACE_SPECS, type RevealPace } from '@tournament-os/engine';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';

export interface GroupReelCandidate {
  code: string;
  label: string;
  sublabel: string;
  isDecoy?: boolean;
  isTarget?: boolean;
}

export interface GroupSlotReelProps {
  candidates: GroupReelCandidate[];
  targetCode: string;
  decoyCode: string;
  pace: RevealPace;
  runKey: string | number;
  onComplete: () => void;
}

const CARD_HEIGHT = 78;
const VIEWPORT_HEIGHT = 246;

function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

export function GroupSlotReel({
  candidates,
  targetCode,
  decoyCode,
  pace,
  runKey,
  onComplete,
}: GroupSlotReelProps) {
  const [countdown, setCountdown] = useState<number | null>(3);
  const [phase, setPhase] = useState<'countdown' | 'spinning' | 'near_miss' | 'locked'>('countdown');
  const [offsetY, setOffsetY] = useState<number>(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
  }, []);

  const { reelItems, targetIndex, decoyIndex } = useMemo(() => {
    const safeCandidates: GroupReelCandidate[] =
      candidates.length > 0
        ? candidates
        : [
            { code: 'A', label: 'BẢNG A', sublabel: 'Nhánh A' },
            { code: 'B', label: 'BẢNG B', sublabel: 'Nhánh B' },
          ];

    const list: GroupReelCandidate[] = [];
    const loops = pace === 'dramatic_9_5s' ? 7 : 4;
    for (let i = 0; i < loops; i++) {
      for (const c of safeCandidates) {
        list.push({ ...c, isDecoy: false, isTarget: false });
      }
    }

    const decoyItem =
      safeCandidates.find((c) => c.code === decoyCode) ??
      safeCandidates.find((c) => c.code !== targetCode) ??
      safeCandidates[0]!;
    const targetItem =
      safeCandidates.find((c) => c.code === targetCode) ?? safeCandidates[0]!;

    const decoyIdx = list.length;
    list.push({ ...decoyItem, isDecoy: true, isTarget: false });

    const targetIdx = list.length;
    list.push({ ...targetItem, isDecoy: false, isTarget: true });

    // Trailing cards after target so viewport stays filled
    for (let i = 0; i < 3; i++) {
      list.push({ ...safeCandidates[i % safeCandidates.length]!, isDecoy: false, isTarget: false });
    }

    return { reelItems: list, targetIndex: targetIdx, decoyIndex: decoyIdx };
  }, [candidates, decoyCode, pace, targetCode]);

  useEffect(() => {
    const spec = REVEAL_PACE_SPECS[pace] ?? REVEAL_PACE_SPECS.dramatic_9_5s;
    const centerOffset = VIEWPORT_HEIGHT / 2 - CARD_HEIGHT / 2;
    const finalY = targetIndex * CARD_HEIGHT - centerOffset;
    const decoyY = decoyIndex * CARD_HEIGHT - centerOffset - 8;

    if (reducedMotion) {
      setCountdown(null);
      setPhase('locked');
      setOffsetY(finalY);
      drawAudioEngine.playLockClick();
      const t = window.setTimeout(() => {
        drawAudioEngine.playRevealFanfare();
        onCompleteRef.current();
      }, 450);
      return () => window.clearTimeout(t);
    }

    let rafId = 0;
    let lastTickIndex = -1;
    let cancelled = false;

    setCountdown(3);
    setPhase('countdown');
    setOffsetY(0);
    drawAudioEngine.playCountdownBeep(3);

    const stepMs = spec.countdownStepMs;
    const totalCountdownMs = stepMs * 3;
    const t2 = window.setTimeout(() => {
      if (cancelled) return;
      setCountdown(2);
      drawAudioEngine.playCountdownBeep(2);
    }, stepMs);

    const t1 = window.setTimeout(() => {
      if (cancelled) return;
      setCountdown(1);
      drawAudioEngine.playCountdownBeep(1);
    }, stepMs * 2);

    const tSpin = window.setTimeout(() => {
      if (cancelled) return;
      setCountdown(null);
      setPhase('spinning');
      const spinStart = performance.now();
      const hasNearMiss = pace === 'dramatic_9_5s';
      const spinDuration = spec.spinMs;
      const nearMissPoint = hasNearMiss ? 0.78 : 1;

      const tick = (now: number) => {
        if (cancelled) return;
        const elapsed = now - spinStart;
        const progress = Math.min(1, elapsed / spinDuration);

        let y = 0;
        if (hasNearMiss) {
          if (progress < nearMissPoint) {
            const p1 = progress / nearMissPoint;
            y = decoyY * easeOutQuart(p1);
          } else {
            setPhase('near_miss');
            drawAudioEngine.playNearMissTension();
            const p2 = (progress - nearMissPoint) / (1 - nearMissPoint);
            y = decoyY + (finalY - decoyY) * easeOutQuart(p2);
          }
        } else {
          y = finalY * easeOutQuart(progress);
        }

        setOffsetY(y);
        const cardIdx = Math.floor((y + centerOffset) / CARD_HEIGHT);
        if (cardIdx !== lastTickIndex) {
          lastTickIndex = cardIdx;
          drawAudioEngine.playCardTick(Math.max(0.25, 1 - progress * 0.7));
        }

        if (progress < 1) {
          rafId = window.requestAnimationFrame(tick);
        } else {
          drawAudioEngine.stopNearMissTension();
          setPhase('locked');
          drawAudioEngine.playLockClick();
          window.setTimeout(() => {
            if (cancelled) return;
            drawAudioEngine.playRevealFanfare();
            onCompleteRef.current();
          }, spec.silenceMs);
        }
      };

      rafId = window.requestAnimationFrame(tick);
    }, totalCountdownMs);

    return () => {
      cancelled = true;
      window.clearTimeout(t2);
      window.clearTimeout(t1);
      window.clearTimeout(tSpin);
      if (rafId) window.cancelAnimationFrame(rafId);
      drawAudioEngine.stopNearMissTension();
    };
  }, [decoyIndex, pace, reducedMotion, runKey, targetIndex]);

  return (
    <div className="relative mx-auto w-full max-w-sm">
      {countdown !== null && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl bg-[#04110C]/85 backdrop-blur-sm">
          <span className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
            Chuẩn bị quay chia bảng
          </span>
          <span className="mt-1 text-6xl font-black text-[#C9A227] tabular-nums animate-pulse">
            {countdown}
          </span>
        </div>
      )}

      <div
        className="relative overflow-hidden rounded-2xl border-2 border-[#C9A227]/60 bg-[#071D15] shadow-2xl"
        style={{ height: VIEWPORT_HEIGHT }}
      >
        {/* Center lock indicator */}
        <div
          className="pointer-events-none absolute inset-x-3 top-1/2 z-10 -translate-y-1/2 rounded-xl border-2 border-[#C9A227] bg-[#C9A227]/10 shadow-[0_0_24px_rgba(201,162,39,0.35)]"
          style={{ height: CARD_HEIGHT }}
        />

        {phase === 'near_miss' && (
          <div className="pointer-events-none absolute top-2 inset-x-0 z-20 flex justify-center">
            <span className="rounded-full bg-[#C81E3A] px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow">
              Sắp rơi vào bảng này?!
            </span>
          </div>
        )}

        <div
          className="will-change-transform px-4"
          style={{ transform: `translate3d(0, -${offsetY}px, 0)` }}
        >
          {reelItems.map((item, idx) => (
            <div
              key={`${item.code}-${idx}`}
              className="flex items-center justify-between rounded-xl px-4 my-1"
              style={{ height: CARD_HEIGHT - 8 }}
            >
              <div>
                <p className="text-lg font-black tracking-wide text-white">{item.label}</p>
                <p className="text-[11px] font-medium text-emerald-200/80">{item.sublabel}</p>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[#C9A227]/60 bg-[#0F3D2E] text-base font-black text-[#FDE68A]">
                {item.code}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
