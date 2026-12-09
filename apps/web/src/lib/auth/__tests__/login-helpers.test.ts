import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  applyOtpInput,
  extractOtpDigits,
  hasSupabaseSessionCookie,
  isOtpComplete,
  isRequestSecure,
  isRetryableSupabaseAuthError,
  isSamePathnameRedirect,
  resolvePostLoginRedirect,
  sanitizeNextPath,
  withPersistentSessionCookieOptions,
} from '../login-helpers';

describe('sanitizeNextPath', () => {
  it('preserves safe relative deep-link paths with params', () => {
    expect(sanitizeNextPath('/claim-player/abc-123')).toBe('/claim-player/abc-123');
    expect(sanitizeNextPath('/invite-btc/tok?ref=zalo')).toBe('/invite-btc/tok?ref=zalo');
    expect(sanitizeNextPath('/register/pick-nu')).toBe('/register/pick-nu');
    expect(sanitizeNextPath('/clubs/1/chat')).toBe('/clubs/1/chat');
  });

  it('rejects external URLs, protocol-relative paths, and empty values', () => {
    expect(sanitizeNextPath('https://evil.com')).toBe('/dashboard');
    expect(sanitizeNextPath('//evil.com/phish')).toBe('/dashboard');
    expect(sanitizeNextPath('')).toBe('/dashboard');
    expect(sanitizeNextPath(null)).toBe('/dashboard');
    expect(sanitizeNextPath(undefined, '/clubs')).toBe('/clubs');
  });
});

describe('applyOtpInput & isOtpComplete', () => {
  const empty = ['', '', '', '', '', ''];

  it('fills single digit and advances focus index', () => {
    const res = applyOtpInput(empty, 0, '7');
    expect(res.digits).toEqual(['7', '', '', '', '', '']);
    expect(res.nextFocusIndex).toBe(1);
    expect(isOtpComplete(res.digits)).toBe(false);
  });

  it('keeps focus on last box when typing into index 5', () => {
    const res = applyOtpInput(['1', '2', '3', '4', '5', ''], 5, '6');
    expect(res.digits).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(res.nextFocusIndex).toBe(5);
    expect(isOtpComplete(res.digits)).toBe(true);
  });

  it('supports pasting formatted 6-digit code in one shot from any box', () => {
    const res = applyOtpInput(empty, 2, '123 456');
    expect(res.digits).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(res.nextFocusIndex).toBe(5);
    expect(isOtpComplete(res.digits)).toBe(true);

    expect(extractOtpDigits('OTP: 98-76-54')).toBe('987654');
  });

  it('supports partial multi-digit paste starting at current index', () => {
    const res = applyOtpInput(['1', '', '', '', '', ''], 2, '45');
    expect(res.digits).toEqual(['1', '', '4', '5', '', '']);
    expect(res.nextFocusIndex).toBe(4);
  });

  it('clears current slot when empty input is applied', () => {
    const res = applyOtpInput(['1', '2', '3', '', '', ''], 1, '');
    expect(res.digits).toEqual(['1', '', '3', '', '', '']);
    expect(res.nextFocusIndex).toBe(1);
  });
});

describe('resolvePostLoginRedirect & isSamePathnameRedirect', () => {
  it('blocks looping back to / or /login and keeps deep links', () => {
    expect(resolvePostLoginRedirect('/')).toBe('/dashboard');
    expect(resolvePostLoginRedirect('/login')).toBe('/dashboard');
    expect(resolvePostLoginRedirect('/login?next=/clubs')).toBe('/dashboard');
    expect(resolvePostLoginRedirect('//evil.com')).toBe('/dashboard');
    expect(resolvePostLoginRedirect('/claim-player/abc')).toBe('/claim-player/abc');
    expect(resolvePostLoginRedirect('/register/pick-nu')).toBe('/register/pick-nu');
    expect(resolvePostLoginRedirect('/join/ABC')).toBe('/join/ABC');
  });

  it('detects self-redirects across identical pathnames with query strings or trailing slashes', () => {
    expect(isSamePathnameRedirect('/login', '/login?next=/clubs')).toBe(true);
    expect(isSamePathnameRedirect('/dashboard/', '/dashboard')).toBe(true);
    expect(isSamePathnameRedirect('/clubs', 'https://www.pickgo.live/clubs?tab=my')).toBe(true);
    expect(isSamePathnameRedirect('/', '/dashboard')).toBe(false);
    expect(isSamePathnameRedirect('/login', '/dashboard')).toBe(false);
  });
});

describe('withPersistentSessionCookieOptions', () => {
  it('enforces 400-day persistent options on active session cookies', () => {
    const opts = withPersistentSessionCookieOptions('jwt-token', { httpOnly: true }, true);
    expect(opts.maxAge).toBe(SESSION_COOKIE_MAX_AGE_SECONDS);
    expect(opts.sameSite).toBe('lax');
    expect(opts.path).toBe('/');
    expect(opts.secure).toBe(true);
    expect(opts.httpOnly).toBe(true);
  });

  it('preserves deletion maxAge: 0 when clearing a cookie', () => {
    const clearEmpty = withPersistentSessionCookieOptions('', { maxAge: 100 }, false);
    expect(clearEmpty.maxAge).toBe(0);
    expect(clearEmpty.path).toBe('/');
    expect(clearEmpty.sameSite).toBe('lax');
    expect(clearEmpty.secure).toBeUndefined();

    const clearZero = withPersistentSessionCookieOptions('val', { maxAge: 0 }, true);
    expect(clearZero.maxAge).toBe(0);
    expect(clearZero.secure).toBe(true);
  });
});

describe('hasSupabaseSessionCookie, isRequestSecure & isRetryableSupabaseAuthError', () => {
  it('detects active sb-* session cookies while ignoring empty or PKCE verifier-only cookies', () => {
    expect(hasSupabaseSessionCookie('')).toBe(false);
    expect(hasSupabaseSessionCookie('foo=bar; sb-abc-auth-token-code-verifier=xyz')).toBe(false);
    expect(hasSupabaseSessionCookie('sb-abc-auth-token=')).toBe(false);
    expect(hasSupabaseSessionCookie('foo=bar; sb-abc-auth-token.0=base64-eyJ...')).toBe(true);
    expect(hasSupabaseSessionCookie('sb-qsajuybvglbijwmvxzrj-auth-token=eyJhbGci')).toBe(true);
  });

  it('detects HTTPS vs HTTP localhost accurately for Secure cookie attribute', () => {
    expect(isRequestSecure('https://pickgo.live/clubs', null)).toBe(true);
    expect(isRequestSecure('http://127.0.0.1:3000/clubs', 'https')).toBe(true);
    expect(isRequestSecure('http://localhost:3118/clubs', null)).toBe(false);
    expect(isRequestSecure('http://localhost:3118/clubs', 'http')).toBe(false);
  });

  it('distinguishes transient AuthRetryableFetchError / 5xx blips from genuine 401 invalid token errors', () => {
    expect(
      isRetryableSupabaseAuthError({ name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 }),
    ).toBe(true);
    expect(
      isRetryableSupabaseAuthError({ name: 'AuthApiError', message: 'Upstream timeout', status: 503 }),
    ).toBe(true);
    expect(
      isRetryableSupabaseAuthError(new TypeError('Load failed')),
    ).toBe(true);

    expect(
      isRetryableSupabaseAuthError({ name: 'AuthApiError', message: 'Invalid JWT', status: 401 }),
    ).toBe(false);
    expect(isRetryableSupabaseAuthError(null)).toBe(false);
  });
});
