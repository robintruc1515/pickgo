import { describe, it, expect } from 'vitest';
import {
  makeCanonicalPairKey,
  checkSinglePairBlacklist,
  getBlockedPartnersForPlayer,
  checkFuzzyPartnerNameWarning,
  validateFixedPairsAgainstBlacklist,
  checkDrawFeasibility,
  runConstrainedPartnerDraw,
  parseDrawRules,
  evaluatePartnerEligibility,
  getRequiredPartnerGender,
  type BlacklistPairEntry,
  type DrawPlayer,
} from '../src/draw/blacklist-pair-draw.js';

// 18 cặp Top 3 thực tế của CLB Gáy Sớm (Mùa 1 -> Mùa 6)
const MALES: DrawPlayer[] = [
  { id: 'm-quyet', name: 'Quyết Hoàng', gender: 'male' },
  { id: 'm-chien', name: 'Chiến', gender: 'male' },
  { id: 'm-hung', name: 'Hưng', gender: 'male' },
  { id: 'm-duc', name: 'Mr Đức', gender: 'male' },
  { id: 'm-truc', name: 'Trúc Lê', gender: 'male' },
  { id: 'm-huy', name: 'Huy', gender: 'male' },
  { id: 'm-khanh', name: 'Khánh', gender: 'male' },
  { id: 'm-loi', name: 'Lợi', gender: 'male' },
];

const FEMALES: DrawPlayer[] = [
  { id: 'f-lan', name: 'Lan', gender: 'female' },
  { id: 'f-thuong', name: 'Thuong Khuong', gender: 'female' },
  { id: 'f-thao', name: 'Thảo', gender: 'female' },
  { id: 'f-hue', name: 'Huê Phạm', gender: 'female' },
  { id: 'f-xinh', name: 'Xinh', gender: 'female' },
  { id: 'f-man', name: 'Mận', gender: 'female' },
  { id: 'f-hien', name: 'Hiền ANC', gender: 'female' },
  { id: 'f-dieu', name: 'Dieu Phuong', gender: 'female' },
];

const GAY_SOM_18_BLACKLIST: BlacklistPairEntry[] = [
  // Mùa 1
  { id: 'bl-1', playerAId: 'm-quyet', playerBId: 'f-lan', playerAName: 'Quyết Hoàng', playerBName: 'Lan', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 1, status: 'active' },
  { id: 'bl-2', playerAId: 'm-chien', playerBId: 'f-thuong', playerAName: 'Chiến', playerBName: 'Thuong Khuong', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 2, status: 'active' },
  { id: 'bl-3', playerAId: 'm-hung', playerBId: 'f-thao', playerAName: 'Hưng', playerBName: 'Thảo', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 3, status: 'active' },
  // Mùa 2
  { id: 'bl-4', playerAId: 'm-hung', playerBId: 'f-hue', playerAName: 'Hưng', playerBName: 'Huê Phạm', seasonLabel: 'Mùa 2', seasonOrder: 2, rank: 1, status: 'active' },
  { id: 'bl-5', playerAId: 'm-duc', playerBId: 'f-xinh', playerAName: 'Mr Đức', playerBName: 'Xinh', seasonLabel: 'Mùa 2', seasonOrder: 2, rank: 2, status: 'active' },
  { id: 'bl-6', playerAId: 'm-chien', playerBId: 'f-thao', playerAName: 'Chiến', playerBName: 'Thảo', seasonLabel: 'Mùa 2', seasonOrder: 2, rank: 3, status: 'active' },
  // Mùa 3
  { id: 'bl-7', playerAId: 'm-chien', playerBId: 'f-lan', playerAName: 'Chiến', playerBName: 'Lan', seasonLabel: 'Mùa 3', seasonOrder: 3, rank: 1, status: 'active' },
  { id: 'bl-8', playerAId: 'm-truc', playerBId: 'f-thuong', playerAName: 'Trúc Lê', playerBName: 'Thuong Khuong', seasonLabel: 'Mùa 3', seasonOrder: 3, rank: 2, status: 'active' },
  { id: 'bl-9', playerAId: 'm-duc', playerBId: 'f-man', playerAName: 'Mr Đức', playerBName: 'Mận', seasonLabel: 'Mùa 3', seasonOrder: 3, rank: 3, status: 'active' },
  // Mùa 4
  { id: 'bl-10', playerAId: 'm-huy', playerBId: 'f-lan', playerAName: 'Huy', playerBName: 'Lan', seasonLabel: 'Mùa 4', seasonOrder: 4, rank: 1, status: 'active' },
  { id: 'bl-11', playerAId: 'm-quyet', playerBId: 'f-xinh', playerAName: 'Quyết Hoàng', playerBName: 'Xinh', seasonLabel: 'Mùa 4', seasonOrder: 4, rank: 2, status: 'active' },
  { id: 'bl-12', playerAId: 'm-chien', playerBId: 'f-hien', playerAName: 'Chiến', playerBName: 'Hiền ANC', seasonLabel: 'Mùa 4', seasonOrder: 4, rank: 3, status: 'active' },
  // Mùa 5
  { id: 'bl-13', playerAId: 'm-khanh', playerBId: 'f-thuong', playerAName: 'Khánh', playerBName: 'Thuong Khuong', seasonLabel: 'Mùa 5', seasonOrder: 5, rank: 1, status: 'active' },
  { id: 'bl-14', playerAId: 'm-hung', playerBId: 'f-dieu', playerAName: 'Hưng', playerBName: 'Dieu Phuong', seasonLabel: 'Mùa 5', seasonOrder: 5, rank: 2, status: 'active' },
  { id: 'bl-15', playerAId: 'f-lan', playerBId: 'f-hien', playerAName: 'Lan', playerBName: 'Hiền ANC', seasonLabel: 'Mùa 5', seasonOrder: 5, rank: 3, status: 'active' },
  // Mùa 6
  { id: 'bl-16', playerAId: 'm-quyet', playerBId: 'f-hien', playerAName: 'Quyết Hoàng', playerBName: 'Hiền ANC', seasonLabel: 'Mùa 6', seasonOrder: 6, rank: 1, status: 'active' },
  { id: 'bl-17', playerAId: 'm-chien', playerBId: 'f-dieu', playerAName: 'Chiến', playerBName: 'Dieu Phuong', seasonLabel: 'Mùa 6', seasonOrder: 6, rank: 2, status: 'active' },
  { id: 'bl-18', playerAId: 'm-hung', playerBId: 'f-xinh', playerAName: 'Hưng', playerBName: 'Xinh', seasonLabel: 'Mùa 6', seasonOrder: 6, rank: 3, status: 'active' },
];

describe('Cross-Season Top-3 Pair Blacklist Engine', () => {
  it('BL-01: 8 Nam / 8 Nữ với 18 cặp Blacklist Gáy Sớm → 8 cặp hợp lệ, 0 vi phạm, tái lập 100% theo rngSeed', () => {
    const players = [...MALES, ...FEMALES];
    const seed = 'gay-som-s7-seed-2026';

    const feas = checkDrawFeasibility({
      players,
      blacklist: GAY_SOM_18_BLACKLIST,
      mode: 'mixed_random',
      rngSeed: seed,
    });
    expect(feas.feasible).toBe(true);
    expect(feas.deadlockPlayers).toHaveLength(0);

    const draw1 = runConstrainedPartnerDraw({
      players,
      blacklist: GAY_SOM_18_BLACKLIST,
      mode: 'mixed_random',
      rngSeed: seed,
    });
    const draw2 = runConstrainedPartnerDraw({
      players,
      blacklist: GAY_SOM_18_BLACKLIST,
      mode: 'mixed_random',
      rngSeed: seed,
    });

    expect(draw1.pairs).toHaveLength(8);
    expect(draw1.pairs).toEqual(draw2.pairs);
    expect(draw1.relaxedSeasonOrders).toHaveLength(0);

    const activeKeys = new Set(
      GAY_SOM_18_BLACKLIST.map((e) => makeCanonicalPairKey(e.playerAId, e.playerBId)),
    );
    for (const pair of draw1.pairs) {
      expect(activeKeys.has(makeCanonicalPairKey(pair.playerAId, pair.playerBId))).toBe(false);
    }
  });

  it('BL-02: đối xứng cặp (A, B) và (B, A) ở cả checkSinglePairBlacklist và runConstrainedPartnerDraw', () => {
    const forward = checkSinglePairBlacklist('m-quyet', 'f-hien', GAY_SOM_18_BLACKLIST);
    const reverse = checkSinglePairBlacklist('f-hien', 'm-quyet', GAY_SOM_18_BLACKLIST);

    expect(forward.blocked).toBe(true);
    expect(reverse.blocked).toBe(true);
    expect(forward.entry?.seasonLabel).toBe('Mùa 6');
    expect(reverse.entry?.seasonLabel).toBe('Mùa 6');
    expect(makeCanonicalPairKey('m-quyet', 'f-hien')).toBe(
      makeCanonicalPairKey('f-hien', 'm-quyet'),
    );
  });

  it('BL-03: cặp cố định vi phạm Blacklist bị chặn, cặp đã waived được cho qua kèm wasWaived', () => {
    const players = [...MALES, ...FEMALES];

    // Active blacklist -> blocked
    const checkActive = validateFixedPairsAgainstBlacklist(
      [{ playerAId: 'm-quyet', playerBId: 'f-hien' }],
      GAY_SOM_18_BLACKLIST,
    );
    expect(checkActive.valid).toBe(false);
    expect(checkActive.conflicts).toHaveLength(1);

    expect(() =>
      runConstrainedPartnerDraw({
        players,
        fixedPairs: [{ playerAId: 'm-quyet', playerBId: 'f-hien' }],
        blacklist: GAY_SOM_18_BLACKLIST,
        mode: 'mixed_random',
        rngSeed: 'seed-fixed-block',
      }),
    ).toThrow(/FIXED_PAIR_BLACKLISTED/);

    // Waived -> allowed with wasWaived = true
    const waivedBlacklist = GAY_SOM_18_BLACKLIST.map((e) =>
      e.id === 'bl-16' ? { ...e, status: 'waived' as const } : e,
    );
    const singleWaived = checkSinglePairBlacklist('m-quyet', 'f-hien', waivedBlacklist);
    expect(singleWaived.blocked).toBe(false);
    expect(singleWaived.status).toBe('waived');

    const drawWaived = runConstrainedPartnerDraw({
      players,
      fixedPairs: [{ playerAId: 'm-quyet', playerBId: 'f-hien' }],
      blacklist: waivedBlacklist,
      mode: 'mixed_random',
      rngSeed: 'seed-fixed-waived',
    });
    const fixedRes = drawWaived.pairs.find(
      (p) => p.playerAId === 'm-quyet' && p.playerBId === 'f-hien',
    );
    expect(fixedRes).toBeDefined();
    expect(fixedRes?.isFixed).toBe(true);
    expect(fixedRes?.wasWaived).toBe(true);
    expect(drawWaived.waivedPairIds).toContain('bl-16');
  });

  it('BL-04: getBlockedPartnersForPlayer và checkFuzzyPartnerNameWarning (bỏ dấu tiếng Việt)', () => {
    const blockedForQuyet = getBlockedPartnersForPlayer('m-quyet', GAY_SOM_18_BLACKLIST);
    expect(blockedForQuyet.has('f-lan')).toBe(true);
    expect(blockedForQuyet.has('f-xinh')).toBe(true);
    expect(blockedForQuyet.has('f-hien')).toBe(true);
    expect(blockedForQuyet.size).toBe(3);

    const fuzzy1 = checkFuzzyPartnerNameWarning('m-chien', 'thuong', GAY_SOM_18_BLACKLIST);
    expect(fuzzy1).not.toBeNull();
    expect(fuzzy1?.seasonLabel).toBe('Mùa 1');

    const fuzzy2 = checkFuzzyPartnerNameWarning('m-quyet', 'Hien', GAY_SOM_18_BLACKLIST);
    expect(fuzzy2).not.toBeNull();
    expect(fuzzy2?.seasonLabel).toBe('Mùa 6');

    const noMatch = checkFuzzyPartnerNameWarning('m-quyet', 'Thảo', GAY_SOM_18_BLACKLIST);
    expect(noMatch).toBeNull();
  });

  it('BL-05: Deadlock (0 ứng viên & Hall condition) → checkDrawFeasibility trả feasible: false & suggestedRelaxation', () => {
    const miniPlayers: DrawPlayer[] = [
      { id: 'm1', name: 'Nam 1', gender: 'male' },
      { id: 'm2', name: 'Nam 2', gender: 'male' },
      { id: 'f1', name: 'Nữ 1', gender: 'female' },
      { id: 'f2', name: 'Nữ 2', gender: 'female' },
    ];
    // m1 bị chặn cả f1 (Mùa 1) và f2 (Mùa 2) -> Deadlock 0 ứng viên
    const deadlockBL: BlacklistPairEntry[] = [
      { id: 'd1', playerAId: 'm1', playerBId: 'f1', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 1, status: 'active' },
      { id: 'd2', playerAId: 'm1', playerBId: 'f2', seasonLabel: 'Mùa 2', seasonOrder: 2, rank: 1, status: 'active' },
    ];

    const feas = checkDrawFeasibility({
      players: miniPlayers,
      blacklist: deadlockBL,
      mode: 'mixed_random',
      rngSeed: 'seed-deadlock',
    });
    expect(feas.feasible).toBe(false);
    expect(feas.deadlockPlayers.some((p) => p.playerId === 'm1')).toBe(true);
    expect(feas.suggestedRelaxation?.relaxSeasonOrders).toEqual([1]);

    // Hall's condition (3 Nam, 3 Nữ; m1 và m2 đều chỉ ghép được với f1)
    const hallPlayers: DrawPlayer[] = [
      { id: 'm1', name: 'Nam 1', gender: 'male' },
      { id: 'm2', name: 'Nam 2', gender: 'male' },
      { id: 'm3', name: 'Nam 3', gender: 'male' },
      { id: 'f1', name: 'Nữ 1', gender: 'female' },
      { id: 'f2', name: 'Nữ 2', gender: 'female' },
      { id: 'f3', name: 'Nữ 3', gender: 'female' },
    ];
    const hallBL: BlacklistPairEntry[] = [
      { playerAId: 'm1', playerBId: 'f2', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 1, status: 'active' },
      { playerAId: 'm1', playerBId: 'f3', seasonLabel: 'Mùa 2', seasonOrder: 2, rank: 1, status: 'active' },
      { playerAId: 'm2', playerBId: 'f2', seasonLabel: 'Mùa 3', seasonOrder: 3, rank: 1, status: 'active' },
      { playerAId: 'm2', playerBId: 'f3', seasonLabel: 'Mùa 4', seasonOrder: 4, rank: 1, status: 'active' },
    ];
    const hallFeas = checkDrawFeasibility({
      players: hallPlayers,
      blacklist: hallBL,
      mode: 'mixed_random',
      rngSeed: 'seed-hall',
    });
    expect(hallFeas.feasible).toBe(false);
    expect(hallFeas.suggestedRelaxation?.relaxSeasonOrders).toEqual([1]);
  });

  it('BL-06: relax_oldest_season chỉ mở khóa mùa cũ nhất, giữ nguyên mùa mới hơn', () => {
    const miniPlayers: DrawPlayer[] = [
      { id: 'm1', name: 'Nam 1', gender: 'male' },
      { id: 'm2', name: 'Nam 2', gender: 'male' },
      { id: 'f1', name: 'Nữ 1', gender: 'female' },
      { id: 'f2', name: 'Nữ 2', gender: 'female' },
    ];
    const deadlockBL: BlacklistPairEntry[] = [
      { id: 'd1', playerAId: 'm1', playerBId: 'f1', seasonLabel: 'Mùa 1', seasonOrder: 1, rank: 1, status: 'active' },
      { id: 'd2', playerAId: 'm1', playerBId: 'f2', seasonLabel: 'Mùa 5', seasonOrder: 5, rank: 1, status: 'active' },
    ];

    const res = runConstrainedPartnerDraw({
      players: miniPlayers,
      blacklist: deadlockBL,
      mode: 'mixed_random',
      rngSeed: 'seed-relax',
      deadlockFallbackPolicy: 'relax_oldest_season',
    });

    expect(res.relaxedSeasonOrders).toEqual([1]);
    expect(res.relaxedPairs).toHaveLength(1);
    expect(res.relaxedPairs[0].seasonOrder).toBe(1);
    // m1 ghép f1 (Mùa 1 đã nới), không ghép f2 (Mùa 5 vẫn khóa)
    const m1Pair = res.pairs.find((p) => p.playerAId === 'm1' || p.playerBId === 'm1');
    expect(m1Pair?.playerBId).toBe('f1');
    expect(m1Pair?.wasRelaxed).toBe(true);
  });

  it('BL-07: parseDrawRules tương thích ngược 100% và chuẩn hóa đúng 3 rr_variant', () => {
    const parsed = parseDrawRules(null);
    expect(parsed.rr_variant).toBe('random_partner');
    expect(parsed.team_formation_mode).toBe('random_draw');
    expect(parsed.enforce_blacklist).toBe(false);
    expect(parsed.blacklist_top_n).toBe(3);
    expect(parsed.blacklist_scope).toBe('permanent');
    expect(parsed.deadlock_fallback_policy).toBe('block_and_ask');

    const chooseOpen = parseDrawRules({ rr_variant: 'choose_partner', enforce_blacklist: true });
    expect(chooseOpen.rr_variant).toBe('choose_partner');
    expect(chooseOpen.team_formation_mode).toBe('self_register');
    expect(chooseOpen.enforce_blacklist).toBe(false);

    const chooseBL = parseDrawRules({ rr_variant: 'choose_partner_blacklist', enforce_blacklist: false });
    expect(chooseBL.rr_variant).toBe('choose_partner_blacklist');
    expect(chooseBL.team_formation_mode).toBe('self_register');
    expect(chooseBL.enforce_blacklist).toBe(true);
  });
});

describe('Partner Eligibility & Gender Filtering (GEN-01..04)', () => {
  it('GEN-01: mixed_doubles ẩn cùng giới, giữ Blacklist & Đã ghép & Ưu tiên Đang tìm cặp', () => {
    const selfMale = { id: 'm-quyet', gender: 'male' as const };
    const ctx = {
      categoryType: 'mixed_doubles',
      enforceBlacklist: true,
      blacklist: GAY_SOM_18_BLACKLIST,
      takenPartnerMap: new Map([['f-thao', { pairedWithName: 'Hưng' }]]),
      soloLookingSet: new Set(['f-dieu']),
    };

    expect(getRequiredPartnerGender('mixed_doubles', 'male')).toBe('female');
    expect(getRequiredPartnerGender('mixed_doubles', 'female')).toBe('male');

    // Nam khác -> ẩn
    expect(evaluatePartnerEligibility(selfMale, { id: 'm-chien', gender: 'male' }, ctx).status).toBe(
      'hidden_gender_mismatch',
    );
    // Nữ đang tìm cặp -> ưu tiên đầu
    expect(evaluatePartnerEligibility(selfMale, { id: 'f-dieu', gender: 'female' }, ctx).status).toBe(
      'eligible_solo_looking',
    );
    // Nữ bị Blacklist (Hiền ANC) -> blocked_blacklist
    expect(evaluatePartnerEligibility(selfMale, { id: 'f-hien', gender: 'female' }, ctx).status).toBe(
      'blocked_blacklist',
    );
    // Nữ đã ghép -> blocked_already_paired
    expect(evaluatePartnerEligibility(selfMale, { id: 'f-thao', gender: 'female' }, ctx).status).toBe(
      'blocked_already_paired',
    );
    // Nữ khả dụng bình thường -> eligible
    expect(evaluatePartnerEligibility(selfMale, { id: 'f-hue', gender: 'female' }, ctx).status).toBe(
      'eligible',
    );
  });

  it('GEN-02: mens_doubles & womens_doubles lọc chặt đúng giới tính', () => {
    const baseCtx = {
      enforceBlacklist: false,
      blacklist: [],
    };
    expect(
      evaluatePartnerEligibility(
        { id: 'm1', gender: 'male' },
        { id: 'f1', gender: 'female' },
        { ...baseCtx, categoryType: 'mens_doubles' },
      ).status,
    ).toBe('hidden_gender_mismatch');
    expect(
      evaluatePartnerEligibility(
        { id: 'm1', gender: 'male' },
        { id: 'm2', gender: 'male' },
        { ...baseCtx, categoryType: 'mens_doubles' },
      ).status,
    ).toBe('eligible');

    expect(
      evaluatePartnerEligibility(
        { id: 'f1', gender: 'female' },
        { id: 'm1', gender: 'male' },
        { ...baseCtx, categoryType: 'womens_doubles' },
      ).status,
    ).toBe('hidden_gender_mismatch');
    expect(
      evaluatePartnerEligibility(
        { id: 'f1', gender: 'female' },
        { id: 'f2', gender: 'female' },
        { ...baseCtx, categoryType: 'womens_doubles' },
      ).status,
    ).toBe('eligible');
  });

  it('GEN-03: open_doubles không chặn giới tính', () => {
    const ctx = {
      categoryType: 'open_doubles',
      enforceBlacklist: false,
      blacklist: [],
    };
    expect(
      evaluatePartnerEligibility({ id: 'm1', gender: 'male' }, { id: 'm2', gender: 'male' }, ctx)
        .status,
    ).toBe('eligible');
    expect(
      evaluatePartnerEligibility({ id: 'm1', gender: 'male' }, { id: 'f1', gender: 'female' }, ctx)
        .status,
    ).toBe('eligible');
    expect(
      evaluatePartnerEligibility({ id: 'm1', gender: 'male' }, { id: 'g1', gender: null }, ctx)
        .status,
    ).toBe('eligible');
  });

  it('GEN-04: Ghost Player thiếu giới tính ở mixed_doubles trả về needs_gender_verify', () => {
    const ctx = {
      categoryType: 'mixed_doubles',
      enforceBlacklist: false,
      blacklist: [],
    };
    const res = evaluatePartnerEligibility(
      { id: 'm1', gender: 'male' },
      { id: 'ghost-1', gender: null },
      ctx,
    );
    expect(res.status).toBe('needs_gender_verify');
    expect(res.priority).toBe(4);
  });
});
