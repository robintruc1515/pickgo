import { NextResponse } from 'next/server';
import {
  checkSingleRegistrationPvna,
  createPvnaServiceClient,
  type CategoryPvnaRow,
  type RegistrationPvnaRow,
} from '@/lib/pvna/registration-checker';
import { parsePvnaRules } from '@/lib/pvna/tier-evaluator';

export const preferredRegion = 'sin1';
export const maxDuration = 15;

/**
 * Non-blocking background PVNA auto-check triggered right after a player submits /register/[slug].
 * STRICT ZERO-PII: Never returns phone numbers, ratings, or player details to the public caller.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      tournamentId?: string;
      categoryId?: string;
      playerName?: string;
    };

    if (!body.tournamentId || !body.categoryId || !body.playerName?.trim()) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    const adminClient = createPvnaServiceClient();

    const { data: cat } = await adminClient
      .from('categories')
      .select('id, type, pvna_rules')
      .eq('id', body.categoryId)
      .eq('tournament_id', body.tournamentId)
      .maybeSingle();

    if (!cat) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    const rules = parsePvnaRules(cat.pvna_rules, cat.type);
    if (!rules.enabled || !rules.auto_check_on_register) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    // Only check a freshly created unchecked registration within the last 3 minutes
    const cutoffIso = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const { data: reg } = await adminClient
      .from('registrations')
      .select(
        'id, tournament_id, category_id, player_name, phone, partner_name, partner_phone, user_id, player_id, partner_player_id, assigned_skill_tier, pvna_tier_flag',
      )
      .eq('tournament_id', body.tournamentId)
      .eq('category_id', body.categoryId)
      .eq('player_name', body.playerName.trim())
      .eq('pvna_check_status', 'unchecked')
      .gte('created_at', cutoffIso)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!reg) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    await checkSingleRegistrationPvna(
      adminClient,
      reg as RegistrationPvnaRow,
      cat as CategoryPvnaRow,
    );

    return NextResponse.json({ ok: true, checked: true });
  } catch {
    // Silent non-blocking fail — never disrupts public registration UX
    return NextResponse.json({ ok: true, skipped: true });
  }
}
