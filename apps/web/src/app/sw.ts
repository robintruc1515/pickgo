import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import {
  CacheFirst,
  CacheableResponsePlugin,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
} from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
    clients: any;
    registration: any;
    skipWaiting: () => Promise<void>;
  }
}

declare const self: WorkerGlobalScope & Record<string, any>;

const PROTECTED_OR_AUTH_PREFIXES = [
  '/auth',
  '/login',
  '/api',
  '/clubs',
  '/dashboard',
  '/feed',
  '/tournaments',
  '/profile',
  '/notifications',
  '/chat',
  '/admin',
  '/onboarding',
  '/scar-sessions',
];

const safeDefaultCache = defaultCache.map((entry) => {
  const origMatcher = entry.matcher;
  if (typeof origMatcher !== 'function') return entry;
  return {
    ...entry,
    matcher: (ctx: Parameters<typeof origMatcher>[0]) => {
      // Never cache or intercept non-storage Supabase REST / RPC / Auth / Realtime calls in Service Worker
      if (
        ctx.url.hostname.endsWith('.supabase.co') &&
        !ctx.url.pathname.startsWith('/storage/v1/object/')
      ) {
        return false;
      }
      return origMatcher(ctx);
    },
  };
});

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      // Never cache Next.js RSC payloads or auth/protected HTML routes in Service Worker
      // so unauthenticated prefetches (e.g. /clubs -> /login) can never poison post-login navigation.
      matcher: ({ url, request, sameOrigin }) => {
        if (!sameOrigin) return false;
        if (
          request.headers.get('RSC') === '1' ||
          request.headers.get('Next-Router-Prefetch') === '1' ||
          url.searchParams.has('_rsc')
        ) {
          return true;
        }
        if (url.pathname === '/') {
          return true;
        }
        return PROTECTED_OR_AUTH_PREFIXES.some(
          (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
        );
      },
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ url, request }) => {
        const isSupabaseImage =
          url.hostname.endsWith('.supabase.co') &&
          url.pathname.startsWith('/storage/v1/object/') &&
          (request.destination === 'image' ||
            url.pathname.includes('/public/') ||
            /\.(webp|png|jpe?g|gif|avif)$/i.test(url.pathname));

        const r2PublicOrigin = (() => {
          try {
            const raw = process.env.NEXT_PUBLIC_R2_PUBLIC_URL;
            return raw ? new URL(raw).hostname : '';
          } catch {
            return '';
          }
        })();

        const isR2Image =
          (url.hostname.endsWith('.r2.dev') ||
            (Boolean(r2PublicOrigin) && url.hostname === r2PublicOrigin)) &&
          (request.destination === 'image' ||
            /\.(webp|png|jpe?g|gif|avif)$/i.test(url.pathname));

        return isSupabaseImage || isR2Image;
      },
      handler: new CacheFirst({
        cacheName: 'pickgo-storage-images',
        plugins: [
          new CacheableResponsePlugin({ statuses: [0, 200] }),
          new ExpirationPlugin({
            maxEntries: 300,
            maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
          }),
        ],
      }),
    },
    ...safeDefaultCache,
  ],
});

serwist.addEventListeners();

self.addEventListener('push', (event: any) => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    const title = data.title || 'PickGo Thông Báo';
    const targetUrl = data.url || data.data?.url || '/notifications';
    const options: any = {
      body: data.body || '',
      icon: data.icon || '/icons/icon-192x192.png',
      badge: data.badge || '/icons/icon-192x192.png',
      data: { url: targetUrl },
      tag: data.tag || undefined,
      renotify: Boolean(data.renotify),
      requireInteraction: data.priority === 'urgent',
    };
    event.waitUntil(self.registration.showNotification(title, options));
  } catch (_e) {
    const text = event.data.text();
    event.waitUntil(
      self.registration.showNotification('PickGo', {
        body: text,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        data: { url: '/notifications' },
      })
    );
  }
});

self.addEventListener('notificationclick', (event: any) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/notifications';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients: any[]) => {
      const origin = self.location.origin;
      for (const client of windowClients) {
        if (client.url && client.url.startsWith(origin) && 'focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            try {
              await client.navigate(targetUrl);
            } catch {
              // ignore navigate failures on some browsers
            }
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

