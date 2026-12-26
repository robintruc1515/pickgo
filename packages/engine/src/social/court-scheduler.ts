// ============================================================================
// Social Open-Play Court Scheduler (Pure Engine — Zero hidden_mmr Dependency)
// Uses ONLY the 4 public metal-paddle tiers:
//   1 = Vợt Đồng (Sơ cấp)
//   2 = Vợt Bạc (Trung cấp)
//   3 = Vợt Vàng (Khá)
//   4 = Vợt Bạch Kim (Nâng cao)
// ============================================================================

export type SkillTierNumber = 1 | 2 | 3 | 4;

export type SocialMatchingMode = 'tier_courts' | 'balanced_mix' | 'open_queue';

export type SocialRotationRule =
  | 'four_out'
  | 'winner_stays_cap2'
  | 'winner_split_cap2';

export type SocialCourtStatus =
  | 'available'
  | 'occupied'
  | 'reserved_private'
  | 'maintenance';

export type SocialEntryCheckinStatus =
  | 'registered'
  | 'checked_in'
  | 'playing'
  | 'resting'
  | 'left'
  | 'waitlist'
  | 'cancelled';

export interface SkillTierMeta {
  tier: SkillTierNumber;
  code: 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4';
  name: string;
  shortName: string;
  levelLabel: string;
  emoji: string;
  badgeBg: string;
  badgeText: string;
  border: string;
}

export const SKILL_TIER_META: Record<SkillTierNumber, SkillTierMeta> = {
  1: {
    tier: 1,
    code: 'tier_1',
    name: 'Vợt Đồng',
    shortName: 'Đồng',
    levelLabel: 'Sơ cấp',
    emoji: '🥉',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
    border: '#D97706',
  },
  2: {
    tier: 2,
    code: 'tier_2',
    name: 'Vợt Bạc',
    shortName: 'Bạc',
    levelLabel: 'Trung cấp',
    emoji: '🥈',
    badgeBg: '#F1F5F9',
    badgeText: '#334155',
    border: '#94A3B8',
  },
  3: {
    tier: 3,
    code: 'tier_3',
    name: 'Vợt Vàng',
    shortName: 'Vàng',
    levelLabel: 'Khá',
    emoji: '🥇',
    badgeBg: '#FEF9C3',
    badgeText: '#854D0E',
    border: '#C9A227',
  },
  4: {
    tier: 4,
    code: 'tier_4',
    name: 'Vợt Bạch Kim',
    shortName: 'Bạch Kim',
    levelLabel: 'Nâng cao',
    emoji: '💎',
    badgeBg: '#ECFDF5',
    badgeText: '#0F3D2E',
    border: '#165B43',
  },
};

export interface SocialCourtConfig {
  id: string;
  court_number: number;
  name: string;
  status: SocialCourtStatus;
  min_skill_tier: SkillTierNumber;
  max_skill_tier: SkillTierNumber;
  is_active: boolean;
  override_label?: string | null;
}

export interface SocialQueueEntry {
  id: string;
  user_id?: string | null;
  display_name: string;
  zalo_display_name?: string | null;
  source_channel?: 'app' | 'public_link' | 'staff_counter' | 'zalo_poll';
  voted_option_labels?: string[];
  is_flexible_tier?: boolean;
  gender?: string | null;
  is_guest?: boolean;
  skill_tier: SkillTierNumber;
  checkin_status: SocialEntryCheckinStatus;
  games_played: number;
  consecutive_wins: number;
  queue_joined_at: string;
  last_match_ended_at?: string | null;
}

export interface SocialRecentMatch {
  id: string;
  court_id: string;
  team_a_entry_ids: string[];
  team_b_entry_ids: string[];
  status: 'calling' | 'playing' | 'completed' | 'cancelled';
  started_at: string;
  winner_side?: 'a' | 'b' | null;
}

export interface SuggestedCourtMatch {
  courtId: string;
  teamA: [SocialQueueEntry, SocialQueueEntry];
  teamB: [SocialQueueEntry, SocialQueueEntry];
  teamATierSum: number;
  teamBTierSum: number;
  tierDiff: number;
  softExpandedTier: boolean;
  stayUsed: boolean;
  cappedOutReason: string | null;
  note: string | null;
  score: number;
}

export interface TierDistributionRecommendation {
  minTier: SkillTierNumber;
  maxTier: SkillTierNumber;
  label: string;
}

export interface TierDistributionSummary {
  counts: Record<SkillTierNumber, number>;
  totalCheckedIn: number;
  recommendedCourts: TierDistributionRecommendation[];
}

export function normalizeSkillTierNumber(raw: number | null | undefined): SkillTierNumber {
  if (raw === 1 || raw === 2 || raw === 3 || raw === 4) return raw;
  const n = Math.round(Number(raw ?? 2));
  if (n <= 1) return 1;
  if (n >= 4) return 4;
  return n as SkillTierNumber;
}

export function formatCourtTierRangeVi(
  minTier: SkillTierNumber,
  maxTier: SkillTierNumber,
  overrideLabel?: string | null,
): string {
  if (overrideLabel && overrideLabel.trim()) return overrideLabel.trim();
  const minM = SKILL_TIER_META[normalizeSkillTierNumber(minTier)];
  const maxM = SKILL_TIER_META[normalizeSkillTierNumber(maxTier)];
  if (minM.tier === maxM.tier) {
    return `${minM.emoji} ${minM.shortName}`;
  }
  return `${minM.emoji} ${minM.shortName} – ${maxM.emoji} ${maxM.shortName}`;
}

export function getWaitSeconds(entry: SocialQueueEntry, nowMs = Date.now()): number {
  const ts = Date.parse(entry.queue_joined_at);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 1000));
}

export function sortFairQueue(
  entries: SocialQueueEntry[],
  nowMs = Date.now(),
): SocialQueueEntry[] {
  return [...entries].sort((a, b) => {
    if (a.games_played !== b.games_played) {
      return a.games_played - b.games_played;
    }
    const waitDiff = getWaitSeconds(b, nowMs) - getWaitSeconds(a, nowMs);
    if (waitDiff !== 0) return waitDiff;
    return a.id.localeCompare(b.id);
  });
}

function makePairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

interface PairingHistoryStats {
  recentPartnerKeys: Map<string, number>;
  recentOpponentKeys: Map<string, number>;
}

function buildPairingHistory(recentMatches: SocialRecentMatch[]): PairingHistoryStats {
  const recentPartnerKeys = new Map<string, number>();
  const recentOpponentKeys = new Map<string, number>();

  // Consider up to 24 most recent completed/active matches; newer matches weigh more
  const sorted = [...recentMatches]
    .filter((m) => m.status !== 'cancelled')
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .slice(0, 24);

  sorted.forEach((m, idx) => {
    const recencyWeight = idx < 4 ? 3 : idx < 10 ? 2 : 1;
    const [a1, a2] = m.team_a_entry_ids;
    const [b1, b2] = m.team_b_entry_ids;

    if (a1 && a2) {
      const k = makePairKey(a1, a2);
      recentPartnerKeys.set(k, (recentPartnerKeys.get(k) ?? 0) + recencyWeight);
    }
    if (b1 && b2) {
      const k = makePairKey(b1, b2);
      recentPartnerKeys.set(k, (recentPartnerKeys.get(k) ?? 0) + recencyWeight);
    }
    for (const ax of m.team_a_entry_ids) {
      for (const bx of m.team_b_entry_ids) {
        const k = makePairKey(ax, bx);
        recentOpponentKeys.set(k, (recentOpponentKeys.get(k) ?? 0) + 1);
      }
    }
  });

  return { recentPartnerKeys, recentOpponentKeys };
}

function chooseBestSplitFor4(
  four: [SocialQueueEntry, SocialQueueEntry, SocialQueueEntry, SocialQueueEntry],
  history: PairingHistoryStats,
): {
  teamA: [SocialQueueEntry, SocialQueueEntry];
  teamB: [SocialQueueEntry, SocialQueueEntry];
  teamATierSum: number;
  teamBTierSum: number;
  tierDiff: number;
  score: number;
} {
  const candidates: Array<
    [[SocialQueueEntry, SocialQueueEntry], [SocialQueueEntry, SocialQueueEntry]]
  > = [
    [
      [four[0], four[1]],
      [four[2], four[3]],
    ],
    [
      [four[0], four[2]],
      [four[1], four[3]],
    ],
    [
      [four[0], four[3]],
      [four[1], four[2]],
    ],
  ];

  let best: {
    teamA: [SocialQueueEntry, SocialQueueEntry];
    teamB: [SocialQueueEntry, SocialQueueEntry];
    teamATierSum: number;
    teamBTierSum: number;
    tierDiff: number;
    score: number;
  } | null = null;

  for (const [teamA, teamB] of candidates) {
    const sumA = teamA[0].skill_tier + teamA[1].skill_tier;
    const sumB = teamB[0].skill_tier + teamB[1].skill_tier;
    const tierDiff = Math.abs(sumA - sumB);

    const partnerPenalty =
      (history.recentPartnerKeys.get(makePairKey(teamA[0].id, teamA[1].id)) ?? 0) +
      (history.recentPartnerKeys.get(makePairKey(teamB[0].id, teamB[1].id)) ?? 0);

    const opponentPenalty =
      (history.recentOpponentKeys.get(makePairKey(teamA[0].id, teamB[0].id)) ?? 0) +
      (history.recentOpponentKeys.get(makePairKey(teamA[0].id, teamB[1].id)) ?? 0) +
      (history.recentOpponentKeys.get(makePairKey(teamA[1].id, teamB[0].id)) ?? 0) +
      (history.recentOpponentKeys.get(makePairKey(teamA[1].id, teamB[1].id)) ?? 0);

    const score = tierDiff * 10 + partnerPenalty * 6 + opponentPenalty * 1;
    if (!best || score < best.score) {
      best = {
        teamA,
        teamB,
        teamATierSum: sumA,
        teamBTierSum: sumB,
        tierDiff,
        score,
      };
    }
  }

  return best!;
}

/**
 * Checks whether a candidate fits safely into a soft-expanded tier group
 * WITHOUT ever creating a gap >= 2 (e.g., Vợt Đồng 1 NEVER meets Vợt Vàng 3 or Bạch Kim 4).
 */
function canAddWithSafeTierGap(currentGroup: SocialQueueEntry[], candidate: SocialQueueEntry): boolean {
  if (currentGroup.length === 0) return true;
  const tiers = currentGroup.map((e) => e.skill_tier);
  const nextMin = Math.min(...tiers, candidate.skill_tier);
  const nextMax = Math.max(...tiers, candidate.skill_tier);
  return nextMax - nextMin <= 1;
}

function selectFourForTierCourt(
  court: SocialCourtConfig,
  sortedQueue: SocialQueueEntry[],
): {
  selected: SocialQueueEntry[];
  softExpandedTier: boolean;
  note: string | null;
} {
  const exactMatches = sortedQueue.filter(
    (e) => e.skill_tier >= court.min_skill_tier && e.skill_tier <= court.max_skill_tier,
  );

  if (exactMatches.length >= 4) {
    return {
      selected: exactMatches.slice(0, 4),
      softExpandedTier: false,
      note: null,
    };
  }

  // Soft ±1 adjacent expansion ONLY if we already have at least 1 exact match
  // and the resulting 4-player group strictly keeps max(tier) - min(tier) <= 1.
  if (exactMatches.length >= 1) {
    const selected: SocialQueueEntry[] = [...exactMatches];
    const usedIds = new Set(selected.map((e) => e.id));

    const adjacentPool = sortedQueue.filter(
      (e) =>
        !usedIds.has(e.id) &&
        (e.skill_tier === court.min_skill_tier - 1 || e.skill_tier === court.max_skill_tier + 1),
    );

    for (const candidate of adjacentPool) {
      if (selected.length >= 4) break;
      if (canAddWithSafeTierGap(selected, candidate)) {
        selected.push(candidate);
        usedIds.add(candidate.id);
      }
    }

    if (selected.length === 4) {
      const addedCount = 4 - exactMatches.length;
      return {
        selected,
        softExpandedTier: true,
        note: `Mở rộng mềm ±1 bậc liền kề (${addedCount} VĐV) để đủ 4 người — không ghép lệch ≥ 2 bậc.`,
      };
    }
  }

  return { selected: [], softExpandedTier: false, note: null };
}

export function suggestNextCourtMatch(
  courtConfig: SocialCourtConfig,
  waitingEntries: SocialQueueEntry[],
  recentMatches: SocialRecentMatch[],
  mode: SocialMatchingMode,
  rotationRule: SocialRotationRule,
  stayEntries?: SocialQueueEntry[],
  nowMs = Date.now(),
): SuggestedCourtMatch | null {
  if (!courtConfig.is_active || courtConfig.status !== 'available') {
    return null;
  }

  const eligible = waitingEntries.filter((e) => e.checkin_status === 'checked_in');
  if (eligible.length < 4) {
    return null;
  }

  const sortedQueue = sortFairQueue(eligible, nowMs);
  const history = buildPairingHistory(recentMatches);

  // Winner stays / winner split (hard cap: 2 consecutive wins)
  let cappedOutReason: string | null = null;
  if (
    stayEntries &&
    stayEntries.length === 2 &&
    (rotationRule === 'winner_stays_cap2' || rotationRule === 'winner_split_cap2')
  ) {
    const canStay = stayEntries.every(
      (s) => s.consecutive_wins < 2 && eligible.some((e) => e.id === s.id),
    );

    if (!canStay) {
      if (stayEntries.some((s) => s.consecutive_wins >= 2)) {
        cappedOutReason = 'Cặp thắng đã chạm trần 2 trận liên tiếp — bắt buộc ra nghỉ để xoay vòng.';
      }
    } else {
      const stayIds = new Set(stayEntries.map((s) => s.id));
      const challengersPool = sortedQueue.filter((e) => !stayIds.has(e.id));

      let pickedChallengers: SocialQueueEntry[] = [];
      let softExpandedTier = false;
      let note: string | null = null;

      if (mode === 'tier_courts') {
        const exactChallengers = challengersPool.filter(
          (e) =>
            e.skill_tier >= courtConfig.min_skill_tier &&
            e.skill_tier <= courtConfig.max_skill_tier,
        );
        if (exactChallengers.length >= 2) {
          pickedChallengers = exactChallengers.slice(0, 2);
        } else {
          const combined = [...stayEntries, ...exactChallengers];
          const used = new Set(combined.map((e) => e.id));
          const adj = challengersPool.filter(
            (e) =>
              !used.has(e.id) &&
              (e.skill_tier === courtConfig.min_skill_tier - 1 ||
                e.skill_tier === courtConfig.max_skill_tier + 1),
          );
          for (const c of adj) {
            if (pickedChallengers.length + exactChallengers.length >= 2) break;
            if (canAddWithSafeTierGap(combined, c)) {
              exactChallengers.push(c);
              combined.push(c);
              used.add(c.id);
              softExpandedTier = true;
            }
          }
          if (exactChallengers.length >= 2) {
            pickedChallengers = exactChallengers.slice(0, 2);
            if (softExpandedTier) {
              note = 'Mở rộng mềm ±1 bậc cho cặp thách đấu để giữ nhịp sân.';
            }
          }
        }
      } else {
        pickedChallengers = challengersPool.slice(0, 2);
      }

      if (pickedChallengers.length === 2) {
        const [s1, s2] = stayEntries;
        const [c1, c2] = pickedChallengers;

        const teamA: [SocialQueueEntry, SocialQueueEntry] =
          rotationRule === 'winner_split_cap2' ? [s1, c1] : [s1, s2];
        const teamB: [SocialQueueEntry, SocialQueueEntry] =
          rotationRule === 'winner_split_cap2' ? [s2, c2] : [c1, c2];

        const sumA = teamA[0].skill_tier + teamA[1].skill_tier;
        const sumB = teamB[0].skill_tier + teamB[1].skill_tier;

        return {
          courtId: courtConfig.id,
          teamA,
          teamB,
          teamATierSum: sumA,
          teamBTierSum: sumB,
          tierDiff: Math.abs(sumA - sumB),
          softExpandedTier,
          stayUsed: true,
          cappedOutReason: null,
          note:
            note ??
            (rotationRule === 'winner_split_cap2'
              ? 'Tách đôi cặp thắng (tối đa 2 trận liên tiếp).'
              : 'Giữ cặp thắng ở lại sân (tối đa 2 trận liên tiếp).'),
          score: Math.abs(sumA - sumB) * 10,
        };
      }
    }
  }

  // Standard 4-out scheduling
  if (mode === 'tier_courts') {
    const picked = selectFourForTierCourt(courtConfig, sortedQueue);
    if (picked.selected.length !== 4) {
      return null;
    }
    const split = chooseBestSplitFor4(
      picked.selected as [SocialQueueEntry, SocialQueueEntry, SocialQueueEntry, SocialQueueEntry],
      history,
    );
    return {
      courtId: courtConfig.id,
      ...split,
      softExpandedTier: picked.softExpandedTier,
      stayUsed: false,
      cappedOutReason,
      note: picked.note ?? cappedOutReason,
    };
  }

  // balanced_mix or open_queue: take top 4 fairest waiting players and optimize split
  const top4 = sortedQueue.slice(0, 4) as [
    SocialQueueEntry,
    SocialQueueEntry,
    SocialQueueEntry,
    SocialQueueEntry,
  ];
  const split = chooseBestSplitFor4(top4, history);

  return {
    courtId: courtConfig.id,
    ...split,
    softExpandedTier: false,
    stayUsed: false,
    cappedOutReason,
    note:
      cappedOutReason ??
      (mode === 'balanced_mix'
        ? `Cân trình tự động (chênh tổng bậc: ${split.tierDiff}).`
        : 'Xếp hàng chờ theo lượt công bằng.'),
  };
}

/**
 * Suggests non-overlapping 2v2 matches across all active & available courts simultaneously.
 * Narrower tier courts are assigned first so strict tier groups don't lose players to open courts.
 */
export function suggestAutoFillAllFreeCourts(
  courts: SocialCourtConfig[],
  waitingEntries: SocialQueueEntry[],
  recentMatches: SocialRecentMatch[],
  mode: SocialMatchingMode,
  rotationRule: SocialRotationRule,
  nowMs = Date.now(),
): SuggestedCourtMatch[] {
  const freeCourts = courts
    .filter((c) => c.is_active && c.status === 'available')
    .sort((a, b) => {
      const spanA = a.max_skill_tier - a.min_skill_tier;
      const spanB = b.max_skill_tier - b.min_skill_tier;
      if (mode === 'tier_courts' && spanA !== spanB) {
        return spanA - spanB;
      }
      return a.court_number - b.court_number;
    });

  const usedEntryIds = new Set<string>();
  const suggestions: SuggestedCourtMatch[] = [];

  for (const court of freeCourts) {
    const remaining = waitingEntries.filter(
      (e) => e.checkin_status === 'checked_in' && !usedEntryIds.has(e.id),
    );
    const match = suggestNextCourtMatch(
      court,
      remaining,
      recentMatches,
      mode,
      rotationRule,
      undefined,
      nowMs,
    );
    if (!match) continue;

    for (const p of [...match.teamA, ...match.teamB]) {
      usedEntryIds.add(p.id);
    }
    suggestions.push(match);
  }

  return suggestions;
}

/**
 * Counts checked-in players across the 4 metal-paddle tiers and recommends
 * how to split open courts into tier bands.
 */
export function calculateTierDistribution(
  entries: SocialQueueEntry[],
  availableCourtCount = 4,
): TierDistributionSummary {
  const counts: Record<SkillTierNumber, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const active = entries.filter(
    (e) => e.checkin_status === 'checked_in' || e.checkin_status === 'playing',
  );
  for (const e of active) {
    const t = normalizeSkillTierNumber(e.skill_tier);
    counts[t] += 1;
  }

  const totalCheckedIn = active.length;
  const courtCount = Math.max(1, Math.min(20, Math.floor(availableCourtCount)));
  const lowCount = counts[1] + counts[2];
  const highCount = counts[3] + counts[4];

  const recommendedCourts: TierDistributionRecommendation[] = [];

  if (courtCount === 1) {
    recommendedCourts.push({ minTier: 1, maxTier: 4, label: 'Mở chung 4 bậc' });
  } else if (totalCheckedIn === 0) {
    const lowCourts = Math.ceil(courtCount / 2);
    for (let i = 0; i < courtCount; i++) {
      if (i < lowCourts) {
        recommendedCourts.push({
          minTier: 1,
          maxTier: 2,
          label: '🥉 Đồng – 🥈 Bạc',
        });
      } else {
        recommendedCourts.push({
          minTier: 3,
          maxTier: 4,
          label: '🥇 Vàng – 💎 Bạch Kim',
        });
      }
    }
  } else {
    const lowRatio = lowCount / totalCheckedIn;
    let lowCourts = Math.round(lowRatio * courtCount);
    if (lowCount >= 4 && lowCourts === 0) lowCourts = 1;
    if (highCount >= 4 && lowCourts === courtCount) lowCourts = courtCount - 1;

    for (let i = 0; i < courtCount; i++) {
      if (i < lowCourts) {
        recommendedCourts.push({
          minTier: 1,
          maxTier: 2,
          label: '🥉 Đồng – 🥈 Bạc',
        });
      } else {
        recommendedCourts.push({
          minTier: 3,
          maxTier: 4,
          label: '🥇 Vàng – 💎 Bạch Kim',
        });
      }
    }
  }

  return {
    counts,
    totalCheckedIn,
    recommendedCourts,
  };
}
