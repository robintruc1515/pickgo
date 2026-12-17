'use client';

/**
 * Pure Web Audio API SFX Engine for PickGo Live Partner Draw.
 * Zero external audio asset files required — sub-millisecond latency & offline-ready.
 * Must be unlocked via user gesture (`unlockAudio()`) for iOS Safari / Mobile Chrome compliance.
 */

type AudioContextCtor = typeof AudioContext;

class DrawAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private unlocked = false;
  private tensionOsc: OscillatorNode | null = null;
  private tensionGain: GainNode | null = null;
  private lastTickAt = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor: AudioContextCtor | undefined =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isUnlocked(): boolean {
    return this.unlocked && this.ctx?.state === 'running';
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (nextMuted) {
      this.stopNearMissTension();
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Call directly inside a user tap/click handler ("🔊 Sẵn sàng & Bật âm thanh").
   * Plays a 1-sample silent buffer so iOS Safari permanently unlocks AudioContext for the session.
   */
  public async unlockAudio(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      this.unlocked = true;
      return true;
    } catch {
      return false;
    }
  }

  public triggerHaptic(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore unsupported browsers
      }
    }
  }

  /**
   * 3–2–1 Stadium Countdown Beep (escalating pitch + punchy low thump).
   */
  public playCountdownBeep(step: 3 | 2 | 1): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const freqMap: Record<3 | 2 | 1, number> = {
      3: 440,
      2: 554.37,
      1: 783.99,
    };
    const freq = freqMap[step];

    // Main tone
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.985, now + 0.24);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);

    // Sub punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(step === 1 ? 130 : 95, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.16);
    subGain.gain.setValueAtTime(0.22, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.2);

    this.triggerHaptic(step === 1 ? 35 : 18);
  }

  /**
   * 1:1 synchronized mechanical card tick as each card crosses the center reticle.
   * `speedNormalized` in [0..1]: 1 = rapid bright clicks, 0 = deep dramatic ratchet detent.
   */
  public playCardTick(speedNormalized: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const nowMs = performance.now();
    if (nowMs - this.lastTickAt < 28) return; // guard against double-trigger on ultra-high refresh rates
    this.lastTickAt = nowMs;

    const clamped = Math.max(0, Math.min(1, speedNormalized));
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    // Crisp mechanical wheel click: higher frequency when fast, deeper woody knock when slow
    const baseFreq = 520 + clamped * 680;
    osc.type = clamped > 0.35 ? 'triangle' : 'square';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(120, baseFreq * 0.32), now + 0.032);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900 + clamped * 1200, now);
    filter.Q.setValueAtTime(2.2, now);

    const peak = clamped < 0.25 ? 0.22 : 0.13;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.05);

    if (clamped < 0.2) {
      this.triggerHaptic(10);
    }
  }

  /**
   * Low suspense drone during the single near-miss crawl (dramatic_9_5s only).
   */
  public playNearMissTension(): void {
    if (this.muted || this.tensionOsc) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(68, now);
    osc.frequency.linearRampToValueAtTime(92, now + 2.4);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(180, now);
    filter.frequency.linearRampToValueAtTime(420, now + 2.4);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.6);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);

    this.tensionOsc = osc;
    this.tensionGain = gain;
  }

  public stopNearMissTension(): void {
    if (!this.tensionOsc || !this.tensionGain) return;
    const osc = this.tensionOsc;
    const gain = this.tensionGain;
    this.tensionOsc = null;
    this.tensionGain = null;

    try {
      const ctx = this.ctx;
      if (ctx) {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
        osc.stop(now + 0.09);
      } else {
        osc.stop();
      }
    } catch {
      // Already stopped
    }
  }

  /**
   * Decisive metallic *CẠCH!* detent when the reel slips over the line and locks onto the real partner.
   */
  public playLockClick(): void {
    this.stopNearMissTension();
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;

    // Metallic snap
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(1480, now);
    snap.frequency.exponentialRampToValueAtTime(220, now + 0.07);
    snapGain.gain.setValueAtTime(0.3, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    snap.connect(snapGain);
    snapGain.connect(ctx.destination);
    snap.start(now);
    snap.stop(now + 0.1);

    // Deep lock thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(140, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    thumpGain.gain.setValueAtTime(0.32, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thump.connect(thumpGain);
    thumpGain.connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.17);

    this.triggerHaptic([30, 40, 80]);
  }

  /**
   * Celebratory Nordic Gold fanfare after the 0.35s dead silence when confetti bursts & 3D card flips.
   */
  public playRevealFanfare(): void {
    this.stopNearMissTension();
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51]; // C5 E5 G5 C6 E6

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx >= 3 ? 'triangle' : 'sawtooth';

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(idx >= 3 ? 3400 : 1800, start);

      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(idx === 4 ? 0.2 : 0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.85);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.9);
    });

    this.triggerHaptic([25, 30, 60, 30, 90]);
  }

  /**
   * Subtle low tick during final 10 seconds of the scheduled draw lobby countdown.
   * Only fires if AudioContext is already unlocked by user tap and not muted.
   */
  public playLobbyCountdownTick(secondsLeft: number): void {
    if (this.muted || !this.isUnlocked()) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const clampedSec = Math.max(1, Math.min(10, Math.round(secondsLeft)));
    const freq = 220 + (10 - clampedSec) * 14;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.045);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }
}

export const drawAudioEngine = new DrawAudioEngine();
