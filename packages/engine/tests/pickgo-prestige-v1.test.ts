import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration048Path = resolve(
  __dirname,
  '../../../supabase/migrations/20261130060000_048_pickgo_prestige_v1.sql',
);
const sql = readFileSync(migration048Path, 'utf8');
const publicRoot = resolve(__dirname, '../../../apps/web/public');

describe('PickGo Prestige v1.0 (PR01-PR10)', () => {
  it('PR01-PR02: enforces max 1 active frame (PK user_id) & blocks spoofed equip', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.player_active_frame');
    expect(sql).toContain('user_id    UUID PRIMARY KEY');
    expect(sql).toContain('FORBIDDEN_PRESTIGE_FRAME_NOT_OWNED');
  });

  it('PR03-PR04: seeds L1-L8 tournament_tiers & gates L4-L8 to global authority', () => {
    for (const tier of ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8']) {
      expect(sql).toContain(`('${tier}'`);
    }
    expect(sql).toContain('FORBIDDEN_L4_L8_REQUIRES_GLOBAL_AUTHORITY');
  });

  it('PR05-PR07: supports podium variants, idempotency keys & append-only REVOKE', () => {
    expect(sql).toContain('trophy-award:%s:%s:%s');
    expect(sql).toContain('prestige-asset:%s:%s:%s');
    expect(sql).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM authenticated, anon');
    expect(sql).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON public.title_award_history FROM authenticated, anon');
  });

  it('PR08-PR10: ships all 12 static MVP Prestige SVG assets in apps/web/public', () => {
    const assets = [
      'prestige/v1/frames/frame_uncommon_rising.svg',
      'prestige/v1/frames/frame_rare_elite.svg',
      'prestige/v1/frames/frame_epic_mvp.svg',
      'prestige/v1/frames/frame_legendary_champion.svg',
      'prestige/v1/frames/frame_club_legend.svg',
      'prestige/v1/frames/frame_mythic_prestige.svg',
      'prestige/v1/cups/cup_club_gold.svg',
      'prestige/v1/cups/cup_club_silver.svg',
      'prestige/v1/cups/cup_club_bronze.svg',
      'prestige/v1/cups/cup_interclub_gold.svg',
      'prestige/v1/cups/award_mvp_shield.svg',
      'prestige/v1/cups/award_fairplay_medal.svg',
    ];
    for (const rel of assets) {
      expect(existsSync(resolve(publicRoot, rel))).toBe(true);
    }
  });
});
