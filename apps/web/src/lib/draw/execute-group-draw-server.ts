import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildCeremonyRevealOrder,
  buildRrToKoBracketSpec,
  CEREMONY_DEFAULT_DURATION_SECONDS,
  circleMethodRounds,
  computeAutoLockIndices,
  createInitialCeremonyState,
  generateGroupDraw,
  generatePresetGroupDraw,
  generateTeamBattleGroupSchedule,
  orderTeamsForMaxSuspense,
  parseMlbMlpConfig,
  parseTeamBattleConfig,
  type CeremonyOrderMode,
  type CeremonyState,
  type GroupDrawRevealPace,
  type GroupDrawRule,
  type GroupDrawTeamInput,
  type PresetDrawMode,
  type PresetSlotAssignment,
  type UUID,
} from '@tournament-os/engine';
import type { GroupDrawResultSnapshot } from '@/lib/draw/group-draw-types';

interface ArmedDrawPresetRow {
  id: string;
  group_count: number;
  preset_mode: PresetDrawMode;
  slot_assignments: Array<{
    group_code?: string;
    slot_index?: number;
    slot_code?: string;
    team_id?: string;
  }> | null;
  display_mode: 'standard_live_reveal' | 'show_seeded_badge';
}

export const VALID_GROUP_DRAW_RULES = new Set<GroupDrawRule>([
  'open_random',
  'pot_seeding',
  'balanced_club_guard',
]);

export const VALID_GROUP_DRAW_PACES = new Set<GroupDrawRevealPace>([
  'dramatic_9_5s',
  'fast_5s',
  'ceremony_10m',
]);

export const VALID_CEREMONY_ORDER_MODES = new Set<CeremonyOrderMode>([
  'random_pot',
  'list_order',
  'pot_order',
]);

export interface GroupDrawServerConfig {
  rule?: GroupDrawRule;
  revealPace?: GroupDrawRevealPace;
  groupCount?: number;
  advancePerGroup?: number;
  hasThirdPlace?: boolean;
  seededTeamIds?: string[];
  reason?: string | null;
  ceremonyOrderMode?: CeremonyOrderMode;
  ceremonyDurationSeconds?: number;
}

export interface ExecuteGroupDrawServerResult {
  drawId: string;
  versionNumber: number;
  rngSeed: string;
  revealPace: GroupDrawRevealPace;
  revealStartedAt: string;
  ceremonyState: CeremonyState | null;
  serverNow: string;
  resultSnapshot: GroupDrawResultSnapshot;
}

export class ExecuteGroupDrawError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ExecuteGroupDrawError';
    this.status = status;
  }
}

export function generateGroupSeed(): string {
  const year = new Date().getFullYear();
  const hex = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `PG-GRP-${year}-${hex}`;
}

export async function broadcastGroupDrawRoomEvent(
  eventId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey || !eventId) return false;

  try {
    const endpoint = `${supabaseUrl.replace(/\/+$/, '')}/realtime/v1/api/broadcast`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `group-draw-room:${eventId}`,
            event,
            payload,
            private: false,
          },
        ],
      }),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function executeGroupDrawOnServer(params: {
  supabaseAdmin: SupabaseClient;
  supabaseUserClient?: SupabaseClient;
  eventId: string;
  actorUserId: string;
  isPlatformAdmin: boolean;
  config: GroupDrawServerConfig;
  isAutoTriggered: boolean;
}): Promise<ExecuteGroupDrawServerResult> {
  const {
    supabaseAdmin,
    supabaseUserClient,
    eventId,
    actorUserId,
    isPlatformAdmin,
    config,
    isAutoTriggered,
  } = params;

  const readerClient = isAutoTriggered ? supabaseAdmin : (supabaseUserClient ?? supabaseAdmin);

  const rule: GroupDrawRule =
    config.rule && VALID_GROUP_DRAW_RULES.has(config.rule) ? config.rule : 'open_random';
  const revealPace: GroupDrawRevealPace =
    config.revealPace && VALID_GROUP_DRAW_PACES.has(config.revealPace)
      ? config.revealPace
      : 'dramatic_9_5s';
  const ceremonyOrderMode: CeremonyOrderMode =
    config.ceremonyOrderMode && VALID_CEREMONY_ORDER_MODES.has(config.ceremonyOrderMode)
      ? config.ceremonyOrderMode
      : 'random_pot';

  if (
    revealPace === 'ceremony_10m' &&
    config.ceremonyDurationSeconds != null &&
    (!Number.isFinite(config.ceremonyDurationSeconds) ||
      config.ceremonyDurationSeconds < 180 ||
      config.ceremonyDurationSeconds > 1800)
  ) {
    throw new ExecuteGroupDrawError('INVALID_CEREMONY_DURATION', 400);
  }

  if (revealPace === 'ceremony_10m' && !isPlatformAdmin) {
    throw new ExecuteGroupDrawError('FORBIDDEN_PLATFORM_ADMIN_ONLY', 403);
  }

  const ceremonyDurationSeconds = Math.max(
    180,
    Math.min(
      1800,
      Number.isFinite(config.ceremonyDurationSeconds)
        ? Math.round(config.ceremonyDurationSeconds!)
        : CEREMONY_DEFAULT_DURATION_SECONDS,
    ),
  );

  const { data: cat, error: catErr } = await readerClient
    .from('categories')
    .select(
      'id, tournament_id, type, format, group_count, advancing_per_group, team_size, team_battle_config, tournaments(club_id)',
    )
    .eq('id', eventId)
    .single();

  if (catErr || !cat) {
    throw new ExecuteGroupDrawError('Không tìm thấy nội dung thi đấu.', 404);
  }

  const tournament = cat.tournaments as unknown as { club_id: string | null } | null;
  const clubId = tournament?.club_id ?? null;

  const fmt = String(cat.format);
  if (fmt !== 'rr_to_ko' && fmt !== 'round_robin_knockout' && fmt !== 'knockout') {
    throw new ExecuteGroupDrawError(
      'Chỉ hỗ trợ bốc thăm chia bảng/nhánh cho thể thức Vòng bảng -> Knockout hoặc Loại trực tiếp.',
      400,
    );
  }

  const { data: teamRows, error: teamsErr } = await readerClient
    .from('teams')
    .select(
      'id, name, seed, withdrawn, team_roster(player_id, profile_id, is_active, players(club_id), profiles(avatar_url)), team_players(player_id)',
    )
    .eq('category_id', eventId)
    .eq('withdrawn', false)
    .order('seed', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });

  if (teamsErr) {
    throw new ExecuteGroupDrawError(teamsErr.message, 400);
  }

  const rawTbCfg = (cat as unknown as { team_battle_config?: unknown }).team_battle_config;
  const mlbConfig = parseMlbMlpConfig(rawTbCfg);
  const tbConfig = mlbConfig ? null : parseTeamBattleConfig(rawTbCfg);
  const isTeamBattle = Boolean(mlbConfig?.enabled || tbConfig?.enabled);
  const requiredRosterSize = mlbConfig
    ? mlbConfig.min_roster_size
    : isTeamBattle
      ? (tbConfig?.roster_size ?? 4)
      : 2;

  const isDoublesOrSquadCategory =
    isTeamBattle ||
    !['singles', 'mens_singles', 'womens_singles'].includes(String(cat.type));
  const unpairedCount = (teamRows ?? []).filter((row) => {
    const roster = (
      (row as unknown as { team_roster?: Array<{ is_active?: boolean }> }).team_roster ?? []
    ).filter((r) => r.is_active !== false);
    const tPlayers = (row as unknown as { team_players?: unknown[] }).team_players ?? [];
    return Math.max(roster.length, tPlayers.length) < requiredRosterSize;
  }).length;

  if (isDoublesOrSquadCategory && unpairedCount > 0) {
    throw new ExecuteGroupDrawError(
      mlbConfig
        ? `Còn ${unpairedCount} đội MLB chưa đủ tối thiểu ${requiredRosterSize} VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi quay chia bảng.`
        : isTeamBattle
          ? `Còn ${unpairedCount} đội chưa đủ ${requiredRosterSize} VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi quay chia bảng.`
          : `Nội dung Đôi còn ${unpairedCount} đội chưa ghép đủ 2 VĐV. Vui lòng ghép cặp trước khi quay chia bảng.`,
      400,
    );
  }

  const seededSet = new Set(config.seededTeamIds ?? []);
  const teams: GroupDrawTeamInput[] = (teamRows ?? []).map((row) => {
    const rosterMembers = (
      (row as unknown as {
        team_roster?: Array<{
          is_active?: boolean;
          players?: { club_id?: string | null } | null;
          profiles?: { avatar_url?: string | null } | null;
        }>;
      }).team_roster ?? []
    ).filter((r) => r.is_active !== false);
    const firstClubId =
      rosterMembers.find((m) => m.players?.club_id)?.players?.club_id ?? clubId;
    const avatars = rosterMembers.map((m) => m.profiles?.avatar_url ?? null);
    return {
      id: row.id,
      name: row.name,
      seed: row.seed,
      isSeeded: seededSet.has(row.id) || (row.seed !== null && row.seed > 0),
      clubId: firstClubId,
      avatars,
    };
  });

  if (teams.length < 2) {
    throw new ExecuteGroupDrawError(
      'Cần tối thiểu 2 đội tham gia để quay chia bảng / xếp nhánh.',
      400,
    );
  }

  const format = cat.format === 'knockout' ? 'knockout' : 'rr_to_ko';
  let groupCount =
    format === 'knockout'
      ? 0
      : Math.max(2, Math.min(config.groupCount ?? cat.group_count ?? 2, teams.length));
  const advancePerGroup =
    format === 'knockout' ? 0 : Math.max(1, config.advancePerGroup ?? cat.advancing_per_group ?? 2);
  const hasThirdPlace = config.hasThirdPlace ?? true;
  const rngSeed = generateGroupSeed();

  // Check armed Super Admin preset ONLY when actor is Super Admin.
  // Never leak preset existence or assignments to public state/broadcast/errors.
  let armedPreset: ArmedDrawPresetRow | null = null;
  if (format === 'rr_to_ko' && isPlatformAdmin) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: presetRow } = await (supabaseAdmin as any)
      .from('admin_draw_presets')
      .select('id, group_count, preset_mode, slot_assignments, display_mode')
      .eq('event_id', eventId)
      .eq('status', 'armed')
      .maybeSingle();

    if (presetRow) {
      armedPreset = presetRow as ArmedDrawPresetRow;
    }
  }

  let effectiveRule: GroupDrawRule = rule;
  let drawOutput;
  if (armedPreset && format === 'rr_to_ko') {
    groupCount = armedPreset.group_count;
    effectiveRule = armedPreset.display_mode === 'show_seeded_badge' ? 'pot_seeding' : rule;

    const slotAssignments: PresetSlotAssignment[] = Array.isArray(armedPreset.slot_assignments)
      ? armedPreset.slot_assignments
          .filter((item) => item && item.group_code && item.slot_index && item.team_id)
          .map((item) => ({
            groupCode: String(item.group_code).trim().toUpperCase(),
            slotIndex: Number(item.slot_index),
            slotCode: item.slot_code ? String(item.slot_code) : undefined,
            teamId: String(item.team_id),
          }))
      : [];

    try {
      drawOutput = generatePresetGroupDraw({
        teams,
        groupCount: armedPreset.group_count,
        presetMode: armedPreset.preset_mode,
        slotAssignments,
        rngSeed,
        ruleUsed: effectiveRule,
      });
    } catch {
      throw new ExecuteGroupDrawError(
        'Không thể khởi tạo chia bảng với cấu hình hiện tại. Vui lòng kiểm tra lại danh sách đội.',
        400,
      );
    }
  } else {
    drawOutput = generateGroupDraw({
      teams,
      format,
      groupCount,
      rule: effectiveRule,
      rngSeed,
    });
  }

  let groupsWithMatches: GroupDrawResultSnapshot['groups'];
  if (isTeamBattle && drawOutput.groups.length > 0) {
    const tbSchedule = generateTeamBattleGroupSchedule(drawOutput.groups, {
      totalCourts: 8,
      primaryCourtsPerTurn: 6,
      subMatchSlots: tbConfig?.group_sub_matches,
    });
    const matchesByGroupCode = new Map<
      string,
      Array<{
        round: number;
        matchIndex: number;
        team1Id: string;
        team2Id: string;
        slotLabel?: string;
      }>
    >();
    for (const sm of tbSchedule) {
      const list = matchesByGroupCode.get(sm.groupCode) ?? [];
      list.push({
        round: sm.turn,
        matchIndex: sm.matchIndex,
        team1Id: sm.team1Id,
        team2Id: sm.team2Id,
        slotLabel: sm.slotLabel,
      });
      matchesByGroupCode.set(sm.groupCode, list);
    }
    groupsWithMatches = drawOutput.groups.map((g) => ({
      ...g,
      matches: matchesByGroupCode.get(g.code) ?? [],
    }));
  } else {
    let globalMatchIdx = 1;
    groupsWithMatches = drawOutput.groups.map((g) => {
      const rounds = circleMethodRounds(g.teams.map((t) => t.id as UUID));
      const matches: Array<{
        round: number;
        matchIndex: number;
        team1Id: string;
        team2Id: string;
      }> = [];
      rounds.forEach((pairs, rIdx) => {
        for (const [t1, t2] of pairs) {
          if (t1 && t2) {
            matches.push({
              round: rIdx + 1,
              matchIndex: globalMatchIdx++,
              team1Id: t1,
              team2Id: t2,
            });
          }
        }
      });
      return { ...g, matches };
    });
  }

  const koTeamsForSpec: GroupDrawTeamInput[] =
    format === 'knockout'
      ? drawOutput.bracketSlots.map(
          (slot, idx) =>
            slot.team ?? {
              id: `BYE-${idx + 1}`,
              name: 'Miễn đấu (BYE)',
            },
        )
      : [];

  const bracketSpec =
    format === 'knockout'
      ? buildRrToKoBracketSpec([], 0, {
          format: 'knockout',
          hasThirdPlace,
          knockoutTeams: drawOutput.bracketSlots
            .filter((s) => s.team !== null)
            .map((s, idx) => ({ ...s.team!, seed: idx + 1 })),
        })
      : buildRrToKoBracketSpec(drawOutput.groups, advancePerGroup, {
          format: 'rr_to_ko',
          hasThirdPlace,
          crossPairMode: isTeamBattle ? 'adjacent_ab_cd' : 'opposite_wings',
        });

  if (format === 'knockout' && koTeamsForSpec.length > 0) {
    const r1Matches = bracketSpec.matches.filter((m) => m.roundNumber === 1);
    r1Matches.forEach((m, idx) => {
      const sA = drawOutput.bracketSlots[idx * 2];
      const sB = drawOutput.bracketSlots[idx * 2 + 1];
      m.team1Id = sA?.team?.id ?? null;
      m.team2Id = sB?.team?.id ?? null;
      m.sourceLabelA = sA?.team ? sA.team.name : 'Miễn đấu (BYE)';
      m.sourceLabelB = sB?.team ? sB.team.name : 'Miễn đấu (BYE)';
      m.isBye = !sA?.team || !sB?.team;
      m.autoAdvanceTeamId = m.isBye ? (sA?.team?.id ?? sB?.team?.id ?? null) : null;
    });
  }

  const resultSnapshot: GroupDrawResultSnapshot = {
    format,
    ruleUsed: effectiveRule,
    rngSeed,
    groupCount,
    advancePerGroup,
    hasThirdPlace,
    groups: groupsWithMatches,
    bracketSlots: drawOutput.bracketSlots,
    potBreakdown: drawOutput.potBreakdown,
    decoyGroupCodes: drawOutput.decoyGroupCodes,
    bracketMatches: bracketSpec.matches,
  };

  const drawScope = format === 'knockout' ? 'bracket_draw' : 'group_draw';
  const ceremonyTeamOrderIds =
    revealPace === 'ceremony_10m'
      ? format === 'rr_to_ko' && drawOutput.groups.length >= 2
        ? orderTeamsForMaxSuspense(
            drawOutput.groups,
            ceremonyOrderMode,
            rngSeed,
            teams,
            drawOutput.potBreakdown,
          )
        : buildCeremonyRevealOrder(teams, drawOutput.potBreakdown, ceremonyOrderMode, rngSeed)
      : [];
  const ceremonyAutoLockIndices =
    revealPace === 'ceremony_10m'
      ? format === 'rr_to_ko' && drawOutput.groups.length >= 2
        ? computeAutoLockIndices(drawOutput.groups, ceremonyTeamOrderIds)
        : ceremonyTeamOrderIds.length >= 2
          ? [ceremonyTeamOrderIds.length - 1]
          : []
      : [];
  const ceremonyStatePayload: CeremonyState | null =
    revealPace === 'ceremony_10m'
      ? createInitialCeremonyState({
          teamOrderIds: ceremonyTeamOrderIds,
          totalDurationSeconds: ceremonyDurationSeconds,
          orderMode: ceremonyOrderMode,
          autoLockIndices: ceremonyAutoLockIndices,
        })
      : null;

  const trimmedReason = typeof config.reason === 'string' ? config.reason.trim() : '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: priorRevealedRow } = await (readerClient as any)
    .from('draws')
    .select('id')
    .eq('category_id', eventId)
    .eq('draw_scope', drawScope)
    .in('reveal_status', ['revealing', 'published'])
    .limit(1)
    .maybeSingle();
  const isRedraw = Boolean(priorRevealedRow);

  if (isRedraw && !isPlatformAdmin && trimmedReason.length < 5) {
    throw new ExecuteGroupDrawError(
      'Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để lưu Nhật ký BTC.',
      400,
    );
  }

  let effectiveReason: string | null;
  if (isAutoTriggered) {
    if (trimmedReason.length > 0) {
      effectiveReason = trimmedReason.includes('Tự động quay')
        ? trimmedReason
        : `${trimmedReason} [Tự động quay khi hết giờ]`;
    } else if (isRedraw && isPlatformAdmin) {
      effectiveReason = 'Super Admin bốc thăm lại (Tự động khi hết giờ)';
    } else {
      effectiveReason = 'Tự động quay chia bảng khi hết giờ đếm ngược';
    }
  } else {
    effectiveReason =
      trimmedReason.length > 0
        ? trimmedReason
        : isRedraw && isPlatformAdmin
          ? 'Super Admin bốc thăm lại'
          : null;
  }

  const useServiceCommit = isAutoTriggered || !supabaseUserClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: commitRes, error: commitErr } = useServiceCommit
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? await (supabaseAdmin as any).rpc('commit_group_draw_snapshot_service', {
        p_actor_id: actorUserId,
        p_event_id: eventId,
        p_draw_scope: drawScope,
        p_group_draw_rule: effectiveRule,
        p_reveal_pace: revealPace,
        p_rng_seed: rngSeed,
        p_locked_entries: teams,
        p_result_snapshot: resultSnapshot,
        p_reason: effectiveReason,
        p_ceremony_duration_seconds: ceremonyDurationSeconds,
        p_ceremony_state: ceremonyStatePayload,
        p_is_auto_triggered: isAutoTriggered,
      })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    : await (supabaseUserClient as any).rpc('commit_group_draw_snapshot', {
        p_event_id: eventId,
        p_draw_scope: drawScope,
        p_group_draw_rule: effectiveRule,
        p_reveal_pace: revealPace,
        p_rng_seed: rngSeed,
        p_locked_entries: teams,
        p_result_snapshot: resultSnapshot,
        p_reason: effectiveReason,
        p_ceremony_duration_seconds: ceremonyDurationSeconds,
        p_ceremony_state: ceremonyStatePayload,
      });

  if (commitErr) {
    const msg = String(commitErr.message ?? '');
    if (msg.includes('FORBIDDEN_PLATFORM_ADMIN_ONLY')) {
      throw new ExecuteGroupDrawError('FORBIDDEN_PLATFORM_ADMIN_ONLY', 403);
    }
    if (msg.includes('REDRAW_REASON_REQUIRED')) {
      throw new ExecuteGroupDrawError(
        'Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để lưu Nhật ký BTC.',
        400,
      );
    }
    throw new ExecuteGroupDrawError(msg, 400);
  }

  const committed = commitRes as {
    draw_id: string;
    version_number: number;
    reveal_started_at: string;
    ceremony_state?: CeremonyState | null;
    server_now?: string;
  };

  if (armedPreset) {
    // Mark preset consumed so any subsequent spin defaults back to normal random draw
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabaseAdmin as any)
      .from('admin_draw_presets')
      .update({
        status: 'consumed',
        consumed_draw_id: committed.draw_id,
        consumed_at: new Date().toISOString(),
        updated_by: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', armedPreset.id)
      .eq('status', 'armed');
  }

  // Server-authoritative Realtime Broadcast (Zero-Spoiler for ceremony_10m)
  const broadcastPayload: Record<string, unknown> =
    revealPace === 'ceremony_10m'
      ? {
          drawId: committed.draw_id,
          versionNumber: committed.version_number,
          rngSeed,
          revealPace: 'ceremony_10m',
          revealStartedAt: committed.reveal_started_at,
          ceremonyState: committed.ceremony_state ?? ceremonyStatePayload,
          autoTriggered: isAutoTriggered,
        }
      : {
          drawId: committed.draw_id,
          versionNumber: committed.version_number,
          rngSeed,
          revealPace,
          revealStartedAt: committed.reveal_started_at,
          resultSnapshot,
          autoTriggered: isAutoTriggered,
        };

  await broadcastGroupDrawRoomEvent(eventId, 'group_draw_started', broadcastPayload);

  return {
    drawId: committed.draw_id,
    versionNumber: committed.version_number,
    rngSeed,
    revealPace,
    revealStartedAt: committed.reveal_started_at,
    ceremonyState: committed.ceremony_state ?? ceremonyStatePayload,
    serverNow: committed.server_now ?? committed.reveal_started_at,
    resultSnapshot,
  };
}
