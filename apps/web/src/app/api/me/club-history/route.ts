import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const rawLimit = Number(searchParams.get('limit') ?? '20');
  const rawOffset = Number(searchParams.get('offset') ?? '0');
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 20;
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;

  const { data, error, count } = await supabase
    .from('club_membership_history')
    .select(
      'id, club_id, episode, event_type, role, functional_role, joined_at, left_at, reason, revoked_roles_snapshot, clubs(id, name, slug, logo_url)',
      { count: 'exact' },
    )
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({
    items: data ?? [],
    total: count ?? (data?.length ?? 0),
    limit,
    offset,
  });
}
