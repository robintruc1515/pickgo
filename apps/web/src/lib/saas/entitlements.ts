export interface EntitlementStatus {
  plan: 'free' | 'club_pro' | 'tournament_pass';
  maxTeamsPerTournament: number;
  canUseMultiCourtKingsCourt: boolean;
  canUseSponsorBranding: boolean;
  canUseChampionVoting: boolean;
}

export const FREE_MAX_TEAMS = 16;

export function resolveEntitlements(options: {
  clubPlan?: string | null;
  clubSubStatus?: string | null;
  hasTournamentPass?: boolean;
}): EntitlementStatus {
  const isPro =
    (options.clubPlan === 'club_pro' && options.clubSubStatus === 'active') ||
    Boolean(options.hasTournamentPass);

  if (isPro) {
    return {
      plan: options.hasTournamentPass ? 'tournament_pass' : 'club_pro',
      maxTeamsPerTournament: 256,
      canUseMultiCourtKingsCourt: true,
      canUseSponsorBranding: true,
      canUseChampionVoting: true,
    };
  }

  return {
    plan: 'free',
    maxTeamsPerTournament: FREE_MAX_TEAMS,
    canUseMultiCourtKingsCourt: false,
    canUseSponsorBranding: false,
    canUseChampionVoting: false,
  };
}
