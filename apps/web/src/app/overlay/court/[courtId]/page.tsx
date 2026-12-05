import { createClient } from '@/lib/supabase/server';
import {
  ScoreboardOverlayBug,
  type OverlayStatePayload,
} from '@/components/overlay/scoreboard-overlay-bug';
import { resolveOverlayPosition, resolveOverlayScale } from '@/lib/livestream-embed';

export const dynamic = 'force-dynamic';

export default async function CourtOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ courtId: string }>;
  searchParams: Promise<{ pos?: string; scale?: string }>;
}) {
  const [{ courtId }, { pos, scale }] = await Promise.all([params, searchParams]);
  const supabase = await createClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).rpc('get_court_overlay_state', {
    p_court_id: courtId,
  });

  const initialData =
    data && typeof data === 'object' ? (data as OverlayStatePayload) : null;

  return (
    <ScoreboardOverlayBug
      mode="court"
      targetId={courtId}
      initialData={initialData}
      pos={resolveOverlayPosition(pos)}
      scale={resolveOverlayScale(scale)}
    />
  );
}
