import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { lookupPvnaByCodeOrUrl } from '@/lib/pvna/pvna-lookup-service';
import {
  checkSingleRegistrationPvna,
  createPvnaServiceClient,
  runWithConcurrency,
  type CategoryPvnaRow,
  type RegistrationPvnaRow,
} from '@/lib/pvna/registration-checker';

export const preferredRegion = 'sin1';
export const maxDuration = 30;

const MAX_BATCH_SIZE = 20;
const CONCURRENCY_LIMIT = 4;

interface PvnaCheckRequestBody {
  mode?: 'check_registrations' | 'code_lookup';
  query?: string;
  registrationId?: string;
  registrationIds?: string[];
  categoryId?: string;
  forceRefresh?: boolean;
  onlyUnchecked?: boolean;
  limit?: number;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId: tournamentId } = await context.params;
    if (!tournamentId) {
      return NextResponse.json({ error: 'MISSING_TOURNAMENT_ID' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    // Strict BTC / Super Admin authorization check
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpcClient = supabase as any;
    const [{ data: isOrg }, { data: isAdmin }] = await Promise.all([
      rpcClient.rpc('is_tournament_organizer', {
        p_tournament_id: tournamentId,
        p_roles: ['director', 'coordinator'],
      }),
      rpcClient.rpc('is_platform_admin'),
    ]);

    if (!isOrg && !isAdmin) {
      return NextResponse.json(
        { error: 'FORBIDDEN_TOURNAMENT_BTC_ONLY' },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as PvnaCheckRequestBody;
    const adminClient = createPvnaServiceClient();

    // Mode 1: Direct lookup by PVNA code or pvna.vn profile URL (for BTC Review Sheet)
    if (body.mode === 'code_lookup') {
      const query = String(body.query ?? '').trim();
      if (!query) {
        return NextResponse.json({ error: 'MISSING_QUERY' }, { status: 400 });
      }
      const lookup = await lookupPvnaByCodeOrUrl(adminClient, query, {
        forceRefresh: body.forceRefresh === true,
      });
      return NextResponse.json({
        ok: true,
        mode: 'code_lookup',
        result: {
          status: lookup.status,
          fromCache: lookup.fromCache,
          pvnaCode: lookup.pvnaCode,
          displayName: lookup.displayName,
          doublesRating: lookup.doublesRating,
          singlesRating: lookup.singlesRating,
          gender: lookup.gender,
          province: lookup.province,
          profileUrl: lookup.profileUrl,
          candidates: lookup.candidates,
          errorReason: lookup.errorReason ?? null,
        },
      });
    }

    // Mode 2: Check single or batch registrations (max 20 per call)
    const requestedIds = new Set<string>();
    if (body.registrationId) requestedIds.add(body.registrationId);
    if (Array.isArray(body.registrationIds)) {
      for (const rid of body.registrationIds) {
        if (typeof rid === 'string' && rid.trim()) requestedIds.add(rid.trim());
      }
    }

    const batchLimit = Math.min(
      MAX_BATCH_SIZE,
      Math.max(1, Number(body.limit ?? MAX_BATCH_SIZE) || MAX_BATCH_SIZE),
    );

    let regQuery = adminClient
      .from('registrations')
      .select(
        'id, tournament_id, category_id, player_name, phone, partner_name, partner_phone, user_id, player_id, partner_player_id, assigned_skill_tier, pvna_tier_flag',
      )
      .eq('tournament_id', tournamentId)
      .neq('status', 'rejected')
      .order('created_at', { ascending: true })
      .limit(batchLimit);

    if (requestedIds.size > 0) {
      regQuery = regQuery.in('id', Array.from(requestedIds).slice(0, MAX_BATCH_SIZE));
    } else {
      if (body.categoryId) {
        regQuery = regQuery.eq('category_id', body.categoryId);
      }
      if (body.onlyUnchecked !== false && !body.forceRefresh) {
        regQuery = regQuery.in('pvna_check_status', ['unchecked', 'error']);
      }
    }

    const { data: registrations, error: regErr } = await regQuery;
    if (regErr) {
      return NextResponse.json({ error: regErr.message }, { status: 500 });
    }

    const regList = (registrations ?? []) as RegistrationPvnaRow[];
    if (regList.length === 0) {
      return NextResponse.json({
        ok: true,
        checkedCount: 0,
        cacheHits: 0,
        okCount: 0,
        overCapCount: 0,
        warnCount: 0,
        unverifiedCount: 0,
        results: [],
      });
    }

    const catIds = Array.from(new Set(regList.map((r) => r.category_id)));
    const { data: categories } = await adminClient
      .from('categories')
      .select('id, type, pvna_rules')
      .in('id', catIds);

    const catMap = new Map<string, CategoryPvnaRow>();
    for (const c of (categories ?? []) as CategoryPvnaRow[]) {
      catMap.set(c.id, c);
    }

    const results = await runWithConcurrency(regList, CONCURRENCY_LIMIT, async (reg) => {
      const cat = catMap.get(reg.category_id) ?? {
        id: reg.category_id,
        type: 'doubles',
        pvna_rules: {},
      };
      return checkSingleRegistrationPvna(adminClient, reg, cat, {
        forceRefresh: body.forceRefresh === true,
      });
    });

    const summary = {
      ok: true,
      checkedCount: results.length,
      cacheHits: results.filter((r) => r.cacheHit).length,
      okCount: results.filter((r) => r.tierFlag === 'ok' || r.tierFlag === 'approved_exception').length,
      overCapCount: results.filter((r) => r.tierFlag === 'over_cap').length,
      warnCount: results.filter(
        (r) => r.tierFlag === 'warn_near_cap' || r.tierFlag === 'mismatch_name',
      ).length,
      unverifiedCount: results.filter((r) => r.tierFlag === 'unverified').length,
      results,
    };

    return NextResponse.json(summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'INTERNAL_ERROR';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
