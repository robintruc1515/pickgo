import { describe, expect, it } from 'vitest';
import {
  computeAutoStartTriggerDelayMs,
  computeCountdownParts,
  formatScheduleZaloInviteLine,
  formatVietnamDrawDateTime,
} from '../../../lib/draw/lobby-countdown';

describe('draw-lobby-countdown', () => {
  it('computes 3-box HH:MM:SS when remaining < 24h and flags final 10 seconds cleanly', () => {
    const baseMs = Date.UTC(2026, 11, 17, 13, 0, 0); // 20:00 +07:00
    const targetTenMin = new Date(baseMs + 600_000).toISOString();

    const p10 = computeCountdownParts(targetTenMin, baseMs);
    expect(p10.valid).toBe(true);
    expect(p10.showDays).toBe(false);
    expect(p10.hours).toBe(0);
    expect(p10.minutes).toBe(10);
    expect(p10.seconds).toBe(0);
    expect(p10.isFinalTenSeconds).toBe(false);
    expect(p10.isReached).toBe(false);

    const pFinal = computeCountdownParts(targetTenMin, baseMs + 592_000); // 8s remaining
    expect(pFinal.totalSeconds).toBe(8);
    expect(pFinal.seconds).toBe(8);
    expect(pFinal.isFinalTenSeconds).toBe(true);
    expect(pFinal.isReached).toBe(false);
  });

  it('switches to 4-box DD:HH:MM:SS when remaining >= 24h and clamps never-negative at 00:00:00', () => {
    const baseMs = Date.UTC(2026, 11, 17, 13, 0, 0);
    const targetTwoDays = new Date(baseMs + 2 * 86400_000 + 3665_000).toISOString();

    const p2d = computeCountdownParts(targetTwoDays, baseMs);
    expect(p2d.showDays).toBe(true);
    expect(p2d.days).toBe(2);
    expect(p2d.hours).toBe(1);
    expect(p2d.minutes).toBe(1);
    expect(p2d.seconds).toBe(5);

    const pReached = computeCountdownParts(targetTwoDays, baseMs + 3 * 86400_000);
    expect(pReached.isReached).toBe(true);
    expect(pReached.totalSeconds).toBe(0);
    expect(pReached.isFinalTenSeconds).toBe(false);
  });

  it('formats Vietnam datetime (+07:00) and Zalo invite line cleanly', () => {
    const iso = '2026-12-17T13:00:00.000Z'; // 20:00 17/12/2026 ICT
    expect(formatVietnamDrawDateTime(iso)).toBe('20:00 • 17/12/2026');
    expect(formatScheduleZaloInviteLine(iso)).toBe(
      '⏰ Giờ quay dự kiến: 20:00 ngày 17/12/2026 — Vào phòng chờ ngay để cùng đếm ngược!',
    );
    expect(formatScheduleZaloInviteLine(null)).toBeNull();
  });

  it('flags final 3 seconds and staggers auto-start trigger delays safely', () => {
    const baseMs = Date.UTC(2026, 11, 17, 13, 0, 0);
    const target = new Date(baseMs + 3000).toISOString();

    const p3 = computeCountdownParts(target, baseMs);
    expect(p3.totalSeconds).toBe(3);
    expect(p3.isFinalTenSeconds).toBe(true);
    expect(p3.isFinalThreeSeconds).toBe(true);

    const p4 = computeCountdownParts(target, baseMs - 1000);
    expect(p4.totalSeconds).toBe(4);
    expect(p4.isFinalTenSeconds).toBe(true);
    expect(p4.isFinalThreeSeconds).toBe(false);

    expect(computeAutoStartTriggerDelayMs(true, 0)).toBe(0);
    expect(computeAutoStartTriggerDelayMs(true, 1)).toBe(150);
    expect(computeAutoStartTriggerDelayMs(false, 0)).toBe(600);
    expect(computeAutoStartTriggerDelayMs(false, 1)).toBe(1400);
  });
});
