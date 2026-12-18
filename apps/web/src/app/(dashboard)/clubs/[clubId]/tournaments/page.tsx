import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  Trophy,
  Plus,
  Tv,
  Calendar,
  Layers,
  MapPin,
  ArrowRight,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { safeSupabaseQuery } from '@/lib/resilience/error-recovery';
import { evaluateClubEntryAccess } from '@/lib/clubs/club-access';
import { SuperAdminSystemBanner } from '@/components/clubs/super-admin-system-banner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, statusVariant } from '@/components/ui/badge';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import { formatDateVN, STATUS_LABELS } from '@/lib/utils';
import {
  formatCategoryDisplayLabel,
  summarizeTournamentParticipants,
  type TournamentCardCategoryItem,
  type TournamentCardTeamRow,
} from '@/lib/tournament-card-summary';

export default async function ClubTournamentsPage({
  params,
}: {
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  const [supabase, ctx] = await Promise.all([createClient(), getCachedUserContext()]);
  if (!ctx) redirect('/login?reauth=1');
  const { user, isPlatformAdmin, superAdminClubBypassEnabled } = ctx;

  const [{ data: club }, { data: membership }, { data: tournaments }] = await Promise.all([
    safeSupabaseQuery(
      () => supabase.from('clubs').select('id, name, slug').eq('id', clubId).maybeSingle(),
      null,
    ),
    safeSupabaseQuery(
      () =>
        supabase
          .from('club_members')
          .select('role, status')
          .eq('club_id', clubId)
          .eq('user_id', user.id)
          .maybeSingle(),
      null,
    ),
    safeSupabaseQuery(
      () =>
        supabase
          .from('tournaments')
          .select('id, name, slug, status, start_date, location')
          .eq('club_id', clubId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(50),
      [],
    ),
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
  const isStaff = access.isActualClubStaff;

  const clubTournamentIds = (tournaments ?? []).map((t) => t.id).filter(Boolean);
  const [{ data: clubCategories }, { data: clubTeams }] =
    clubTournamentIds.length > 0
      ? await Promise.all([
          safeSupabaseQuery(
            () =>
              supabase
                .from('categories')
                .select('id, tournament_id, name, type, format')
                .in('tournament_id', clubTournamentIds),
            [],
          ),
          safeSupabaseQuery(
            () =>
              supabase
                .from('teams')
                .select('id, tournament_id, category_id, name, withdrawn')
                .in('tournament_id', clubTournamentIds),
            [],
          ),
        ])
      : [{ data: [] }, { data: [] }];

  const clubActiveTeamIds = (clubTeams ?? [])
    .filter((tm) => !tm.withdrawn)
    .map((tm) => tm.id)
    .slice(0, 500);

  const { data: clubRosterRows } =
    clubActiveTeamIds.length > 0
      ? await safeSupabaseQuery(
          () =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabase as any)
              .from('team_roster')
              .select('team_id, is_active')
              .in('team_id', clubActiveTeamIds) as PromiseLike<{
              data: Array<{ team_id: string; is_active: boolean | null }> | null;
              error: unknown;
            }>,
          [] as Array<{ team_id: string; is_active: boolean | null }>,
        )
      : { data: [] as Array<{ team_id: string; is_active: boolean | null }> };

  const catsByTournament = new Map<string, TournamentCardCategoryItem[]>();
  for (const cat of clubCategories ?? []) {
    const list = catsByTournament.get(cat.tournament_id) ?? [];
    list.push({
      id: cat.id,
      name: cat.name ?? '',
      type: cat.type ?? '',
      format: cat.format ?? '',
    });
    catsByTournament.set(cat.tournament_id, list);
  }

  const rosterByTeam = new Map<string, Array<{ is_active: boolean | null }>>();
  for (const rr of clubRosterRows ?? []) {
    const list = rosterByTeam.get(rr.team_id) ?? [];
    list.push({ is_active: rr.is_active ?? true });
    rosterByTeam.set(rr.team_id, list);
  }

  const teamsByTournament = new Map<string, TournamentCardTeamRow[]>();
  for (const tm of clubTeams ?? []) {
    const list = teamsByTournament.get(tm.tournament_id) ?? [];
    list.push({
      id: tm.id,
      category_id: tm.category_id ?? null,
      name: tm.name ?? '',
      withdrawn: Boolean(tm.withdrawn),
      team_roster: rosterByTeam.get(tm.id) ?? [],
    });
    teamsByTournament.set(tm.tournament_id, list);
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {access.isSystemSuperAdminMode && (
        <SuperAdminSystemBanner
          clubId={clubId}
          clubName={club.name}
          bypassEnabled={superAdminClubBypassEnabled}
        />
      )}
      <UnifiedPageHeader
        title="Giải đấu CLB"
        subtitle={club.name}
        backHref={`/clubs/${clubId}`}
        action={
          isStaff ? (
            <Link href={`/clubs/${clubId}/tournaments/new`}>
              <Button className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-white hover:bg-[#165B43] font-semibold">
                <Plus className="w-4 h-4" />
                Tạo giải
              </Button>
            </Link>
          ) : undefined
        }
      />

      {!tournaments || tournaments.length === 0 ? (
        <SparseStateActionCard
          title="CLB chưa có giải đấu nào"
          subtitle="Tổ chức giải nội bộ hoặc mở rộng với bốc thăm, chia bảng và trọng tài QR."
          actions={[
            ...(isStaff
              ? [
                  {
                    label: 'Tạo giải đấu đầu tiên',
                    description: 'Thiết lập nhanh thể thức, số sân và nội dung thi đấu',
                    href: `/clubs/${clubId}/tournaments/new`,
                    icon: <Plus className="w-4 h-4" />,
                    accent: 'primary' as const,
                  },
                ]
              : []),
            {
              label: 'Khám phá Trung tâm Giải đấu',
              description: 'Xem các giải đang mở đăng ký & bảng xếp hạng Live',
              href: '/tournaments',
              icon: <Trophy className="w-4 h-4" />,
              accent: 'gold' as const,
            },
          ]}
        />
      ) : (
        <div className="space-y-3">
          {tournaments.map((t) => {
            const cats = catsByTournament.get(t.id) ?? [];
            const tms = teamsByTournament.get(t.id) ?? [];
            const { teamsCount, playersCount } = summarizeTournamentParticipants(cats, tms);
            const categoryText = formatCategoryDisplayLabel(cats);

            return (
            <Card key={t.id} className="overflow-hidden border-gray-200">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-gray-900 truncate">{t.name ?? 'Giải đấu'}</h2>
                    <div className="mt-1 space-y-1 text-xs text-gray-500 tabular-nums">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        {t.start_date && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {formatDateVN(t.start_date)}
                          </span>
                        )}
                        {t.location && (
                          <span className="inline-flex items-center gap-1 truncate max-w-[180px] sm:max-w-none">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{t.location}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0F3D2E] min-w-0 max-w-full">
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{categoryText}</span>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Users className="w-3.5 h-3.5 shrink-0 text-[#0F3D2E]" />
                          <span>
                            {teamsCount} đội/cặp • {playersCount} VĐV
                          </span>
                        </span>
                      </div>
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
            );
          })}
        </div>
      )}
    </div>
  );
}
