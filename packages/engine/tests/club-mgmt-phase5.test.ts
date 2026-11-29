import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 033: Club Management Phase 5 Tournament Adapter (ADR-06)', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129150000_033_club_mgmt_phase5_tournament_adapter.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('creates club_tournament_links and backfills existing tournaments', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_tournament_links');
    expect(sql).toContain("CHECK (relation_type IN ('organizer', 'host', 'participant'))");
    expect(sql).toContain('UNIQUE (club_id, tournament_id)');
    expect(sql).toContain('CREATE TRIGGER trg_tournaments_auto_link_club');
  });

  it('enforces tournament RBAC boundary and idempotent tournament fee sync to club_dues', () => {
    expect(sql).toContain("RAISE EXCEPTION 'FORBIDDEN_NOT_TOURNAMENT_OWNER'");
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_club_dues_tournament_reg');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.sync_tournament_fee_to_dues');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
