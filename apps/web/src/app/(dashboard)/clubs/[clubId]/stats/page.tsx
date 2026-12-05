import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Trophy, TrendingUp, Flame, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

export default async function ClubSeasonStatsPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const supabase = await createClient();

  const { data: club } = await supabase
    .from('clubs')
    .select('id, name, slug')
    .eq('id', clubId)
    .single();

  if (!club) notFound();

  const [{ data: careerStats }, { data: kcRounds }] = await Promise.all([
    supabase
      .from('v_player_career_stats')
      .select('*')
      .eq('club_id', clubId)
      .order('win_rate', { ascending: false }),
    supabase
      .from('kings_court_rounds')
      .select('winner_id, streak_count, tournaments!inner(club_id)')
      .eq('tournaments.club_id', clubId)
      .order('streak_count', { ascending: false })
      .limit(10),
  ]);

  const stats = careerStats ?? [];
  const maxKcStreak = (kcRounds ?? []).reduce(
    (max, r) => Math.max(max, r.streak_count ?? 0),
    0,
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href={`/clubs/${clubId}`}
            className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại {club.name}
          </Link>
          <h1 className="text-2xl font-bold text-gray-900">
            Thống kê Xuyên mùa — {club.name}
          </h1>
          <p className="text-sm text-gray-500">
            100% tổng hợp từ các trận đấu đã xác nhận (confirmed) trên v_player_career_stats.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-green-600" />
              VĐV có thống kê
            </p>
            <p className="text-2xl font-bold mt-1">{stats.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <Trophy className="w-3.5 h-3.5 text-amber-500" />
              Tổng lượt trận
            </p>
            <p className="text-2xl font-bold mt-1">
              {stats.reduce((s, r) => s + (r.matches_played ?? 0), 0)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5 text-[#0F3D2E]" />
              Tỷ lệ thắng cao nhất
            </p>
            <p className="text-2xl font-bold mt-1">
              {stats.length > 0 ? `${stats[0]!.win_rate}%` : '—'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-orange-500" />
              Kỷ lục giữ Sân Vua
            </p>
            <p className="text-2xl font-bold mt-1">{maxKcStreak} trận</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bảng xếp hạng VĐV Xuyên mùa</CardTitle>
          <CardDescription>
            Thống kê số giải, số trận, tỷ lệ thắng và hiệu số điểm qua tất cả các mùa giải.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {stats.length === 0 ? (
            <p className="text-sm text-gray-500 py-6 text-center">
              Chưa có trận đấu nào được xác nhận cho VĐV thuộc danh bạ CLB này.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-gray-500">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">VĐV</th>
                    <th className="py-2 px-2 text-right">Số giải</th>
                    <th className="py-2 px-2 text-right">Số trận</th>
                    <th className="py-2 px-2 text-right">Thắng</th>
                    <th className="py-2 px-2 text-right">Tỷ lệ thắng</th>
                    <th className="py-2 pl-2 text-right">Hiệu số</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {stats.map((row, idx) => (
                    <tr key={row.player_id}>
                      <td className="py-2.5 pr-3 text-gray-400">#{idx + 1}</td>
                      <td className="py-2.5 pr-3 font-medium text-gray-900">
                        {row.player_name}
                        {row.gender && (
                          <Badge variant="default" className="ml-2">
                            {row.gender === 'male' ? 'Nam' : 'Nữ'}
                          </Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right">{row.tournaments_played}</td>
                      <td className="py-2.5 px-2 text-right">{row.matches_played}</td>
                      <td className="py-2.5 px-2 text-right font-semibold text-green-700">
                        {row.matches_won}
                      </td>
                      <td className="py-2.5 px-2 text-right font-semibold">{row.win_rate}%</td>
                      <td className="py-2.5 pl-2 text-right">
                        {row.point_diff >= 0 ? `+${row.point_diff}` : row.point_diff}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
