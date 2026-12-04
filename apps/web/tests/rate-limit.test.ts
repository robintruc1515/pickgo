import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  resetRateLimitStoreForTests,
} from '../src/lib/server/rate-limit';

describe('server rate-limit helper', () => {
  beforeEach(() => {
    resetRateLimitStoreForTests();
  });

  it('allows requests up to limit and blocks subsequent ones within window', () => {
    const t0 = 1_000_000;
    expect(checkRateLimit('k1', 2, 10_000, t0)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSec: 0,
    });
    expect(checkRateLimit('k1', 2, 10_000, t0 + 100)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSec: 0,
    });

    const blocked = checkRateLimit('k1', 2, 10_000, t0 + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSec).toBe(8);
  });

  it('resets allowance once window expires', () => {
    const t0 = 2_000_000;
    checkRateLimit('k2', 1, 5_000, t0);
    expect(checkRateLimit('k2', 1, 5_000, t0 + 1000).allowed).toBe(false);
    expect(checkRateLimit('k2', 1, 5_000, t0 + 5000)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSec: 0,
    });
  });
});
