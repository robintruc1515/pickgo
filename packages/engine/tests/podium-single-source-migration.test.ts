import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = resolve(
  __dirname,
  '../../../supabase/migrations/20261206233000_118_unify_podium_single_source_of_truth.sql',
);

describe('Migration 118: Unify Podium Single Source of Truth', () => {
  const sql = readFileSync(MIGRATION_PATH, 'utf8');

  it('is 100% additive-only and ends with PostgREST schema reload', () => {
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\s+public\.club_trophies\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\s+public\.trophy_awards\b/i);
    expect(sql.trim()).toMatch(/NOTIFY\s+pgrst,\s*'reload schema';\s*$/);
  });

  it('defines security_invoker view v_official_player_podiums strictly on completed official tournaments', () => {
    expect(sql).toContain('CREATE OR REPLACE VIEW public.v_official_player_podiums');
    expect(sql).toContain('WITH (security_invoker = true)');
    expect(sql).toMatch(/t\.status\s*=\s*'completed'/);
    expect(sql).toMatch(/placement\s+IN\s*\(1,\s*2,\s*3\)/);
    expect(sql).toContain('GRANT SELECT ON public.v_official_player_podiums TO authenticated, anon;');
    expect(sql).not.toMatch(/\bFROM\s+public\.water_matches\b/i);
    expect(sql).not.toMatch(/\bFROM\s+public\.scar_matches\b/i);
  });

  it('routes both KPI podium counts and season_bars.final_rank through v_official_player_podiums', () => {
    const fnStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.get_player_personal_form_stats(');
    expect(fnStart).toBeGreaterThan(-1);
    const fnSql = sql.slice(fnStart);

    // Podium KPI block
    expect(fnSql).toContain('WITH player_podiums AS');
    expect(fnSql).toContain('FROM public.v_official_player_podiums vp');
    expect(fnSql).toContain('INTO v_podium_seasons, v_gold, v_silver, v_bronze');

    // Season bars final_rank block + badge labels
    expect(fnSql).toMatch(/SELECT\s+MIN\(vp\.placement\)::INT[\s\S]*FROM\s+public\.v_official_player_podiums\s+vp[\s\S]*AS\s+final_rank/);
    expect(fnSql).toContain("WHEN 1 THEN '🥇VĐ'");
    expect(fnSql).toContain("WHEN 2 THEN '🥈AQ'");
    expect(fnSql).toContain("WHEN 3 THEN '🥉H3'");

    expect(sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.get_player_personal_form_stats(UUID, UUID, TEXT) TO authenticated, anon;',
    );
  });

  it('implements idempotent trophy_awards backfill, suppresses celebration spam, and installs sync trigger on club_trophies', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public._sync_missing_trophy_awards_from_club_trophies(');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
    expect(sql).toContain("SET status = 'skipped'");
    expect(sql).toContain('CREATE TRIGGER trg_sync_trophy_awards_from_club_trophies');
    expect(sql).toContain('AFTER INSERT OR UPDATE OF player_ids, placement ON public.club_trophies');
  });
});

const MIGRATION_119_PATH = resolve(
  __dirname,
  '../../../supabase/migrations/20261206235500_119_complete_podium_ssot_and_filters.sql',
);

describe('Migration 119: Complete Podium SSOT, Club Legends RPC, Rare Cards & 3m Filters', () => {
  const sql = readFileSync(MIGRATION_119_PATH, 'utf8');

  it('is 100% additive-only and ends with PostgREST schema reload', () => {
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\s+public\.(club_trophies|trophy_awards|standings_snapshots)\b/i);
    expect(sql.trim()).toMatch(/NOTIFY\s+pgrst,\s*'reload schema';\s*$/);
  });

  it('defines canonical view public.v_player_tournament_podiums unifying trophy_awards, club_trophies, and standings_snapshots', () => {
    expect(sql).toContain('CREATE OR REPLACE VIEW public.v_player_tournament_podiums');
    expect(sql).toContain('WITH (security_invoker = true)');
    expect(sql).toContain('FROM public.trophy_awards ta');
    expect(sql).toContain('FROM public.club_trophies ct');
    expect(sql).toContain('FROM public.standings_snapshots ss');
    expect(sql).toContain('DISTINCT ON (u.player_id, u.tournament_id, u.rank)');
    expect(sql).toContain('GRANT SELECT ON public.v_player_tournament_podiums TO authenticated, anon;');
    expect(sql).not.toMatch(/\bFROM\s+public\.water_matches\b/i);
    expect(sql).not.toMatch(/\bFROM\s+public\.scar_matches\b/i);
  });

  it('exposes shared get_club_legends_podiums RPC and keeps 3m filter consistent across get_player_personal_form_stats', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_club_legends_podiums(');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_club_legends_podiums(UUID) TO authenticated, anon;');

    const formStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.get_player_personal_form_stats(');
    const rareStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.get_player_rare_card_status(');
    expect(formStart).toBeGreaterThan(-1);
    expect(rareStart).toBeGreaterThan(formStart);
    const formSql = sql.slice(formStart, rareStart);

    expect(formSql).toContain('FROM public.v_player_tournament_podiums vp');
    expect(formSql).toContain("AND (p_time_scope <> '3m' OR vp.season_date >= (now() - interval '3 months'))");
  });

  it('routes get_player_rare_card_status championship counts via v_player_tournament_podiums and syncs standings_snapshots inserts', () => {
    const rareStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.get_player_rare_card_status(');
    const trigStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.trg_fn_sync_trophy_awards_from_standings_snapshot(');
    expect(rareStart).toBeGreaterThan(-1);
    expect(trigStart).toBeGreaterThan(rareStart);
    const rareSql = sql.slice(rareStart, trigStart);

    expect(rareSql).toContain('FROM public.v_player_tournament_podiums vp');
    expect(sql).toContain('CREATE TRIGGER trg_sync_trophy_awards_from_standings_snapshot');
    expect(sql).toContain('AFTER INSERT ON public.standings_snapshots');
  });
});
