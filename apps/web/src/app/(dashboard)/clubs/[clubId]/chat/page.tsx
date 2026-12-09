import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { ZaloChatList } from '@/components/social/zalo-chat-list';
import { ZaloChatRoom } from '@/components/social/zalo-chat-room';
import { ClubLiveBanner } from '@/components/club-live/club-live-banner';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { loadActiveClubsForUser } from '@/lib/clubs/load-active-clubs';

export default async function ClubChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<{ channel?: string }>;
}) {
  const { clubId } = await params;
  const { channel } = await searchParams;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login?reauth=1');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [
    { data: club },
    { data: membership },
    { data: channels },
    { data: myMemberships },
    { count: memberCount },
    { data: nextActivity },
    { data: activeTour },
    { data: latestPost },
    { data: paymentChannel },
  ] = await Promise.all([
    supabase.from('clubs').select('id, name, invite_code').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role, status')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('club_chat_channels')
      .select('id, name, channel_type')
      .eq('club_id', clubId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true }),
    supabase
      .from('club_members')
      .select('role, clubs(id, name)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: true }),
    supabase
      .from('club_members')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', clubId)
      .eq('status', 'active'),
    supabase
      .from('club_activities')
      .select('id, title, venue_name, start_at')
      .eq('club_id', clubId)
      .eq('status', 'open')
      .order('start_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, location')
      .eq('club_id', clubId)
      .in('status', ['registration', 'in_progress'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('club_posts')
      .select('id, content, created_at')
      .eq('club_id', clubId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('club_payment_channels')
      .select('id, label, channel_type, momo_group_link, decoded_bank_bin, decoded_account_no, account_holder_name')
      .eq('club_id', clubId)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const access = evaluateClubEntryAccess({
    membershipRole: membership?.role,
    membershipStatus: membership?.status,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  });

  if (!club || !access.canEnterClub) {
    redirect(isPlatformAdmin ? `/clubs/${clubId}` : '/dashboard');
  }

  let activeTournamentWithCount: {
    id: string;
    name: string;
    slug: string;
    status: string;
    start_date: string;
    location: string;
    registered_count: number;
  } | null = null;

  if (activeTour) {
    const { data: regCount } = await (
      supabase as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: number | null }>;
      }
    ).rpc('count_tournament_registrations', { p_tournament_id: activeTour.id });
    activeTournamentWithCount = {
      ...activeTour,
      registered_count: regCount ?? 0,
    };
  }
  const isStaff = access.isActualClubStaff;
  const channelList = channels ?? [];
  const selectedChannelId = channel || channelList[0]?.id || '';

  const myClubs = (myMemberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as { id: string; name: string } | null;
      return c ? { id: c.id, name: c.name, role: m.role } : null;
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const activeClubs = await loadActiveClubsForUser(user.id);

  return (
    <div className="w-full md:max-w-5xl md:mx-auto space-y-0 md:space-y-2">
      {access.isSystemSuperAdminMode && (
        <div className="px-3 pt-2 md:p-0">
          <SuperAdminSystemBanner
            clubId={clubId}
            clubName={club.name}
            bypassEnabled={superAdminClubBypassEnabled}
          />
        </div>
      )}
      <ClubLiveBanner clubId={club.id} />
      <div className="lg:grid lg:grid-cols-[340px_1fr] lg:gap-4 lg:items-start">
      {/* Mobile full-bleed edge-to-edge when viewing list */}
      <div className={channel ? 'hidden lg:block' : 'w-full block'}>
        <ZaloChatList
          clubId={clubId}
          clubName={club.name}
          inviteCode={club.invite_code}
          memberCount={memberCount ?? 0}
          myClubs={myClubs}
          activeClubs={activeClubs}
          isStaff={isStaff}
          activeChannelId={selectedChannelId}
          quickFeed={{
            nextActivity,
            activeTournament: activeTournamentWithCount,
            latestPost,
            paymentChannel: paymentChannel ?? null,
          }}
        />
      </div>

      {/* Single ZaloChatRoom instance */}
      <div className={channel ? 'w-full block' : 'hidden lg:block'}>
        <ZaloChatRoom
          clubId={clubId}
          isStaff={isStaff}
          initialChannels={channelList}
          initialChannelId={selectedChannelId}
          backHref={`/clubs/${clubId}/chat`}
        />
      </div>
      </div>
    </div>
  );
}
