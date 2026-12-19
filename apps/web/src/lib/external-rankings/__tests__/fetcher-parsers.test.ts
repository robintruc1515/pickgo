import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  mergeRankingEntryPages,
  validateRankingSnapshotGuardrail,
} from '@tournament-os/engine';
import {
  inferIsoFromFlagUrl,
  parseDuprWebflowRankings,
  parsePpaWorldRscDivisions,
  parsePpaWpJsonRankings,
  parsePvnaWebPlayers,
  parseSportixPlayers,
  resolveVietnamGsoProvinceCode,
} from '../fetcher';

describe('external-rankings multi-source parsers', () => {
  it('parses PPA World RSC divisions JSON with headshots and caps cleanly at 50', () => {
    const menEntries = Array.from({ length: 55 }, (_, i) => ({
      rank: i + 1,
      slug: `player-${i + 1}`,
      name: `PPA Men ${i + 1}`,
      points: 17000 - i * 200,
      eventsPlayed: 30,
      country: 'United States',
      countryCode: 'us',
      image: `https://images.pickleball.com/profile-images/${i + 1}.png`,
      profileUrl: `/athletes/player-${i + 1}`,
    }));
    const payload = JSON.stringify({
      divisions: [
        { key: 'men', label: 'Men', entries: menEntries },
        {
          key: 'women',
          label: 'Women',
          entries: [
            { rank: 1, name: 'Anna Leigh Waters', points: 21000, countryCode: 'us', country: 'United States' },
            { rank: 2, name: 'Anna Bright', points: 16000, countryCode: 'us', country: 'United States' },
            { rank: 3, name: 'Catherine Parenteau', points: 15000, countryCode: 'ca', country: 'Canada' },
          ],
        },
      ],
    });
    const escaped = JSON.stringify(`42:${payload}`).slice(1, -1);
    const html = `<script>self.__next_f.push([1,"${escaped}"])</script>`;

    const map = parsePpaWorldRscDivisions(html, 50);
    expect(map.get('overall_men')).toHaveLength(50);
    expect(map.get('overall_men')![0]).toMatchObject({
      rank: 1,
      player_name: 'PPA Men 1',
      country_code: 'US',
      score_value: 17000,
      avatar_url: 'https://images.pickleball.com/profile-images/1.png',
    });
    expect(map.get('overall_women')).toHaveLength(3);
  });

  it('normalizes tied ranks from PPA WP-JSON into sequential unique ranks and infers ISO country codes', () => {
    const json = {
      success: true,
      data: {
        rankings: [
          {
            full_name: 'Anna Leigh Waters',
            slug: 'anna-leigh-waters',
            ranking: 1,
            tournaments_played: 15,
            points: 21600,
            flag_img: 'https://www.ppatour-asia.com/wp-content/uploads/2025/08/Flag_of_the_United_States.svg',
          },
          {
            full_name: 'Anna Bright',
            slug: 'anna-bright',
            ranking: 1,
            tournaments_played: 15,
            points: 21600,
            flag_img: 'https://www.ppatour-asia.com/wp-content/uploads/2025/08/Flag_of_Vietnam.svg',
          },
          {
            full_name: 'Tyra Hurricane Black',
            slug: 'tyra-hurricane-black',
            ranking: 3,
            tournaments_played: 14,
            points: 14900,
            flag_img: 'https://cdn.pickleball.com/circle-flags/au.svg',
          },
        ],
      },
    };
    const parsed = parsePpaWpJsonRankings(json, 'US', 50);
    expect(parsed.map((p) => p.rank)).toEqual([1, 2, 3]);
    expect(parsed[1]!.extra_meta).toMatchObject({ tied_rank: 1 });
    expect(parsed[1]!.country_code).toBe('VN');
    expect(parsed[2]!.country_code).toBe('AU');
    expect(inferIsoFromFlagUrl('https://cdn.pickleball.com/circle-flags/hk.svg')).toBe('HK');
  });

  it('sanitizes PVNA /api/webPlayers with ZERO PII leakage', () => {
    const pvnaJson = {
      success: true,
      data: {
        players: [
          {
            id: 'secret-id-1',
            name: 'Quang Dương',
            email: 'secret@example.com',
            phone: '+84900000001',
            cccd1: '012345678901',
            city: 'HCM',
            doubleScore: 5.0693,
            singleScore: 3.0,
            avatarUrl: 'https://firebasestorage.googleapis.com/v0/b/pvna-prod/o/1.jpg',
          },
          {
            id: 'secret-id-2',
            name: 'Trương Vinh Hiển',
            email: 'hien@example.com',
            phone: '+84900000002',
            city: 'TP.HCM',
            doubleScore: 4.8023,
            singleScore: 3.0,
          },
          {
            id: 'secret-id-3',
            name: 'Trịnh Linh Giang',
            city: 'Hà Nội',
            doubleScore: 4.75,
            singleScore: 3.0,
          },
        ],
      },
    };

    const rows = parsePvnaWebPlayers(pvnaJson, 'doubleScore', 50);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.score_value).toBe(5.069);
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('secret@example.com');
    expect(serialized).not.toContain('+84900000001');
    expect(serialized).not.toContain('012345678901');
  });

  it('parses DUPR Webflow ranking sections into doubles_men, doubles_women, singles_men, singles_women', () => {
    const buildSection = (prefix: string, base: number) =>
      `<div class="w-dyn-items">` +
      Array.from({ length: 4 }, (_, i) =>
        `<div class="heading-table name">${prefix} ${i + 1}</div><div class="heading-table right">${(base - i * 0.1).toFixed(3)}</div>`,
      ).join('') +
      `</div>`;

    const html =
      `<div class="w-dyn-items"></div>` +
      buildSection('MD', 7.0) +
      buildSection('WD', 6.9) +
      buildSection('MS', 6.6) +
      buildSection('WS', 6.5);

    const map = parseDuprWebflowRankings(html, 50);
    expect(map.get('doubles_men')).toHaveLength(4);
    expect(map.get('doubles_women')).toHaveLength(4);
    expect(map.get('singles_men')).toHaveLength(4);
    expect(map.get('singles_women')).toHaveLength(4);
    expect(map.get('doubles_men')![0]).toMatchObject({ rank: 1, player_name: 'MD 1', score_value: 7.0 });
  });

  it('guards admin sync result banner cards against overflow and column overlap', () => {
    const panelPath = resolve(
      __dirname,
      '../../../components/admin/admin-external-rankings-panel.tsx',
    );
    const source = readFileSync(panelPath, 'utf8');
    expect(source).toContain('grid-cols-1 md:grid-cols-2 gap-2.5');
    expect(source).toContain('min-w-0 overflow-hidden');
    expect(source).toContain('whitespace-normal break-words');
    expect(source).toContain('📥 Nhập nhanh');
  });

  it('parses Sportix Vietnam /api/players rows, converts 2000-8000 ELO, maps GSO provinces, and strips PII', () => {
    const raw = [
      {
        profile_id: 'secret-1',
        username: 'nguyen_dang',
        gender: 'male',
        pickleball_elo_rating: 5590,
        province_code: '48',
        profile: { full_name: 'Đăng Khoa Nguyễn', avatar_url: 'https://lh3.googleusercontent.com/a/abc.png' },
        skill_profile: { pickleball: { rating: 5590, tier_code: 'K+', status: 'self_reported' } },
      },
      {
        profile_id: 'secret-2',
        username: 'tran_luan',
        gender: 'male',
        pickleball_elo_rating: 4525,
        province_code: '79',
        profile: { full_name: 'Luận Trần', avatar_url: null },
        skill_profile: { pickleball: { rating: 4525, tier_code: 'TB+' } },
      },
      {
        profile_id: 'secret-3',
        username: 'unrated_user',
        gender: 'male',
        pickleball_elo_rating: null,
        province_code: '14',
        profile: { full_name: 'Chưa Xếp Hạng' },
      },
      {
        profile_id: 'secret-4',
        username: 'nu_player',
        gender: 'female',
        pickleball_elo_rating: 3800,
        province_code: '01',
        profile: { full_name: 'Minh Anh' },
      },
    ];

    const males = parseSportixPlayers(raw, { gender: 'male', maxRank: 500 });
    expect(males).toHaveLength(2);
    expect(males[0]).toMatchObject({
      rank: 1,
      player_name: 'Đăng Khoa Nguyễn',
      score_value: 5.59,
      country_code: 'VN',
      vn_province_code: 'da-nang',
      vn_region_code: 'central',
      club_or_region: 'Đà Nẵng',
    });
    expect(males[1]).toMatchObject({
      rank: 2,
      vn_province_code: 'ho-chi-minh',
      vn_region_code: 'south',
    });
    expect(JSON.stringify(males)).not.toContain('secret-1');

    const females = parseSportixPlayers(raw, { gender: 'female', maxRank: 500 });
    expect(females).toHaveLength(1);
    expect(females[0]).toMatchObject({ vn_province_code: 'ha-noi', vn_region_code: 'north' });

    expect(resolveVietnamGsoProvinceCode('14')?.code).toBe('son-la');
    expect(resolveVietnamGsoProvinceCode('34')?.code).toBe('hung-yen');
    expect(resolveVietnamGsoProvinceCode('74')?.code).toBe('ho-chi-minh');
  });

  it('preserves tail entries (101..282) when refreshing top 97 with merge-safe guardrail', () => {
    const prevRows = Array.from({ length: 282 }, (_, i) => ({
      rank: i + 1,
      player_name: `VĐV ${i + 1}`,
      country_code: 'VN',
      club_or_region: 'Đà Nẵng',
      score_value: Number((6.0 - i * 0.005).toFixed(3)),
    }));
    const incomingTop97 = Array.from({ length: 97 }, (_, i) => ({
      rank: i + 1,
      player_name: `VĐV ${i + 1}`,
      country_code: 'VN',
      club_or_region: 'Đà Nẵng',
      score_value: Number((6.05 - i * 0.005).toFixed(3)),
    }));

    const merged = mergeRankingEntryPages(prevRows, incomingTop97, 500);
    expect(merged).toHaveLength(282);
    expect(merged[0]?.score_value).toBe(6.05);
    expect(merged[281]?.rank).toBe(282);

    const guardrail = validateRankingSnapshotGuardrail(merged, 282, 'rating', {
      targetTopN: 500,
      allowShrinkOverride: true,
    });
    expect(guardrail.valid).toBe(true);
  });
});
