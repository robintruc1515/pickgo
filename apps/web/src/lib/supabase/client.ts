'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  hasSupabaseSessionCookie,
} from '../auth/login-helpers';
import type { Database } from './database.types';

let browserClientSingleton: SupabaseClient<Database> | null = null;

export function createClient(): SupabaseClient<Database> {
  if (typeof window !== 'undefined' && browserClientSingleton) {
    return browserClientSingleton;
  }

  const isHttps =
    typeof window !== 'undefined' && window.location.protocol === 'https:';

  const client = createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
    {
      isSingleton: true,
      cookieOptions: {
        maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
        sameSite: 'lax',
        path: '/',
        ...(isHttps ? { secure: true } : {}),
      },
    },
  );

  if (typeof window !== 'undefined') {
    browserClientSingleton = client;
  }

  return client;
}

/**
 * Ensures `supabase.auth.getSession()` resolves AND `sb-*` session cookies have
 * been flushed to `document.cookie` before performing a full-page navigation.
 */
export async function ensureBrowserSessionPersisted(
  supabase: SupabaseClient<Database>,
  fallbackSession?: Session | null,
): Promise<Session | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const activeSession = session ?? fallbackSession ?? null;

  if (typeof document === 'undefined') {
    return activeSession;
  }

  if (hasSupabaseSessionCookie(document.cookie)) {
    return activeSession;
  }

  // Wait briefly in case async auth state listener is still writing cookie chunks
  for (let attempt = 0; attempt < 12; attempt++) {
    await new Promise((resolve) => window.setTimeout(resolve, 25));
    if (hasSupabaseSessionCookie(document.cookie)) {
      return activeSession;
    }
  }

  // Force explicit cookie write if session tokens exist in memory but cookie was not flushed yet
  if (activeSession?.access_token && activeSession?.refresh_token) {
    await supabase.auth.setSession({
      access_token: activeSession.access_token,
      refresh_token: activeSession.refresh_token,
    });
    await new Promise((resolve) => window.setTimeout(resolve, 25));
  }

  return activeSession;
}
