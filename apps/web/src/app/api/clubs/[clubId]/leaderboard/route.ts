import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
) {
  const { clubId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const rawPeriod = searchParams.get('period') ?? 'all_time';
  if (rawPeriod !== 'monthly' && rawPeriod !== 'season' && rawPeriod !== 'all_time') {
    return NextResponse.json({ error: 'INVALID_PERIOD' }, { status: 400 });
  }
  const periodType: 'monthly' | 'season' | 'all_time' = rawPeriod;

  const { data: periods } = await supabase
    .from('club_leaderboard_periods')
    .select('id, period_type, period_key, label, starts_at, ends_at')
    .eq('club_id', clubId)
    .eq('period_type', periodType)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1);

  const period = periods?.[0] ?? null;
  if (!period) {
    return NextResponse.json({ period: null, entries: [] });
  }

  const { data: entries, error } = await supabase
    .from('club_leaderboard_entries')
    .select(
      'id, user_id, player_id, display_name, rank_position, club_points, attendance_count, matches_played, matches_won, updated_at',
    )
    .eq('club_id', clubId)
    .eq('period_id', period.id)
    .order('rank_position', { ascending: true })
    .limit(100);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ period, entries: entries ?? [] });
}
