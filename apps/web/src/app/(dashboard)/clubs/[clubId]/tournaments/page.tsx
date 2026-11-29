import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  Trophy,
  Plus,
  Tv,
  Calendar,
  MapPin,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { STATUS_LABELS } from '@/lib/utils';

export default async function ClubTournamentsPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const [{ data: club }, { data: membership }, { data: tournaments }] = await Promise.all([
    supabase.from('clubs').select('id, name, slug').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('role')
      .eq('club_id', clubId)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('tournaments')
      .select('id, name, slug, status, start_date, location')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false }),
  ]);

  if (!club || !membership) redirect('/dashboard');
  const isStaff = ['owner', 'admin', 'staff'].includes(membership.role);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="zalo-header-gradient rounded-2xl p-4 sm:p-5 text-white shadow-sm flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-blue-100 font-medium truncate">{club.name}</p>
          <h1 className="text-xl font-bold tracking-tight">Giải đấu CLB</h1>
        </div>
        {isStaff && (
          <Link href={`/clubs/${clubId}/tournaments/new`}>
            <Button className="min-h-[48px] bg-white text-[#0F3D2E] hover:bg-blue-50 font-semibold">
              <Plus className="w-4 h-4" />
              Tạo giải
            </Button>
          </Link>
        )}
      </div>

      {!tournaments || tournaments.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <Trophy className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm text-gray-600">CLB chưa có giải đấu nào.</p>
            {isStaff && (
              <Link href={`/clubs/${clubId}/tournaments/new`}>
                <Button className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">
                  <Plus className="w-4 h-4" />
                  Tạo giải đấu đầu tiên
                </Button>
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {tournaments.map((t) => (
            <Card key={t.id} className="overflow-hidden border-gray-200">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-gray-900 truncate">{t.name}</h2>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-gray-500">
                      {t.start_date && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {new Date(t.start_date).toLocaleDateString('vi-VN')}
                        </span>
                      )}
                      {t.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          {t.location}
                        </span>
                      )}
                    </div>
                  </div>
                  <Badge variant={statusVariant(t.status)}>
                    {STATUS_LABELS[t.status] ?? t.status}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                  <Link href={`/live/${t.slug}`} target="_blank">
                    <Button variant="outline" className="w-full min-h-[48px] text-xs font-semibold">
                      <Tv className="w-4 h-4 text-[#0F3D2E]" />
                      Sân Live & BXH
                    </Button>
                  </Link>
                  <Link href={`/tournaments/${t.id}`}>
                    <Button className="w-full min-h-[48px] text-xs font-semibold bg-[#0F3D2E] hover:bg-[#165B43]">
                      <ShieldCheck className="w-4 h-4" />
                      {isStaff ? 'Điều hành BTC' : 'Xem giải đấu'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
