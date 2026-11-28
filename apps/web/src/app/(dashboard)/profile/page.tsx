import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Edit, Trophy, Award, Hand } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ProfileQuickActions } from '@/components/profile/profile-quick-actions';

export default async function MyProfilePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const [{ data: profile }, { data: myPlayers }, { data: memberships }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, name, display_name, full_name, bio, avatar_url, cover_url, dominant_hand, play_style, onboarding_completed_at')
      .eq('id', user.id)
      .single(),
    supabase
      .from('players')
      .select('id, club_id')
      .eq('profile_id', user.id),
    supabase
      .from('club_members')
      .select('role, clubs(id, name)')
      .eq('user_id', user.id)
      .order('joined_at', { ascending: true }),
  ]);

  const clubs = (memberships ?? [])
    .map((m) => {
      const c = m.clubs as unknown as { id: string; name: string } | null;
      return c ? { id: c.id, name: c.name, role: m.role } : null;
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const playerIds = (myPlayers ?? []).map((p) => p.id);
  const { data: careerRows } =
    playerIds.length > 0
      ? await supabase.from('v_player_career_stats').select('*').in('player_id', playerIds)
      : { data: [] };

  const { data: badges } =
    playerIds.length > 0
      ? await supabase
          .from('player_badges')
          .select('id, note, club_badges(name, icon)')
          .in('player_id', playerIds)
      : { data: [] };

  const displayName = profile?.display_name || profile?.name || 'Thành viên';

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-10">
      <Card className="overflow-hidden">
        <div className="aspect-[16/6] w-full bg-gradient-to-r from-green-700 to-emerald-500">
          {profile?.cover_url && (
            <img src={profile.cover_url} alt="Ảnh bìa" className="w-full h-full object-cover" />
          )}
        </div>
        <CardContent className="p-5">
          <div className="flex flex-wrap items-end justify-between gap-4 -mt-14 mb-4">
            <div className="w-24 h-24 rounded-full border-4 border-white shadow bg-green-100 overflow-hidden flex items-center justify-center">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt={displayName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold text-green-700">
                  {displayName.charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            <Link href="/onboarding/profile">
              <Button variant="outline" className="min-h-[48px]">
                <Edit className="w-4 h-4" />
                Chỉnh sửa hồ sơ
              </Button>
            </Link>
          </div>

          <h1 className="text-2xl font-bold text-gray-900">{displayName}</h1>
          {profile?.full_name && <p className="text-sm text-gray-500">{profile.full_name}</p>}
          {profile?.bio && <p className="text-sm text-gray-700 mt-2">{profile.bio}</p>}

          <div className="flex flex-wrap gap-2 mt-3">
            {profile?.dominant_hand && (
              <Badge variant="info">
                <Hand className="w-3 h-3 mr-1" />
                {profile.dominant_hand === 'left' ? 'Tay trái' : 'Tay phải'}
              </Badge>
            )}
            {profile?.play_style && <Badge variant="success">{profile.play_style}</Badge>}
          </div>
        </CardContent>
      </Card>

      {/* Career Stats */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-500" />
            Thống kê Xuyên mùa (từ trận đã confirmed)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(careerRows ?? []).length === 0 ? (
            <p className="text-sm text-gray-500">
              Chưa có thống kê trận đấu nào. Hãy nhận hồ sơ VĐV CLB trong phần Chỉnh sửa hồ sơ nếu bạn đã từng thi đấu!
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(careerRows ?? []).map((r) => (
                <div key={r.player_id} className="p-3 rounded-xl border bg-gray-50 space-y-1">
                  <div className="text-xs text-gray-500">{r.tournaments_played} giải</div>
                  <div className="text-lg font-bold text-gray-900">
                    {r.matches_won}/{r.matches_played} trận
                  </div>
                  <div className="text-xs font-semibold text-green-700">
                    Win rate: {r.win_rate}% • {r.point_diff >= 0 ? `+${r.point_diff}` : r.point_diff}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Badges */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-600" />
            Huy hiệu thành tích ({(badges ?? []).length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(badges ?? []).length === 0 ? (
            <p className="text-sm text-gray-500">Chưa có huy hiệu nào.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {(badges ?? []).map((b) => {
                const cb = b.club_badges as unknown as { name: string; icon: string } | null;
                return (
                  <Badge key={b.id} variant="purple">
                    {cb?.icon} {cb?.name}
                  </Badge>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <ProfileQuickActions clubs={clubs} />
    </div>
  );
}
