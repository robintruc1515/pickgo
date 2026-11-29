import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 031: Club Management Phase 3 Rank Outbox Adapter', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129140000_031_club_mgmt_phase3_rank_outbox_adapter.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('drops the legacy RSVP-based XP trigger so RSVPs and no-shows never award XP', () => {
    expect(sql).toContain('DROP TRIGGER IF EXISTS trg_outbox_attendance_verified ON public.club_activity_rsvps');
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.trg_fn_outbox_attendance_verified()');
  });

  it('creates canonical club_event_outbox & club_processed_events with strict grants', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_event_outbox');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_processed_events');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_event_outbox FROM anon, authenticated');
    expect(sql).toContain("'club.activity.attendance_verified'");
    expect(sql).toContain("'club.membership.approved'");
  });

  it('emits outbox events atomically inside close_activity_attendance and processes idempotently', () => {
    expect(sql).toContain("':attendance:' || v_att.id::text || ':v' || v_att.version::text");
    expect(sql).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.process_club_outbox_batch');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
