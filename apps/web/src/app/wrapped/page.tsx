import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { PickGoWrappedStats } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';
import { getCachedAuthUser } from '@/lib/supabase/server-cache';
import { resolveClubMediaDisplayUrl, resolveMediaUrl } from '@/lib/media/storage-adapter';
import { WrappedClientLoader } from './wrapped-client-loader';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export default async function WrappedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [supabase, user, resolvedParams] = await Promise.all([
    createClient(),
    getCachedAuthUser(),
    searchParams,
  ]);

  if (!user) {
    redirect('/login?next=%2Fwrapped');
  }

  const rawYear = typeof resolvedParams.year === 'string' ? Number(resolvedParams.year) : 2026;
  const year = Number.isInteger(rawYear) && rawYear >= 2024 && rawYear <= 2030 ? rawYear : 2026;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc('get_my_pickgo_wrapped', { p_year: year });

  if (error || !data) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#072219] p-6 text-center text-white">
        <p className="text-4xl">🏓</p>
        <h1 className="mt-3 text-xl font-black">Chưa tải được tổng kết năm {year}</h1>
        <p className="mt-2 max-w-xs text-sm text-emerald-100/80">
          Vui lòng thử lại sau ít phút hoặc quay về hồ sơ cá nhân.
        </p>
        <Link
          href="/profile"
          className="mt-5 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-[#C9A227] px-6 text-sm font-bold text-[#0F3D2E]"
        >
          Về hồ sơ
        </Link>
      </main>
    );
  }

  const stats = data as unknown as PickGoWrappedStats;
  const avatarDisplayUrl = stats.avatar_url ? resolveMediaUrl(stats.avatar_url) ?? null : null;
  let heroPhotoDisplayUrl: string | null = null;
  if (stats.hero_photo_url) {
    heroPhotoDisplayUrl = await resolveClubMediaDisplayUrl(
      supabase,
      stats.hero_photo_url,
      3600,
    );
  }

  return (
    <WrappedClientLoader
      stats={stats}
      avatarDisplayUrl={avatarDisplayUrl}
      heroPhotoDisplayUrl={heroPhotoDisplayUrl}
    />
  );
}
