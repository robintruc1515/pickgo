import { redirect } from 'next/navigation';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { UnifiedFeedClient } from '@/components/social/unified-feed-client';

export const preferredRegion = 'sin1';

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<{ club?: string; compose?: string }>;
}) {
  const [{ club, compose }, ctx] = await Promise.all([searchParams, getCachedUserContext()]);
  if (!ctx) redirect('/login?reauth=1');

  const clubs = ctx.clubs.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    logo_url: c.logo_url,
    role: c.role,
    member_count: 0,
    pending_count: 0,
  }));

  return (
    <UnifiedFeedClient
      clubs={clubs}
      initialClubSlug={club ?? null}
      initialCompose={compose ?? null}
    />
  );
}
