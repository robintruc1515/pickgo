import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { ScarJoinClient, type ScarInvitePreview } from '@/components/scar/ScarJoinClient';

export default async function ScarJoinPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const ctx = await getCachedUserContext();
  if (!ctx) {
    redirect(`/login?next=${encodeURIComponent(`/scar-sessions/join/${code}`)}`);
  }

  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).rpc('get_scar_session_by_invite_code', {
    p_invite_code: code,
  });

  return <ScarJoinClient preview={(data as ScarInvitePreview) ?? null} />;
}
