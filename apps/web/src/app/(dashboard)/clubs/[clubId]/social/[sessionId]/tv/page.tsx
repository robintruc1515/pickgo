import { createClient } from '@/lib/supabase/server';
import {
  SocialTvBoardClient,
  type PublicSocialBoardPayload,
} from '@/components/venue/SocialTvBoardClient';

export const dynamic = 'force-dynamic';

export default async function SocialTvBoardPage({
  params,
}: {
  params: Promise<{ clubId: string; sessionId: string }>;
}) {
  const { sessionId } = await params;
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).rpc('get_public_social_session_board', {
    p_session_id: sessionId,
  });

  const board = (data ?? { found: false }) as PublicSocialBoardPayload;
  return <SocialTvBoardClient initialBoard={board} sessionId={sessionId} />;
}
