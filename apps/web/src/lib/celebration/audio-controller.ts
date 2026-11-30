import type { CelebrationEventType, CelebrationRarity } from '@tournament-os/engine';

/**
 * Procedural Web Audio API AudioController (0 KB preload, 0 copyright risk).
 * - Never overlaps audio (stops active nodes before starting)
 * - Lazy initializes AudioContext
 * - Supports global mute, volume, stop() on Skip, and browser autoplay guard
 */
class CelebrationAudioController {
  private ctx: AudioContext | null = null;
  private activeNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
  private muted = false;
  private volume = 0.7;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  public getVolume(): number {
    return this.volume;
  }

  public stop(): void {
    for (const node of this.activeNodes) {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeNodes = [];
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  private playTone(
    ctx: AudioContext,
    freq: number,
    startOffsetSec: number,
    durationSec: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.25,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + startOffsetSec;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);

    const effectivePeak = Math.max(0.001, gainPeak * this.volume);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(effectivePeak, t0 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
    this.activeNodes.push(osc, gain);
  }

  public async play(
    rarity: CelebrationRarity,
    eventType: CelebrationEventType,
  ): Promise<{ played: boolean; blocked: boolean }> {
    this.stop();
    if (this.muted || this.volume <= 0) {
      return { played: false, blocked: false };
    }

    const ctx = this.getContext();
    if (!ctx) return { played: false, blocked: false };

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
    } catch {
      return { played: false, blocked: true };
    }

    if (ctx.state !== 'running') {
      return { played: false, blocked: true };
    }

    if (eventType === 'CHAMPION_MOMENT') {
      // Stadium crowd swell (filtered noise) + Victory fanfare
      this.playStadiumFanfare(ctx);
      return { played: true, blocked: false };
    }

    switch (rarity) {
      case 'COMMON':
        // Soft chime
        this.playTone(ctx, 523.25, 0, 0.35, 'sine', 0.18);
        this.playTone(ctx, 659.25, 0.12, 0.45, 'sine', 0.16);
        break;
      case 'RARE':
        // Reward sparkle
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          this.playTone(ctx, f, i * 0.09, 0.45, 'triangle', 0.2);
        });
        break;
      case 'EPIC':
        // Cinematic impact + shimmer
        this.playTone(ctx, 98.0, 0, 0.7, 'sawtooth', 0.22);
        [392.0, 493.88, 587.33, 783.99].forEach((f, i) => {
          this.playTone(ctx, f, 0.08 + i * 0.1, 0.6, 'triangle', 0.22);
        });
        break;
      case 'LEGENDARY':
        // Epic orchestral reveal
        this.playTone(ctx, 130.81, 0, 1.4, 'sawtooth', 0.18);
        [261.63, 329.63, 392.0, 523.25, 659.25, 783.99].forEach((f, i) => {
          this.playTone(ctx, f, i * 0.11, 0.9, 'triangle', 0.22);
        });
        break;
      case 'MYTHIC':
        // Grand orchestral victory
        this.playTone(ctx, 110.0, 0, 1.8, 'sawtooth', 0.2);
        [220, 277.18, 329.63, 440, 554.37, 659.25, 880].forEach((f, i) => {
          this.playTone(ctx, f, i * 0.12, 1.1, 'triangle', 0.24);
        });
        break;
    }

    return { played: true, blocked: false };
  }

  private playStadiumFanfare(ctx: AudioContext): void {
    // Filtered noise swell for stadium crowd cheer
    const bufferSize = Math.floor(ctx.sampleRate * 1.4);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * 0.35;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.01, 0.14 * this.volume), ctx.currentTime + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.4);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
    this.activeNodes.push(noise, gain);

    // Brass-like victory fanfare notes
    [392.0, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.playTone(ctx, f, 0.15 + i * 0.14, 0.9, 'sawtooth', 0.16);
    });
  }
}

export const celebrationAudio = new CelebrationAudioController();
