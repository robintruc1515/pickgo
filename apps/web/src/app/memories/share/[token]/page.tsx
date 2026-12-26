import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import { PublicSharedMemoryAlbumClient } from '@/components/memories/PublicSharedMemoryAlbumClient';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import { BRAND_NAME } from '@/lib/brand';
import { loadPublicSharedMemoryAlbum } from '@/lib/memories/public-share-loader';
import { createClient, getServerUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ photo?: string }>;
}): Promise<Metadata> {
  const [{ token }, { photo }] = await Promise.all([params, searchParams]);
  const payload = await loadPublicSharedMemoryAlbum(token, photo ?? null);

  if (!payload) {
    return {
      title: `Bảo tàng Kỷ niệm | ${BRAND_NAME}`,
      description: 'Liên kết chia sẻ ảnh đã tắt hoặc không tồn tại.',
    };
  }

  const title = `${payload.album.title} — ${payload.club.name}`;
  const description = `${payload.total_photos} khoảnh khắc đẹp${
    payload.album.photographer_name ? ` • Nhiếp ảnh: ${payload.album.photographer_name}` : ''
  }. Lưu trữ vĩnh viễn trên ${BRAND_NAME}.`;
  const ogQuery = photo ? `?photo=${encodeURIComponent(photo)}` : '';
  const ogImageUrl = `/api/og/memory-album/${encodeURIComponent(token)}${ogQuery}`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function PublicSharedMemoryAlbumPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ photo?: string }>;
}) {
  const [{ token }, { photo }] = await Promise.all([params, searchParams]);
  const [payload, user] = await Promise.all([
    loadPublicSharedMemoryAlbum(token, photo ?? null),
    getServerUser(),
  ]);

  let profileData: { display_name?: string | null; name?: string | null; full_name?: string | null; avatar_url?: string | null } | null = null;
  if (user) {
    const supabase = await createClient();
    const { data } = await supabase
      .from('profiles')
      .select('display_name, name, full_name, avatar_url')
      .eq('id', user.id)
      .maybeSingle();
    profileData = data ?? null;
  }

  const userName =
    profileData?.display_name?.trim() ||
    profileData?.name?.trim() ||
    profileData?.full_name?.trim() ||
    user?.email ||
    null;

  if (!payload) {
    return (
      <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
        <InAppBrowserGuard />
        <StandalonePageHeader
          title="Bảo tàng Kỷ niệm"
          fallbackHref={user ? '/clubs' : '/'}
          tone="emerald"
        />
        <div
          className={`flex-1 flex items-center justify-center p-6 ${
            user ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-10' : ''
          }`}
        >
          <div className="max-w-md w-full rounded-3xl bg-white border border-slate-200 p-6 text-center space-y-3 shadow-sm">
            <div className="text-3xl">🔒</div>
            <h1 className="text-lg font-extrabold text-slate-900">
              Album chưa mở chia sẻ công khai
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              Liên kết này đã bị tắt hoặc không còn hiệu lực. Vui lòng liên hệ Ban điều hành CLB
              để được cấp lại link mới.
            </p>
            <Link
              href="/clubs"
              className="inline-flex min-h-[44px] items-center justify-center rounded-2xl bg-[#0F3D2E] text-white px-5 text-xs font-extrabold hover:bg-[#165B43]"
            >
              Khám phá CLB trên {BRAND_NAME}
            </Link>
          </div>
        </div>
        {user && (
          <Suspense fallback={null}>
            <ZaloBottomNav
              activeClubId={null}
              userId={user.id}
              userAvatar={profileData?.avatar_url ?? null}
              userName={userName}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <>
      <InAppBrowserGuard />
      <PublicSharedMemoryAlbumClient
        payload={payload}
        initialPhotoId={photo ?? null}
        isLoggedIn={Boolean(user)}
      />
      {user && (
        <Suspense fallback={null}>
          <ZaloBottomNav
            activeClubId={payload.club.id ?? null}
            userId={user.id}
            userAvatar={profileData?.avatar_url ?? null}
            userName={userName}
          />
        </Suspense>
      )}
    </>
  );
}
