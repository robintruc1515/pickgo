export interface DynamicCourtItem {
  id: string;
  name: string;
  display_order?: number;
  is_active?: boolean;
  status?: string | null;
  show_on_live_when_maintenance?: boolean;
  maintenance_note?: string | null;
  livestream_url?: string | null;
  livestream_platform?: string | null;
}

export interface DynamicCourtMatchRef {
  id: string;
  court_id?: string | null;
  status: string;
  team1_id: string | null;
  team2_id: string | null;
}

export interface DynamicCourtSubMatchRef {
  id: string;
  parent_match_id: string;
  court_id: string | null;
  status: string;
  sub_label?: string | null;
}

export type CourtOccupancyState =
  | 'maintenance'
  | 'disabled'
  | 'in_progress'
  | 'calling'
  | 'scheduled'
  | 'free';

export interface CourtOccupancyInfo {
  state: CourtOccupancyState;
  badgeLabel: string;
  occupiedLabel: string | null;
  hasInProgress: boolean;
  hasCalling: boolean;
  pendingCount: number;
  hasHistory: boolean;
}

export function isCourtOperational(court: DynamicCourtItem): boolean {
  if (court.is_active === false) return false;
  if (!court.status) return true;
  return court.status === 'active' || court.status === 'available';
}

export function isCourtVisibleOnLive(court: DynamicCourtItem): boolean {
  if (isCourtOperational(court)) return true;
  return court.status === 'maintenance' && court.show_on_live_when_maintenance === true;
}

export function getCourtOccupancyStatus(
  court: DynamicCourtItem,
  matches: DynamicCourtMatchRef[],
  subMatches: DynamicCourtSubMatchRef[],
  teamMap: Map<string, string>,
): CourtOccupancyInfo {
  const courtMatches = matches.filter((m) => m.court_id === court.id);
  const courtSubs = subMatches.filter((sm) => sm.court_id === court.id);
  const matchById = new Map(matches.map((m) => [m.id, m]));

  const hasHistory = courtMatches.length > 0 || courtSubs.length > 0;

  const liveMatch = courtMatches.find((m) => m.status === 'in_progress');
  const liveSub = courtSubs.find((sm) => sm.status === 'in_progress');
  const hasInProgress = Boolean(liveMatch || liveSub);

  const callingMatch = courtMatches.find((m) => m.status === 'calling');
  const callingSub = courtSubs.find((sm) => sm.status === 'calling');
  const hasCalling = Boolean(callingMatch || callingSub);

  const pendingMatchesCount = courtMatches.filter((m) =>
    ['pending', 'scheduled', 'calling'].includes(m.status),
  ).length;
  const pendingSubsCount = courtSubs.filter((sm) =>
    ['scheduled', 'calling'].includes(sm.status),
  ).length;
  const pendingCount = pendingMatchesCount + pendingSubsCount;

  const formatTeams = (t1: string | null, t2: string | null): string =>
    `${t1 ? (teamMap.get(t1) ?? 'TBD') : 'TBD'} vs ${t2 ? (teamMap.get(t2) ?? 'TBD') : 'TBD'}`;

  const formatSub = (sm: DynamicCourtSubMatchRef): string => {
    const parent = matchById.get(sm.parent_match_id);
    const pairLabel = parent ? formatTeams(parent.team1_id, parent.team2_id) : 'Đội đấu';
    return sm.sub_label ? `${sm.sub_label} • ${pairLabel}` : pairLabel;
  };

  if (court.status === 'maintenance') {
    return {
      state: 'maintenance',
      badgeLabel: '⛔ Tạm khóa',
      occupiedLabel: court.maintenance_note ?? 'Đang bảo trì / mưa',
      hasInProgress,
      hasCalling,
      pendingCount,
      hasHistory,
    };
  }

  if (court.is_active === false || court.status === 'disabled') {
    return {
      state: 'disabled',
      badgeLabel: '⛔ Đã ẩn',
      occupiedLabel: 'Ngừng sử dụng',
      hasInProgress,
      hasCalling,
      pendingCount,
      hasHistory,
    };
  }

  if (liveSub) {
    return {
      state: 'in_progress',
      badgeLabel: `🔴 Đang đấu: ${formatSub(liveSub)}`,
      occupiedLabel: formatSub(liveSub),
      hasInProgress: true,
      hasCalling,
      pendingCount,
      hasHistory,
    };
  }

  if (liveMatch) {
    const label = formatTeams(liveMatch.team1_id, liveMatch.team2_id);
    return {
      state: 'in_progress',
      badgeLabel: `🔴 Đang đấu: ${label}`,
      occupiedLabel: label,
      hasInProgress: true,
      hasCalling,
      pendingCount,
      hasHistory,
    };
  }

  if (callingSub) {
    return {
      state: 'calling',
      badgeLabel: `🟡 Đang gọi: ${formatSub(callingSub)}`,
      occupiedLabel: formatSub(callingSub),
      hasInProgress: false,
      hasCalling: true,
      pendingCount,
      hasHistory,
    };
  }

  if (callingMatch) {
    const label = formatTeams(callingMatch.team1_id, callingMatch.team2_id);
    return {
      state: 'calling',
      badgeLabel: `🟡 Đang gọi: ${label}`,
      occupiedLabel: label,
      hasInProgress: false,
      hasCalling: true,
      pendingCount,
      hasHistory,
    };
  }

  if (pendingCount > 0) {
    const firstSub = courtSubs.find((sm) => sm.status === 'scheduled');
    const firstMatch = courtMatches.find((m) =>
      ['pending', 'scheduled'].includes(m.status),
    );
    const label = firstSub
      ? formatSub(firstSub)
      : firstMatch
        ? formatTeams(firstMatch.team1_id, firstMatch.team2_id)
        : null;
    return {
      state: 'scheduled',
      badgeLabel: `🟡 ${pendingCount} trận chờ`,
      occupiedLabel: label,
      hasInProgress: false,
      hasCalling: false,
      pendingCount,
      hasHistory,
    };
  }

  return {
    state: 'free',
    badgeLabel: '🟢 Trống',
    occupiedLabel: null,
    hasInProgress: false,
    hasCalling: false,
    pendingCount: 0,
    hasHistory,
  };
}

export function computeLiveCourtEta({
  activeCourtsCount,
  remainingMatchesCount,
  avgMatchMinutes = 15,
}: {
  activeCourtsCount: number;
  remainingMatchesCount: number;
  avgMatchMinutes?: number;
}): {
  roundsRemaining: number;
  estimatedMinutes: number;
  label: string | null;
} {
  if (activeCourtsCount <= 0 || remainingMatchesCount <= 0) {
    return { roundsRemaining: 0, estimatedMinutes: 0, label: null };
  }
  const roundsRemaining = Math.ceil(remainingMatchesCount / activeCourtsCount);
  const estimatedMinutes = roundsRemaining * Math.max(5, avgMatchMinutes);
  const hours = Math.floor(estimatedMinutes / 60);
  const mins = estimatedMinutes % 60;
  const label =
    hours > 0 ? (mins > 0 ? `~${hours}g ${mins}p` : `~${hours}g`) : `~${mins}p`;
  return { roundsRemaining, estimatedMinutes, label };
}
