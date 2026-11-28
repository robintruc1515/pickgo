// ============================================================================
// Club vs. Club Dual Meet + Team Battle Rally (75-point Cumulative)
// ============================================================================

export type DualMeetSubEvent = 'mens_doubles' | 'womens_doubles' | 'mixed_doubles' | 'mens_singles';

export interface DualMeetPair {
  id: string;
  clubId: 'clubA' | 'clubB';
  subEvent: DualMeetSubEvent;
  playerIds: string[];
  label: string;
}

export interface DualMeetMatch {
  matchNumber: number;
  subEvent: DualMeetSubEvent;
  clubAPairId: string;
  clubBPairId: string;
  clubAPlayers: string[];
  clubBPlayers: string[];
  slotIndex: number; // interleaved time slot to avoid player conflicts
  courtIndex: number;
}

export interface TeamBattleLegInput {
  legNumber: number;
  legLabel: string;
  targetCumulative: number; // e.g. 15, 30, 45, 60, 75
  clubALegScore: number; // cumulative or incremental handled cleanly
  clubBLegScore: number;
}

export interface TeamBattleResult {
  legs: Array<TeamBattleLegInput & {
    clubACumulative: number;
    clubBCumulative: number;
    legWinner: 'clubA' | 'clubB' | 'tie';
  }>;
  clubARawTotal: number;
  clubBRawTotal: number;
  bonusPoints: number; // +5đ for reaching target (75) or winning rally
  clubAFinalTotal: number;
  clubBFinalTotal: number;
  winner: 'clubA' | 'clubB' | 'tie';
}

/**
 * Generate interleaved Club vs. Club Dual Meet match matrix across sub-events,
 * scheduling slots & courts so no player plays two matches in the same slot.
 */
export function generateDualMeetSchedule(
  clubAPairs: DualMeetPair[],
  clubBPairs: DualMeetPair[],
  courtCount = 4,
): DualMeetMatch[] {
  const subEvents: DualMeetSubEvent[] = [
    'mens_doubles',
    'womens_doubles',
    'mixed_doubles',
    'mens_singles',
  ];

  // Build candidate matches per sub-event
  const buckets: Record<DualMeetSubEvent, Array<{ a: DualMeetPair; b: DualMeetPair }>> = {
    mens_doubles: [],
    womens_doubles: [],
    mixed_doubles: [],
    mens_singles: [],
  };

  for (const ev of subEvents) {
    const aList = clubAPairs.filter((p) => p.subEvent === ev);
    const bList = clubBPairs.filter((p) => p.subEvent === ev);
    for (const a of aList) {
      for (const b of bList) {
        buckets[ev].push({ a, b });
      }
    }
  }

  // Interleave sub-events round-robin style so sub-events alternate
  const interleaved: Array<{ ev: DualMeetSubEvent; a: DualMeetPair; b: DualMeetPair }> = [];
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const ev of subEvents) {
      const next = buckets[ev].shift();
      if (next) {
        interleaved.push({ ev, ...next });
        remaining = true;
      }
    }
  }

  // Assign slots & courts avoiding player overlap in the same slot
  const scheduled: DualMeetMatch[] = [];
  const slotPlayers: Record<number, Set<string>> = {};
  const slotCourtCount: Record<number, number> = {};
  const courts = Math.max(1, courtCount);

  interleaved.forEach((item, idx) => {
    const playersInvolved = [...item.a.playerIds, ...item.b.playerIds];
    let slot = 1;
    while (true) {
      const busy = slotPlayers[slot] ?? new Set<string>();
      const usedCourts = slotCourtCount[slot] ?? 0;
      const hasConflict = playersInvolved.some((pid) => busy.has(pid));

      if (!hasConflict && usedCourts < courts) {
        slotPlayers[slot] = busy;
        playersInvolved.forEach((pid) => busy.add(pid));
        slotCourtCount[slot] = usedCourts + 1;

        scheduled.push({
          matchNumber: idx + 1,
          subEvent: item.ev,
          clubAPairId: item.a.id,
          clubBPairId: item.b.id,
          clubAPlayers: item.a.playerIds,
          clubBPlayers: item.b.playerIds,
          slotIndex: slot,
          courtIndex: usedCourts + 1,
        });
        break;
      }
      slot++;
    }
  });

  return scheduled;
}

/**
 * Compute Team Battle 75-point cumulative rally with +5 bonus points for the winner.
 * Each leg's `clubALegScore` / `clubBLegScore` is the points scored in that leg
 * (or cumulative if `isCumulativeInput = true`).
 */
export function computeTeamBattleScore(
  legs: TeamBattleLegInput[],
  options: { targetPoints?: number; winnerBonus?: number; isCumulativeInput?: boolean } = {},
): TeamBattleResult {
  const targetPoints = options.targetPoints ?? 75;
  const winnerBonus = options.winnerBonus ?? 5;
  const isCumulativeInput = options.isCumulativeInput ?? false;

  let prevA = 0;
  let prevB = 0;

  const processedLegs = legs
    .slice()
    .sort((a, b) => a.legNumber - b.legNumber)
    .map((leg) => {
      const clubACumulative = isCumulativeInput ? leg.clubALegScore : prevA + leg.clubALegScore;
      const clubBCumulative = isCumulativeInput ? leg.clubBLegScore : prevB + leg.clubBLegScore;
      const deltaA = clubACumulative - prevA;
      const deltaB = clubBCumulative - prevB;
      prevA = clubACumulative;
      prevB = clubBCumulative;

      const legWinner: 'clubA' | 'clubB' | 'tie' =
        deltaA > deltaB ? 'clubA' : deltaB > deltaA ? 'clubB' : 'tie';

      return {
        ...leg,
        clubACumulative,
        clubBCumulative,
        legWinner,
      };
    });

  const clubARawTotal = prevA;
  const clubBRawTotal = prevB;

  let winner: 'clubA' | 'clubB' | 'tie' = 'tie';
  if (clubARawTotal >= targetPoints && clubARawTotal > clubBRawTotal) {
    winner = 'clubA';
  } else if (clubBRawTotal >= targetPoints && clubBRawTotal > clubARawTotal) {
    winner = 'clubB';
  } else if (clubARawTotal > clubBRawTotal) {
    winner = 'clubA';
  } else if (clubBRawTotal > clubARawTotal) {
    winner = 'clubB';
  }

  const clubAFinalTotal = clubARawTotal + (winner === 'clubA' ? winnerBonus : 0);
  const clubBFinalTotal = clubBRawTotal + (winner === 'clubB' ? winnerBonus : 0);

  return {
    legs: processedLegs,
    clubARawTotal,
    clubBRawTotal,
    bonusPoints: winner === 'tie' ? 0 : winnerBonus,
    clubAFinalTotal,
    clubBFinalTotal,
    winner,
  };
}
