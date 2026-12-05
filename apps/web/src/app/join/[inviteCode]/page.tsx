import { createClient } from '@/lib/supabase/server';
import { JoinClubClient, type InvitePreviewData } from '@/components/clubs/join-club-client';

export default async function JoinClubPage({
  params,
}: {
  params: Promise<{ inviteCode: string }>;
}) {
  const { inviteCode } = await params;
  const supabase = await createClient();

  const [{ data: userData }, { data: previewRaw }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.rpc('get_club_invite_preview', { p_invite_code: inviteCode }),
  ]);

  let isPlatformAdmin = false;
  if (userData?.user) {
    const { data: bypassFlag } = await (
      supabase as unknown as {
        rpc: (name: string) => Promise<{ data: unknown; error: unknown }>;
      }
    ).rpc('is_platform_admin_club_bypass');
    isPlatformAdmin = bypassFlag === true;
  }

  const preview = (previewRaw as unknown as InvitePreviewData | null) ?? { found: false };

  return (
    <JoinClubClient
      inviteCode={inviteCode}
      isLoggedIn={Boolean(userData?.user)}
      isPlatformAdmin={isPlatformAdmin}
      preview={preview}
    />
  );
}
