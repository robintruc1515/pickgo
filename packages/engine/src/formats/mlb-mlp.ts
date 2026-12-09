// ============================================================================
// MLB / MLP (Major League Pickleball) Pro Team Format Engine
// - Roster: Pro 4-6 players (2-3 Male, 2-3 Female) or Standard 4 (2M, 2F)
// - Format: 4 Doubles Sub-Matches (WD, MD, XD1, XD2) -> Side-out 11 (win by 2)
//   + 2-2 Tiebreaker: DREAMBREAKER™ rotational 1v1 Singles to 21 (win by 2),
//     rally scoring, rotating player every 4 total points, switch ends at 11.
// - Standings: 3 pts Regulation Win (3-0/3-1/4-0), 2 pts Dreambreaker Win (3-2),
//   1 pt Dreambreaker Loss (2-3), 0 pts Regulation Loss.
// ============================================================================

import type { TeamBattleSubMatchStatus } from './team-battle.js';

export type MlbRosterMode = 'pro_4_to_6' | 'standard_4';
export type MlbStageStructure = 'group_to_playoffs' | 'round_robin';
export type MlbScoringMode = 'side_out' | 'rally';
export type MlbSide = 'a' | 'b';

export interface MlbSubMatchSlotConfig {
  slot: number;
  code: 'WD' | 'MD' | 'XD1' | 'XD2';
  label: string;
  category: 'womens_doubles' | 'mens_doubles' | 'mixed_doubles';
  scoring_mode: MlbScoringMode;
  target_score: number;
  win_by_two: boolean;
  cap_score: number | null;
}

export interface MlbDreambreakerConfig {
  type: 'dreambreaker';
  label: string;
  scoring_mode: 'rally';
  target_score: number;
  win_by_two: boolean;
  cap_score: number | null;
  rotate_every_points: number;
  switch_ends_at: number;
  require_balanced_gender: boolean;
}

export interface MlbStandingsPointsConfig {
  regulation_win: number;
  dreambreaker_win: number;
  dreambreaker_loss: number;
  regulation_loss: number;
}

export interface MlbMlpConfig {
  enabled: true;
  format_preset: 'mlb_mlp';
  roster_mode: MlbRosterMode;
  stage_structure: MlbStageStructure;
  min_roster_size: number;
  max_roster_size: number;
  min_male: number;
  max_male: number;
  min_female: number;
  max_female: number;
  max_doubles_per_player: number;
  max_teams: number;
  fee_per_player: number;
  fee_per_team: number;
  sub_matches: MlbSubMatchSlotConfig[];
  tiebreaker_2_2: MlbDreambreakerConfig;
  standings_points: MlbStandingsPointsConfig;
  late_forfeit_minutes: number;
  allow_timeout_substitution: boolean;
}

export const DEFAULT_MLB_SUB_MATCHES: MlbSubMatchSlotConfig[] = [
  {
    slot: 1,
    code: 'WD',
    label: 'Đôi nữ',
    category: 'womens_doubles',
    scoring_mode: 'side_out',
    target_score: 11,
    win_by_two: true,
    cap_score: null,
  },
  {
    slot: 2,
    code: 'MD',
    label: 'Đôi nam',
    category: 'mens_doubles',
    scoring_mode: 'side_out',
    target_score: 11,
    win_by_two: true,
    cap_score: null,
  },
  {
    slot: 3,
    code: 'XD1',
    label: 'Đôi nam nữ 1',
    category: 'mixed_doubles',
    scoring_mode: 'side_out',
    target_score: 11,
    win_by_two: true,
    cap_score: null,
  },
  {
    slot: 4,
    code: 'XD2',
    label: 'Đôi nam nữ 2',
    category: 'mixed_doubles',
    scoring_mode: 'side_out',
    target_score: 11,
    win_by_two: true,
    cap_score: null,
  },
];

export const DEFAULT_MLB_DREAMBREAKER_CONFIG: MlbDreambreakerConfig = {
  type: 'dreambreaker',
  label: 'DREAMBREAKER™',
  scoring_mode: 'rally',
  target_score: 21,
  win_by_two: true,
  cap_score: null,
  rotate_every_points: 4,
  switch_ends_at: 11,
  require_balanced_gender: true,
};

export const DEFAULT_MLB_STANDINGS_POINTS: MlbStandingsPointsConfig = {
  regulation_win: 3,
  dreambreaker_win: 2,
  dreambreaker_loss: 1,
  regulation_loss: 0,
};

export const DEFAULT_MLB_MLP_PRO_CONFIG: MlbMlpConfig = {
  enabled: true,
  format_preset: 'mlb_mlp',
  roster_mode: 'pro_4_to_6',
  stage_structure: 'group_to_playoffs',
  min_roster_size: 4,
  max_roster_size: 6,
  min_male: 2,
  max_male: 3,
  min_female: 2,
  max_female: 3,
  max_doubles_per_player: 2,
  max_teams: 16,
  fee_per_player: 250_000,
  fee_per_team: 1_000_000,
  sub_matches: DEFAULT_MLB_SUB_MATCHES.map((s) => ({ ...s })),
  tiebreaker_2_2: { ...DEFAULT_MLB_DREAMBREAKER_CONFIG },
  standings_points: { ...DEFAULT_MLB_STANDINGS_POINTS },
  late_forfeit_minutes: 5,
  allow_timeout_substitution: true,
};

export const DEFAULT_MLB_MLP_STANDARD_4_CONFIG: MlbMlpConfig = {
  ...DEFAULT_MLB_MLP_PRO_CONFIG,
  roster_mode: 'standard_4',
  min_roster_size: 4,
  max_roster_size: 4,
  min_male: 2,
  max_male: 2,
  min_female: 2,
  max_female: 2,
  sub_matches: DEFAULT_MLB_SUB_MATCHES.map((s) => ({ ...s })),
  tiebreaker_2_2: { ...DEFAULT_MLB_DREAMBREAKER_CONFIG },
  standings_points: { ...DEFAULT_MLB_STANDINGS_POINTS },
};

export function isMlbMlpConfig(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return obj.enabled === true && obj.format_preset === 'mlb_mlp';
}

export function parseMlbMlpConfig(raw: unknown): MlbMlpConfig | null {
  if (!isMlbMlpConfig(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const rosterMode: MlbRosterMode =
    obj.roster_mode === 'standard_4' ? 'standard_4' : 'pro_4_to_6';
  const base =
    rosterMode === 'standard_4'
      ? DEFAULT_MLB_MLP_STANDARD_4_CONFIG
      : DEFAULT_MLB_MLP_PRO_CONFIG;

  const stageStructure: MlbStageStructure =
    obj.stage_structure === 'round_robin' ? 'round_robin' : 'group_to_playoffs';

  const asInt = (v: unknown, fb: number, min = 0): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fb;

  const rawSubs = Array.isArray(obj.sub_matches) ? obj.sub_matches : base.sub_matches;
  const parsedSubs: MlbSubMatchSlotConfig[] = DEFAULT_MLB_SUB_MATCHES.map((def, i) => {
    const candidate =
      rawSubs.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          ((item as Record<string, unknown>).code === def.code ||
            (item as Record<string, unknown>).slot === def.slot),
      ) ?? rawSubs[i];
    if (!candidate || typeof candidate !== 'object') return { ...def };
    const c = candidate as Record<string, unknown>;
    return {
      slot: def.slot,
      code: def.code,
      label: typeof c.label === 'string' && c.label.trim() ? c.label.trim() : def.label,
      category: def.category,
      scoring_mode: c.scoring_mode === 'rally' ? 'rally' : 'side_out',
      target_score: asInt(c.target_score, def.target_score, 1),
      win_by_two: typeof c.win_by_two === 'boolean' ? c.win_by_two : def.win_by_two,
      cap_score:
        typeof c.cap_score === 'number' && Number.isFinite(c.cap_score) && c.cap_score > 0
          ? Math.floor(c.cap_score)
          : null,
    };
  });

  const rawDb =
    obj.tiebreaker_2_2 && typeof obj.tiebreaker_2_2 === 'object'
      ? (obj.tiebreaker_2_2 as Record<string, unknown>)
      : {};
  const rawPts =
    obj.standings_points && typeof obj.standings_points === 'object'
      ? (obj.standings_points as Record<string, unknown>)
      : {};

  const minRosterSize = asInt(obj.min_roster_size, base.min_roster_size, 4);
  const maxRosterSize = Math.max(
    minRosterSize,
    asInt(obj.max_roster_size, base.max_roster_size, 4),
  );
  const feePerPlayer = asInt(obj.fee_per_player, base.fee_per_player, 0);
  const feePerTeam = asInt(obj.fee_per_team, feePerPlayer * minRosterSize, 0);

  return {
    enabled: true,
    format_preset: 'mlb_mlp',
    roster_mode: rosterMode,
    stage_structure: stageStructure,
    min_roster_size: minRosterSize,
    max_roster_size: maxRosterSize,
    min_male: asInt(obj.min_male, base.min_male, 1),
    max_male: asInt(obj.max_male, base.max_male, 1),
    min_female: asInt(obj.min_female, base.min_female, 1),
    max_female: asInt(obj.max_female, base.max_female, 1),
    max_doubles_per_player: asInt(obj.max_doubles_per_player, 2, 1),
    max_teams: asInt(obj.max_teams, base.max_teams, 2),
    fee_per_player: feePerPlayer,
    fee_per_team: feePerTeam,
    sub_matches: parsedSubs,
    tiebreaker_2_2: {
      type: 'dreambreaker',
      label:
        typeof rawDb.label === 'string' && rawDb.label.trim()
          ? rawDb.label.trim()
          : DEFAULT_MLB_DREAMBREAKER_CONFIG.label,
      scoring_mode: 'rally',
      target_score: asInt(rawDb.target_score, 21, 5),
      win_by_two: typeof rawDb.win_by_two === 'boolean' ? rawDb.win_by_two : true,
      cap_score:
        typeof rawDb.cap_score === 'number' && Number.isFinite(rawDb.cap_score) && rawDb.cap_score > 0
          ? Math.floor(rawDb.cap_score)
          : null,
      rotate_every_points: asInt(rawDb.rotate_every_points, 4, 1),
      switch_ends_at: asInt(rawDb.switch_ends_at, 11, 1),
      require_balanced_gender:
        typeof rawDb.require_balanced_gender === 'boolean'
          ? rawDb.require_balanced_gender
          : true,
    },
    standings_points: {
      regulation_win: asInt(rawPts.regulation_win, 3, 0),
      dreambreaker_win: asInt(rawPts.dreambreaker_win, 2, 0),
      dreambreaker_loss: asInt(rawPts.dreambreaker_loss, 1, 0),
      regulation_loss: asInt(rawPts.regulation_loss, 0, 0),
    },
    late_forfeit_minutes: asInt(obj.late_forfeit_minutes, 5, 1),
    allow_timeout_substitution:
      typeof obj.allow_timeout_substitution === 'boolean'
        ? obj.allow_timeout_substitution
        : true,
  };
}

// ---------------------------------------------------------------------------
// 1. validateMlbRoster
// ---------------------------------------------------------------------------
export interface MlbRosterMemberInput {
  playerId?: string | null;
  profileId?: string | null;
  name?: string | null;
  gender?: string | null;
  role?: 'captain' | 'member' | 'substitute' | string | null;
}

export interface MlbRosterValidationResult {
  valid: boolean;
  errors: string[];
  maleCount: number;
  femaleCount: number;
  totalCount: number;
}

export function validateMlbRoster(
  members: MlbRosterMemberInput[],
  config: Pick<
    MlbMlpConfig,
    | 'min_roster_size'
    | 'max_roster_size'
    | 'min_male'
    | 'max_male'
    | 'min_female'
    | 'max_female'
  > = DEFAULT_MLB_MLP_PRO_CONFIG,
): MlbRosterValidationResult {
  const errors: string[] = [];
  const seenPlayerIds = new Set<string>();
  const seenProfileIds = new Set<string>();

  let maleCount = 0;
  let femaleCount = 0;

  for (let i = 0; i < members.length; i++) {
    const m = members[i]!;
    const g = typeof m.gender === 'string' ? m.gender.trim().toLowerCase() : '';
    if (g === 'male') {
      maleCount += 1;
    } else if (g === 'female') {
      femaleCount += 1;
    } else {
      errors.push(`Thành viên #${i + 1} chưa chọn giới tính Nam hoặc Nữ.`);
    }

    const pid = typeof m.playerId === 'string' ? m.playerId.trim() : '';
    if (pid) {
      if (seenPlayerIds.has(pid)) {
        errors.push(`VĐV bị trùng lặp trong cùng đội hình (${m.name || pid}).`);
      } else {
        seenPlayerIds.add(pid);
      }
    }

    const uid = typeof m.profileId === 'string' ? m.profileId.trim() : '';
    if (uid) {
      if (seenProfileIds.has(uid)) {
        errors.push(`Tài khoản PickGo bị trùng lặp trong cùng đội hình (${m.name || uid}).`);
      } else {
        seenProfileIds.add(uid);
      }
    }
  }

  const totalCount = members.length;
  if (totalCount < config.min_roster_size || totalCount > config.max_roster_size) {
    errors.push(
      config.min_roster_size === config.max_roster_size
        ? `Đội hình bắt buộc đúng ${config.min_roster_size} VĐV (hiện có ${totalCount}).`
        : `Đội hình phải có từ ${config.min_roster_size} đến ${config.max_roster_size} VĐV (hiện có ${totalCount}).`,
    );
  }

  if (maleCount < config.min_male || maleCount > config.max_male) {
    errors.push(
      config.min_male === config.max_male
        ? `Cần đúng ${config.min_male} VĐV Nam (hiện có ${maleCount}).`
        : `Cần ${config.min_male}–${config.max_male} VĐV Nam (hiện có ${maleCount}).`,
    );
  }

  if (femaleCount < config.min_female || femaleCount > config.max_female) {
    errors.push(
      config.min_female === config.max_female
        ? `Cần đúng ${config.min_female} VĐV Nữ (hiện có ${femaleCount}).`
        : `Cần ${config.min_female}–${config.max_female} VĐV Nữ (hiện có ${femaleCount}).`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    maleCount,
    femaleCount,
    totalCount,
  };
}

// ---------------------------------------------------------------------------
// 2. validateMlbLineup
// ---------------------------------------------------------------------------
export interface MlbLineupRosterPlayer {
  playerId: string;
  name?: string;
  gender: 'male' | 'female' | string | null;
}

export interface MlbMatchLineupInput {
  wdPlayerIds: string[];
  mdPlayerIds: string[];
  xd1PlayerIds: string[];
  xd2PlayerIds: string[];
  dreambreakerOrder?: string[];
}

export interface MlbLineupValidationResult {
  valid: boolean;
  errors: string[];
  playerDoublesLoad: Record<string, number>;
}

export function validateMlbLineup(
  roster: MlbLineupRosterPlayer[],
  lineup: MlbMatchLineupInput,
  config: Pick<MlbMlpConfig, 'max_doubles_per_player' | 'tiebreaker_2_2'> = DEFAULT_MLB_MLP_PRO_CONFIG,
): MlbLineupValidationResult {
  const errors: string[] = [];
  const rosterById = new Map(roster.map((r) => [r.playerId, r]));
  const load: Record<string, number> = {};
  for (const r of roster) {
    load[r.playerId] = 0;
  }

  const checkPair = (
    slotLabel: string,
    ids: string[],
    expectedMales: number,
    expectedFemales: number,
    countTowardsLoad = true,
  ) => {
    if (!Array.isArray(ids) || ids.length !== 2) {
      errors.push(`${slotLabel}: phải chọn đủ 2 VĐV.`);
      return;
    }
    if (ids[0] === ids[1]) {
      errors.push(`${slotLabel}: không thể chọn trùng 1 VĐV cho cả 2 vị trí.`);
      return;
    }
    let males = 0;
    let females = 0;
    for (const pid of ids) {
      const p = rosterById.get(pid);
      if (!p) {
        errors.push(`${slotLabel}: VĐV (${pid}) không thuộc danh sách đội.`);
        continue;
      }
      const g = (p.gender ?? '').toLowerCase();
      if (g === 'male') males += 1;
      else if (g === 'female') females += 1;
      if (countTowardsLoad) {
        load[pid] = (load[pid] ?? 0) + 1;
      }
    }
    if (males !== expectedMales || females !== expectedFemales) {
      errors.push(
        `${slotLabel}: cần đúng ${expectedMales} Nam + ${expectedFemales} Nữ (hiện tại ${males} Nam + ${females} Nữ).`,
      );
    }
  };

  checkPair('Đôi nữ (WD)', lineup.wdPlayerIds, 0, 2);
  checkPair('Đôi nam (MD)', lineup.mdPlayerIds, 2, 0);
  checkPair('Đôi nam nữ 1 (XD1)', lineup.xd1PlayerIds, 1, 1);
  checkPair('Đôi nam nữ 2 (XD2)', lineup.xd2PlayerIds, 1, 1);

  if (lineup.xd1PlayerIds.length > 0 && lineup.xd2PlayerIds.length > 0) {
    const xd1Set = new Set(lineup.xd1PlayerIds);
    const shared = lineup.xd2PlayerIds.filter((pid) => xd1Set.has(pid));
    if (shared.length > 0) {
      const names = shared.map((pid) => rosterById.get(pid)?.name ?? pid).join(', ');
      errors.push(`XD1 và XD2 không được dùng chung VĐV (${names}).`);
    }
  }

  const maxDoubles = config.max_doubles_per_player ?? 2;
  for (const [pid, count] of Object.entries(load)) {
    if (count > maxDoubles) {
      const pName = rosterById.get(pid)?.name ?? pid;
      errors.push(
        `${pName} đang được xếp ${count} trận đôi (tối đa ${maxDoubles} trận đôi/VĐV).`,
      );
    }
  }

  if (lineup.dreambreakerOrder !== undefined) {
    const db = lineup.dreambreakerOrder;
    const dbUnique = new Set(db);
    if (db.length !== 4 || dbUnique.size !== 4) {
      errors.push('DREAMBREAKER™: phải chọn đúng 4 VĐV khác nhau theo thứ tự #1 → #4.');
    } else {
      let dbMale = 0;
      let dbFemale = 0;
      for (const pid of db) {
        const p = rosterById.get(pid);
        if (!p) {
          errors.push(`DREAMBREAKER™: VĐV (${pid}) không thuộc danh sách đội.`);
          continue;
        }
        const g = (p.gender ?? '').toLowerCase();
        if (g === 'male') dbMale += 1;
        else if (g === 'female') dbFemale += 1;
      }
      if (config.tiebreaker_2_2?.require_balanced_gender !== false) {
        if (dbMale !== 2 || dbFemale !== 2) {
          errors.push(
            `DREAMBREAKER™ yêu cầu cân bằng giới tính gồm 2 Nam + 2 Nữ (hiện có ${dbMale} Nam + ${dbFemale} Nữ).`,
          );
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    playerDoublesLoad: load,
  };
}

// ---------------------------------------------------------------------------
// 3. getDreambreakerActivePlayers (4-point rotation + switch ends at 11)
// ---------------------------------------------------------------------------
export interface DreambreakerActivePlayersInput<TPlayer = string> {
  scoreA: number;
  scoreB: number;
  orderA: TPlayer[];
  orderB: TPlayer[];
  rotateEveryPoints?: number;
  switchEndsAt?: number;
}

export interface DreambreakerActivePlayersResult<TPlayer = string> {
  totalPoints: number;
  rotationIndex: number;
  rotationSlotNumber: number;
  pointsInCurrentRotation: number;
  isRotationBoundary: boolean;
  isSwitchEndsPoint: boolean;
  activePlayerAId: TPlayer | null;
  activePlayerBId: TPlayer | null;
  nextPlayerAId: TPlayer | null;
  nextPlayerBId: TPlayer | null;
}

export function getDreambreakerActivePlayers<TPlayer = string>({
  scoreA,
  scoreB,
  orderA,
  orderB,
  rotateEveryPoints = 4,
  switchEndsAt = 11,
}: DreambreakerActivePlayersInput<TPlayer>): DreambreakerActivePlayersResult<TPlayer> {
  const safeA = Number.isFinite(scoreA) ? Math.max(0, Math.floor(scoreA)) : 0;
  const safeB = Number.isFinite(scoreB) ? Math.max(0, Math.floor(scoreB)) : 0;
  const step = Math.max(1, Math.floor(rotateEveryPoints));

  const totalPoints = safeA + safeB;
  const rotationLenA = Math.max(1, orderA.length || 4);
  const rotationLenB = Math.max(1, orderB.length || 4);
  const rotationCycle = Math.min(rotationLenA, rotationLenB, 4);

  const rotationIndex = Math.floor(totalPoints / step) % rotationCycle;
  const nextIndex = (rotationIndex + 1) % rotationCycle;
  const pointsInCurrentRotation = (totalPoints % step) + 1;
  const isRotationBoundary = totalPoints > 0 && totalPoints % step === 0;
  const isSwitchEndsPoint = Math.max(safeA, safeB) === switchEndsAt;

  return {
    totalPoints,
    rotationIndex,
    rotationSlotNumber: rotationIndex + 1,
    pointsInCurrentRotation,
    isRotationBoundary,
    isSwitchEndsPoint,
    activePlayerAId: orderA[rotationIndex] ?? orderA[0] ?? null,
    activePlayerBId: orderB[rotationIndex] ?? orderB[0] ?? null,
    nextPlayerAId: orderA[nextIndex] ?? orderA[0] ?? null,
    nextPlayerBId: orderB[nextIndex] ?? orderB[0] ?? null,
  };
}

// ---------------------------------------------------------------------------
// 4. validateMlbSubMatchScore
// ---------------------------------------------------------------------------
export interface MlbScoreValidationResult {
  valid: boolean;
  winnerSide: MlbSide | null;
  error?: string;
}

export function validateMlbSubMatchScore(
  subCode: string,
  scoreA: number,
  scoreB: number,
  config: MlbMlpConfig = DEFAULT_MLB_MLP_PRO_CONFIG,
  isWalkover = false,
): MlbScoreValidationResult {
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
    return { valid: false, winnerSide: null, error: 'Điểm số phải là số nguyên không âm.' };
  }
  if (scoreA === scoreB) {
    return { valid: false, winnerSide: null, error: 'Trận đấu không thể kết thúc với tỷ số hòa.' };
  }

  if (isWalkover) {
    return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
  }

  const normalizedCode = subCode.trim().toUpperCase();
  const isDb = normalizedCode === 'DREAMBREAKER' || normalizedCode === 'FINAL_BATTLE';

  const slotCfg = !isDb
    ? config.sub_matches.find((s) => s.code === normalizedCode)
    : undefined;

  const targetScore = isDb
    ? config.tiebreaker_2_2.target_score
    : (slotCfg?.target_score ?? 11);
  const winByTwo = isDb
    ? config.tiebreaker_2_2.win_by_two
    : (slotCfg?.win_by_two ?? true);
  const capScore = isDb
    ? config.tiebreaker_2_2.cap_score
    : (slotCfg?.cap_score ?? null);

  const hi = Math.max(scoreA, scoreB);
  const lo = Math.min(scoreA, scoreB);

  if (!winByTwo) {
    if (hi !== targetScore || lo >= targetScore) {
      return {
        valid: false,
        winnerSide: null,
        error: `Luật chạm ${targetScore} (không cách 2) yêu cầu đội thắng đạt đúng ${targetScore} điểm.`,
      };
    }
    return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
  }

  if (capScore !== null && hi > capScore) {
    return {
      valid: false,
      winnerSide: null,
      error: `Điểm số không được vượt quá trần ${capScore} điểm.`,
    };
  }

  if (capScore !== null && hi === capScore) {
    if (hi - lo < 1) {
      return { valid: false, winnerSide: null, error: 'Tỷ số chạm trần không hợp lệ.' };
    }
    return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
  }

  if (hi < targetScore || hi - lo < 2) {
    return {
      valid: false,
      winnerSide: null,
      error: `Cần chạm ${targetScore} và thắng cách biệt ít nhất 2 điểm.`,
    };
  }

  if (hi > targetScore && hi - lo !== 2) {
    return {
      valid: false,
      winnerSide: null,
      error: `Khi kéo dài qua ${targetScore - 1}–${targetScore - 1}, trận đấu kết thúc ngay khi cách 2 điểm.`,
    };
  }

  return { valid: true, winnerSide: scoreA > scoreB ? 'a' : 'b' };
}

// ---------------------------------------------------------------------------
// 5. calculateMlbStandings (3-2-1-0 points + 5-tier MLB tie-breaker)
// ---------------------------------------------------------------------------
export interface MlbStandingTeamInput {
  id: string;
  name: string;
  seed?: number | null;
}

export interface MlbStandingSubMatchInput {
  id?: string;
  parentMatchId: string;
  slotOrder: number;
  subCode: string;
  isTiebreaker?: boolean;
  status: TeamBattleSubMatchStatus | string;
  scoreA: number;
  scoreB: number;
  winnerSide?: MlbSide | null;
}

export interface MlbStandingParentMatchInput {
  id: string;
  groupId?: string | null;
  team1Id: string | null;
  team2Id: string | null;
  winnerId?: string | null;
  status: string;
  standingsPointsA?: number | null;
  standingsPointsB?: number | null;
  resolvedByDreambreaker?: boolean;
  isGroupTiebreaker?: boolean;
}

export interface MlbStandingRow {
  rank: number;
  teamId: string;
  teamName: string;
  seed: number | null;
  matchesPlayed: number;
  matchesWon: number;
  matchesLost: number;
  regulationWins: number;
  dreambreakerWins: number;
  dreambreakerLosses: number;
  regulationLosses: number;
  gamesWon: number;
  gamesLost: number;
  gameDiff: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  standingsPoints: number;
  needsPlayoffOrDraw: boolean;
  tieBreakNote: string | null;
}

interface MlbPairwiseStat {
  wins: number;
  gameDiff: number;
  pointDiff: number;
}

function isDoneSubStatus(status: string): boolean {
  return status === 'confirmed' || status === 'walkover';
}

function resolveSubWinnerSide(sm: MlbStandingSubMatchInput): MlbSide | null {
  if (!isDoneSubStatus(sm.status)) return null;
  if (sm.winnerSide === 'a' || sm.winnerSide === 'b') return sm.winnerSide;
  if (sm.scoreA > sm.scoreB) return 'a';
  if (sm.scoreB > sm.scoreA) return 'b';
  return null;
}

export function calculateMlbStandings(
  teams: MlbStandingTeamInput[],
  parentMatches: MlbStandingParentMatchInput[],
  subMatches: MlbStandingSubMatchInput[],
  config: MlbMlpConfig = DEFAULT_MLB_MLP_PRO_CONFIG,
): MlbStandingRow[] {
  const ptsCfg = config.standings_points ?? DEFAULT_MLB_STANDINGS_POINTS;

  const statsMap = new Map<string, MlbStandingRow>();
  const h2hMap = new Map<string, Map<string, MlbPairwiseStat>>();

  for (const t of teams) {
    statsMap.set(t.id, {
      rank: 1,
      teamId: t.id,
      teamName: t.name,
      seed: t.seed ?? null,
      matchesPlayed: 0,
      matchesWon: 0,
      matchesLost: 0,
      regulationWins: 0,
      dreambreakerWins: 0,
      dreambreakerLosses: 0,
      regulationLosses: 0,
      gamesWon: 0,
      gamesLost: 0,
      gameDiff: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      standingsPoints: 0,
      needsPlayoffOrDraw: false,
      tieBreakNote: null,
    });
    h2hMap.set(t.id, new Map());
  }

  const subsByParent = new Map<string, MlbStandingSubMatchInput[]>();
  for (const sm of subMatches) {
    const arr = subsByParent.get(sm.parentMatchId) ?? [];
    arr.push(sm);
    subsByParent.set(sm.parentMatchId, arr);
  }

  for (const pm of parentMatches) {
    if (pm.isGroupTiebreaker) continue;
    if (!pm.team1Id || !pm.team2Id) continue;
    const rowA = statsMap.get(pm.team1Id);
    const rowB = statsMap.get(pm.team2Id);
    if (!rowA || !rowB) continue;

    const pSubs = subsByParent.get(pm.id) ?? [];
    let regWinsA = 0;
    let regWinsB = 0;
    let parentPointDiffA = 0;
    let dbWinnerSide: MlbSide | null = null;
    let matchGamesA = 0;
    let matchGamesB = 0;

    for (const sm of pSubs) {
      if (!isDoneSubStatus(sm.status)) continue;
      const w = resolveSubWinnerSide(sm);
      if (!w) continue;

      rowA.pointsFor += sm.scoreA;
      rowA.pointsAgainst += sm.scoreB;
      rowB.pointsFor += sm.scoreB;
      rowB.pointsAgainst += sm.scoreA;
      parentPointDiffA += sm.scoreA - sm.scoreB;

      if (w === 'a') {
        rowA.gamesWon += 1;
        rowB.gamesLost += 1;
        matchGamesA += 1;
      } else {
        rowB.gamesWon += 1;
        rowA.gamesLost += 1;
        matchGamesB += 1;
      }

      if (sm.isTiebreaker || sm.subCode.toUpperCase() === 'DREAMBREAKER') {
        dbWinnerSide = w;
      } else {
        if (w === 'a') regWinsA += 1;
        else regWinsB += 1;
      }
    }

    // Derive winner & resolution mode cleanly from explicit DB fields OR sub-matches
    let winnerSide: MlbSide | null =
      pm.winnerId === pm.team1Id
        ? 'a'
        : pm.winnerId === pm.team2Id
          ? 'b'
          : null;
    let isDreambreaker = Boolean(pm.resolvedByDreambreaker || dbWinnerSide !== null);

    if (!winnerSide) {
      if (dbWinnerSide) {
        winnerSide = dbWinnerSide;
        isDreambreaker = true;
      } else if (regWinsA >= 3 || (regWinsA + regWinsB === 4 && regWinsA > regWinsB)) {
        winnerSide = 'a';
        isDreambreaker = false;
      } else if (regWinsB >= 3 || (regWinsA + regWinsB === 4 && regWinsB > regWinsA)) {
        winnerSide = 'b';
        isDreambreaker = false;
      }
    }

    const parentDone =
      pm.status === 'completed' || pm.status === 'walkover' || winnerSide !== null;
    if (!parentDone || !winnerSide) continue;

    rowA.matchesPlayed += 1;
    rowB.matchesPlayed += 1;

    const h2hAtoB = h2hMap.get(pm.team1Id)!.get(pm.team2Id) ?? {
      wins: 0,
      gameDiff: 0,
      pointDiff: 0,
    };
    const h2hBtoA = h2hMap.get(pm.team2Id)!.get(pm.team1Id) ?? {
      wins: 0,
      gameDiff: 0,
      pointDiff: 0,
    };

    h2hAtoB.gameDiff += matchGamesA - matchGamesB;
    h2hAtoB.pointDiff += parentPointDiffA;
    h2hBtoA.gameDiff += matchGamesB - matchGamesA;
    h2hBtoA.pointDiff -= parentPointDiffA;

    const explicitPtsA =
      typeof pm.standingsPointsA === 'number' ? pm.standingsPointsA : null;
    const explicitPtsB =
      typeof pm.standingsPointsB === 'number' ? pm.standingsPointsB : null;

    if (winnerSide === 'a') {
      rowA.matchesWon += 1;
      rowB.matchesLost += 1;
      h2hAtoB.wins += 1;
      if (isDreambreaker) {
        rowA.dreambreakerWins += 1;
        rowB.dreambreakerLosses += 1;
        rowA.standingsPoints += explicitPtsA ?? ptsCfg.dreambreaker_win;
        rowB.standingsPoints += explicitPtsB ?? ptsCfg.dreambreaker_loss;
      } else {
        rowA.regulationWins += 1;
        rowB.regulationLosses += 1;
        rowA.standingsPoints += explicitPtsA ?? ptsCfg.regulation_win;
        rowB.standingsPoints += explicitPtsB ?? ptsCfg.regulation_loss;
      }
    } else {
      rowB.matchesWon += 1;
      rowA.matchesLost += 1;
      h2hBtoA.wins += 1;
      if (isDreambreaker) {
        rowB.dreambreakerWins += 1;
        rowA.dreambreakerLosses += 1;
        rowB.standingsPoints += explicitPtsB ?? ptsCfg.dreambreaker_win;
        rowA.standingsPoints += explicitPtsA ?? ptsCfg.dreambreaker_loss;
      } else {
        rowB.regulationWins += 1;
        rowA.regulationLosses += 1;
        rowB.standingsPoints += explicitPtsB ?? ptsCfg.regulation_win;
        rowA.standingsPoints += explicitPtsA ?? ptsCfg.regulation_loss;
      }
    }

    h2hMap.get(pm.team1Id)!.set(pm.team2Id, h2hAtoB);
    h2hMap.get(pm.team2Id)!.set(pm.team1Id, h2hBtoA);
  }

  for (const row of statsMap.values()) {
    row.gameDiff = row.gamesWon - row.gamesLost;
    row.pointDiff = row.pointsFor - row.pointsAgainst;
  }

  const allRows = Array.from(statsMap.values());

  // Group into exact buckets on Tiers 1-4: standingsPoints, matchesWon, gameDiff, pointDiff
  const bucketKey = (r: MlbStandingRow) =>
    `${r.standingsPoints}|${r.matchesWon}|${r.gameDiff}|${r.pointDiff}`;

  allRows.sort((a, b) => {
    if (b.standingsPoints !== a.standingsPoints) {
      return b.standingsPoints - a.standingsPoints;
    }
    if (b.matchesWon !== a.matchesWon) return b.matchesWon - a.matchesWon;
    if (b.gameDiff !== a.gameDiff) return b.gameDiff - a.gameDiff;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    return 0;
  });

  // Tier 5: Head-to-Head resolution within each tied bucket
  const finalOrdered: MlbStandingRow[] = [];
  let cursor = 0;
  while (cursor < allRows.length) {
    const key = bucketKey(allRows[cursor]!);
    let end = cursor + 1;
    while (end < allRows.length && bucketKey(allRows[end]!) === key) {
      end += 1;
    }

    const bucket = allRows.slice(cursor, end);
    if (bucket.length === 1) {
      finalOrdered.push(bucket[0]!);
    } else {
      const bucketIds = new Set(bucket.map((r) => r.teamId));
      const h2hStats = new Map<string, MlbPairwiseStat>();
      for (const r of bucket) {
        const oppMap = h2hMap.get(r.teamId);
        let wins = 0;
        let gDiff = 0;
        let pDiff = 0;
        if (oppMap) {
          for (const [oppId, stat] of oppMap.entries()) {
            if (!bucketIds.has(oppId)) continue;
            wins += stat.wins;
            gDiff += stat.gameDiff;
            pDiff += stat.pointDiff;
          }
        }
        h2hStats.set(r.teamId, { wins, gameDiff: gDiff, pointDiff: pDiff });
      }

      bucket.sort((a, b) => {
        const ha = h2hStats.get(a.teamId)!;
        const hb = h2hStats.get(b.teamId)!;
        if (hb.wins !== ha.wins) return hb.wins - ha.wins;
        if (hb.gameDiff !== ha.gameDiff) return hb.gameDiff - ha.gameDiff;
        if (hb.pointDiff !== ha.pointDiff) return hb.pointDiff - ha.pointDiff;
        return (a.seed ?? 9999) - (b.seed ?? 9999) || a.teamId.localeCompare(b.teamId);
      });

      const subKey = (r: MlbStandingRow) => {
        const h = h2hStats.get(r.teamId)!;
        return `${h.wins}|${h.gameDiff}|${h.pointDiff}`;
      };
      const subCounts = new Map<string, number>();
      for (const r of bucket) {
        const sk = subKey(r);
        subCounts.set(sk, (subCounts.get(sk) ?? 0) + 1);
      }

      for (const r of bucket) {
        const hasActivity = r.matchesPlayed > 0;
        if (hasActivity && (subCounts.get(subKey(r)) ?? 0) > 1) {
          r.needsPlayoffOrDraw = true;
          r.tieBreakNote = 'Bằng mọi chỉ số — Cần bốc thăm hoặc đấu phân hạng';
        }
        finalOrdered.push(r);
      }
    }

    cursor = end;
  }

  for (let i = 0; i < finalOrdered.length; i++) {
    finalOrdered[i]!.rank = i + 1;
  }

  return finalOrdered;
}
