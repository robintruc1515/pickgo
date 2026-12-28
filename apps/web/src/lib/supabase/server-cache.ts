import { cache } from 'react';
import { createClient, getServerUser } from './server';
import { safeSupabaseQuery } from '@/lib/resilience/error-recovery';

export interface CachedClubSummary {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  role: string;
  club_type?: 'community' | 'venue_host';
}

export interface CachedUserContext {
  user: NonNullable<Awaited<ReturnType<typeof getServerUser>>>;
  profile: {
    name: string | null;
    display_name: string | null;
    avatar_url: string | null;
    onboarding_completed_at: string | null;
    is_platform_admin?: boolean | null;
    is_suspended?: boolean | null;
  } | null;
  clubs: CachedClubSummary[];
  activeClubId: string | null;
  staffClubIds: string[];
  userName: string;
  isPlatformAdmin: boolean;
  superAdminClubBypassEnabled: boolean;
}

/**
 * Request-scoped deduplicated auth user lookup via React.cache().
 */
export const getCachedAuthUser = cache(async () => {
  return getServerUser();
});

/**
 * Request-scoped deduplicated user + profile + active clubs context via React.cache().
 * Shared between (dashboard)/layout.tsx and child Server Component pages so
 * auth.getUser(), profiles, and club_members are queried at most once per SSR request.
 */
export const getCachedUserContext = cache(async (): Promise<CachedUserContext | null> => {
  const [supabase, user] = await Promise.all([createClient(), getCachedAuthUser()]);
  if (!user) return null;

  const [{ data: profile }, { data: memberships }, { data: isAdminRpc }, { data: isBypassRpc }] =
    await Promise.all([
      safeSupabaseQuery(
        () =>
          supabase
            .from('profiles')
            .select('name, display_name, avatar_url, onboarding_completed_at')
            .eq('id', user.id)
            .maybeSingle(),
        null,
      ),
      safeSupabaseQuery(
        () =>
          supabase
            .from('club_members')
            .select('role, clubs!inner(id, name, slug, logo_url, club_type, is_venue_owner, deleted_at, status)')
            .eq('user_id', user.id)
            .eq('status', 'active')
            .is('clubs.deleted_at', null)
            .neq('clubs.status', 'archived')
            .order('joined_at', { ascending: true }),
        [],
      ),
      safeSupabaseQuery(
        () =>
          (
            supabase as unknown as {
              rpc: (name: string) => Promise<{ data: unknown; error: unknown }>;
            }
          ).rpc('is_platform_admin'),
        false,
      ),
      safeSupabaseQuery(
        () =>
          (
            supabase as unknown as {
              rpc: (name: string) => Promise<{ data: unknown; error: unknown }>;
            }
          ).rpc('is_platform_admin_club_bypass'),
        false,
      ),
    ]);

  const clubs: CachedClubSummary[] = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as {
        id: string;
        name: string;
        slug: string;
        logo_url: string | null;
        club_type?: string | null;
        is_venue_owner?: boolean | null;
        deleted_at?: string | null;
        status?: string | null;
      } | null;
      if (!club || club.deleted_at || club.status === 'archived') return null;
      return {
        id: club.id,
        name: club.name,
        slug: club.slug,
        logo_url: club.logo_url ?? null,
        role: m.role,
        club_type: (club.club_type === 'venue_host' || club.is_venue_owner === true
          ? 'venue_host'
          : 'community') as 'community' | 'venue_host',
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const userName =
    profile?.display_name ||
    profile?.name ||
    (user.user_metadata?.full_name as string | undefined) ||
    user.email ||
    'Người dùng';

  const activeClubId = clubs[0]?.id ?? null;
  const staffClubIds = clubs
    .filter((c) => ['owner', 'admin'].includes(c.role))
    .map((c) => c.id);

  const isPlatformAdmin = isAdminRpc === true;
  const superAdminClubBypassEnabled = isPlatformAdmin && isBypassRpc === true;

  return {
    user,
    profile,
    clubs,
    activeClubId,
    staffClubIds,
    userName,
    isPlatformAdmin,
    superAdminClubBypassEnabled,
  };
});
