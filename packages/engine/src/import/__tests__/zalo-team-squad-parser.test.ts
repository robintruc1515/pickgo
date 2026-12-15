import { describe, expect, it } from 'vitest';
import {
  looksLikeZaloTeamSquadLine,
  parseZaloTeamSquadList,
  type TeamSquadDirectoryEntry,
} from '../zalo-team-squad-parser.js';

const MOCK_CLUB_DIR: TeamSquadDirectoryEntry[] = [
  {
    playerId: 'p-hung',
    userId: 'u-hung',
    displayName: 'Hưng HD',
    gender: 'male',
  },
  {
    playerId: 'p-xinh',
    userId: 'u-xinh',
    displayName: 'Xinh Mini',
    gender: 'female',
  },
  {
    playerId: 'p-kien',
    userId: null,
    displayName: 'Kiên',
    gender: 'male',
  },
];

describe('parseZaloTeamSquadList', () => {
  it('parses the exact real sample "4 mèo:Hưng HD, Cao Nhũ My 87 , Xinh mini ,Đức CX" accurately', () => {
    const raw = '4 mèo:Hưng HD, Cao Nhũ My 87 , Xinh mini ,Đức CX';
    expect(looksLikeZaloTeamSquadLine(raw)).toBe(true);

    const res = parseZaloTeamSquadList(raw, MOCK_CLUB_DIR, {
      minPlayers: 4,
      maxPlayers: 4,
      requireBalancedGender: true,
    });

    expect(res.squads).toHaveLength(1);
    const squad = res.squads[0]!;
    expect(squad.teamName).toBe('4 mèo');
    expect(squad.dressCodeNote).toBeNull();
    expect(squad.isValidCount).toBe(true);
    expect(squad.members).toHaveLength(4);

    expect(squad.members[0]!.cleanName).toBe('Hưng HD');
    expect(squad.members[0]!.role).toBe('captain');
    expect(squad.members[0]!.matchStatus).toBe('matched_club');
    expect(squad.members[0]!.matchedPlayerId).toBe('p-hung');
    expect(squad.members[0]!.matchedUserId).toBe('u-hung');
    expect(squad.members[0]!.gender).toBe('male');

    expect(squad.members[1]!.cleanName).toBe('Cao Nhũ My 87');
    expect(squad.members[1]!.role).toBe('member');
    expect(squad.members[1]!.matchStatus).toBe('new_ghost');

    expect(squad.members[2]!.cleanName).toBe('Xinh mini');
    expect(squad.members[2]!.role).toBe('member');
    expect(squad.members[2]!.matchStatus).toBe('matched_club');
    expect(squad.members[2]!.matchedPlayerName).toBe('Xinh Mini');
    expect(squad.members[2]!.gender).toBe('female');

    expect(squad.members[3]!.cleanName).toBe('Đức CX');
    expect(squad.members[3]!.role).toBe('member');
    expect(squad.members[3]!.matchStatus).toBe('new_ghost');

    expect(res.matchedClubCount).toBe(2);
    expect(res.newGhostCount).toBe(2);
  });

  it('preserves hyphens inside names, extracts dress code, numbered prefixes, phones, and explicit gender tags', () => {
    const raw = [
      'Danh sách đăng ký Team Battle:',
      '1. Gáy từ từ (Đỏ): Chiến - Tùng (Nam), Chiến Huỳnh Văn (Nam), Úu Lan (Nữ), Hiền ANC (Nữ)',
      '2) WIN： Hoàng Nam (Nam) 0901234567, Thực (Nam), Lan (Nữ), Huyền (Nữ)',
    ].join('\n');

    const res = parseZaloTeamSquadList(raw, MOCK_CLUB_DIR, {
      minPlayers: 4,
      maxPlayers: 4,
      requireBalancedGender: true,
    });

    expect(res.ignoredLines).toEqual(['Danh sách đăng ký Team Battle:']);
    expect(res.squads).toHaveLength(2);

    const s1 = res.squads[0]!;
    expect(s1.teamName).toBe('Gáy từ từ');
    expect(s1.dressCodeNote).toBe('Đỏ');
    expect(s1.members.map((m) => m.cleanName)).toEqual([
      'Chiến - Tùng',
      'Chiến Huỳnh Văn',
      'Úu Lan',
      'Hiền ANC',
    ]);
    expect(s1.isValidGender).toBe(true);
    expect(s1.warnings).toHaveLength(0);

    const s2 = res.squads[1]!;
    expect(s2.teamName).toBe('WIN');
    expect(s2.members[0]!.cleanName).toBe('Hoàng Nam');
    expect(s2.members[0]!.phone).toBe('0901234567');
    expect(s2.members[0]!.gender).toBe('male');
    expect(s2.isValidGender).toBe(true);
  });

  it('supports MLB 6-player squads and detects intra-squad & cross-squad duplicate names', () => {
    const raw = [
      'MLB Alpha: Kiên (Nam), Hùng (Nam), Bảo (Nam), My (Nữ), Thảo (Nữ), Linh (Nữ)',
      'MLB Beta: Kiên (Nam), Long (Nam), Hà (Nữ), Hà (Nữ)',
    ].join('\n');

    const res = parseZaloTeamSquadList(raw, MOCK_CLUB_DIR, {
      minPlayers: 4,
      maxPlayers: 6,
      minMale: 2,
      maxMale: 3,
      minFemale: 2,
      maxFemale: 3,
      requireBalancedGender: true,
    });

    expect(res.squads).toHaveLength(2);
    expect(res.squads[0]!.isValidCount).toBe(true);
    expect(res.squads[0]!.isValidGender).toBe(true);
    expect(res.squads[0]!.members).toHaveLength(6);

    expect(res.squads[1]!.members[0]!.duplicateAcrossInput).toBe(true);
    expect(res.squads[1]!.members[3]!.duplicateInSquad).toBe(true);
    expect(res.duplicateWarningCount).toBeGreaterThanOrEqual(2);
    expect(res.squads[1]!.warnings.length).toBeGreaterThanOrEqual(2);
  });
});
