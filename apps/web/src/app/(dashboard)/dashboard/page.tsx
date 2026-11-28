import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Plus, Trophy, Users, Calendar, MapPin, ArrowRight } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { ROLE_LABELS, STATUS_LABELS } from '@/lib/utils';

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('onboarding_completed_at')
      .eq('id', user.id)
      .maybeSingle();

    if (profile && !profile.onboarding_completed_at) {
      redirect('/onboarding/profile');
    }
  }

  const { data: memberships } = await supabase
    .from('club_members')
    .select('role, clubs(id, name, slug, created_at)')
    .eq('user_id', user!.id)
    .order('joined_at', { ascending: false });

  const clubs = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as {
        id: string;
        name: string;
        slug: string;
        created_at: string;
      } | null;
      if (!club) return null;
      return { ...club, role: m.role };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const clubIds = clubs.map((c) => c.id);

  let tournaments: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    start_date: string;
    location: string;
    court_count: number;
    club_id: string;
  }> = [];

  if (clubIds.length > 0) {
    const { data } = await supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, location, court_count, club_id')
      .in('club_id', clubIds)
      .order('start_date', { ascending: false })
      .limit(10);
    tournaments = data ?? [];
  }

  const clubMap = new Map(clubs.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Bảng điều khiển</h1>
          <p className="text-sm text-gray-500 mt-1">
            Quản lý câu lạc bộ và các giải đấu Pickleball của bạn
          </p>
        </div>
        <Link href="/clubs/new">
          <Button>
            <Plus className="w-4 h-4" />
            Tạo câu lạc bộ mới
          </Button>
        </Link>
      </div>

      {/* Câu lạc bộ của tôi */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-green-600" />
            Câu lạc bộ của bạn ({clubs.length})
          </h2>
        </div>

        {clubs.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center space-y-4">
              <div className="mx-auto w-12 h-12 rounded-full bg-green-50 text-green-600 flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="font-medium text-gray-900">Bạn chưa thuộc câu lạc bộ nào</p>
                <p className="text-sm text-gray-500">
                  Hãy tạo câu lạc bộ đầu tiên để bắt đầu tổ chức giải đấu Pickleball.
                </p>
              </div>
              <Link href="/clubs/new">
                <Button>
                  <Plus className="w-4 h-4" />
                  Tạo câu lạc bộ
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {clubs.map((club) => (
              <Link key={club.id} href={`/clubs/${club.id}`}>
                <Card className="h-full hover:border-green-300 hover:shadow-md transition-all cursor-pointer">
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base">{club.name}</CardTitle>
                      <Badge variant={club.role === 'owner' ? 'success' : 'info'}>
                        {ROLE_LABELS[club.role] ?? club.role}
                      </Badge>
                    </div>
                    <CardDescription>/{club.slug}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center text-sm text-green-600 font-medium">
                      Quản lý CLB & Giải đấu
                      <ArrowRight className="w-4 h-4 ml-1" />
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Giải đấu gần đây */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
          <Trophy className="w-5 h-5 text-green-600" />
          Giải đấu gần đây ({tournaments.length})
        </h2>

        {tournaments.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-gray-500">
              Chưa có giải đấu nào. Chọn một câu lạc bộ ở trên để tạo giải đấu mới.
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tournaments.map((t) => (
              <Link key={t.id} href={`/tournaments/${t.id}`}>
                <Card className="hover:border-green-300 hover:shadow-md transition-all cursor-pointer">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-green-600 mb-1">
                          {clubMap.get(t.club_id) ?? 'CLB'}
                        </p>
                        <CardTitle className="text-base">{t.name}</CardTitle>
                      </div>
                      <Badge variant={statusVariant(t.status)}>
                        {STATUS_LABELS[t.status] ?? t.status}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="text-sm text-gray-500 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-gray-400" />
                      <span>{t.start_date}</span>
                      <span className="text-gray-300">•</span>
                      <span>{t.court_count} sân</span>
                    </div>
                    {t.location && (
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-gray-400" />
                        <span className="truncate">{t.location}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
