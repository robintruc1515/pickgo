import { redirect } from 'next/navigation';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { ScarSessionCreateClient } from '@/components/scar/ScarSessionCreateClient';

export default async function NewScarSessionPage({
  searchParams,
}: {
  searchParams: Promise<{ clubId?: string }>;
}) {
  const [ctx, sp] = await Promise.all([getCachedUserContext(), searchParams]);
  if (!ctx) redirect('/login?next=/scar-sessions/new');

  const clubs = ctx.clubs.map((c) => ({ id: c.id, name: c.name }));
  const initialClubId =
    sp.clubId && clubs.some((c) => c.id === sp.clubId) ? sp.clubId : null;

  return (
    <ScarSessionCreateClient
      currentUserId={ctx.user.id}
      currentUserName={ctx.userName}
      clubs={clubs}
      initialClubId={initialClubId}
    />
  );
}
