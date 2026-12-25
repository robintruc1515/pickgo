import 'server-only';

import { createClient as createSupabaseJsClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  lookupPvnaByPhone,
  type PvnaLookupResult,
  type PvnaSanitizedCandidate,
} from './pvna-lookup-service';
import {
  evaluatePvnaRegistrationTier,
  parsePvnaRules,
  type PvnaCheckStatus,
  type PvnaTierFlag,
} from './tier-evaluator';

export function createPvnaServiceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('MISSING_SUPABASE_SERVICE_CONFIG');
  }
  return createSupabaseJsClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface RegistrationPvnaRow {
  id: string;
  tournament_id: string;
  category_id: string;
  player_name: string | null;
  phone: string | null;
  partner_name: string | null;
  partner_phone: string | null;
  user_id: string | null;
  player_id: string | null;
  partner_player_id: string | null;
  assigned_skill_tier: string | null;
  pvna_tier_flag: string | null;
}

export interface CategoryPvnaRow {
  id: string;
  type: string | null;
  pvna_rules: unknown;
}

export interface CheckedRegistrationSummary {
  registrationId: string;
  checkStatus: PvnaCheckStatus;
  playerRating: number | null;
  partnerRating: number | null;
  combinedRating: number | null;
  pvnaCode: string | null;
  partnerPvnaCode: string | null;
  pvnaProfileUrl: string | null;
  partnerPvnaProfileUrl: string | null;
  pvnaDisplayName: string | null;
  partnerPvnaDisplayName: string | null;
  tierFlag: PvnaTierFlag;
  flagNote: string;
  suggestedTier: string | null;
  assignedSkillTier: string | null;
  cacheHit: boolean;
  playerCandidates: PvnaSanitizedCandidate[];
  partnerCandidates: PvnaSanitizedCandidate[];
  checkedAt: string;
}

async function resolveFallbackPhone(
  adminClient: SupabaseClient,
  directPhone: string | null | undefined,
  playerId: string | null | undefined,
  userId: string | null | undefined,
): Promise<string | null> {
  if (directPhone && directPhone.replace(/\D/g, '').length >= 9) {
    return directPhone;
  }

  let targetUserId = userId ?? null;

  if (playerId) {
    const { data: playerRow } = await adminClient
      .from('players')
      .select('phone, profile_id')
      .eq('id', playerId)
      .maybeSingle();

    if (playerRow?.phone && String(playerRow.phone).replace(/\D/g, '').length >= 9) {
      return String(playerRow.phone);
    }
    if (!targetUserId && playerRow?.profile_id) {
      targetUserId = String(playerRow.profile_id);
    }
  }

  if (targetUserId) {
    const { data: privateContact } = await adminClient
      .from('profile_private_contacts')
      .select('phone_normalized, phone_number')
      .eq('user_id', targetUserId)
      .maybeSingle();

    const phone = privateContact?.phone_normalized ?? privateContact?.phone_number ?? null;
    if (phone && String(phone).replace(/\D/g, '').length >= 9) {
      return String(phone);
    }
  }

  return null;
}

function pickModeRating(
  lookup: PvnaLookupResult | null,
  ratingMode: 'doubles' | 'singles',
): number | null {
  if (!lookup || lookup.status !== 'verified') return null;
  if (ratingMode === 'singles') {
    return lookup.singlesRating ?? lookup.doublesRating;
  }
  return lookup.doublesRating ?? lookup.singlesRating;
}

export async function checkSingleRegistrationPvna(
  adminClient: SupabaseClient,
  reg: RegistrationPvnaRow,
  category: CategoryPvnaRow,
  options?: { forceRefresh?: boolean },
): Promise<CheckedRegistrationSummary> {
  const rules = parsePvnaRules(category.pvna_rules, category.type);
  const isDoubles =
    category.type !== 'singles' ||
    Boolean(reg.partner_name && reg.partner_name.trim().length > 0);

  const [playerPhone, partnerPhone] = await Promise.all([
    resolveFallbackPhone(adminClient, reg.phone, reg.player_id, reg.user_id),
    isDoubles
      ? resolveFallbackPhone(adminClient, reg.partner_phone, reg.partner_player_id, null)
      : Promise.resolve(null),
  ]);

  const [playerLookup, partnerLookup] = await Promise.all([
    lookupPvnaByPhone(adminClient, playerPhone, {
      playerNameHint: reg.player_name,
      forceRefresh: options?.forceRefresh,
    }),
    isDoubles
      ? lookupPvnaByPhone(adminClient, partnerPhone, {
          playerNameHint: reg.partner_name,
          forceRefresh: options?.forceRefresh,
        })
      : Promise.resolve(null),
  ]);

  const playerRating = pickModeRating(playerLookup, rules.rating_mode);
  const partnerRating = isDoubles ? pickModeRating(partnerLookup, rules.rating_mode) : null;

  const evaluation = evaluatePvnaRegistrationTier(
    {
      isDoubles,
      playerName: reg.player_name,
      partnerName: reg.partner_name,
      pvnaPlayerName: playerLookup.displayName,
      pvnaPartnerName: partnerLookup?.displayName ?? null,
      pvnaPlayerRating: playerRating,
      pvnaPartnerRating: partnerRating,
      playerCheckStatus: playerLookup.status,
      partnerCheckStatus: partnerLookup?.status,
      approvedException: reg.pvna_tier_flag === 'approved_exception',
    },
    rules,
  );

  const checkedAt = new Date().toISOString();
  const nextAssignedTier = reg.assigned_skill_tier || evaluation.suggestedTier;

  await adminClient
    .from('registrations')
    .update({
      pvna_check_status: evaluation.checkStatus,
      pvna_player_rating: playerRating,
      pvna_partner_rating: partnerRating,
      pvna_combined_rating: evaluation.combinedRating,
      pvna_code: playerLookup.pvnaCode,
      pvna_partner_code: partnerLookup?.pvnaCode ?? null,
      pvna_profile_url: playerLookup.profileUrl,
      pvna_partner_profile_url: partnerLookup?.profileUrl ?? null,
      pvna_display_name: playerLookup.displayName,
      pvna_partner_display_name: partnerLookup?.displayName ?? null,
      pvna_tier_flag: evaluation.tierFlag,
      pvna_flag_note: evaluation.flagNote,
      pvna_checked_at: checkedAt,
      assigned_skill_tier: nextAssignedTier,
    })
    .eq('id', reg.id);

  // Sync verified PVNA metadata to players table (NEVER touches Elo MMR!)
  const playerUpdates: PromiseLike<unknown>[] = [];
  if (reg.player_id && playerLookup.status === 'verified') {
    playerUpdates.push(
      adminClient
        .from('players')
        .update({
          pvna_code: playerLookup.pvnaCode,
          pvna_doubles_rating: playerLookup.doublesRating,
          pvna_singles_rating: playerLookup.singlesRating,
          pvna_rating: playerRating,
          pvna_profile_url: playerLookup.profileUrl,
          pvna_verified_at: checkedAt,
          pvna_verification_source: 'phone_auto',
        })
        .eq('id', reg.player_id),
    );
  }
  if (reg.partner_player_id && partnerLookup && partnerLookup.status === 'verified') {
    playerUpdates.push(
      adminClient
        .from('players')
        .update({
          pvna_code: partnerLookup.pvnaCode,
          pvna_doubles_rating: partnerLookup.doublesRating,
          pvna_singles_rating: partnerLookup.singlesRating,
          pvna_rating: partnerRating,
          pvna_profile_url: partnerLookup.profileUrl,
          pvna_verified_at: checkedAt,
          pvna_verification_source: 'phone_auto',
        })
        .eq('id', reg.partner_player_id),
    );
  }
  if (playerUpdates.length > 0) {
    await Promise.all(playerUpdates);
  }

  return {
    registrationId: reg.id,
    checkStatus: evaluation.checkStatus,
    playerRating,
    partnerRating,
    combinedRating: evaluation.combinedRating,
    pvnaCode: playerLookup.pvnaCode,
    partnerPvnaCode: partnerLookup?.pvnaCode ?? null,
    pvnaProfileUrl: playerLookup.profileUrl,
    partnerPvnaProfileUrl: partnerLookup?.profileUrl ?? null,
    pvnaDisplayName: playerLookup.displayName,
    partnerPvnaDisplayName: partnerLookup?.displayName ?? null,
    tierFlag: evaluation.tierFlag,
    flagNote: evaluation.flagNote,
    suggestedTier: evaluation.suggestedTier,
    assignedSkillTier: nextAssignedTier,
    cacheHit: playerLookup.fromCache && (!partnerLookup || partnerLookup.fromCache),
    playerCandidates: playerLookup.candidates,
    partnerCandidates: partnerLookup?.candidates ?? [],
    checkedAt,
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runner() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runner()));
  return results;
}
