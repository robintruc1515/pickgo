import { NextResponse, type NextRequest } from 'next/server';
import { getLegacyHostRedirectUrl } from '@/lib/app-url';
import { updateSession } from '@/lib/supabase/middleware';

export async function middleware(request: NextRequest) {
  const requestHost =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    request.nextUrl.hostname;
  const legacyRedirectUrl = getLegacyHostRedirectUrl(
    requestHost,
    request.nextUrl.pathname,
    request.nextUrl.search,
  );
  if (legacyRedirectUrl) {
    const target = new URL(legacyRedirectUrl);
    const currentHost = (requestHost || '').split(',')[0]?.trim().toLowerCase().replace(/:\d+$/, '');
    if (target.hostname.toLowerCase() !== currentHost) {
      return NextResponse.redirect(legacyRedirectUrl, 308);
    }
  }

  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, sitemap.xml, robots.txt
     * - public assets
     */
    '/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|sw\\.js|workbox-.*|manifest.*|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|woff2|ttf|otf|ico|css|js|mp4|webm|webmanifest|json)$).*)',
  ],
};
