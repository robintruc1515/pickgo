import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 030: Club Management Phase 2 Activity & Attendance (ADR-04)', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129133000_030_club_mgmt_phase2_activity_attendance.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('expands club_activities and club_activity_rsvps lifecycles and hardens RSVP RLS', () => {
    expect(sql).toContain('DROP POLICY IF EXISTS "club_activity_rsvps_policy" ON public.club_activity_rsvps');
    expect(sql).toContain('CREATE POLICY "club_activity_rsvps_update_own_or_organizer"');
    expect(sql).toContain("'registration_open'");
    expect(sql).toContain("'no_show'");
  });

  it('creates separate activity_attendance table with duplicate check-in prevention', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.activity_attendance');
    expect(sql).toContain('UNIQUE (activity_id, player_id)');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_attendance_membership');
  });

  it('implements short-lived QR check-in, manual check-in, close lock, and audited amend', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.generate_activity_qr_token');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.check_in_activity_qr');
    expect(sql).toContain("RAISE EXCEPTION 'QR_TOKEN_EXPIRED'");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.close_activity_attendance');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.amend_locked_attendance');
    expect(sql).toContain("RAISE EXCEPTION 'REASON_REQUIRED'");
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
