import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ClubDetailClient } from '@/components/clubs/club-detail-client';

export default async function ClubDetailPage({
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

  const { data: club } = await supabase
    .from('clubs')
    .select('id, name, slug, logo_url, created_by')
    .eq('id', clubId)
    .single();

  if (!club) notFound();

  const { data: myMembership } = await supabase
    .from('club_members')
    .select('role')
    .eq('club_id', clubId)
    .eq('user_id', user.id)
    .single();

  if (!myMembership) {
    redirect('/dashboard');
  }

  const { data: tournaments } = await supabase
    .from('tournaments')
    .select('id, name, slug, status, start_date, end_date, location, court_count')
    .eq('club_id', clubId)
    .order('start_date', { ascending: false });

  const { data: members } = await supabase
    .from('club_members')
    .select('id, role, joined_at, profiles(id, name, gender, phone)')
    .eq('club_id', clubId)
    .order('joined_at', { ascending: true });

  const formattedMembers = (members ?? []).map((m) => {
    const p = m.profiles as unknown as {
      id: string;
      name: string;
      gender: 'male' | 'female' | null;
      phone: string | null;
    } | null;
    return {
      membershipId: m.id,
      role: m.role,
      joinedAt: m.joined_at,
      playerId: p?.id ?? '',
      name: p?.name || 'Chưa cập nhật tên',
      gender: p?.gender ?? null,
      phone: p?.phone ?? null,
    };
  });

  return (
    <ClubDetailClient
      club={club}
      myRole={myMembership.role}
      tournaments={tournaments ?? []}
      members={formattedMembers}
    />
  );
}
