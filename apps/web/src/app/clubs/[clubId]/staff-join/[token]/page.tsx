import { createClient } from '@/lib/supabase/server';
import {
  StaffJoinClient,
  type StaffInvitePreviewData,
} from '@/components/venue/StaffJoinClient';

export const dynamic = 'force-dynamic';

export default async function VenueStaffJoinPage({
  params,
}: {
  params: Promise<{ clubId: string; token: string }>;
}) {
  const { clubId, token } = await params;
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [{ data: userData }, { data: previewRaw }] = await Promise.all([
    supabase.auth.getUser(),
    db.rpc('get_venue_staff_invite_preview', { p_token: token }),
  ]);

  const preview = (previewRaw as StaffInvitePreviewData | null) ?? {
    found: false,
    valid: false,
    reason: 'NOT_FOUND',
  };

  return (
    <StaffJoinClient
      clubParam={clubId}
      token={token}
      isLoggedIn={Boolean(userData?.user)}
      preview={preview}
    />
  );
}
