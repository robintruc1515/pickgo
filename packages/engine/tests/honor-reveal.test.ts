import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeTiltAngles,
  enqueueHonorsDeduplicated,
  getConfettiCountForRarity,
  type HonorRevealItem,
} from '../../../apps/web/src/lib/honor-reveal-logic';

describe('Honor Reveal Logic (3D Tilt, Queue & Reduced Motion)', () => {
  it('clamps 3D tilt angles to +-12deg and zeroes out when reducedMotion is enabled', () => {
    const normal = computeTiltAngles(2, -2, false, 12);
    expect(normal.rotateY).toBe(12);
    expect(normal.rotateX).toBe(12);

    const reduced = computeTiltAngles(1, 1, true, 12);
    expect(reduced).toEqual({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });
  });

  it('deduplicates incoming honors by notificationId and caps queue at 5', () => {
    const mk = (id: string): HonorRevealItem => ({
      notificationId: id,
      kind: 'title_award',
      awardId: `aw-${id}`,
      titleName: `Title ${id}`,
      rarity: 'legendary',
      clubName: 'PickGo Club',
    });

    const merged = enqueueHonorsDeduplicated(
      [mk('n1'), mk('n2')],
      [mk('n2'), mk('n3'), mk('n4'), mk('n5'), mk('n6')],
      5,
    );
    expect(merged.map((m) => m.notificationId)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
  });

  it('scales confetti by rarity and returns 0 when reducedMotion is true', () => {
    expect(getConfettiCountForRarity('mythic', true)).toBe(0);
    expect(getConfettiCountForRarity('common', false)).toBeLessThan(
      getConfettiCountForRarity('legendary', false),
    );
    expect(getConfettiCountForRarity('legendary', false)).toBeLessThan(
      getConfettiCountForRarity('mythic', false),
    );
  });

  it('verifies Migration 052 and AvatarWithFrame hollow-ring invariants', () => {
    const sqlPath = resolve(
      __dirname,
      '../../../supabase/migrations/20261130100000_052_honor_reveal_queue_and_rpcs.sql',
    );
    const sql = readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('get_uncelebrated_honors');
    expect(sql).toContain('mark_honor_celebrated');
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");

    const awfPath = resolve(
      __dirname,
      '../../../apps/web/src/components/ui/avatar-with-frame.tsx',
    );
    const awf = readFileSync(awfPath, 'utf8');
    expect(awf).toContain('-inset-[12%]');
    expect(awf).toContain('h-[124%] w-[124%]');
  });
});
