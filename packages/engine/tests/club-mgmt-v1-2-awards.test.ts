import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIGRATION_043 = readFileSync(
  resolve(__dirname, '../../../supabase/migrations/20261130010000_043_awards_recognition_v1_2.sql'),
  'utf8',
);

describe('PickGo Club Management v1.2 — Awards & Recognition (AW01-AW10)', () => {
  it('AW01-AW04: creates all 5 v1.2 tables + 5 granular permissions and reuses audit_logs', () => {
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.club_membership_permissions');
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.external_achievements');
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.achievement_evidence');
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.club_award_catalog');
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.club_recognitions');
    expect(MIGRATION_043).toContain('CREATE TABLE IF NOT EXISTS public.club_award_grants');

    // ADR-11: reuses public.audit_logs instead of creating recognition_audit_log
    expect(MIGRATION_043).not.toContain('CREATE TABLE IF NOT EXISTS public.recognition_audit_log');
    expect(MIGRATION_043).toContain('INSERT INTO public.audit_logs');

    // ADR-14: 5 granular permissions
    for (const perm of [
      'create_achievement_on_behalf',
      'verify_achievement',
      'configure_award_catalog',
      'approve_recognition',
      'confirm_award_grant',
    ]) {
      expect(MIGRATION_043).toContain(`'${perm}'`);
    }
  });

  it('AW03 & AW09: prevents self-verification and enforces active membership in has_club_permission', () => {
    expect(MIGRATION_043).toContain("cm.status = 'active'");
    expect(MIGRATION_043).toContain('FORBIDDEN_SELF_VERIFICATION');
    expect(MIGRATION_043).toContain("v_ach.created_via = 'self' AND v_ach.submitted_by = v_caller_id");
  });

  it('AW05-AW06: allows multi-club independent recognition while preventing duplicate per club', () => {
    expect(MIGRATION_043).toContain('UNIQUE (club_id, achievement_id, player_id)');
    expect(MIGRATION_043).toContain('ACHIEVEMENT_NOT_VERIFIED');
  });

  it('AW07-AW08: enforces private storage bucket for achievement-evidence and revoke reason', () => {
    expect(MIGRATION_043).toContain("VALUES ('achievement-evidence', 'achievement-evidence', false)");
    expect(MIGRATION_043).toContain('REVOKE_REASON_REQUIRED');
  });
});
