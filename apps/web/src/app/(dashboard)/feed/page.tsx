import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/supabase/server';
import { loadActiveClubsForUser } from '@/lib/clubs/load-active-clubs';
import { UnifiedFeedClient } from '@/components/social/unified-feed-client';

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<{ club?: string }>;
}) {
  const [{ club }, user] = await Promise.all([searchParams, getServerUser()]);
  if (!user) redirect('/login');

  const clubs = await loadActiveClubsForUser(user.id);

  return <UnifiedFeedClient clubs={clubs} initialClubSlug={club ?? null} />;
}
