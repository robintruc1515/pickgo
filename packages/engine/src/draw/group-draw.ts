import { deterministicShuffle } from './blacklist-pair-draw.js';
import { normalizeSkillTier } from './partner-draw.js';
import { generateSeedOrder, nextPowerOfTwo } from '../formats/knockout.js';

export type GroupDrawRule = 'open_random' | 'pot_seeding' | 'balanced_club_guard';

export interface GroupDrawTeamInput {
  id: string;
  name: string;
  seed?: number | null;
  isSeeded?: boolean;
  clubId?: string | null;
  skillTier?: string | number | null;
  skillWeight?: number | null;
  avatars?: (string | null)[];
}

export interface GroupDrawAssignedTeam extends GroupDrawTeamInput {
  slotCode: string;
  potNumber: number;
  groupCode: string;
}

export interface GroupDrawGroup {
  code: string;
  name: string;
  displayOrder: number;
  teams: GroupDrawAssignedTeam[];
}

export interface GroupDrawPotEntry {
  potNumber: number;
  label: string;
  teamIds: string[];
}

export interface KnockoutDrawSlot {
  slotIndex: number;
  slotCode: string;
  wing: 'left' | 'right';
  team: GroupDrawTeamInput | null;
  isBye: boolean;
}

export interface GroupDrawInput {
  teams: GroupDrawTeamInput[];
  format: 'rr_to_ko' | 'knockout';
  groupCount?: number;
  rule: GroupDrawRule;
  rngSeed: string;
}

export interface GroupDrawOutput {
  format: 'rr_to_ko' | 'knockout';
  ruleUsed: GroupDrawRule;
  rngSeed: string;
  groupCount: number;
  groups: GroupDrawGroup[];
  bracketSlots: KnockoutDrawSlot[];
  potBreakdown: GroupDrawPotEntry[];
  decoyGroupCodes: Record<string, string>;
}

const GROUP_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function getGroupCode(index: number): string {
  return GROUP_ALPHABET[index] ?? `G${index + 1}`;
}

function resolveTeamWeight(team: GroupDrawTeamInput): number {
  if (typeof team.skillWeight === 'number' && Number.isFinite(team.skillWeight)) {
    return team.skillWeight;
  }
  if (typeof team.skillTier === 'number' && Number.isFinite(team.skillTier)) {
    return team.skillTier;
  }
  if (typeof team.skillTier === 'string' && team.skillTier.trim().length > 0) {
    const raw = team.skillTier.trim().toLowerCase();
    if (raw === 'tier_1') return 1;
    if (raw === 'tier_2') return 2;
    if (raw === 'tier_3') return 3;
    if (raw === 'tier_4') return 4;
    const tier = normalizeSkillTier(team.skillTier);
    const weights: Record<string, number> = { newbie: 1, intermediate: 2, strong: 3, advanced: 4, pro: 5 };
    return weights[tier] ?? 2;
  }
  if (typeof team.seed === 'number' && Number.isFinite(team.seed) && team.seed > 0) {
    return Math.max(1, 1000 - team.seed);
  }
  return 2;
}

function buildDecoyMap(groups: GroupDrawGroup[], rngSeed: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (groups.length <= 1) {
    for (const g of groups) {
      for (const t of g.teams) {
        result[t.id] = g.code;
      }
    }
    return result;
  }

  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]!;
    for (const t of g.teams) {
      const otherCodes = groups.filter((o) => o.code !== g.code).map((o) => o.code);
      const shuffled = deterministicShuffle(otherCodes, `${rngSeed}:decoy:${t.id}`);
      result[t.id] = shuffled[0] ?? groups[(gi + 1) % groups.length]!.code;
    }
  }
  return result;
}

function countClubCollisions(group: GroupDrawAssignedTeam[], clubId: string | null | undefined, ignoreId?: string): number {
  if (!clubId) return 0;
  let count = 0;
  for (const t of group) {
    if (t.id !== ignoreId && t.clubId === clubId) {
      count += 1;
    }
  }
  return count;
}

export function generateGroupDraw(input: GroupDrawInput): GroupDrawOutput {
  const { teams, format, rule, rngSeed } = input;
  if (teams.length < 2) {
    throw new Error('Cần ít nhất 2 đội để thực hiện bốc thăm.');
  }

  // Knockout-only mode: assign teams into deterministic bracket slots
  if (format === 'knockout') {
    const bracketSize = nextPowerOfTwo(teams.length);
    const seedOrder = generateSeedOrder(bracketSize);
    const seeded = teams
      .filter((t) => t.isSeeded || (t.seed !== null && t.seed !== undefined && t.seed > 0))
      .sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999));
    const unseeded = deterministicShuffle(
      teams.filter((t) => !seeded.some((s) => s.id === t.id)),
      `${rngSeed}:ko-unseeded`,
    );

    const orderedPool: (GroupDrawTeamInput | null)[] = new Array(bracketSize).fill(null);
    for (let i = 0; i < seeded.length && i < bracketSize; i++) {
      orderedPool[i] = seeded[i]!;
    }
    let uIdx = 0;
    for (let i = seeded.length; i < bracketSize; i++) {
      orderedPool[i] = uIdx < unseeded.length ? unseeded[uIdx++]! : null;
    }

    const bracketSlots: KnockoutDrawSlot[] = [];
    const half = bracketSize / 2;
    const decoyGroupCodes: Record<string, string> = {};

    for (let i = 0; i < bracketSize; i++) {
      const seedPos = seedOrder[i]! - 1;
      const team = orderedPool[seedPos] ?? null;
      const wing: 'left' | 'right' = i < half ? 'left' : 'right';
      const slotCode = wing === 'left' ? `TRÁI-${i + 1}` : `PHẢI-${i - half + 1}`;
      bracketSlots.push({
        slotIndex: i,
        slotCode,
        wing,
        team,
        isBye: team === null,
      });
      if (team) {
        decoyGroupCodes[team.id] = wing === 'left' ? 'NHÁNH DƯỚI' : 'NHÁNH TRÊN';
      }
    }

    return {
      format,
      ruleUsed: rule,
      rngSeed,
      groupCount: 0,
      groups: [],
      bracketSlots,
      potBreakdown: [
        ...(seeded.length > 0
          ? [{ potNumber: 1, label: 'Hạt giống', teamIds: seeded.map((t) => t.id) }]
          : []),
        { potNumber: seeded.length > 0 ? 2 : 1, label: 'Quay ngẫu nhiên', teamIds: unseeded.map((t) => t.id) },
      ],
      decoyGroupCodes,
    };
  }

  // rr_to_ko Group Draw
  const requestedGroupCount = Math.max(2, input.groupCount ?? 2);
  if (teams.length < requestedGroupCount * 2) {
    throw new Error(
      `Cần tối thiểu ${requestedGroupCount * 2} đội để chia thành ${requestedGroupCount} bảng đấu (hiện có ${teams.length} đội).`,
    );
  }
  const groupCount = requestedGroupCount;
  const groups: GroupDrawGroup[] = Array.from({ length: groupCount }, (_, i) => ({
    code: getGroupCode(i),
    name: `Bảng ${getGroupCode(i)}`,
    displayOrder: i + 1,
    teams: [],
  }));
  const potBreakdown: GroupDrawPotEntry[] = [];

  if (rule === 'open_random') {
    const shuffled = deterministicShuffle(teams, `${rngSeed}:open`);
    potBreakdown.push({
      potNumber: 1,
      label: 'Tất cả đội (Ngẫu nhiên)',
      teamIds: shuffled.map((t) => t.id),
    });

    shuffled.forEach((team, idx) => {
      const gi = idx % groupCount;
      const g = groups[gi]!;
      g.teams.push({
        ...team,
        groupCode: g.code,
        potNumber: 1,
        slotCode: `${g.code}${g.teams.length + 1}`,
      });
    });
  } else if (rule === 'pot_seeding') {
    const explicitSeeded = teams
      .filter((t) => t.isSeeded || (t.seed !== null && t.seed !== undefined && t.seed <= groupCount))
      .sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999));
    const pot1 = deterministicShuffle(explicitSeeded.slice(0, groupCount), `${rngSeed}:pot1`);
    const remaining = teams.filter((t) => !pot1.some((p) => p.id === t.id));

    // Split remaining into pots of size groupCount
    const pots: GroupDrawTeamInput[][] = [];
    if (pot1.length > 0) pots.push(pot1);

    const remainingSorted = [...remaining].sort((a, b) => resolveTeamWeight(b) - resolveTeamWeight(a));
    for (let i = 0; i < remainingSorted.length; i += groupCount) {
      const potNum = pots.length + 1;
      const slice = deterministicShuffle(
        remainingSorted.slice(i, i + groupCount),
        `${rngSeed}:pot${potNum}`,
      );
      pots.push(slice);
    }

    pots.forEach((pot, pIdx) => {
      const potNumber = pIdx + 1;
      potBreakdown.push({
        potNumber,
        label: potNumber === 1 && pot1.length > 0 ? 'Pot 1 (Hạt giống)' : `Pot ${potNumber}`,
        teamIds: pot.map((t) => t.id),
      });

      const reverse = pIdx % 2 === 1;
      pot.forEach((team, tIdx) => {
        const gi = reverse ? groupCount - 1 - (tIdx % groupCount) : tIdx % groupCount;
        const g = groups[gi]!;
        g.teams.push({
          ...team,
          groupCode: g.code,
          potNumber,
          slotCode: `${g.code}${g.teams.length + 1}`,
        });
      });
    });
  } else {
    // balanced_club_guard: snake distribution by skill band + club collision minimization
    const sortedBySkill = [...teams].sort((a, b) => resolveTeamWeight(b) - resolveTeamWeight(a));
    const bands: GroupDrawTeamInput[][] = [];
    for (let i = 0; i < sortedBySkill.length; i += groupCount) {
      const bandNum = bands.length + 1;
      bands.push(
        deterministicShuffle(
          sortedBySkill.slice(i, i + groupCount),
          `${rngSeed}:band${bandNum}`,
        ),
      );
    }

    bands.forEach((band, bIdx) => {
      const potNumber = bIdx + 1;
      potBreakdown.push({
        potNumber,
        label: `Nhóm trình ${potNumber}`,
        teamIds: band.map((t) => t.id),
      });

      const reverse = bIdx % 2 === 1;
      band.forEach((team, idx) => {
        const gi = reverse ? groupCount - 1 - idx : idx;
        const g = groups[gi]!;
        g.teams.push({
          ...team,
          groupCode: g.code,
          potNumber,
          slotCode: `${g.code}${g.teams.length + 1}`,
        });
      });
    });

    // Greedy swap within the same potNumber to minimize club collisions
    for (let bIdx = 0; bIdx < bands.length; bIdx++) {
      const potNumber = bIdx + 1;
      for (let gA = 0; gA < groupCount; gA++) {
        const teamAIdx = groups[gA]!.teams.findIndex((t) => t.potNumber === potNumber);
        if (teamAIdx === -1) continue;
        const teamA = groups[gA]!.teams[teamAIdx]!;
        const currentCollisionsA = countClubCollisions(groups[gA]!.teams, teamA.clubId, teamA.id);
        if (currentCollisionsA === 0) continue;

        for (let gB = 0; gB < groupCount; gB++) {
          if (gA === gB) continue;
          const teamBIdx = groups[gB]!.teams.findIndex((t) => t.potNumber === potNumber);
          if (teamBIdx === -1) continue;
          const teamB = groups[gB]!.teams[teamBIdx]!;

          const before =
            countClubCollisions(groups[gA]!.teams, teamA.clubId, teamA.id) +
            countClubCollisions(groups[gB]!.teams, teamB.clubId, teamB.id);
          const after =
            countClubCollisions(groups[gA]!.teams, teamB.clubId, teamA.id) +
            countClubCollisions(groups[gB]!.teams, teamA.clubId, teamB.id);

          if (after < before) {
            groups[gA]!.teams[teamAIdx] = {
              ...teamB,
              groupCode: groups[gA]!.code,
              slotCode: `${groups[gA]!.code}${teamAIdx + 1}`,
            };
            groups[gB]!.teams[teamBIdx] = {
              ...teamA,
              groupCode: groups[gB]!.code,
              slotCode: `${groups[gB]!.code}${teamBIdx + 1}`,
            };
            break;
          }
        }
      }
    }
  }

  return {
    format,
    ruleUsed: rule,
    rngSeed,
    groupCount,
    groups,
    bracketSlots: [],
    potBreakdown,
    decoyGroupCodes: buildDecoyMap(groups, rngSeed),
  };
}

export type PresetDrawMode = 'full' | 'partial';

export interface PresetSlotAssignment {
  groupCode: string;
  slotIndex: number;
  slotCode?: string;
  teamId: string;
}

export interface PresetGroupDrawInput {
  teams: GroupDrawTeamInput[];
  groupCount: number;
  presetMode: PresetDrawMode;
  slotAssignments: PresetSlotAssignment[];
  rngSeed: string;
  ruleUsed?: GroupDrawRule;
}

/**
 * Generates a GroupDrawOutput from a Super Admin pre-arranged preset (`full` or `partial`),
 * preserving decoy slot animations (`decoyGroupCodes`) and standard pot breakdown structure.
 */
export function generatePresetGroupDraw(input: PresetGroupDrawInput): GroupDrawOutput {
  const {
    teams,
    groupCount,
    presetMode,
    slotAssignments,
    rngSeed,
    ruleUsed = 'pot_seeding',
  } = input;

  if (!Number.isInteger(groupCount) || groupCount < 2 || groupCount > 16) {
    throw new Error('INVALID_GROUP_COUNT: Số bảng phải từ 2 đến 16.');
  }
  if (teams.length < groupCount * 2) {
    throw new Error(
      `INSUFFICIENT_TEAMS_FOR_GROUPS: Cần tối thiểu ${groupCount * 2} đội để chia ${groupCount} bảng.`,
    );
  }

  const teamById = new Map<string, GroupDrawTeamInput>();
  for (const t of teams) {
    teamById.set(t.id, t);
  }

  const validCodes = Array.from({ length: groupCount }, (_, i) => getGroupCode(i));
  const validCodeSet = new Set(validCodes);

  const seenTeams = new Set<string>();
  const seenSlots = new Set<string>();
  const pinnedByGroup = new Map<string, Array<{ team: GroupDrawTeamInput; slotIndex: number }>>();
  for (const code of validCodes) {
    pinnedByGroup.set(code, []);
  }

  for (const raw of slotAssignments) {
    const code = String(raw.groupCode ?? '').trim().toUpperCase();
    const slotIndex = Number(raw.slotIndex);
    const teamId = String(raw.teamId ?? '').trim();

    if (!validCodeSet.has(code)) {
      throw new Error(`INVALID_GROUP_CODE: Mã bảng "${raw.groupCode}" không hợp lệ cho ${groupCount} bảng.`);
    }
    if (!Number.isInteger(slotIndex) || slotIndex < 1) {
      throw new Error(`INVALID_SLOT_INDEX: Vị trí slot "${raw.slotIndex}" không hợp lệ.`);
    }
    const team = teamById.get(teamId);
    if (!team) {
      throw new Error(`TEAM_NOT_IN_EVENT: Đội "${teamId}" không thuộc danh sách hợp lệ.`);
    }
    if (seenTeams.has(teamId)) {
      throw new Error(`DUPLICATE_TEAM_IN_PRESET: Đội "${team.name}" bị xếp trùng hơn 1 bảng/vị trí.`);
    }
    const slotKey = `${code}:${slotIndex}`;
    if (seenSlots.has(slotKey)) {
      throw new Error(`DUPLICATE_SLOT_IN_PRESET: Ô ${code}${slotIndex} bị gán trùng.`);
    }
    seenTeams.add(teamId);
    seenSlots.add(slotKey);
    pinnedByGroup.get(code)!.push({ team, slotIndex });
  }

  const baseSize = Math.floor(teams.length / groupCount);
  const maxAllowedPerGroup = Math.ceil(teams.length / groupCount);
  let extraNeeded = teams.length % groupCount;

  if (presetMode === 'full') {
    if (seenTeams.size !== teams.length) {
      throw new Error(
        `INCOMPLETE_TEAM_ASSIGNMENTS: Chế độ sắp xếp toàn bộ yêu cầu đủ ${teams.length} đội (mới xếp ${seenTeams.size} đội).`,
      );
    }
    const sizes = validCodes.map((code) => pinnedByGroup.get(code)!.length);
    if (Math.max(...sizes) - Math.min(...sizes) > 1) {
      throw new Error('UNBALANCED_GROUP_SIZES: Chênh lệch sĩ số giữa các bảng không được vượt quá 1 đội.');
    }
  } else {
    for (const code of validCodes) {
      const pinnedCount = pinnedByGroup.get(code)!.length;
      if (pinnedCount > maxAllowedPerGroup) {
        throw new Error(
          `GROUP_CAPACITY_EXCEEDED: Bảng ${code} đã khóa ${pinnedCount} đội, vượt giới hạn ${maxAllowedPerGroup} đội/bảng.`,
        );
      }
    }
  }

  // Compute balanced target capacity per group respecting any pinned counts >= baseSize + 1
  const targetSizes = new Map<string, number>();
  for (const code of validCodes) {
    const pinnedCount = pinnedByGroup.get(code)!.length;
    if (pinnedCount > baseSize) {
      if (extraNeeded <= 0) {
        throw new Error('UNBALANCED_GROUP_SIZES: Số bảng có đội khóa vượt quá phần dư sĩ số cho phép.');
      }
      targetSizes.set(code, baseSize + 1);
      extraNeeded -= 1;
    } else {
      targetSizes.set(code, baseSize);
    }
  }
  for (const code of validCodes) {
    if (extraNeeded <= 0) break;
    if ((targetSizes.get(code) ?? baseSize) === baseSize) {
      targetSizes.set(code, baseSize + 1);
      extraNeeded -= 1;
    }
  }

  const remainingTeams = deterministicShuffle(
    teams.filter((t) => !seenTeams.has(t.id)),
    `${rngSeed}:preset-partial-fill`,
  );
  let remainingCursor = 0;

  const groups: GroupDrawGroup[] = validCodes.map((code, gIdx) => {
    const targetCap = presetMode === 'full' ? pinnedByGroup.get(code)!.length : (targetSizes.get(code) ?? baseSize);
    const pinnedList = [...(pinnedByGroup.get(code) ?? [])].sort((a, b) => a.slotIndex - b.slotIndex);

    let orderedTeams: GroupDrawAssignedTeam[];
    if (presetMode === 'full') {
      orderedTeams = pinnedList.map((entry, idx) => ({
        ...entry.team,
        groupCode: code,
        potNumber: idx + 1,
        slotCode: `${code}${idx + 1}`,
      }));
    } else {
      const slotMap = new Map<number, GroupDrawTeamInput>();
      const overflowPinned: Array<{ team: GroupDrawTeamInput; slotIndex: number }> = [];
      for (const entry of pinnedList) {
        if (entry.slotIndex >= 1 && entry.slotIndex <= targetCap && !slotMap.has(entry.slotIndex)) {
          slotMap.set(entry.slotIndex, entry.team);
        } else {
          overflowPinned.push(entry);
        }
      }

      const slots: Array<GroupDrawTeamInput | null> = Array.from({ length: targetCap }, (_, i) => {
        const sIdx = i + 1;
        return slotMap.get(sIdx) ?? null;
      });

      for (const extra of overflowPinned) {
        const emptyPos = slots.findIndex((s) => s === null);
        if (emptyPos !== -1) slots[emptyPos] = extra.team;
      }

      for (let i = 0; i < slots.length; i++) {
        if (slots[i] === null && remainingCursor < remainingTeams.length) {
          slots[i] = remainingTeams[remainingCursor++]!;
        }
      }

      orderedTeams = slots
        .filter((s): s is GroupDrawTeamInput => s !== null)
        .map((team, idx) => ({
          ...team,
          groupCode: code,
          potNumber: idx + 1,
          slotCode: `${code}${idx + 1}`,
        }));
    }

    return {
      code,
      name: `Bảng ${code}`,
      displayOrder: gIdx + 1,
      teams: orderedTeams,
    };
  });

  const maxSlots = Math.max(...groups.map((g) => g.teams.length));
  const potBreakdown: GroupDrawPotEntry[] = [];
  for (let sIdx = 0; sIdx < maxSlots; sIdx++) {
    const potNum = sIdx + 1;
    const potTeamIds = groups
      .map((g) => g.teams[sIdx]?.id)
      .filter((id): id is string => Boolean(id));
    if (potTeamIds.length > 0) {
      potBreakdown.push({
        potNumber: potNum,
        label: potNum === 1 && ruleUsed === 'pot_seeding' ? 'Pot 1 (Hạt giống)' : `Nhóm lượt ${potNum}`,
        teamIds: potTeamIds,
      });
    }
  }

  return {
    format: 'rr_to_ko',
    ruleUsed,
    rngSeed,
    groupCount,
    groups,
    bracketSlots: [],
    potBreakdown,
    decoyGroupCodes: buildDecoyMap(groups, rngSeed),
  };
}
