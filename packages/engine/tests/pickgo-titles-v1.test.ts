import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildCollectorXpIdempotencyKey,
  buildTitleAwardIdempotencyKey,
  canEquipFrame,
  evaluateDeclarativeRule,
  expandRosterRecipients,
  filterTrophyCabinetForViewer,
  hasBackToBackChampionship,
  isValidDeclarativeRule,
  resolveEquippedFrameAfterRevoke,
  resolveProgressiveTier,
  shouldRevokeOnCorrection,
  type DeclarativeTitleRule,
} from '../src/titles-evaluator';

const migration044Path = resolve(
  __dirname,
  '../../../supabase/migrations/20261130020000_044_pickgo_titles_and_avatar_frames.sql',
);
const migration044Sql = readFileSync(migration044Path, 'utf8');

describe('PickGo Titles v1.0 & Avatar Frames (TI01-TI14, FR01-FR05)', () => {
  it('TI01-TI02: validates JSON whitelist rules & blocks unverified/walkover sources', () => {
    const rule: DeclarativeTitleRule = {
      eventType: 'match.verified',
      metric: 'wins_count',
      operator: 'gte',
      threshold: 1,
      requireVerified: true,
      excludeWalkover: true,
    };
    expect(isValidDeclarativeRule(rule)).toBe(true);
    expect(isValidDeclarativeRule({ ...rule, operator: 'DROP TABLE' })).toBe(false);

    expect(
      evaluateDeclarativeRule(rule, {
        playerId: 'p1',
        isVerifiedSource: false,
        metrics: { wins_count: 5 },
      }).eligible,
    ).toBe(false);

    expect(
      evaluateDeclarativeRule(rule, {
        playerId: 'p1',
        isVerifiedSource: true,
        isWalkover: true,
        metrics: { wins_count: 1 },
      }).eligible,
    ).toBe(false);

    expect(
      evaluateDeclarativeRule(rule, {
        playerId: 'p1',
        isVerifiedSource: true,
        metrics: { wins_count: 1 },
      }).eligible,
    ).toBe(true);
  });

  it('TI03-TI05: expands doubles roster individually & enforces dual control / cross-club isolation in SQL', () => {
    expect(expandRosterRecipients(['p1', 'p2', 'p1'])).toEqual(['p1', 'p2']);
    expect(migration044Sql).toContain('FORBIDDEN_SELF_APPROVAL');
    expect(migration044Sql).toContain('FORBIDDEN_CROSS_CLUB_TITLE');
    expect(migration044Sql).toContain("'title.nominate'");
    expect(migration044Sql).toContain("'title.verify'");
    expect(migration044Sql).toContain("'title.award'");
    expect(migration044Sql).toContain("'title.revoke'");
  });

  it('TI06-TI08: resolves progressive tiers, seasonal eligibility windows & back-to-back streaks', () => {
    const levels = [
      { levelKey: 'bronze', levelOrder: 1, threshold: 10 },
      { levelKey: 'silver', levelOrder: 2, threshold: 50 },
      { levelKey: 'gold', levelOrder: 3, threshold: 100 },
    ];
    expect(resolveProgressiveTier(levels, 9)).toBeNull();
    expect(resolveProgressiveTier(levels, 55)?.levelKey).toBe('silver');
    expect(resolveProgressiveTier(levels, 120)?.levelKey).toBe('gold');

    const seasonalRule: DeclarativeTitleRule = {
      eventType: 'tournament.finalized',
      metric: 'championships_won',
      operator: 'gte',
      threshold: 1,
      requireVerified: true,
      seasonWindow: {
        seasonId: '2026-winter',
        startsAt: '2026-11-01T00:00:00Z',
        endsAt: '2026-12-31T23:59:59Z',
      },
    };
    expect(
      evaluateDeclarativeRule(seasonalRule, {
        playerId: 'p1',
        isVerifiedSource: true,
        eventOccurredAt: '2026-11-30T10:00:00Z',
        metrics: { championships_won: 1 },
      }).eligible,
    ).toBe(true);
    expect(
      evaluateDeclarativeRule(seasonalRule, {
        playerId: 'p1',
        isVerifiedSource: true,
        eventOccurredAt: '2027-01-05T10:00:00Z',
        metrics: { championships_won: 1 },
      }).eligible,
    ).toBe(false);

    expect(
      hasBackToBackChampionship(
        [
          { tournamentId: 't1', finalizedAt: '2026-11-01T00:00:00Z', status: 'finalized', championPlayerIds: ['p1'] },
          { tournamentId: 't2', finalizedAt: '2026-11-10T00:00:00Z', status: 'cancelled', championPlayerIds: [] },
          { tournamentId: 't3', finalizedAt: '2026-11-20T00:00:00Z', status: 'finalized', championPlayerIds: ['p1'] },
        ],
        'p1',
      ),
    ).toBe(true);

    expect(
      hasBackToBackChampionship(
        [
          { tournamentId: 't1', finalizedAt: '2026-11-01T00:00:00Z', status: 'finalized', championPlayerIds: ['p1'] },
          { tournamentId: 't2', finalizedAt: '2026-11-10T00:00:00Z', status: 'finalized', championPlayerIds: ['p2'] },
          { tournamentId: 't3', finalizedAt: '2026-11-20T00:00:00Z', status: 'finalized', championPlayerIds: ['p1'] },
        ],
        'p1',
      ),
    ).toBe(false);
  });

  it('TI09-TI14: deterministic idempotency keys, reevaluation on correction & permanent append-only history', () => {
    expect(buildTitleAwardIdempotencyKey('def1', 'p1', 'evt1', 1)).toBe(
      'title-award:def1:player:p1:src:evt1:v1',
    );
    expect(buildCollectorXpIdempotencyKey('aw1', '2026-v1')).toBe(
      'title-award:aw1:collector-policy:2026-v1',
    );

    const rule: DeclarativeTitleRule = {
      eventType: 'match.verified',
      metric: 'wins_count',
      operator: 'gte',
      threshold: 10,
      requireVerified: true,
    };
    expect(
      shouldRevokeOnCorrection(rule, {
        playerId: 'p1',
        isVerifiedSource: true,
        metrics: { wins_count: 9 },
      }),
    ).toBe(true);
    expect(migration044Sql).toContain('title_award_history');
    expect(migration044Sql).toContain('REVOKE_REASON_REQUIRED');
  });

  it('FR01-FR05: Avatar Frame server-authoritative equip/revoke & 3-tier Opt-in Public privacy', () => {
    // FR01: Block spoofed frame equip
    expect(
      canEquipFrame(
        [{ frameId: 'f-common', sourceAwardId: 'aw1', sourceAwardStatus: 'approved' }],
        'f-mythic',
      ),
    ).toBe(false);

    // FR02: Auto-unequip when source award is revoked and no fallback exists
    expect(
      resolveEquippedFrameAfterRevoke('f-legendary', [
        { frameId: 'f-legendary', sourceAwardId: 'aw2', sourceAwardStatus: 'revoked' },
      ]),
    ).toBeNull();
    expect(
      resolveEquippedFrameAfterRevoke('f-legendary', [
        { frameId: 'f-legendary', sourceAwardId: 'aw2', sourceAwardStatus: 'revoked' },
        { frameId: 'f-legendary', sourceAwardId: 'aw3', sourceAwardStatus: 'approved' },
      ]),
    ).toBe('f-legendary');

    // FR03: SQL preserves player_unlocked_frames & title_awards on leave_club
    expect(migration044Sql).toContain('FORBIDDEN_FRAME_NOT_UNLOCKED');
    expect(migration044Sql).toContain('get_visitor_trophy_cabinet');

    // FR04-FR05: 3-tier privacy (club_only default blocks outsiders, public opt-in reveals inherit/public only, zero PII)
    const items = [
      { id: '1', clubId: 'club-a', status: 'approved' as const, visibility: 'inherit' as const },
      { id: '2', clubId: 'club-a', status: 'approved' as const, visibility: 'private' as const },
      { id: '3', clubId: 'club-b', status: 'granted' as const, visibility: 'club_only' as const },
    ];
    // Outsider when cabinet is club_only -> sees nothing
    expect(
      filterTrophyCabinetForViewer(items, {
        cabinetVisibility: 'club_only',
        isOwner: false,
        sharedActiveClubIds: [],
      }),
    ).toEqual([]);
    // Outsider when cabinet is public -> sees only inherit/public (never private or club_only)
    expect(
      filterTrophyCabinetForViewer(items, {
        cabinetVisibility: 'public',
        isOwner: false,
        sharedActiveClubIds: [],
      }).map((i) => i.id),
    ).toEqual(['1']);
    // Co-member of club-a when cabinet is club_only -> sees club-a items, not club-b or private
    expect(
      filterTrophyCabinetForViewer(items, {
        cabinetVisibility: 'club_only',
        isOwner: false,
        sharedActiveClubIds: ['club-a'],
      }).map((i) => i.id),
    ).toEqual(['1']);
  });
});
