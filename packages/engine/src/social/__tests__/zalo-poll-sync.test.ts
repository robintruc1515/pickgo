import { describe, expect, it } from 'vitest';
import {
  formatSocialSessionSummaryForZalo,
  inferSkillTierFromZaloOptionLabel,
  mergeAndMatchZaloPollVoters,
  parseZaloPollTextInput,
  suggestCourtTierOverridesFromZaloCandidates,
} from '../zalo-poll-sync.js';

describe('zalo-poll-sync engine', () => {
  it('maps Vietnamese Zalo skill labels to 4 metal-paddle tiers accurately', () => {
    expect(inferSkillTierFromZaloOptionLabel('12h-15h (2.1-2.6)').tier).toBe(2);
    expect(inferSkillTierFromZaloOptionLabel('12h-15h 💪2.7++').tier).toBe(3);
    expect(inferSkillTierFromZaloOptionLabel('Sân nâng cao 3.5+').tier).toBe(4);
    expect(inferSkillTierFromZaloOptionLabel('Newbie / sơ cấp').tier).toBe(1);
    expect(inferSkillTierFromZaloOptionLabel('≤ 2.2 mới chơi').tier).toBe(1);
    expect(inferSkillTierFromZaloOptionLabel('Nhóm giao lưu chiều').tier).toBe(2);
  });

  it('parses Social 365 chiều 26/12 text and extracts date & time range', () => {
    const raw = `Social 365 chiều 26/12!!!
12h-15h (2.1-2.6)
1. Nguyễn Hùng 10:25
2. Thu Hiền (đã ck)
3. Minh Tuấn
4. Lan Anh
5. Hoàng Nam
6. Bảo Trâm
7. Quốc Huy
8. Phương Thảo
12h-15h 💪2.7++
1. Nguyễn Hùng
2. Minh Tuấn
3. Hoàng Nam
4. Đức Anh
5. Quang Khải`;

    const parsed = parseZaloPollTextInput(raw, 2026);
    expect(parsed.suggestedTitle).toContain('Social 365 chiều 26/12');
    expect(parsed.suggestedDate).toBe('2026-12-26');
    expect(parsed.suggestedStartTime).toBe('12:00');
    expect(parsed.suggestedEndTime).toBe('15:00');
    expect(parsed.isOverviewOnlyWithoutVoterNames).toBe(false);
    expect(parsed.options).toHaveLength(2);
    expect(parsed.options[0].voters).toHaveLength(8);
    expect(parsed.options[1].voters).toHaveLength(5);
    expect(parsed.options[0].voters[0]).toBe('Nguyễn Hùng');
    expect(parsed.options[0].voters[1]).toBe('Thu Hiền');
  });

  it('deduplicates 3 overlapping multi-vote players into 10 unique flexible candidates', () => {
    const options = [
      {
        label: '12h-15h (2.1-2.6)',
        voters: [
          'Nguyễn Hùng',
          'Thu Hiền',
          'Minh Tuấn',
          'Lan Anh',
          'Hoàng Nam',
          'Bảo Trâm',
          'Quốc Huy',
          'Phương Thảo',
        ],
      },
      {
        label: '12h-15h 2.7++',
        voters: ['Nguyễn Hùng', 'Minh Tuấn', 'Hoàng Nam', 'Đức Anh', 'Quang Khải'],
      },
    ];

    const merged = mergeAndMatchZaloPollVoters(options, [], []);
    expect(merged.candidates).toHaveLength(10);
    expect(merged.insertNewCount).toBe(10);
    expect(merged.flexibleCount).toBe(3);
    expect(merged.alreadyInSessionCount).toBe(0);

    const hung = merged.candidates.find((c) => c.displayName === 'Nguyễn Hùng');
    expect(hung?.isFlexibleTier).toBe(true);
    expect(hung?.votedOptionLabels).toEqual(['12h-15h (2.1-2.6)', '12h-15h 2.7++']);
    expect(hung?.skillTier).toBe(3); // higher of tier 2 and tier 3

    const hien = merged.candidates.find((c) => c.displayName === 'Thu Hiền');
    expect(hien?.isFlexibleTier).toBe(false);
    expect(hien?.skillTier).toBe(2);
  });

  it('prioritizes PickGo verified club member tier over Zalo option label', () => {
    const options = [{ label: '12h-15h (2.1-2.6)', voters: ['Nguyen Hung'] }];
    const roster = [
      {
        userId: 'user-1',
        playerId: 'player-1',
        displayName: 'Nguyễn Hùng',
        gender: 'male',
        skillTier: 4 as const,
      },
    ];

    const merged = mergeAndMatchZaloPollVoters(options, roster, []);
    expect(merged.candidates[0]).toMatchObject({
      displayName: 'Nguyễn Hùng',
      matchedUserId: 'user-1',
      matchedPlayerId: 'player-1',
      isGuest: false,
      skillTier: 4,
      tierSource: 'pickgo_profile',
    });
  });

  it('marks 10 existing entries as already_in_session and only 4 newcomers as insert_new on re-sync', () => {
    const existing = Array.from({ length: 10 }, (_, i) => ({
      id: `entry-${i}`,
      display_name: `VĐV ${i + 1}`,
      zalo_display_name: `VĐV ${i + 1}`,
      checkin_status: 'checked_in',
    }));

    const options = [
      {
        label: '12h-15h (2.1-2.6)',
        voters: Array.from({ length: 14 }, (_, i) => `VĐV ${i + 1}`),
      },
    ];

    const merged = mergeAndMatchZaloPollVoters(options, [], existing);
    expect(merged.alreadyInSessionCount).toBe(10);
    expect(merged.insertNewCount).toBe(4);
    expect(merged.candidates.filter((c) => c.syncAction === 'already_in_session')).toHaveLength(10);
    expect(merged.candidates.filter((c) => c.syncAction === 'insert_new')).toHaveLength(4);
  });

  it('supports customOptionTierMap override for batch remapping', () => {
    const options = [{ label: 'Ca sáng vui vẻ', voters: ['Anh An'] }];
    const merged = mergeAndMatchZaloPollVoters(options, [], [], { 'Ca sáng vui vẻ': 4 });
    expect(merged.candidates[0].skillTier).toBe(4);
  });

  it('detects overview-only Zalo poll text without voter names', () => {
    const raw = `Social 365 chiều 26/12
12h-15h (2.1-2.6)
8 người bình chọn
12h-15h 2.7++
5 người bình chọn`;
    const parsed = parseZaloPollTextInput(raw, 2026);
    expect(parsed.isOverviewOnlyWithoutVoterNames).toBe(true);
    expect(parsed.options).toHaveLength(2);
    expect(parsed.options[0].voteCountShown).toBe(8);
  });

  it('parses 17h-22h evening time ranges accurately', () => {
    const parsed = parseZaloPollTextInput('Xé vé tối 17h-22h ngày 27/12\n1. Minh\n2. Nam', 2026);
    expect(parsed.suggestedStartTime).toBe('17:00');
    expect(parsed.suggestedEndTime).toBe('22:00');
    expect(parsed.suggestedDate).toBe('2026-12-27');
  });

  it('formats Zalo broadcast summary grouped by tier with pickgo.live link', () => {
    const msg = formatSocialSessionSummaryForZalo(
      {
        title: 'Social 365 chiều 26/12',
        session_date: '2026-12-26',
        start_time: '12:00:00',
        end_time: '15:00:00',
        max_players: 16,
      },
      [
        { display_name: 'Thu Hiền', skill_tier: 2, payment_status: 'paid' },
        { display_name: 'Nguyễn Hùng', skill_tier: 3, is_flexible_tier: true },
      ],
      'https://pickgo.live/social/social-365',
    );
    expect(msg).toContain('Social 365 chiều 26/12');
    expect(msg).toContain('Vợt Bạc (1)');
    expect(msg).toContain('Vợt Vàng (1)');
    expect(msg).toContain('🔀');
    expect(msg).toContain('https://pickgo.live/social/social-365');
  });

  it('suggests court tier overrides when courts >= 2 and both low/high tiers exist', () => {
    const overrides = suggestCourtTierOverridesFromZaloCandidates(
      [
        { id: 'c1', court_number: 1 },
        { id: 'c2', court_number: 2 },
        { id: 'c3', court_number: 3 },
        { id: 'c4', court_number: 4 },
      ],
      [{ skillTier: 2 }, { skillTier: 3 }],
    );
    expect(overrides.c1.min_tier).toBe(1);
    expect(overrides.c1.max_tier).toBe(2);
    expect(overrides.c3.min_tier).toBe(3);
    expect(overrides.c4.max_tier).toBe(4);
  });
});
