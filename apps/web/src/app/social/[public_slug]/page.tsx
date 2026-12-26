import { createClient, getServerUser } from '@/lib/supabase/server';
import { PublicSocialDropinClient } from '@/components/venue/PublicSocialDropinClient';
import type { PublicSocialBoardPayload } from '@/components/venue/SocialTvBoardClient';

export const dynamic = 'force-dynamic';

export default async function PublicSocialSessionPage({
  params,
}: {
  params: Promise<{ public_slug: string }>;
}) {
  const { public_slug } = await params;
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
    />
  );
}
