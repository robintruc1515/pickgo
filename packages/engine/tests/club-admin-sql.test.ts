import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 025: Club Admin Invite / Remove / Delete SQL Guards', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129101500_025_club_admin_invite_remove_delete.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('adds soft-delete columns and filters deleted clubs in RLS and invite preview', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS deleted_by UUID');
    expect(sql).toContain('USING (deleted_at IS NULL)');
    expect(sql).toContain('AND deleted_at IS NULL');
  });

  it('enforces owner-only, exact name match, and active tournament guard in delete_club_safely', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.delete_club_safely');
    expect(sql).toContain("RAISE EXCEPTION 'FORBIDDEN_OWNER_ONLY'");
    expect(sql).toContain("RAISE EXCEPTION 'CONFIRM_NAME_MISMATCH'");
    expect(sql).toContain("status = 'in_progress'");
    expect(sql).toContain('ACTIVE_TOURNAMENT_EXISTS');
    expect(sql).toContain("'delete_club_safely'");
  });

  it('enforces staff hierarchy and preserves match history in block_or_unblock_club_member', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.block_or_unblock_club_member');
    expect(sql).toContain("RAISE EXCEPTION 'CANNOT_ACTION_SELF'");
    expect(sql).toContain("RAISE EXCEPTION 'CANNOT_REMOVE_OR_BLOCK_OWNER'");
    expect(sql).toContain("RAISE EXCEPTION 'ONLY_OWNER_CAN_MANAGE_ADMIN'");
    expect(sql).toContain("SET status = 'left'");
    expect(sql).toContain("SET status = 'blocked'");
    expect(sql).toContain('INSERT INTO public.audit_logs');
  });

  it('provides invite_club_member_by_email with USER_NOT_FOUND fallback', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.invite_club_member_by_email');
    expect(sql).toContain("RETURN jsonb_build_object('status', 'USER_NOT_FOUND')");
    expect(sql).toContain('public.add_club_member_by_invite');
  });
});
