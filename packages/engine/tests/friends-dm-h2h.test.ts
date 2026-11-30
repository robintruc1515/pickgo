import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration047Path = resolve(
  __dirname,
  '../../../supabase/migrations/20261130050000_047_friends_dm_and_h2h.sql',
);
const sql = readFileSync(migration047Path, 'utf8');

describe('Two-way Friendships, DM 1-1 & H2H (Migration 047)', () => {
  it('enforces canonical pair ordering & anti-self-approval in user_friendships', () => {
    expect(sql).toContain('CONSTRAINT user_friendships_canonical_order CHECK (user_a_id < user_b_id)');
    expect(sql).toContain('CANNOT_FRIEND_SELF');
    expect(sql).toContain('FORBIDDEN_SELF_ACCEPT_FRIEND');
    expect(sql).toContain('FORBIDDEN_CANCEL_OTHERS_REQUEST');
  });

  it('enforces DM request vs active rules, participant RLS & Realtime publication', () => {
    expect(sql).toContain('CONSTRAINT dm_threads_canonical_order CHECK (user_a_id < user_b_id)');
    expect(sql).toContain('FORBIDDEN_DM_THREAD');
    expect(sql).toContain('FORBIDDEN_SELF_ACCEPT_DM');
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_messages');
  });

  it('provides Zero-PII H2H & Co-op summary RPC', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_player_h2h_summary');
    expect(sql).not.toContain('profile_private_contacts');
  });
});
