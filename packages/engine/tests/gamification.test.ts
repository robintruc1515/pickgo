import { describe, expect, it } from 'vitest';
import { computeActivityLevel } from '../src/gamification';

describe('computeActivityLevel', () => {
  it('starts at level 1 for 0 or negative points', () => {
    expect(computeActivityLevel(0)).toEqual({
      level: 1,
      title: 'Tân Binh CLB',
      minPoints: 0,
      nextLevelPoints: 100,
      progressPercent: 0,
    });
    expect(computeActivityLevel(-20).level).toBe(1);
  });

  it('computes intermediate progress and level transitions accurately', () => {
    const lv2 = computeActivityLevel(175);
    expect(lv2.level).toBe(2);
    expect(lv2.nextLevelPoints).toBe(250);
    expect(lv2.progressPercent).toBe(50);

    expect(computeActivityLevel(500).level).toBe(4);
  });

  it('caps at level 5 with 100% progress', () => {
    expect(computeActivityLevel(1500)).toEqual({
      level: 5,
      title: 'Đại Sứ CLB',
      minPoints: 1000,
      nextLevelPoints: null,
      progressPercent: 100,
    });
  });
});
