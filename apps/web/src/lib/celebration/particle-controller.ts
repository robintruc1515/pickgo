export type ParticleMode = 'confetti' | 'sparks' | 'fireworks';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  decay: number;
  gravity: number;
}

const PALETTES: Record<string, string[]> = {
  COMMON: ['#34D399', '#165B43', '#FFFFFF'],
  RARE: ['#38BDF8', '#E2E8F0', '#C9A227'],
  EPIC: ['#C084FC', '#FDE68A', '#FFFFFF'],
  LEGENDARY: ['#C9A227', '#FDE68A', '#165B43', '#FFFFFF'],
  MYTHIC: ['#F59E0B', '#C81E3A', '#FDE68A', '#FFFFFF'],
};

/**
 * 60 FPS Canvas ParticleController with reduced-motion & low-memory device scaling.
 */
export class ParticleController {
  private rafId: number | null = null;
  private particles: Particle[] = [];

  public start(
    canvas: HTMLCanvasElement,
    mode: ParticleMode,
    rarity: string,
    reducedMotion: boolean,
  ): void {
    this.stop(canvas);
    if (reducedMotion) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const lowMem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
    const cap = lowMem && lowMem <= 2 ? 35 : width < 640 ? 55 : 95;
    const colors = PALETTES[rarity] ?? PALETTES.LEGENDARY!;

    this.particles = [];
    for (let i = 0; i < cap; i += 1) {
      const angle = mode === 'confetti' ? Math.random() * Math.PI * 2 : Math.random() * Math.PI * 2;
      const speed = mode === 'fireworks' ? 3 + Math.random() * 7 : 1.5 + Math.random() * 5;
      this.particles.push({
        x: mode === 'confetti' ? width * (0.2 + Math.random() * 0.6) : width * 0.5,
        y: mode === 'confetti' ? height * 0.25 : height * 0.42,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (mode === 'confetti' ? 2 : 1.5),
        size: mode === 'sparks' ? 2 + Math.random() * 3 : 4 + Math.random() * 5,
        color: colors[i % colors.length]!,
        alpha: 1,
        decay: 0.008 + Math.random() * 0.01,
        gravity: mode === 'sparks' ? 0.04 : 0.12,
      });
    }

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      let alive = 0;
      for (const p of this.particles) {
        if (p.alpha <= 0.02) continue;
        alive += 1;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.alpha -= p.decay;

        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        if (mode === 'confetti') {
          ctx.fillRect(p.x, p.y, p.size, p.size * 0.6);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      if (alive > 0) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop(canvas?: HTMLCanvasElement | null): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.particles = [];
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
}
