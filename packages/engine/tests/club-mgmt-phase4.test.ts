import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Migration 032: Club Management Phase 4 Finance Basic (ADR-05)', () => {
  const migrationPath = resolve(
    __dirname,
    '../../../supabase/migrations/20261129143000_032_club_mgmt_phase4_finance_ledger.sql',
  );
  const sql = readFileSync(migrationPath, 'utf8');

  it('locks legacy club_fund_ledger as read-only and creates 4 canonical finance tables', () => {
    expect(sql).toContain('DROP POLICY IF EXISTS "club_fund_ledger_write" ON public.club_fund_ledger');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_fund_ledger FROM anon, authenticated');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_finance_categories');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_dues');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_finance_transactions');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_finance_ledger_entries');
  });

  it('enforces append-only immutability on club_finance_ledger_entries', () => {
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_finance_ledger_entries FROM anon, authenticated');
    expect(sql).toContain("RAISE EXCEPTION 'LEDGER_IS_APPEND_ONLY'");
    expect(sql).toContain('CREATE TRIGGER trg_club_finance_ledger_immutable');
  });

  it('enforces dual approval, single reversal, outbox events, and reloads schema cache', () => {
    expect(sql).toContain("RAISE EXCEPTION 'DUAL_APPROVAL_SELF_FORBIDDEN'");
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_club_finance_reversal_once');
    expect(sql).toContain("'club.finance.transaction_posted'");
    expect(sql).toContain("'club.finance.transaction_reversed'");
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
