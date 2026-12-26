import { Suspense } from 'react';
import type { Metadata } from 'next';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import {
  ExploreSocialClient,
  type ExploreSessionItem,
} from '@/components/explore/ExploreSocialClient';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export const metadata: Metadata = {
  title: 'Hôm nay đánh ở đâu? — Ca Xé Vé Social gần bạn | PickGo',
  description:
    'Tìm nhanh các ca xé vé Pickleball Social đang mở quanh bạn theo bán kính, khung giờ và bậc trình độ.',
};

export default async function ExploreSocialPage() {
  const [supabase, user] = await Promise.all([createClient(), getServerUser()]);

  const [sessionsRes, profileRes] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).rpc('get_nearby_open_social_sessions', {
      p_lat: null,
      p_lng: null,
      p_radius_km: 20,
      p_province: null,
      p_day_filter: 'all',
      p_time_slot: 'all',
      p_skill_tier: null,
      p_only_available: true,
      p_limit: 30,
      p_offset: 0,
    }),
    user
      ? supabase
          .from('profiles')
          .select('display_name, name, full_name, avatar_url')
          .eq('id', user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const payload = (sessionsRes.data ?? {}) as {
    today?: string;
    sessions?: ExploreSessionItem[];
  };
  const userName =
    profileRes.data?.display_name?.trim() ||
    profileRes.data?.name?.trim() ||
    profileRes.data?.full_name?.trim() ||
    user?.email ||
    null;

  return (
    <>
      <ExploreSocialClient
        initialSessions={Array.isArray(payload.sessions) ? payload.sessions : []}
        serverToday={payload.today ?? ''}
        isLoggedIn={Boolean(user)}
      />
      {user && (
        <Suspense fallback={null}>
          <ZaloBottomNav
            activeClubId={null}
            userId={user.id}
            userAvatar={profileRes.data?.avatar_url ?? null}
            userName={userName}
          />
        </Suspense>
      )}
    </>
  );
}
