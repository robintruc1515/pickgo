import { describe, expect, it } from 'vitest';
import {
  buildPublicAppUrl,
  CANONICAL_APP_URL,
  getCanonicalCurrentPageUrl,
  getLegacyHostRedirectUrl,
  getPublicAppUrl,
  isLocalhostHostname,
  isPickgoLiveHostname,
  isVercelAppHostname,
} from '../src/lib/app-url';

describe('Canonical Public App URL & Legacy Redirect Helpers', () => {
  it('defaults to https://pickgo.live when no env or localhost is active', () => {
    expect(
      getPublicAppUrl({
        envUrl: undefined,
        windowHostname: 'pickgo.live',
        windowOrigin: 'https://pickgo.live',
      }),
    ).toBe(CANONICAL_APP_URL);
  });

  it('uses sanitized NEXT_PUBLIC_APP_URL and strips trailing slashes', () => {
    expect(
      getPublicAppUrl({
        envUrl: 'https://pickgo.live///',
        windowHostname: 'pickgo.live',
        windowOrigin: 'https://pickgo.live',
      }),
    ).toBe('https://pickgo.live');
  });

  it('rejects any .vercel.app URL in NEXT_PUBLIC_APP_URL or window.location.origin', () => {
    expect(isVercelAppHostname('pickgo-eight.vercel.app')).toBe(true);
    expect(isVercelAppHostname('pickgo-git-main-team.vercel.app')).toBe(true);
    expect(isVercelAppHostname('pickgo.live')).toBe(false);

    expect(
      getPublicAppUrl({
        envUrl: 'https://pickgo-eight.vercel.app/',
        windowHostname: 'pickgo-eight.vercel.app',
        windowOrigin: 'https://pickgo-eight.vercel.app',
      }),
    ).toBe('https://pickgo.live');

    expect(
      getPublicAppUrl({
        envUrl: undefined,
        windowHostname: 'pickgo-eight.vercel.app',
        windowOrigin: 'https://pickgo-eight.vercel.app',
      }),
    ).toBe('https://pickgo.live');

    expect(
      getPublicAppUrl({
        envUrl: undefined,
        windowHostname: 'pickgo-preview-123.vercel.app',
        windowOrigin: 'https://pickgo-preview-123.vercel.app',
      }),
    ).toBe('https://pickgo.live');
  });

  it('allows localhost origin during local development testing', () => {
    expect(isLocalhostHostname('localhost')).toBe(true);
    expect(isLocalhostHostname('127.0.0.1:3010')).toBe(true);

    expect(
      getPublicAppUrl({
        envUrl: 'https://pickgo.live',
        windowHostname: 'localhost',
        windowOrigin: 'http://localhost:3010',
      }),
    ).toBe('http://localhost:3010');

    expect(
      buildPublicAppUrl('/register/pick-thach-dau', {
        envUrl: 'https://pickgo.live',
        windowHostname: 'localhost',
        windowOrigin: 'http://localhost:3010',
      }),
    ).toBe('http://localhost:3010/register/pick-thach-dau');
  });

  it('builds canonical share paths for register, live, join, and claim routes', () => {
    const overrides = {
      envUrl: undefined,
      windowHostname: 'pickgo-eight.vercel.app',
      windowOrigin: 'https://pickgo-eight.vercel.app',
    };

    expect(buildPublicAppUrl('/register/pick-thach-dau', overrides)).toBe(
      'https://pickgo.live/register/pick-thach-dau',
    );
    expect(buildPublicAppUrl('live/pick-thach-dau', overrides)).toBe(
      'https://pickgo.live/live/pick-thach-dau',
    );
    expect(buildPublicAppUrl('/join/ABC123', overrides)).toBe(
      'https://pickgo.live/join/ABC123',
    );
    expect(
      getCanonicalCurrentPageUrl({
        ...overrides,
        windowPathname: '/tournaments/123',
        windowSearch: '?tab=standings',
      }),
    ).toBe('https://pickgo.live/tournaments/123?tab=standings');
  });

  it('redirects pickgo-eight.vercel.app while NEVER redirecting www.pickgo.live or pickgo.live (preventing Vercel domain 308 ping-pong loops)', () => {
    expect(isPickgoLiveHostname('pickgo.live')).toBe(true);
    expect(isPickgoLiveHostname('www.pickgo.live')).toBe(true);
    expect(isPickgoLiveHostname('pickgo-eight.vercel.app')).toBe(false);

    expect(
      getLegacyHostRedirectUrl(
        'pickgo-eight.vercel.app',
        '/register/pick-thach-dau',
        '?ref=zalo',
      ),
    ).toBe('https://pickgo.live/register/pick-thach-dau?ref=zalo');

    // www.pickgo.live MUST return null so Next.js middleware never loops against Vercel's apex->www 308 redirect
    expect(getLegacyHostRedirectUrl('www.pickgo.live', '/clubs', '')).toBeNull();
    expect(getLegacyHostRedirectUrl('pickgo.live', '/clubs', '')).toBeNull();

    // Active window origin on either www.pickgo.live or pickgo.live is preserved for same-host OAuth PKCE cookies
    expect(
      getPublicAppUrl({
        envUrl: 'https://pickgo.live',
        windowHostname: 'www.pickgo.live',
        windowOrigin: 'https://www.pickgo.live',
      }),
    ).toBe('https://www.pickgo.live');

    expect(
      getPublicAppUrl({
        envUrl: 'https://www.pickgo.live',
        windowHostname: 'pickgo.live',
        windowOrigin: 'https://pickgo.live',
      }),
    ).toBe('https://pickgo.live');

    expect(
      getLegacyHostRedirectUrl(
        'pickgo-eight.vercel.app:443, proxy.internal',
        '/live/pick-thach-dau',
        '',
      ),
    ).toBe('https://pickgo.live/live/pick-thach-dau');

    expect(getLegacyHostRedirectUrl('localhost:3010', '/register/a', '')).toBeNull();
    expect(getLegacyHostRedirectUrl('pickgo.live', '/register/a', '')).toBeNull();
    expect(getLegacyHostRedirectUrl('pickgo-pr-42.vercel.app', '/register/a', '')).toBeNull();
  });
});
