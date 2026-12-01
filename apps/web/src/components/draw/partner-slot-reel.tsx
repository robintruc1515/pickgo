'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  REVEAL_PACE_SPECS,
  evaluateReelCardFloat,
  getSkillTierLabelVi,
  type PartnerDrawPlayer,
  type RevealPace,
} from '@tournament-os/engine';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';

const CARD_HEIGHT = 82;
const VIEWPORT_HEIGHT = 246; // Shows 3 cards vertically with center card framed

export interface PartnerSlotReelProps {
  selfPlayer: PartnerDrawPlayer;
  partnerPlayer: PartnerDrawPlayer;
  decoyPlayer?: PartnerDrawPlayer | null;
  candidatePool: PartnerDrawPlayer[];
  pace: RevealPace;
  rngSeed: string;
  onComplete: () => void;
}

type ReelPhase = 'countdown' | 'spinning' | 'silence' | 'complete';

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  vRot: number;
  life: number;
}

const CONFETTI_COLORS = ['#C9A227', '#FDE68A', '#165B43', '#C81E3A', '#FFFFFF', '#34D399'];

function buildReelStrip(
  candidatePool: PartnerDrawPlayer[],
  partnerPlayer: PartnerDrawPlayer,
  decoyPlayer: PartnerDrawPlayer | null | undefined,
  pace: RevealPace,
  rngSeed: string,
): PartnerDrawPlayer[] {
  const spec = REVEAL_PACE_SPECS[pace];
  const fillerPool = candidatePool.filter((p) => p.id !== partnerPlayer.id);
  const safePool = fillerPool.length > 0 ? fillerPool : [partnerPlayer];

  // Deterministic lightweight hash so strip order is repeatable for a given seed
  let hash = 2166136261;
  for (let i = 0; i < rngSeed.length; i += 1) {
    hash ^= rngSeed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const items: PartnerDrawPlayer[] = [];
  for (let i = 0; i < spec.totalItems; i += 1) {
    if (i === spec.winnerIndex) {
      items.push(partnerPlayer);
    } else if (pace === 'dramatic_9_5s' && i === spec.winnerIndex - 1 && decoyPlayer) {
      items.push(decoyPlayer);
    } else {
      const idx = Math.abs((hash + i * 7 + (i % 3) * 13) % safePool.length);
      let chosen = safePool[idx];
      // Prevent identical consecutive cards for realistic reel variety
      if (safePool.length > 1 && items.length > 0 && items[items.length - 1]?.id === chosen.id) {
        chosen = safePool[(idx + 1) % safePool.length];
      }
      items.push(chosen);
    }
  }
  return items;
}

export function PartnerSlotReel({
  selfPlayer,
  partnerPlayer,
  decoyPlayer,
  candidatePool,
  pace,
  rngSeed,
  onComplete,
}: PartnerSlotReelProps) {
  const spec = REVEAL_PACE_SPECS[pace];
  const [phase, setPhase] = useState<ReelPhase>('countdown');
  const [countdownNum, setCountdownNum] = useState<3 | 2 | 1>(3);
  const [nearMissTension, setNearMissTension] = useState(false);
  const [lockedGold, setLockedGold] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const confettiRef = useRef<HTMLCanvasElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const strip = useMemo(
    () => buildReelStrip(candidatePool, partnerPlayer, decoyPlayer, pace, rngSeed),
    [candidatePool, partnerPlayer, decoyPlayer, pace, rngSeed],
  );

  // Detect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Launch confetti burst helper
  const fireConfetti = () => {
    const canvas = confettiRef.current;
    if (!canvas || typeof window === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const particles: ConfettiParticle[] = Array.from({ length: 72 }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 8.5;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3.2,
        size: 5 + Math.random() * 6,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rotation: Math.random() * 360,
        vRot: (Math.random() - 0.5) * 14,
        life: 1,
      };
    });

    let rafId = 0;
    const tick = () => {
      ctx.clearRect(0, 0, rect.width, rect.height);
      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.24;
        p.vx *= 0.985;
        p.rotation += p.vRot;
        p.life -= 0.018;
        if (p.life > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate((p.rotation * Math.PI) / 180);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
          ctx.restore();
        }
      }
      if (alive) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  };

  // Master synchronized animation timeline (strictly dramatic_9_5s OR fast_5s)
  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    const timers: number[] = [];

    // Graceful reduced-motion path: 2s calm fade directly to server partner
    if (reducedMotion) {
      setPhase('silence');
      setLockedGold(true);
      drawAudioEngine.playLockClick();
      const t = window.setTimeout(() => {
        if (cancelled) return;
        drawAudioEngine.playRevealFanfare();
        setPhase('complete');
        onCompleteRef.current();
      }, 1800);
      return () => {
        cancelled = true;
        window.clearTimeout(t);
        drawAudioEngine.stopNearMissTension();
      };
    }

    const centerOffset = (VIEWPORT_HEIGHT - CARD_HEIGHT) / 2;

    const startSpinLoop = () => {
      if (cancelled) return;
      setPhase('spinning');
      const spinStart = performance.now();
      let lastCardIdx = -1;
      let tensionStarted = false;

      const step = (now: number) => {
        if (cancelled) return;
        const elapsed = now - spinStart;
        const u = Math.min(1, elapsed / spec.spinMs);
        const cardFloat = evaluateReelCardFloat(u, spec.winnerIndex, pace);
        const y = centerOffset - cardFloat * CARD_HEIGHT;

        if (trackRef.current) {
          trackRef.current.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
        }

        const currentCardIdx = Math.floor(cardFloat + 0.08);
        if (currentCardIdx !== lastCardIdx && currentCardIdx >= 0) {
          lastCardIdx = currentCardIdx;
          const speedNorm = Math.max(0, 1 - u * 1.12);
          drawAudioEngine.playCardTick(speedNorm);
        }

        // Single near-miss tension cue strictly in dramatic_9_5s final crawl
        if (pace === 'dramatic_9_5s' && u >= 0.58 && u < 0.97 && !tensionStarted) {
          tensionStarted = true;
          setNearMissTension(true);
          drawAudioEngine.playNearMissTension();
        }

        if (u < 1) {
          rafId = requestAnimationFrame(step);
        } else {
          // Exact final snap to server-authoritative winnerIndex
          const finalY = centerOffset - spec.winnerIndex * CARD_HEIGHT;
          if (trackRef.current) {
            trackRef.current.style.transform = `translate3d(0, ${finalY.toFixed(2)}px, 0)`;
          }
          setNearMissTension(false);
          setLockedGold(true);
          setPhase('silence');
          drawAudioEngine.playLockClick();

          // 0.35s dramatic dead silence (dramatic_9_5s) or 0.30s (fast_5s)
          const silenceTimer = window.setTimeout(() => {
            if (cancelled) return;
            drawAudioEngine.playRevealFanfare();
            fireConfetti();
            setPhase('complete');
            const finishTimer = window.setTimeout(() => {
              if (!cancelled) onCompleteRef.current();
            }, 680);
            timers.push(finishTimer);
          }, spec.silenceMs);
          timers.push(silenceTimer);
        }
      };

      rafId = requestAnimationFrame(step);
    };

    // Countdown 3 → 2 → 1
    setPhase('countdown');
    setCountdownNum(3);
    drawAudioEngine.playCountdownBeep(3);

    timers.push(
      window.setTimeout(() => {
        if (cancelled) return;
        setCountdownNum(2);
        drawAudioEngine.playCountdownBeep(2);
      }, spec.countdownStepMs),
    );

    timers.push(
      window.setTimeout(() => {
        if (cancelled) return;
        setCountdownNum(1);
        drawAudioEngine.playCountdownBeep(1);
      }, spec.countdownStepMs * 2),
    );

    timers.push(
      window.setTimeout(() => {
        if (cancelled) return;
        startSpinLoop();
      }, spec.countdownStepMs * 3),
    );

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      timers.forEach((id) => window.clearTimeout(id));
      drawAudioEngine.stopNearMissTension();
    };
  }, [pace, spec.countdownStepMs, spec.silenceMs, spec.spinMs, spec.winnerIndex, reducedMotion]);

  return (
    <div className="relative flex w-full max-w-md flex-col items-center px-3">
      {/* Confetti overlay canvas */}
      <canvas
        ref={confettiRef}
        className="pointer-events-none absolute inset-0 z-30 h-full w-full"
        aria-hidden="true"
      />

      {/* Pace & Self header */}
      <div className="mb-4 flex w-full items-center justify-between rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <AvatarWithFrame
            src={selfPlayer.avatarUrl}
            name={selfPlayer.displayName}
            size="sm"
            frame={selfPlayer.activeFrameKey ? { key: selfPlayer.activeFrameKey } : null}
          />
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-200/80">
              VĐV đang quay
            </p>
            <p className="truncate text-sm font-bold text-white">{selfPlayer.displayName}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full border border-[#C9A227]/50 bg-[#C9A227]/20 px-2.5 py-1 text-[11px] font-bold text-[#FDE68A]">
          {pace === 'dramatic_9_5s' ? '🔥 9.5s' : '⚡ 5.0s'}
        </span>
      </div>

      {/* Main Reel Stage */}
      <div
        className={`relative w-full overflow-hidden rounded-3xl border-2 bg-gradient-to-b from-[#061710] via-[#0B2B20] to-[#061710] shadow-2xl transition-all duration-300 ${
          lockedGold
            ? 'border-[#C9A227] shadow-[0_0_40px_rgba(201,162,39,0.45)]'
            : nearMissTension
              ? 'draw-micro-shake border-[#C81E3A]/90'
              : 'border-white/20'
        }`}
        style={{ height: `${VIEWPORT_HEIGHT}px` }}
      >
        {/* Top & Bottom vignette fades */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-20 bg-gradient-to-b from-[#061710] via-[#061710]/85 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-20 bg-gradient-to-t from-[#061710] via-[#061710]/85 to-transparent" />

        {/* Center Reticle Target Bracket */}
        <div
          className={`pointer-events-none absolute inset-x-3 z-20 rounded-2xl border-2 transition-all duration-200 ${
            lockedGold
              ? 'border-[#C9A227] bg-[#C9A227]/12 shadow-[0_0_24px_rgba(201,162,39,0.55)]'
              : nearMissTension
                ? 'draw-tension-bracket border-[#C9A227]'
                : 'border-[#C9A227]/65 bg-white/[0.04]'
          }`}
          style={{
            top: `${(VIEWPORT_HEIGHT - CARD_HEIGHT) / 2}px`,
            height: `${CARD_HEIGHT}px`,
          }}
        >
          {/* Left & right gold pointers */}
          <div className="absolute -left-1.5 top-1/2 h-4 w-3 -translate-y-1/2 rounded-r-full bg-[#C9A227] shadow" />
          <div className="absolute -right-1.5 top-1/2 h-4 w-3 -translate-y-1/2 rounded-l-full bg-[#C9A227] shadow" />
        </div>

        {/* Reduced Motion View */}
        {reducedMotion ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#FDE68A]">
              Đang mở tên Partner của bạn...
            </p>
            <div className="mt-3 flex items-center gap-3">
              <AvatarWithFrame
                src={partnerPlayer.avatarUrl}
                name={partnerPlayer.displayName}
                size="md"
                frame={partnerPlayer.activeFrameKey ? { key: partnerPlayer.activeFrameKey } : null}
              />
              <span className="text-xl font-black text-white">{partnerPlayer.displayName}</span>
            </div>
          </div>
        ) : (
          /* Rolling Strip */
          <div
            ref={trackRef}
            className="will-change-transform"
            style={{
              transform: `translate3d(0, ${(VIEWPORT_HEIGHT - CARD_HEIGHT) / 2}px, 0)`,
            }}
          >
            {strip.map((item, idx) => {
              const isWinnerSlot = idx === spec.winnerIndex;
              return (
                <div
                  key={`${item.id}-${idx}`}
                  className="flex items-center gap-3 px-6"
                  style={{ height: `${CARD_HEIGHT}px` }}
                >
                  <AvatarWithFrame
                    src={item.avatarUrl}
                    name={item.displayName}
                    size="md"
                    frame={item.activeFrameKey ? { key: item.activeFrameKey } : null}
                  />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-lg font-extrabold tracking-tight ${
                        lockedGold && isWinnerSlot ? 'text-[#FDE68A]' : 'text-white'
                      }`}
                    >
                      {item.displayName}
                    </p>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-emerald-100/75">
                      <span>{item.gender === 'female' ? 'Nữ' : item.gender === 'male' ? 'Nam' : 'VĐV'}</span>
                      <span>•</span>
                      <span>{getSkillTierLabelVi(item.skillTier)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 3–2–1 Spotlight Countdown Overlay */}
        {phase === 'countdown' && !reducedMotion && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#061710]/85 backdrop-blur-sm">
            <div className="relative flex h-28 w-28 items-center justify-center">
              <span
                key={`ring-${countdownNum}`}
                className="draw-shockwave absolute inset-0 rounded-full border-2 border-[#C9A227]"
              />
              <span
                key={`num-${countdownNum}`}
                className="draw-count-pop text-7xl font-black text-[#FDE68A] drop-shadow-[0_4px_24px_rgba(201,162,39,0.75)]"
              >
                {countdownNum}
              </span>
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-[0.2em] text-emerald-200/90">
              Chuẩn bị chốt Partner!
            </p>
          </div>
        )}
      </div>

      {/* Live status caption */}
      <div className="mt-4 text-center">
        {phase === 'countdown' && (
          <p className="text-sm font-semibold text-emerald-100/90">
            Đồng bộ tín hiệu từ Ban Tổ Chức...
          </p>
        )}
        {phase === 'spinning' && !nearMissTension && (
          <p className="text-sm font-semibold text-emerald-100/90">
            Đang xoay danh sách ứng viên hợp lệ...
          </p>
        )}
        {phase === 'spinning' && nearMissTension && (
          <p className="animate-pulse text-sm font-extrabold text-[#FDE68A]">
            🔥 Sắp dừng rồi — nín thở chờ vạch chốt!
          </p>
        )}
        {(phase === 'silence' || phase === 'complete') && (
          <p className="text-base font-black text-[#FDE68A]">
            🎯 ĐÃ CHỐT PARTNER CHÍNH THỨC!
          </p>
        )}
      </div>
    </div>
  );
}
