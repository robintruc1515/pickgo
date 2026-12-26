import { Suspense } from 'react';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { PublicSocialDropinClient } from '@/components/venue/PublicSocialDropinClient';
import type { PublicSocialBoardPayload } from '@/components/venue/SocialTvBoardClient';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';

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

  const [{ data }, profileRes] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).rpc('get_public_social_session_board', {
      p_public_slug: public_slug,
    }),
    user
      ? supabase
          .from('profiles')
          .select('display_name, name, full_name, avatar_url')
          .eq('id', user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const currentUserDisplayName =
    profileRes.data?.display_name?.trim() ||
    profileRes.data?.name?.trim() ||
    profileRes.data?.full_name?.trim() ||
    null;

  const board = (data ?? { found: false }) as PublicSocialBoardPayload;
  return (
    <>
      <PublicSocialDropinClient
        initialBoard={board}
        publicSlug={public_slug}
        currentUserId={user?.id ?? null}
        currentUserDisplayName={currentUserDisplayName}
        initialOrderOpen={sp.order === '1'}
        initialCourtId={typeof sp.court === 'string' && sp.court.trim() ? sp.court.trim() : null}
      />
      {user && (
        <Suspense fallback={null}>
          <ZaloBottomNav
            activeClubId={board.club?.id ?? null}
            userId={user.id}
            userAvatar={profileRes.data?.avatar_url ?? null}
            userName={currentUserDisplayName ?? user.email ?? null}
          />
        </Suspense>
      )}
    </>
  );
}
