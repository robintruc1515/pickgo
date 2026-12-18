import { describe, expect, it } from 'vitest';
import {
  computeAutoPurgeRemainingDays,
  computeExpiredGraceCountdown,
  evaluateTournamentDeleteGuard,
  extractPublicAssetLogoPath,
  isExactTournamentNameMatch,
  translateTournamentDeleteRpcError,
} from '../admin-tournament-cleanup';

describe('admin-tournament-cleanup helpers', () => {
  it('allows immediate hard delete without exact name typing for likely junk 0-team tournaments', () => {
    const guard = evaluateTournamentDeleteGuard({
      can_hard_delete: true,
      teams_count: 0,
      is_likely_junk: true,
    });
    expect(guard).toEqual({
      canHardDelete: true,
      requiresExactNameConfirmation: false,
      isLikelyJunk: true,
      defaultCleanupGhosts: true,
    });
  });

  it('requires exact tournament name confirmation and defaults ghost cleanup off when teams_count > 0', () => {
    const guard = evaluateTournamentDeleteGuard({
      can_hard_delete: true,
      teams_count: 10,
      is_likely_junk: false,
    });
    expect(guard).toEqual({
      canHardDelete: true,
      requiresExactNameConfirmation: true,
      isLikelyJunk: false,
      defaultCleanupGhosts: false,
    });
  });

  it('blocks hard delete completely when confirmed matches, finances, or awards exist', () => {
    const guard = evaluateTournamentDeleteGuard({
      can_hard_delete: false,
      teams_count: 8,
      is_likely_junk: false,
    });
    expect(guard.canHardDelete).toBe(false);
    expect(guard.requiresExactNameConfirmation).toBe(false);
    expect(guard.defaultCleanupGhosts).toBe(false);
  });

  it('validates exact tournament name confirmation cleanly', () => {
    expect(
      isExactTournamentNameMatch(
        '  5H DAWN CUP – SEASON 2 | CHRISTMAS 2026 ',
        '5H DAWN CUP – SEASON 2 | CHRISTMAS 2026',
      ),
    ).toBe(true);
    expect(
      isExactTournamentNameMatch(
        '5h dawn cup',
        '5H DAWN CUP – SEASON 2 | CHRISTMAS 2026',
      ),
    ).toBe(false);
    expect(isExactTournamentNameMatch('', 'Demo Cup')).toBe(false);
  });

  it('only extracts storage paths inside tournament-logos/<tournamentId>/', () => {
    const tid = 'b26749cb-e367-4675-9241-a5d14b5b5072';
    expect(
      extractPublicAssetLogoPath(
        `https://xyz.supabase.co/storage/v1/object/public/public-assets/tournament-logos/${tid}/logo.webp?t=1`,
        tid,
      ),
    ).toBe(`tournament-logos/${tid}/logo.webp`);
    expect(
      extractPublicAssetLogoPath(`tournament-logos/${tid}/avatar.png`, tid),
    ).toBe(`tournament-logos/${tid}/avatar.png`);
    expect(
      extractPublicAssetLogoPath(
        'https://xyz.supabase.co/storage/v1/object/public/public-assets/club-logos/other/logo.webp',
        tid,
      ),
    ).toBeNull();
  });

  it('translates SQL guard error codes into clear Vietnamese messages', () => {
    expect(translateTournamentDeleteRpcError('FORBIDDEN_PLATFORM_ADMIN_ONLY')).toContain(
      'Super Admin',
    );
    expect(
      translateTournamentDeleteRpcError('CANNOT_HARD_DELETE_HAS_CONFIRMED_MATCHES'),
    ).toContain('Lưu trữ');
    expect(
      translateTournamentDeleteRpcError('CANNOT_HARD_DELETE_HAS_FINANCIAL_RECORDS'),
    ).toContain('sổ quỹ');
    expect(translateTournamentDeleteRpcError('CANNOT_HARD_DELETE_HAS_AWARDS')).toContain(
      'cúp',
    );
  });

  it('computes 3-day expired grace countdown and respects exemptions/started matches', () => {
    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-18',
        status: 'registration',
        todayIsoVN: '2026-12-18',
      }),
    ).toBeNull();

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-17',
        status: 'registration',
        todayIsoVN: '2026-12-18',
      }),
    ).toBe(3);

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-15',
        status: 'registration',
        todayIsoVN: '2026-12-18',
      }),
    ).toBe(1);

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-14',
        status: 'registration',
        todayIsoVN: '2026-12-18',
      }),
    ).toBe(0);

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-14',
        status: 'completed',
        todayIsoVN: '2026-12-18',
      }),
    ).toBeNull();

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-14',
        status: 'registration',
        autoCleanupExempt: true,
        todayIsoVN: '2026-12-18',
      }),
    ).toBeNull();

    expect(
      computeExpiredGraceCountdown({
        startDate: '2026-12-14',
        status: 'registration',
        hasStartedMatches: true,
        todayIsoVN: '2026-12-18',
      }),
    ).toBeNull();
  });

  it('computes remaining purge days only for auto_expired archived tournaments', () => {
    const baseMs = Date.UTC(2026, 11, 18, 12, 0, 0);
    const twoDaysAgoIso = new Date(baseMs - 2 * 86_400_000).toISOString();
    expect(
      computeAutoPurgeRemainingDays(twoDaysAgoIso, 'auto_expired_after_3_days', 7, baseMs),
    ).toBe(5);
    expect(
      computeAutoPurgeRemainingDays(twoDaysAgoIso, 'Super Admin lưu trữ giải đấu', 7, baseMs),
    ).toBeNull();
  });
});
