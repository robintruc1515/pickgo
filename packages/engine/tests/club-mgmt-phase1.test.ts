import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 029: Club Management Phase 1 Foundation (ADR-01..07)', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129130000_029_club_mgmt_phase1_foundation.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('extends clubs and club_members with 7 statuses and lifecycle metadata', () => {
    expect(sql).toContain("ADD CONSTRAINT chk_clubs_status CHECK (status IN ('active', 'inactive', 'archived'))");
    expect(sql).toContain("CHECK (status IN ('invited', 'pending', 'active', 'suspended', 'left', 'rejected', 'blocked'))");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS board_title TEXT');
  });

  it('creates 7-role RBAC table and has_club_role helper with coordinator backwards compatibility', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_membership_roles');
    expect(sql).toContain("'treasurer'");
    expect(sql).toContain("'activity_organizer'");
    expect(sql).toContain("'tournament_operator'");
    expect(sql).toContain("'viewer_auditor'");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.has_club_role');
    expect(sql).toContain("cm.role::text = 'coordinator'");
  });

  it('hardens private-financials and club-media storage RLS by club_id folder', () => {
    expect(sql).toContain('DROP POLICY IF EXISTS "private_financials_auth_all" ON storage.objects');
    expect(sql).toContain('CREATE POLICY "private_financials_finance_select"');
    expect(sql).toContain("ARRAY['owner', 'admin', 'treasurer', 'viewer_auditor']");
    expect(sql).toContain("ARRAY['owner', 'admin', 'treasurer']");
  });

  it('creates invitations, admin notifications, push_subscriptions, and reloads schema cache', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_invitations');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_admin_notifications');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.push_subscriptions');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
