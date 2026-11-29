import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_035 = path.resolve(
  __dirname,
  '../../../supabase/migrations/20261129160000_035_decouple_independent_tournaments.sql',
);
const MIGRATION_036 = path.resolve(
  __dirname,
  '../../../supabase/migrations/20261129170000_036_club_v1_1_multiclub_history_leaderboard.sql',
);
const MIGRATION_037 = path.resolve(
  __dirname,
  '../../../supabase/migrations/20261129173000_037_club_attribution_bridge_and_rbac_sync.sql',
);
const MIGRATION_038 = path.resolve(
  __dirname,
  '../../../supabase/migrations/20261129180000_038_adr08_locked_history_immutability.sql',
);

describe('Club Management v1.1 — Multi-Club Unlimited / Separate / History (MC01–MC10)', () => {
  const sql35 = fs.readFileSync(MIGRATION_035, 'utf-8');
  const sql36 = fs.readFileSync(MIGRATION_036, 'utf-8');
  const sql37 = fs.readFileSync(MIGRATION_037, 'utf-8');
  const sql38 = fs.readFileSync(MIGRATION_038, 'utf-8');

  it('MC01-MC02: allows unlimited clubs per user (no UNIQUE(user_id)) and supports episode tracking', () => {
    expect(sql36).not.toMatch(/UNIQUE\s*\(\s*user_id\s*\)/i);
    expect(sql36).toContain('ADD COLUMN IF NOT EXISTS membership_episode INTEGER NOT NULL DEFAULT 1');
    expect(sql36).toContain('CREATE INDEX IF NOT EXISTS idx_club_membership_history_club_user');
  });

  it('MC03-MC06: leave_club revokes roles, preserves history, prevents sole-owner leave, and rejoin resets to member', () => {
    expect(sql36).toContain('CREATE OR REPLACE FUNCTION public.leave_club');
    expect(sql36).toContain("RAISE EXCEPTION 'SOLE_OWNER_MUST_TRANSFER_BEFORE_LEAVE'");
    expect(sql36).toContain('UPDATE public.club_membership_roles');
    expect(sql36).toContain("SET status = 'left'");
    expect(sql36).toContain('INSERT INTO public.club_membership_history');
    expect(sql36).toContain("role = 'member'");
    expect(sql36).toContain("RAISE EXCEPTION 'USER_BLOCKED_FROM_CLUB'");
  });

  it('MC07-MC08: separates per-club leaderboards & prevents duplicate attribution across clubs/independent tournaments', () => {
    expect(sql36).toContain('CREATE TABLE IF NOT EXISTS public.club_attribution_events');
    expect(sql36).toContain('UNIQUE (source_system, source_event_id, user_id)');
    expect(sql36).toContain('CREATE TABLE IF NOT EXISTS public.club_leaderboard_periods');
    expect(sql36).toContain('CREATE TABLE IF NOT EXISTS public.club_leaderboard_entries');
    expect(sql36).toContain('CREATE OR REPLACE FUNCTION public.rebuild_club_leaderboard');
  });

  it('MC09-MC10: decouples independent tournaments from clubs with strict tournament manager RBAC', () => {
    expect(sql35).toContain('ALTER COLUMN club_id DROP NOT NULL');
    expect(sql35).toContain('ON DELETE SET NULL');
    expect(sql35).toContain('CREATE OR REPLACE FUNCTION public.is_tournament_manager');
    expect(sql35).toContain('CREATE OR REPLACE FUNCTION public.can_view_tournament');
  });

  it('MC11: attribution bridge only attributes events with non-null club_id and unifies is_club_admin/is_club_staff', () => {
    expect(sql37).toContain("SELECT public.has_club_role(p_club_id, ARRAY['owner', 'admin'])");
    expect(sql37).toContain('IF v_evt.club_id IS NOT NULL');
    expect(sql37).toContain('INSERT INTO public.club_attribution_events');
    expect(sql37).toContain('PERFORM public.rebuild_club_leaderboard');
  });

  it('MC12: ADR-08 LOCKED enforces append-only club_membership_history and resets role to member on leave', () => {
    expect(sql38).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON public.club_membership_history FROM anon, authenticated');
    expect(sql38).toContain('trg_club_membership_history_immutable');
    expect(sql38).toContain("role = 'member'");
    expect(sql38).toContain('ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL');
  });
});
