import { createClient, getServerUser } from '@/lib/supabase/server';
import { PublicSocialDropinClient } from '@/components/venue/PublicSocialDropinClient';
import type { PublicSocialBoardPayload } from '@/components/venue/SocialTvBoardClient';

export const dynamic = 'force-dynamic';

export default async function PublicSocialSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ public_slug: string }>;
  searchParams: Promise<{ order?: string; court?: string }>;
}) {
  const [{ public_slug }, sp] = await Promise.all([params, searchParams]);
  const [supabase, user] = await Promise.all([createClient(), getServerUser()]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).rpc('get_public_social_session_board', {
    p_public_slug: public_slug,
  });

  const board = (data ?? { found: false }) as PublicSocialBoardPayload;
  return (
    <PublicSocialDropinClient
      initialBoard={board}
      publicSlug={public_slug}
      currentUserId={user?.id ?? null}
      initialOrderOpen={sp.order === '1'}
      initialCourtId={typeof sp.court === 'string' && sp.court.trim() ? sp.court.trim() : null}
    />
  );
}
