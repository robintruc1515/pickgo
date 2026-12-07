import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isValidWebPushEndpoint,
  resolveScarNotifyRecipients,
  sanitizeInternalPushUrl,
  sanitizeSummaryText,
} from '../../../apps/web/src/lib/server/security-validators';

const MIGRATION_120_PATH = resolve(
  __dirname,
  '../../../supabase/migrations/20261207113000_120_security_audit_remediation.sql',
);
const CLUB_SETTINGS_PAGE_PATH = resolve(
  __dirname,
  '../../../apps/web/src/app/(dashboard)/clubs/[clubId]/settings/page.tsx',
);
const SCAR_NOTIFY_ROUTE_PATH = resolve(
  __dirname,
  '../../../apps/web/src/app/api/scar-sessions/[sessionId]/notify/route.ts',
);
const ONBOARDING_PROFILE_PATH = resolve(
  __dirname,
  '../../../apps/web/src/app/(dashboard)/onboarding/profile/page.tsx',
);

const stripSqlComments = (raw: string) => raw.replace(/--.*$/gm, '');

describe('Full-Stack Security Remediation (Migration 120 + Gói 2)', () => {
  const rawSql = readFileSync(MIGRATION_120_PATH, 'utf8');
  const sql = stripSqlComments(rawSql);

  it('keeps Migration 120 100% additive-only and reloads PostgREST schema', () => {
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\s+TABLE\b/i);
    expect(sql).toContain("'00000000-0000-0000-0000-000000000120'::uuid");
    expect(sql.trim()).toMatch(/NOTIFY\s+pgrst,\s*'reload schema';\s*$/);
  });

  it('SEC-01 & SEC-09: guards privileged profile columns via SECURITY INVOKER trigger and sanitizes legacy phone', () => {
    const fnStart = sql.indexOf(
      'CREATE OR REPLACE FUNCTION public.trg_fn_guard_profiles_privileged_columns()',
    );
    const fnEnd = sql.indexOf('DROP TRIGGER IF EXISTS trg_guard_profiles_privileged_columns');
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);

    const fnHeader = sql.slice(fnStart, sql.indexOf('AS $$', fnStart));
    const fnBlock = sql.slice(fnStart, fnEnd);
    // Must be SECURITY INVOKER so current_user reflects 'authenticated' vs 'postgres'
    expect(fnHeader).not.toMatch(/\bSECURITY\s+DEFINER\b/i);
    expect(fnBlock).toContain("IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN");
    expect(fnBlock).toContain('NEW.phone := NULL;');
    expect(fnBlock).toContain('NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin');
    expect(fnBlock).toContain('NEW.is_suspended IS DISTINCT FROM OLD.is_suspended');
    expect(fnBlock).toContain(
      'NEW.super_admin_club_bypass_enabled IS DISTINCT FROM OLD.super_admin_club_bypass_enabled',
    );
    expect(fnBlock).toContain('NEW.merged_into_user_id IS DISTINCT FROM OLD.merged_into_user_id');
    expect(fnBlock).toContain('FORBIDDEN_PRIVILEGED_PROFILE_FIELD');

    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profiles FROM anon;');
    expect(sql).toContain('FOR UPDATE\n  TO authenticated');
  });

  it('SEC-02: disables & revokes unapproved claim_ghost_player_profile and switches onboarding to review request RPC', () => {
    expect(sql).toContain('DEPRECATED_USE_GHOST_CLAIM_REQUEST');
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.claim_ghost_player_profile(UUID, UUID) FROM PUBLIC, anon, authenticated;',
    );
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.request_ghost_player_claim_review(');
    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.request_ghost_player_claim_review(UUID, UUID) TO authenticated;',
    );

    const onboardingSrc = readFileSync(ONBOARDING_PROFILE_PATH, 'utf8');
    expect(onboardingSrc).not.toContain('claim_ghost_player_profile');
    expect(onboardingSrc).toContain('request_ghost_player_claim_review');
  });

  it('SEC-04: revokes PUBLIC, anon, and authenticated EXECUTE on all 18 internal _* helpers', () => {
    const expectedInternalSignatures = [
      'public._build_overlay_match_json(UUID)',
      'public._can_view_player_form_stats(UUID, UUID)',
      'public._hidden_skill_apply_match_internal(UUID, TEXT, BOOLEAN)',
      'public._hidden_skill_club_top_label(INTEGER)',
      'public._hidden_skill_eval_hysteresis(TEXT, NUMERIC)',
      'public._hidden_skill_refresh_club_top(UUID, BOOLEAN)',
      'public._hidden_skill_start_mmr(TEXT)',
      'public._hidden_skill_tier_name(TEXT)',
      'public._hidden_skill_tier_order(TEXT)',
      'public._normalize_club_live_scoreboard(JSONB)',
      'public._sync_club_h2h_and_partnerships(UUID)',
      'public._sync_missing_trophy_awards_from_club_trophies(UUID, BOOLEAN)',
      'public._sync_tournament_club_honors(UUID, TEXT, UUID)',
      'public._sync_tournament_rank_xp(UUID)',
      'public._water_compute_winner(JSONB, INTEGER)',
      'public._water_default_live_state(TEXT, JSONB, UUID[], UUID[])',
      'public._water_normalize_live_state(JSONB, JSONB)',
      'public._water_normalize_scoring_rules(JSONB)',
    ];

    for (const sig of expectedInternalSignatures) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated;`);
    }
  });

  it('SEC-05 & SEC-07: enforces active club membership & tenant boundaries in RPCs, RLS, and Storage', () => {
    // SEC-05
    expect(sql).toContain("AND cm.status = 'active'");
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.find_ghost_players_by_phone(TEXT) FROM PUBLIC, anon;',
    );

    // SEC-07
    expect(sql).toContain('public.is_club_member(p_club_id)');
    expect(sql).toContain('public.is_platform_admin_club_bypass()');
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.get_club_legends_podiums(UUID) FROM PUBLIC, anon;',
    );
    expect(sql).toContain(
      'AND (trophy_awards.club_id IS NULL OR trophy_awards.club_id = cm_owner.club_id)',
    );
    expect(sql).toContain(
      "(storage.foldername(name))[1] IN ('avatars', 'covers', 'profiles')",
    );
    expect(sql).toContain('(storage.foldername(name))[2] = ((SELECT auth.uid()))::text');
  });

  it('SEC-03: restricts scar-session notify recipients strictly to session participants and scopes matchId', () => {
    const sessionParts = [
      { rsvp_status: 'going', players: { profile_id: 'user-actor' } },
      { rsvp_status: 'going', players: { profile_id: 'user-member-1' } },
      { rsvp_status: 'going', players: { profile_id: 'user-member-2' } },
      { rsvp_status: 'declined', players: { profile_id: 'user-declined' } },
    ];

    // Drops cross-club outsider IDs & self ID
    expect(
      resolveScarNotifyRecipients({
        actorUserId: 'user-actor',
        eventKind: 'invited',
        sessionParticipants: sessionParts,
        targetUserIds: ['user-outsider-999', 'user-member-1', 'user-actor', 'user-member-1'],
      }),
    ).toEqual(['user-member-1']);

    // Returns empty when match does not belong to session
    expect(
      resolveScarNotifyRecipients({
        actorUserId: 'user-actor',
        eventKind: 'pending_confirm',
        sessionParticipants: sessionParts,
        hasMatchId: true,
        matchFound: false,
      }),
    ).toEqual([]);

    // Broadcast excludes actor and declined participants
    expect(
      resolveScarNotifyRecipients({
        actorUserId: 'user-actor',
        eventKind: 'settled',
        sessionParticipants: sessionParts,
      }),
    ).toEqual(['user-member-1', 'user-member-2']);

    expect(sanitizeSummaryText('Hello\r\nWorld   ', 10)).toBe('Hello Worl');

    const routeSrc = readFileSync(SCAR_NOTIFY_ROUTE_PATH, 'utf8');
    expect(routeSrc).toContain(".eq('session_id', sessionId)");
  });

  it('SEC-06: redacts club invite_code and gates ClubHonorsAdminPanel on the server for regular members', () => {
    const pageSrc = readFileSync(CLUB_SETTINGS_PAGE_PATH, 'utf8');
    expect(pageSrc).toContain(
      "const canViewInviteCode =\n    isStaff || (club.invite_link_enabled && mergedPerms.invite_members === 'all_members');",
    );
    expect(pageSrc).toContain('invite_code: canViewInviteCode ? club.invite_code : null');
    expect(pageSrc).toContain('{isStaff && (\n        <ClubHonorsAdminPanel');
  });

  it('SEC-08: blocks open-redirect / external URLs in push notification payloads', () => {
    expect(sanitizeInternalPushUrl(undefined)).toEqual({ valid: true, url: '/notifications' });
    expect(sanitizeInternalPushUrl('')).toEqual({ valid: true, url: '/notifications' });
    expect(sanitizeInternalPushUrl('/clubs/123/matches?tab=live')).toEqual({
      valid: true,
      url: '/clubs/123/matches?tab=live',
    });

    expect(sanitizeInternalPushUrl('https://evil.example/phish').valid).toBe(false);
    expect(sanitizeInternalPushUrl('http://evil.example').valid).toBe(false);
    expect(sanitizeInternalPushUrl('//evil.example/phish').valid).toBe(false);
    expect(sanitizeInternalPushUrl('/\\evil.example').valid).toBe(false);
    expect(sanitizeInternalPushUrl('javascript:alert(1)').valid).toBe(false);
    expect(sanitizeInternalPushUrl('/valid\r\nInjected: true').valid).toBe(false);
  });

  it('SEC-10: allows standard Web Push vendor endpoints and blocks SSRF / non-HTTPS targets', () => {
    expect(isValidWebPushEndpoint('https://fcm.googleapis.com/fcm/send/token-123')).toBe(true);
    expect(isValidWebPushEndpoint('https://web.push.apple.com/QD9s-token')).toBe(true);
    expect(
      isValidWebPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/token-abc'),
    ).toBe(true);
    expect(isValidWebPushEndpoint('https://wns2-sg2p.notify.windows.com/w/?token=xyz')).toBe(true);

    expect(isValidWebPushEndpoint('http://fcm.googleapis.com/fcm/send/token-123')).toBe(false);
    expect(isValidWebPushEndpoint('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isValidWebPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isValidWebPushEndpoint('https://localhost/push')).toBe(false);
    expect(isValidWebPushEndpoint('https://fcm.googleapis.com.evil.io/fcm/send/1')).toBe(false);
    expect(isValidWebPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/1')).toBe(false);
    expect(isValidWebPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/1')).toBe(false);
    expect(isValidWebPushEndpoint('https://fcm.googleapis.com/')).toBe(false);
  });
});
