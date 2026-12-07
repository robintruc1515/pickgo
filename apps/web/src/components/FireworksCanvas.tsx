'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { cn } from '@/lib/utils';
import {
  getFireworkSalvoConfig,
  NORDIC_FIREWORKS_COLORS,
  type HonorRevealItem,
} from '@/lib/honor-reveal-logic';

export type FireworkBurstIntensity = 'primary' | 'secondary' | 'tap';

export interface FireworksCanvasHandle {
  triggerSalvoSequence: () => void;
  launchBurstAt: (clientX: number, clientY: number) => void;
  clearAll: () => void;
}

export interface FireworksCanvasProps {
  rarity: string | null | undefined;
  kind?: HonorRevealItem['kind'];
  reducedMotion?: boolean;
  triggerKey?: string | null;
  onBurst?: (intensity: FireworkBurstIntensity) => void;
  className?: string;
}

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  color: string;
  secondaryColor: string;
  doubleRing: boolean;
  sparksCount: number;
  intensity: FireworkBurstIntensity;
  trail: Array<{ x: number; y: number }>;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  alpha: number;
  decay: number;
  twinklePhase: number;
  trail: Array<{ x: number; y: number }>;
}

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  color: string;
  rot: number;
  vrot: number;
  flip: number;
  vflip: number;
  swayPhase: number;
  alpha: number;
}

interface GoldDust {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  color: string;
}

const MAX_ROCKETS = 12;
const MAX_SPARKS = 420;
const MAX_CONFETTI = 90;
const MAX_GOLD_DUST = 80;

function pickColor(index?: number): string {
  if (typeof index === 'number') {
    return NORDIC_FIREWORKS_COLORS[index % NORDIC_FIREWORKS_COLORS.length]!;
  }
  return NORDIC_FIREWORKS_COLORS[
    Math.floor(Math.random() * NORDIC_FIREWORKS_COLORS.length)
  ]!;
}

export const FireworksCanvas = forwardRef<FireworksCanvasHandle, FireworksCanvasProps>(
  function FireworksCanvas(
    { rarity, kind, reducedMotion = false, triggerKey = null, onBurst, className },
    ref,
  ) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rafIdRef = useRef<number | null>(null);
    const lastTimeRef = useRef<number>(0);
    const sizeRef = useRef<{ w: number; h: number; dpr: number }>({
      w: 390,
      h: 844,
      dpr: 1,
    });
    const timersRef = useRef<number[]>([]);
    const rocketsRef = useRef<Rocket[]>([]);
    const sparksRef = useRef<Spark[]>([]);
    const confettiRef = useRef<ConfettiPiece[]>([]);
    const dustRef = useRef<GoldDust[]>([]);

    const onBurstRef = useRef(onBurst);
    onBurstRef.current = onBurst;

    const configRef = useRef(getFireworkSalvoConfig(rarity, kind, reducedMotion));
    configRef.current = getFireworkSalvoConfig(rarity, kind, reducedMotion);

    const clearTimers = useCallback(() => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    }, []);

    const stopLoop = useCallback(() => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastTimeRef.current = 0;
    }, []);

    const clearCanvasSurface = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }, []);

    const clearAll = useCallback(() => {
      clearTimers();
      stopLoop();
      rocketsRef.current = [];
      sparksRef.current = [];
      confettiRef.current = [];
      dustRef.current = [];
      clearCanvasSurface();
    }, [clearCanvasSurface, clearTimers, stopLoop]);

    const syncCanvasSize = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas || typeof window === 'undefined') return;
      const w = Math.max(window.innerWidth || 390, 1);
      const h = Math.max(window.innerHeight || 844, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w, h, dpr };
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }, []);

    const detonateAt = useCallback(
      (
        x: number,
        y: number,
        color: string,
        secondaryColor: string,
        count: number,
        doubleRing: boolean,
        intensity: FireworkBurstIntensity,
      ) => {
        const sparks = sparksRef.current;
        const allowed = Math.max(0, MAX_SPARKS - sparks.length);
        const spawnCount = Math.min(count, Math.max(allowed, 16));

        if (sparks.length + spawnCount > MAX_SPARKS) {
          sparks.splice(0, sparks.length + spawnCount - MAX_SPARKS);
        }

        for (let i = 0; i < spawnCount; i++) {
          const angle = (Math.PI * 2 * i) / spawnCount + (Math.random() - 0.5) * 0.22;
          const isInner = doubleRing && i % 3 === 0;
          const baseSpeed = isInner
            ? 2.1 + Math.random() * 1.4
            : 3.4 + Math.random() * 3.1;
          sparks.push({
            x,
            y,
            vx: Math.cos(angle) * baseSpeed,
            vy: Math.sin(angle) * baseSpeed - 0.5,
            color: isInner ? secondaryColor : color,
            size: isInner ? 1.8 + Math.random() * 1.1 : 2.1 + Math.random() * 1.4,
            alpha: 1,
            decay: 0.013 + Math.random() * 0.008,
            twinklePhase: Math.random() * Math.PI * 2,
            trail: [{ x, y }],
          });
        }

        // Warm champagne-white core glint sparks
        const coreCount = Math.min(10, Math.max(0, MAX_SPARKS - sparks.length));
        for (let i = 0; i < coreCount; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 0.8 + Math.random() * 1.5;
          sparks.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: '#FFFFFF',
            size: 1.9,
            alpha: 1,
            decay: 0.025 + Math.random() * 0.012,
            twinklePhase: Math.random() * Math.PI * 2,
            trail: [{ x, y }],
          });
        }

        onBurstRef.current?.(intensity);
      },
      [],
    );

    const spawnConfettiBurst = useCallback((cx: number, cy: number, count: number) => {
      const list = confettiRef.current;
      if (list.length + count > MAX_CONFETTI) {
        list.splice(0, Math.min(list.length, list.length + count - MAX_CONFETTI));
      }
      for (let i = 0; i < count; i++) {
        list.push({
          x: cx + (Math.random() - 0.5) * 120,
          y: cy + (Math.random() - 0.5) * 40,
          vx: (Math.random() - 0.5) * 5.2,
          vy: -2.2 - Math.random() * 3.8,
          w: 6 + Math.random() * 4.5,
          h: 3.5 + Math.random() * 2.5,
          color: pickColor(),
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.14,
          flip: Math.random() * Math.PI * 2,
          vflip: 0.08 + Math.random() * 0.1,
          swayPhase: Math.random() * Math.PI * 2,
          alpha: 0.96,
        });
      }
    }, []);

    const spawnGoldenDustRain = useCallback((count: number) => {
      const { w } = sizeRef.current;
      const dust = dustRef.current;
      if (dust.length + count > MAX_GOLD_DUST) {
        dust.splice(0, Math.min(dust.length, dust.length + count - MAX_GOLD_DUST));
      }
      const goldColors = ['#FDE047', '#C9A227', '#FFFFFF'];
      for (let i = 0; i < count; i++) {
        dust.push({
          x: Math.random() * w,
          y: -10 - Math.random() * 140,
          vx: (Math.random() - 0.5) * 0.6,
          vy: 0.85 + Math.random() * 1.15,
          size: 1.5 + Math.random() * 2.1,
          alpha: 0.65 + Math.random() * 0.35,
          phase: Math.random() * Math.PI * 2,
          color: goldColors[i % goldColors.length]!,
        });
      }
    }, []);

    const ensureLoop = useCallback(() => {
      if (rafIdRef.current !== null || reducedMotion) return;

      const tick = (now: number) => {
        const canvas = canvasRef.current;
        if (!canvas) {
          stopLoop();
          return;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          stopLoop();
          return;
        }

        if (lastTimeRef.current === 0) {
          lastTimeRef.current = now;
        }
        const dtMs = Math.min(34, Math.max(8, now - lastTimeRef.current));
        lastTimeRef.current = now;
        const dt = dtMs / 16.667;

        const { w, h, dpr } = sizeRef.current;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        // 1. Update & Draw Launching Rockets (normal blend + bright core)
        const rockets = rocketsRef.current;
        for (let i = rockets.length - 1; i >= 0; i--) {
          const r = rockets[i]!;
          r.trail.push({ x: r.x, y: r.y });
          if (r.trail.length > 7) r.trail.shift();

          r.x += r.vx * dt;
          r.y += r.vy * dt;
          r.vy += 0.045 * dt;

          const distY = r.y - r.targetY;
          if (distY <= 0 || r.vy >= -0.8) {
            detonateAt(
              r.x,
              r.y,
              r.color,
              r.secondaryColor,
              r.sparksCount,
              r.doubleRing,
              r.intensity,
            );
            rockets.splice(i, 1);
            continue;
          }

          if (r.trail.length >= 2) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (let t = 1; t < r.trail.length; t++) {
              const p0 = r.trail[t - 1]!;
              const p1 = r.trail[t]!;
              ctx.strokeStyle = r.color;
              ctx.globalAlpha = (t / r.trail.length) * 0.85;
              ctx.lineWidth = 1.4 + (t / r.trail.length) * 1.4;
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.stroke();
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = 0.95;
            ctx.beginPath();
            ctx.arc(r.x, r.y, 2.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        // 2. Update & Draw Spherical Burst Sparks
        const sparks = sparksRef.current;
        if (sparks.length > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';

          for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i]!;
            s.trail.push({ x: s.x, y: s.y });
            if (s.trail.length > 5) s.trail.shift();

            s.vx *= Math.pow(0.965, dt);
            s.vy *= Math.pow(0.965, dt);
            s.vy += 0.095 * dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.alpha -= s.decay * dt;
            s.twinklePhase += 0.25 * dt;

            if (s.alpha <= 0.02 || s.y > h + 40) {
              sparks.splice(i, 1);
              continue;
            }

            const twinkle = 0.78 + 0.22 * Math.sin(s.twinklePhase);
            const drawAlpha = Math.max(0, Math.min(1, s.alpha * twinkle));

            if (s.trail.length >= 2) {
              for (let t = 1; t < s.trail.length; t++) {
                const p0 = s.trail[t - 1]!;
                const p1 = s.trail[t]!;
                const ratio = t / s.trail.length;
                ctx.strokeStyle = s.color;
                ctx.globalAlpha = drawAlpha * ratio * 0.9;
                ctx.lineWidth = Math.max(0.9, s.size * ratio);
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(p1.x, p1.y);
                ctx.stroke();
              }
            }

            ctx.fillStyle = s.color;
            ctx.globalAlpha = drawAlpha;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.size * 0.65, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.restore();
        }

        // 3. Update & Draw Metallic Confetti (source-over)
        const confetti = confettiRef.current;
        for (let i = confetti.length - 1; i >= 0; i--) {
          const c = confetti[i]!;
          c.swayPhase += 0.08 * dt;
          c.vx *= Math.pow(0.985, dt);
          c.vy = Math.min(2.6, c.vy + 0.045 * dt);
          c.x += (c.vx + Math.sin(c.swayPhase) * 0.42) * dt;
          c.y += c.vy * dt;
          c.rot += c.vrot * dt;
          c.flip += c.vflip * dt;
          if (c.y > h * 0.7) {
            c.alpha -= 0.015 * dt;
          }

          if (c.alpha <= 0.02 || c.y > h + 30) {
            confetti.splice(i, 1);
            continue;
          }

          const scaleY = Math.max(0.2, Math.abs(Math.cos(c.flip)));
          ctx.save();
          ctx.globalAlpha = Math.max(0, c.alpha);
          ctx.translate(c.x, c.y);
          ctx.rotate(c.rot);
          ctx.scale(1, scaleY);
          ctx.fillStyle = c.color;
          ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
          ctx.restore();
        }

        // 4. Update & Draw Golden Dust Rain
        const dust = dustRef.current;
        if (dust.length > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (let i = dust.length - 1; i >= 0; i--) {
            const d = dust[i]!;
            d.phase += 0.07 * dt;
            d.x += (d.vx + Math.sin(d.phase) * 0.25) * dt;
            d.y += d.vy * dt;
            if (d.y > h * 0.65) {
              d.alpha -= 0.01 * dt;
            }
            if (d.alpha <= 0.02 || d.y > h + 20) {
              dust.splice(i, 1);
              continue;
            }
            const shimmer = 0.6 + 0.4 * Math.sin(d.phase * 1.7);
            ctx.globalAlpha = Math.max(0, d.alpha * shimmer);
            ctx.fillStyle = d.color;
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.size, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        const hasWork =
          rockets.length > 0 ||
          sparks.length > 0 ||
          confetti.length > 0 ||
          dust.length > 0;

        if (hasWork) {
          rafIdRef.current = requestAnimationFrame(tick);
        } else {
          rafIdRef.current = null;
          lastTimeRef.current = 0;
          ctx.clearRect(0, 0, w, h);
        }
      };

      rafIdRef.current = requestAnimationFrame(tick);
    }, [detonateAt, reducedMotion, stopLoop]);

    const launchRocketTo = useCallback(
      (
        startX: number,
        targetX: number,
        targetY: number,
        color: string,
        secondaryColor: string,
        sparksCount: number,
        doubleRing: boolean,
        intensity: FireworkBurstIntensity,
      ) => {
        if (reducedMotion) return;
        syncCanvasSize();
        const { h } = sizeRef.current;
        const startY = h + 8;
        const dy = targetY - startY;
        const flightFrames = 26;
        const vy = dy / flightFrames - 0.5 * 0.045 * flightFrames;
        const vx = (targetX - startX) / flightFrames;

        if (rocketsRef.current.length >= MAX_ROCKETS) {
          rocketsRef.current.shift();
        }
        rocketsRef.current.push({
          x: startX,
          y: startY,
          vx,
          vy,
          targetX,
          targetY,
          color,
          secondaryColor,
          doubleRing,
          sparksCount,
          intensity,
          trail: [{ x: startX, y: startY }],
        });
        ensureLoop();
      },
      [ensureLoop, reducedMotion, syncCanvasSize],
    );

    const launchBurstAt = useCallback(
      (clientX: number, clientY: number) => {
        if (reducedMotion) return;
        syncCanvasSize();
        const { w, h } = sizeRef.current;
        const clampedX = Math.max(24, Math.min(w - 24, clientX));
        const clampedY = Math.max(48, Math.min(h - 120, clientY));
        const c1 = pickColor();
        const c2 = pickColor();
        const count = Math.max(36, configRef.current.sparksPerBurst || 48);
        detonateAt(clampedX, clampedY, c1, c2, count, true, 'tap');
        if (configRef.current.enableConfetti) {
          spawnConfettiBurst(clampedX, clampedY, 14);
        }
        ensureLoop();
      },
      [detonateAt, ensureLoop, reducedMotion, spawnConfettiBurst, syncCanvasSize],
    );

    const triggerSalvoSequence = useCallback(() => {
      const cfg = configRef.current;
      if (reducedMotion || cfg.salvos === 0) return;

      clearTimers();
      syncCanvasSize();
      const { w, h } = sizeRef.current;

      // Salvo 1: Center explosion
      launchRocketTo(
        w * 0.5,
        w * 0.5,
        h * (cfg.tier === 'subtle' ? 0.27 : 0.23),
        '#FDE047',
        '#FFFFFF',
        cfg.sparksPerBurst,
        cfg.tier !== 'subtle',
        'primary',
      );
      if (cfg.enableConfetti) {
        const tConf1 = window.setTimeout(() => {
          spawnConfettiBurst(sizeRef.current.w * 0.5, sizeRef.current.h * 0.24, cfg.tier === 'grand' ? 36 : 28);
          ensureLoop();
        }, 420);
        timersRef.current.push(tConf1);
      }

      if (cfg.salvos >= 2) {
        // Salvo 2: Diagonal upper-left & upper-right bursts
        const tLeft = window.setTimeout(() => {
          const cur = sizeRef.current;
          launchRocketTo(
            cur.w * 0.3,
            cur.w * 0.22,
            cur.h * 0.19,
            '#C81E3A',
            '#FDE047',
            cfg.sparksPerBurst - 6,
            true,
            'secondary',
          );
        }, 480);

        const tRight = window.setTimeout(() => {
          const cur = sizeRef.current;
          launchRocketTo(
            cur.w * 0.7,
            cur.w * 0.78,
            cur.h * 0.21,
            '#34D399',
            '#FFFFFF',
            cfg.sparksPerBurst - 6,
            true,
            'secondary',
          );
          if (cfg.enableConfetti) {
            spawnConfettiBurst(cur.w * 0.5, cur.h * 0.2, 26);
          }
        }, 640);
        timersRef.current.push(tLeft, tRight);
      }

      if (cfg.salvos >= 3) {
        // Salvo 3: Crown burst + Golden dust rain
        const tCrown = window.setTimeout(() => {
          const cur = sizeRef.current;
          launchRocketTo(
            cur.w * 0.5,
            cur.w * 0.5,
            cur.h * 0.15,
            '#C9A227',
            '#FDE047',
            cfg.sparksPerBurst + 4,
            true,
            'primary',
          );
          if (cfg.enableGoldenRain) {
            spawnGoldenDustRain(65);
          }
        }, 1050);
        timersRef.current.push(tCrown);
      }
    }, [
      clearTimers,
      ensureLoop,
      launchRocketTo,
      reducedMotion,
      spawnConfettiBurst,
      spawnGoldenDustRain,
      syncCanvasSize,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        triggerSalvoSequence,
        launchBurstAt,
        clearAll,
      }),
      [clearAll, launchBurstAt, triggerSalvoSequence],
    );

    // Sync viewport resize & clean teardown on unmount / reducedMotion
    useEffect(() => {
      if (reducedMotion) {
        clearAll();
        return;
      }
      syncCanvasSize();
      const onResize = () => syncCanvasSize();
      window.addEventListener('resize', onResize);
      return () => {
        window.removeEventListener('resize', onResize);
        clearAll();
      };
    }, [clearAll, reducedMotion, syncCanvasSize]);

    // Trigger salvo sequence whenever triggerKey updates
    useEffect(() => {
      if (!triggerKey || reducedMotion) return;
      triggerSalvoSequence();
    }, [reducedMotion, triggerKey, triggerSalvoSequence]);

    if (reducedMotion) {
      return null;
    }

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-testid="honor-fireworks-canvas"
        className={cn('pointer-events-none fixed inset-0 z-20 h-full w-full', className)}
      />
    );
  },
);
