import { describe, expect, it } from 'vitest';
import {
  applyCeremonyControlAction,
  buildCeremonyRevealOrder,
  buildCeremonyScheduleConfig,
  computeCeremonyLiveTick,
  createInitialCeremonyState,
  generateGroupDraw,
  redactCeremonySnapshotForPublic,
  type GroupDrawTeamInput,
} from '../../index.js';

function makeTeams(count: number): GroupDrawTeamInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `team-${idx + 1}`,
    name: `Đội ${idx + 1}`,
    seed: idx < 4 ? idx + 1 : null,
    isSeeded: idx < 4,
  }));
}

describe('ceremony-timeline engine', () => {
  it('computes exact ~10 minute pacing across 8, 12, and 16 teams', () => {
    const cfg12 = buildCeremonyScheduleConfig(12, 600);
    expect(cfg12.secondsPerTeam).toBe(50);
    expect(cfg12.spinSeconds).toBe(9.5);
    expect(cfg12.settleSeconds).toBe(12.5);
    expect(cfg12.introSeconds).toBe(28);
    expect(
      (cfg12.introSeconds + cfg12.spinSeconds + cfg12.settleSeconds) * cfg12.totalTeams,
    ).toBe(600);

    const cfg16 = buildCeremonyScheduleConfig(16, 600);
    expect(cfg16.secondsPerTeam).toBe(37.5);
    expect(cfg16.spinSeconds).toBe(9.5);
    expect(cfg16.introSeconds + cfg16.spinSeconds + cfg16.settleSeconds).toBeCloseTo(37.5, 1);

    const cfg8 = buildCeremonyScheduleConfig(8, 600);
    expect(cfg8.secondsPerTeam).toBe(75);
    expect(cfg8.introSeconds + cfg8.spinSeconds + cfg8.settleSeconds).toBe(75);
  });

  it('progresses intro -> spinning -> settled -> next team -> finished and redacts spoilers strictly', () => {
    const teams = makeTeams(12);
    const draw = generateGroupDraw({
      teams,
      format: 'rr_to_ko',
      groupCount: 4,
      rule: 'pot_seeding',
      rngSeed: 'PG-TEST-10M',
    });

    const fullSnapshot = {
      format: 'rr_to_ko',
      groups: draw.groups.map((g) => ({ ...g, matches: [{ round: 1, matchIndex: 1, team1Id: g.teams[0]!.id, team2Id: g.teams[1]!.id }] })),
      decoyGroupCodes: draw.decoyGroupCodes,
      bracketSlots: draw.bracketSlots,
      bracketMatches: [{ roundNumber: 1 }],
    };

    const order = buildCeremonyRevealOrder(teams, draw.potBreakdown, 'pot_order', 'PG-TEST-10M');
    expect(order).toHaveLength(12);
    const t0 = Date.parse('2026-12-20T05:00:00.000Z');
    const state = createInitialCeremonyState({
      teamOrderIds: order,
      totalDurationSeconds: 600,
      startedAtIso: new Date(t0).toISOString(),
      orderMode: 'pot_order',
    });

    // t = 10s: Team 0 is in INTRO (28s intro window) -> ZERO group_code or decoy leaked!
    const at10s = computeCeremonyLiveTick(state, t0 + 10_000);
    expect(at10s.currentIndex).toBe(0);
    expect(at10s.phase).toBe('intro');
    expect(at10s.revealedCount).toBe(0);

    const pub10 = redactCeremonySnapshotForPublic(fullSnapshot, state, t0 + 10_000);
    expect(pub10.ceremonyPublicView.phase).toBe('intro');
    expect(pub10.ceremonyPublicView.eligible_group_codes).toEqual(['A', 'B', 'C', 'D']);
    expect(pub10.ceremonyPublicView.queue.every((q) => q.group_code === null)).toBe(true);
    expect(Object.keys(pub10.snapshot.decoyGroupCodes ?? {})).toHaveLength(0);
    expect(pub10.snapshot.groups.every((g) => g.teams.length === 0 && (g.matches?.length ?? 0) === 0)).toBe(true);

    // t = 30s: Team 0 enters SPINNING (28s..37.5s) -> Team 0 assignment is provided for its reel, Team 1..11 hidden!
    const at30s = computeCeremonyLiveTick(state, t0 + 30_000);
    expect(at30s.currentIndex).toBe(0);
    expect(at30s.phase).toBe('spinning');

    const pub30 = redactCeremonySnapshotForPublic(fullSnapshot, state, t0 + 30_000);
    const revealedIds30 = pub30.ceremonyPublicView.queue.filter((q) => q.group_code !== null).map((q) => q.team_id);
    expect(revealedIds30).toEqual([order[0]]);
    expect(Object.keys(pub30.snapshot.decoyGroupCodes ?? {})).toEqual([order[0]]);

    // t = 55s: Team 0 finished (50s), Team 1 is in INTRO (5s into Team 1) -> Team 0 visible, Team 1..11 hidden!
    const at55s = computeCeremonyLiveTick(state, t0 + 55_000);
    expect(at55s.currentIndex).toBe(1);
    expect(at55s.phase).toBe('intro');
    expect(at55s.revealedCount).toBe(1);

    const pub55 = redactCeremonySnapshotForPublic(fullSnapshot, state, t0 + 55_000);
    const revealedIds55 = pub55.ceremonyPublicView.queue.filter((q) => q.group_code !== null).map((q) => q.team_id);
    expect(revealedIds55).toEqual([order[0]]);
    expect(pub55.ceremonyPublicView.queue[1]?.group_code).toBeNull();
    expect(pub55.snapshot.groups.reduce((acc, g) => acc + g.teams.length, 0)).toBe(1);

    // t = 605s: Ceremony finished -> all 12 teams revealed!
    const at605s = computeCeremonyLiveTick(state, t0 + 605_000);
    expect(at605s.phase).toBe('finished');
    expect(at605s.revealedCount).toBe(12);

    const pub605 = redactCeremonySnapshotForPublic(fullSnapshot, state, t0 + 605_000);
    expect(pub605.snapshot.groups.reduce((acc, g) => acc + g.teams.length, 0)).toBe(12);
  });

  it('preserves exact progress on pause/resume and handles director overrides without skipping teams', () => {
    const order = makeTeams(12).map((t) => t.id);
    const t0 = Date.parse('2026-12-20T05:00:00.000Z');
    const state = createInitialCeremonyState({
      teamOrderIds: order,
      totalDurationSeconds: 600,
      startedAtIso: new Date(t0).toISOString(),
    });

    // Pause at t = 62s (Team 1, 12s into intro)
    const paused = applyCeremonyControlAction(state, 'pause', t0 + 62_000);
    expect(paused.is_paused).toBe(true);
    expect(paused.current_index).toBe(1);

    // Even 300s later while paused, clock remains frozen on Team 1 at 12s intro
    const whilePaused = computeCeremonyLiveTick(paused, t0 + 362_000);
    expect(whilePaused.currentIndex).toBe(1);
    expect(whilePaused.phase).toBe('intro');
    expect(Math.round(whilePaused.elapsedInTurnMs)).toBe(12_000);

    // Resume at t = 182s (120s paused) -> resumes Team 1 at exact 12s intro!
    const resumed = applyCeremonyControlAction(paused, 'resume', t0 + 182_000);
    expect(resumed.is_paused).toBe(false);
    expect(resumed.total_paused_ms).toBe(120_000);
    const tickAtResume = computeCeremonyLiveTick(resumed, t0 + 182_000);
    expect(tickAtResume.currentIndex).toBe(1);
    expect(Math.round(tickAtResume.elapsedInTurnMs)).toBe(12_000);

    // Trigger spin now on Team 1
    const spinNow = applyCeremonyControlAction(resumed, 'trigger_spin_now', t0 + 185_000);
    const tickSpinNow = computeCeremonyLiveTick(spinNow, t0 + 185_000);
    expect(tickSpinNow.currentIndex).toBe(1);
    expect(tickSpinNow.phase).toBe('spinning');

    // Advance directly to Team 2 without skipping Team 2
    const nextTeam = applyCeremonyControlAction(spinNow, 'next_team_now', t0 + 190_000);
    expect(nextTeam.current_index).toBe(2);
    const tickNext = computeCeremonyLiveTick(nextTeam, t0 + 190_000);
    expect(tickNext.currentIndex).toBe(2);
    expect(tickNext.phase).toBe('intro');

    // Reveal all immediately
    const revealedAll = applyCeremonyControlAction(nextTeam, 'reveal_all_now', t0 + 192_000);
    const tickAll = computeCeremonyLiveTick(revealedAll, t0 + 192_000);
    expect(tickAll.phase).toBe('finished');
    expect(tickAll.revealedCount).toBe(12);
  });
});
