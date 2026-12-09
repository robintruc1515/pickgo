import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  isRequestSecure,
  isRetryableSupabaseAuthError,
  withPersistentSessionCookieOptions,
} from '@/lib/auth/login-helpers';
import type { Database } from './database.types';

export const createClient = cache(async () => {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const isSecure = isRequestSecure(
    process.env.NEXT_PUBLIC_APP_URL ?? null,
    headerStore.get('x-forwarded-proto'),
  );

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
    {
      cookieOptions: {
        maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
        sameSite: 'lax',
        path: '/',
        ...(isSecure ? { secure: true } : {}),
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(
                name,
                value,
                withPersistentSessionCookieOptions(value, options, isSecure),
              ),
            );
          } catch {
            // setAll called from Server Component — middleware refreshes session cookies.
          }
        },
      },
    },
  );
});

export const getServerUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (user) {
    return user;
  }

  // Do not force-logout the user during SSR if Supabase Auth encountered a transient network error
  if (isRetryableSupabaseAuthError(error)) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.user) {
      return session.user;
    }
  }

  return null;
});
