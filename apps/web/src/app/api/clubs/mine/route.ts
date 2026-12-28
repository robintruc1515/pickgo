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

  const { data: rows, error, count } = await supabase
    .from('club_members')
    .select(
      'id, club_id, role, status, joined_at, clubs!inner(id, name, slug, logo_url, location_label, club_type, is_venue_owner, planned_court_count, deleted_at, status), club_membership_roles(role_key, revoked_at)',
      { count: 'exact' },
    )
    .eq('user_id', user.id)
    .eq('status', 'active')
    .is('clubs.deleted_at', null)
    .neq('clubs.status', 'archived')
    .order('joined_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const items = (rows ?? []).map((r) => {
    const club = r.clubs as unknown as {
      id: string;
      name: string;
      slug: string;
      logo_url: string | null;
      location_label: string | null;
      club_type?: string | null;
      is_venue_owner?: boolean | null;
      planned_court_count?: number | null;
    } | null;
    const roleRows = (r.club_membership_roles as unknown as Array<{
      role_key: string;
      revoked_at: string | null;
    }> | null) ?? [];
    const activeRoles = Array.from(
      new Set([
        r.role,
        ...roleRows.filter((rr) => rr.revoked_at === null).map((rr) => rr.role_key),
      ]),
    );
    return {
      membership_id: r.id,
      club_id: r.club_id,
      role: r.role,
      active_roles: activeRoles,
      joined_at: r.joined_at,
      club,
    };
  });

  const total = count ?? items.length;
  const nextOffset = offset + items.length < total ? offset + items.length : null;

  return NextResponse.json({ items, total, limit, offset, nextOffset });
}
