import { describe, expect, it } from 'vitest';
import {
  applyCeremonyControlAction,
  buildCeremonyRevealOrder,
  buildCeremonyScheduleConfig,
  computeAutoLockIndices,
  computeCeremonyLiveTick,
  createInitialCeremonyState,
  generateGroupDraw,
  getRecommendedCeremonyDuration,
  orderTeamsForMaxSuspense,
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
  it('computes exact pacing with finaleAutoLockSeconds across 300s/600s/900s presets on 8, 12, 16, and 24 teams', () => {
    expect(getRecommendedCeremonyDuration(6)).toBe(300);
    expect(getRecommendedCeremonyDuration(8)).toBe(300);
    expect(getRecommendedCeremonyDuration(12)).toBe(600);
    expect(getRecommendedCeremonyDuration(16)).toBe(600);
    expect(getRecommendedCeremonyDuration(24)).toBe(900);

    // 12 teams x 600s (10 min) -> 11 spin turns x 54.2s + 4s finale auto-lock
    const cfg12_10m = buildCeremonyScheduleConfig(12, 600);
    expect(cfg12_10m.spinTurnsCount).toBe(11);
    expect(cfg12_10m.finaleAutoLockSeconds).toBe(4);
    expect(cfg12_10m.secondsPerTeam).toBe(54.2);
    expect(cfg12_10m.spinProfile).toBe('dramatic_9_5s');
    expect(cfg12_10m.spinSeconds).toBe(9.5);
    expect(cfg12_10m.introSeconds + cfg12_10m.spinSeconds + cfg12_10m.settleSeconds).toBeCloseTo(54.2, 1);

    // 12 teams x 300s (5 min) -> (300 - 4) / 11 = 26.9s/team (>= 22s -> dramatic_9_5s)
    const cfg12_5m = buildCeremonyScheduleConfig(12, 300);
    expect(cfg12_5m.spinTurnsCount).toBe(11);
    expect(cfg12_5m.secondsPerTeam).toBe(26.9);
    expect(cfg12_5m.spinProfile).toBe('dramatic_9_5s');

    // 12 teams x 900s (15 min) -> (900 - 4) / 11 = 81.5s/team
    const cfg12_15m = buildCeremonyScheduleConfig(12, 900);
    expect(cfg12_15m.secondsPerTeam).toBe(81.5);
    expect(cfg12_15m.spinProfile).toBe('dramatic_9_5s');

    // 16 teams x 300s -> (300 - 4) / 15 = 19.7s/team (< 22s -> fast_5s!)
    const cfg16_5m = buildCeremonyScheduleConfig(16, 300);
    expect(cfg16_5m.secondsPerTeam).toBe(19.7);
    expect(cfg16_5m.spinProfile).toBe('fast_5s');
    expect(cfg16_5m.spinSeconds).toBe(5);

    // 24 teams x 300s -> (300 - 4) / 23 = 12.9s/team (< 22s -> fast_5s!)
    const cfg24_5m = buildCeremonyScheduleConfig(24, 300);
    expect(cfg24_5m.secondsPerTeam).toBe(12.9);
    expect(cfg24_5m.spinProfile).toBe('fast_5s');
    expect(cfg24_5m.spinSeconds).toBe(5);
    expect(cfg24_5m.introSeconds).toBeGreaterThanOrEqual(3);
    expect(cfg24_5m.settleSeconds).toBeGreaterThanOrEqual(4);
  });

  it('orders teams for maximum suspense so penultimate #11 still has 2 open groups and #12 auto-locks in 4s without spin', () => {
    const teams = makeTeams(12);
    const draw = generateGroupDraw({
      teams,
      format: 'rr_to_ko',
      groupCount: 4,
      rule: 'pot_seeding',
      rngSeed: 'PG-TEST-SUSPENSE',
    });

    const fullSnapshot = {
      format: 'rr_to_ko',
      groups: draw.groups.map((g) => ({
        ...g,
        matches: [{ round: 1, matchIndex: 1, team1Id: g.teams[0]!.id, team2Id: g.teams[1]!.id }],
      })),
      decoyGroupCodes: draw.decoyGroupCodes,
      bracketSlots: draw.bracketSlots,
      bracketMatches: [{ roundNumber: 1 }],
    };

    const order = orderTeamsForMaxSuspense(
      draw.groups,
      'pot_order',
      'PG-TEST-SUSPENSE',
      teams,
      draw.potBreakdown,
    );
    expect(order).toHaveLength(12);

    const groupOfTeam = new Map<string, string>();
    for (const g of draw.groups) {
      for (const tm of g.teams) groupOfTeam.set(tm.id, g.code);
    }

    // Last 2 teams (#11 index 10 and #12 index 11) MUST belong to 2 different groups
    expect(groupOfTeam.get(order[10]!)).not.toBe(groupOfTeam.get(order[11]!));

    const autoLockIndices = computeAutoLockIndices(draw.groups, order);
    expect(autoLockIndices).toEqual([11]);

    const t0 = Date.parse('2026-12-20T05:00:00.000Z');
    const state = createInitialCeremonyState({
      teamOrderIds: order,
      totalDurationSeconds: 600,
      startedAtIso: new Date(t0).toISOString(),
      orderMode: 'pot_order',
      autoLockIndices,
    });

    const normalTurnSec = state.intro_seconds + state.spin_seconds + state.settle_seconds;
    const turnMs = normalTurnSec * 1000;

    // At t = 10s (Team #1 in INTRO) -> ZERO spoilers
    const pub10 = redactCeremonySnapshotForPublic(fullSnapshot, state, t0 + 10_000);
    expect(pub10.ceremonyPublicView.phase).toBe('intro');
    expect(pub10.ceremonyPublicView.eligible_group_codes).toEqual(['A', 'B', 'C', 'D']);
    expect(pub10.ceremonyPublicView.queue.every((q) => q.group_code === null)).toBe(true);
    expect(Object.keys(pub10.snapshot.decoyGroupCodes ?? {})).toHaveLength(0);

    // At Team #11 (index 10) in INTRO -> still 2 open groups remaining (50/50 suspense!)
    const team11IntroMs = t0 + 10 * turnMs + 5_000;
    const pub11Intro = redactCeremonySnapshotForPublic(fullSnapshot, state, team11IntroMs);
    expect(pub11Intro.ceremonyPublicView.effective_index).toBe(10);
    expect(pub11Intro.ceremonyPublicView.phase).toBe('intro');
    expect(pub11Intro.ceremonyPublicView.eligible_group_codes).toHaveLength(2);
    expect(pub11Intro.ceremonyPublicView.queue[10]?.group_code).toBeNull();
    expect(pub11Intro.ceremonyPublicView.queue[11]?.group_code).toBeNull();

    // At Team #11 SPINNING -> Team #11 spins normally, Team #12 still hidden
    const team11SpinMs = t0 + 10 * turnMs + (state.intro_seconds + 2) * 1000;
    const pub11Spin = redactCeremonySnapshotForPublic(fullSnapshot, state, team11SpinMs);
    expect(pub11Spin.ceremonyPublicView.phase).toBe('spinning');
    expect(pub11Spin.ceremonyPublicView.queue[10]?.skip_spin).toBe(false);
    expect(pub11Spin.ceremonyPublicView.queue[10]?.group_code).toBeTruthy();
    expect(pub11Spin.ceremonyPublicView.queue[11]?.group_code).toBeNull();

    // Immediately after Team #11 ends (11 * turnMs + 500ms) -> Team #12 jumps STRAIGHT to 'auto_lock' (NO intro, NO spinning, NO decoy!)
    const team12AutoMs = t0 + 11 * turnMs + 500;
    const tick12 = computeCeremonyLiveTick(state, team12AutoMs);
    expect(tick12.currentIndex).toBe(11);
    expect(tick12.phase).toBe('auto_lock');
    expect(tick12.revealedCount).toBe(12);

    const pub12 = redactCeremonySnapshotForPublic(fullSnapshot, state, team12AutoMs);
    expect(pub12.ceremonyPublicView.phase).toBe('auto_lock');
    expect(pub12.ceremonyPublicView.eligible_group_codes).toHaveLength(1);
    expect(pub12.ceremonyPublicView.queue[11]?.phase).toBe('auto_lock');
    expect(pub12.ceremonyPublicView.queue[11]?.skip_spin).toBe(true);
    expect(pub12.ceremonyPublicView.queue[11]?.group_code).toBe(groupOfTeam.get(order[11]!));
    expect(pub12.ceremonyPublicView.queue[11]?.decoy_group_code).toBeNull();
    expect(pub12.snapshot.decoyGroupCodes?.[order[11]!]).toBeUndefined();

    // After 4s finale auto-lock -> FINISHED!
    const finishedMs = t0 + 11 * turnMs + 4_500;
    const tickFinished = computeCeremonyLiveTick(state, finishedMs);
    expect(tickFinished.phase).toBe('finished');
    expect(tickFinished.revealedCount).toBe(12);
  });

  it('handles pause/resume, next_team_now onto final auto_lock turn, and ignores spin on auto_lock safely', () => {
    const order = makeTeams(12).map((t) => t.id);
    const t0 = Date.parse('2026-12-20T05:00:00.000Z');
    const state = createInitialCeremonyState({
      teamOrderIds: order,
      totalDurationSeconds: 600,
      startedAtIso: new Date(t0).toISOString(),
      autoLockIndices: [11],
    });

    // Pause / Resume on Team 1
    const turnMs = (state.intro_seconds + state.spin_seconds + state.settle_seconds) * 1000;
    const paused = applyCeremonyControlAction(state, 'pause', t0 + turnMs + 10_000);
    expect(paused.is_paused).toBe(true);
    expect(paused.current_index).toBe(1);

    const resumed = applyCeremonyControlAction(paused, 'resume', t0 + turnMs + 130_000);
    expect(resumed.is_paused).toBe(false);
    expect(computeCeremonyLiveTick(resumed, t0 + turnMs + 130_000).currentIndex).toBe(1);

    // Jump directly to Team #11 (index 10)
    const atPenultimate: typeof state = { ...state, current_index: 10, current_turn_started_at: new Date(t0).toISOString() };
    const jumpedLast = applyCeremonyControlAction(atPenultimate, 'next_team_now', t0 + 10_000);
    expect(jumpedLast.current_index).toBe(11);
    const tickLast = computeCeremonyLiveTick(jumpedLast, t0 + 10_500);
    expect(tickLast.currentIndex).toBe(11);
    expect(tickLast.phase).toBe('auto_lock');

    // Calling trigger_spin_now while on auto_lock safely finishes instead of spinning
    const spinBlocked = applyCeremonyControlAction(jumpedLast, 'trigger_spin_now', t0 + 11_000);
    expect(computeCeremonyLiveTick(spinBlocked, t0 + 11_000).phase).toBe('finished');
  });
});
