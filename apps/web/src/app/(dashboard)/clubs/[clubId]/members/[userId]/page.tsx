import { notFound } from 'next/navigation';
import { Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VisitorTrophyProfile } from '@/components/social/visitor-trophy-profile';

export default async function ClubMemberProfilePage({
  params,
}: {
  params: Promise<{ clubId: string; userId: string }>;
}) {
  const { clubId, userId } = await params;
  const supabase = await createClient();

  // Strictly read from v_club_member_profiles (zero private PII like phone)
  const { data: member } = await supabase
    .from('v_club_member_profiles')
    .select('*')
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!member) notFound();

  const { data: player } = await supabase
    .from('players')
    .select('id')
    .eq('club_id', clubId)
    .eq('profile_id', userId)
    .maybeSingle();

  const { data: career } = player
    ? await supabase
        .from('v_player_career_stats')
        .select('*')
        .eq('player_id', player.id)
        .maybeSingle()
    : { data: null };

  return (
    <div className="max-w-xl mx-auto space-y-4 pb-10">
      <VisitorTrophyProfile
        targetUserId={userId}
        backHref={`/clubs/${clubId}`}
        backLabel="Quay lại CLB"
      />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-500" />
            Thống kê tại CLB
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!career ? (
            <p className="text-sm text-gray-500">Chưa có trận đấu được xác nhận tại CLB này.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-xl bg-gray-50 border">
                <div className="text-xs text-gray-500">Số giải</div>
                <div className="text-lg font-bold">{career.tournaments_played}</div>
              </div>
              <div className="p-3 rounded-xl bg-gray-50 border">
                <div className="text-xs text-gray-500">Số trận</div>
                <div className="text-lg font-bold">{career.matches_played}</div>
              </div>
              <div className="p-3 rounded-xl bg-gray-50 border">
                <div className="text-xs text-gray-500">Tỷ lệ thắng</div>
                <div className="text-lg font-bold text-green-700">{career.win_rate}%</div>
              </div>
              <div className="p-3 rounded-xl bg-gray-50 border">
                <div className="text-xs text-gray-500">Hiệu số</div>
                <div className="text-lg font-bold">
                  {career.point_diff >= 0 ? `+${career.point_diff}` : career.point_diff}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
