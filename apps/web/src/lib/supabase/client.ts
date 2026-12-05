'use client';

import { createBrowserClient } from '@supabase/ssr';
import { SESSION_COOKIE_MAX_AGE_SECONDS } from '../auth/login-helpers';
import type { Database } from './database.types';

export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key',
    {
      cookieOptions: {
        maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
        sameSite: 'lax',
        path: '/',
      },
    },
  );
}
