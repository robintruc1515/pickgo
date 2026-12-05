import { createClient } from '@/lib/supabase/server';
import {
  ScoreboardOverlayBug,
  type OverlayStatePayload,
} from '@/components/overlay/scoreboard-overlay-bug';
import { resolveOverlayPosition, resolveOverlayScale } from '@/lib/livestream-embed';

export const dynamic = 'force-dynamic';

export default async function MatchOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ matchId: string }>;
  searchParams: Promise<{ pos?: string; scale?: string }>;
}) {
  const [{ matchId }, { pos, scale }] = await Promise.all([params, searchParams]);
  const supabase = await createClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).rpc('get_match_overlay_state', {
    p_match_id: matchId,
  });

  const initialData =
    data && typeof data === 'object' ? (data as OverlayStatePayload) : null;

  return (
    <ScoreboardOverlayBug
      mode="match"
      targetId={matchId}
      initialData={initialData}
      pos={resolveOverlayPosition(pos)}
      scale={resolveOverlayScale(scale)}
    />
  );
}
