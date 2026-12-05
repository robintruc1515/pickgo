import type { SupabaseClient } from '@supabase/supabase-js';
import type { ScarCandidatePlayer } from './types';

/**
 * Loads accepted friends (`user_friendships`) and active club players (`club_members` + `players`)
 * for inviting participants to a Scar Session.
 */
export async function loadScarInviteCandidates(
  supabase: SupabaseClient,
  currentUserId: string,
  clubId: string | null,
): Promise<{
  friends: ScarCandidatePlayer[];
  clubMembers: ScarCandidatePlayer[];
}> {
  const [{ data: friendRows }, clubPlayersRes, clubMembersRes] = await Promise.all([
    supabase
      .from('user_friendships')
      .select('user_a_id, user_b_id, status')
      .eq('status', 'accepted')
      .or(`user_a_id.eq.${currentUserId},user_b_id.eq.${currentUserId}`),
    clubId
      ? supabase
          .from('players')
          .select('id, profile_id, name, skill_tier, notes')
          .eq('club_id', clubId)
          .order('name', { ascending: true })
          .limit(200)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    clubId
      ? supabase
          .from('club_members')
          .select('user_id, role, status')
          .eq('club_id', clubId)
          .eq('status', 'active')
          .limit(200)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const friendUserIds = Array.from(
    new Set(
      (friendRows ?? [])
        .map((r) =>
          r.user_a_id === currentUserId ? (r.user_b_id as string) : (r.user_a_id as string),
        )
        .filter((uid) => uid && uid !== currentUserId),
    ),
  );

  const memberUserIds = Array.from(
    new Set(
      ((clubMembersRes.data ?? []) as Array<{ user_id?: string | null }>)
        .map((r) => r.user_id)
        .filter((uid): uid is string => typeof uid === 'string' && uid !== currentUserId),
    ),
  );

  const allProfileIds = Array.from(new Set([...friendUserIds, ...memberUserIds]));
  const profileMap = new Map<
    string,
    { id: string; name: string; avatar_url: string | null }
  >();

  if (allProfileIds.length > 0) {
    const { data: profRows } = await supabase
      .from('profiles')
      .select('id, display_name, name, full_name, avatar_url')
      .in('id', allProfileIds);

    (profRows ?? []).forEach((p) => {
      const displayName =
        (p.display_name as string | null) ||
        (p.name as string | null) ||
        (p.full_name as string | null) ||
        'Thành viên PickGo';
      profileMap.set(p.id as string, {
        id: p.id as string,
        name: displayName,
        avatar_url: (p.avatar_url as string | null) ?? null,
      });
    });
  }

  const friends: ScarCandidatePlayer[] = friendUserIds.map((uid) => {
    const prof = profileMap.get(uid);
    return {
      id: `friend:${uid}`,
      key: `user:${uid}`,
      kind: 'friend_user',
      user_id: uid,
      player_id: null,
      name: prof?.name ?? 'Bạn bè PickGo',
      avatar_url: prof?.avatar_url ?? null,
      subtitle: 'Bạn bè PickGo',
    };
  });

  const clubCandidates: ScarCandidatePlayer[] = [];
  const seenClubUserIds = new Set<string>();

  ((clubPlayersRes.data ?? []) as Array<{
    id: string;
    profile_id: string | null;
    name: string;
    skill_tier: string | null;
    notes: string | null;
  }>).forEach((pl) => {
    if (pl.profile_id === currentUserId) return;
    if (pl.profile_id) {
      seenClubUserIds.add(pl.profile_id);
    }
    const prof = pl.profile_id ? profileMap.get(pl.profile_id) : undefined;
    clubCandidates.push({
      id: `player:${pl.id}`,
      key: pl.profile_id ? `user:${pl.profile_id}` : `player:${pl.id}`,
      kind: 'club_player',
      user_id: pl.profile_id,
      player_id: pl.id,
      name: prof?.name || pl.name,
      avatar_url: prof?.avatar_url ?? null,
      subtitle: pl.profile_id ? 'Thành viên CLB' : 'VĐV CLB (Chưa liên kết)',
    });
  });

  // Also include active club_members who don't yet have a players row in this club
  memberUserIds.forEach((uid) => {
    if (seenClubUserIds.has(uid)) return;
    const prof = profileMap.get(uid);
    clubCandidates.push({
      id: `member:${uid}`,
      key: `user:${uid}`,
      kind: 'friend_user',
      user_id: uid,
      player_id: null,
      name: prof?.name ?? 'Thành viên CLB',
      avatar_url: prof?.avatar_url ?? null,
      subtitle: 'Thành viên CLB',
    });
  });

  return { friends, clubMembers: clubCandidates };
}
