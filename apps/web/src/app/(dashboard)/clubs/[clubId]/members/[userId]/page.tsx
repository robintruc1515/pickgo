import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Trophy, Hand } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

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
    <div className="max-w-2xl mx-auto space-y-6 pb-10">
      <Link
        href={`/clubs/${clubId}`}
        className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900"
      >
        <ArrowLeft className="w-4 h-4" />
        Quay lại CLB
      </Link>

      <Card className="overflow-hidden">
        <div className="aspect-[16/6] w-full bg-gradient-to-r from-green-700 to-emerald-500">
          {member.cover_url && (
            <img src={member.cover_url} alt="Ảnh bìa" className="w-full h-full object-cover" />
          )}
        </div>
        <CardContent className="p-5">
          <div className="w-20 h-20 rounded-full border-4 border-white shadow -mt-14 mb-3 bg-green-100 overflow-hidden flex items-center justify-center">
            {member.avatar_url ? (
              <img src={member.avatar_url} alt={member.display_name} className="w-full h-full object-cover" />
            ) : (
              <span className="text-2xl font-bold text-green-700">
                {member.display_name.charAt(0).toUpperCase()}
              </span>
            )}
          </div>
          <h1 className="text-xl font-bold text-gray-900">{member.display_name}</h1>
          {member.bio && <p className="text-sm text-gray-700 mt-1.5">{member.bio}</p>}
          <div className="flex flex-wrap gap-2 mt-3">
            <Badge variant="default">{member.role}</Badge>
            {member.dominant_hand && (
              <Badge variant="info">
                <Hand className="w-3 h-3 mr-1" />
                {member.dominant_hand === 'left' ? 'Tay trái' : 'Tay phải'}
              </Badge>
            )}
            {member.play_style && <Badge variant="success">{member.play_style}</Badge>}
          </div>
        </CardContent>
      </Card>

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
