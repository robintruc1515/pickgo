import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  buildRrToKoBracketSpec,
  circleMethodRounds,
  generateGroupDraw,
  generateTeamBattleGroupSchedule,
  parseMlbMlpConfig,
  parseTeamBattleConfig,
  type GroupDrawRule,
  type GroupDrawTeamInput,
  type RevealPace,
  type UUID,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/server';
import type { GroupDrawResultSnapshot } from '@/lib/draw/group-draw-types';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';

const VALID_RULES = new Set<GroupDrawRule>([
  'open_random',
  'pot_seeding',
  'balanced_club_guard',
]);
const VALID_PACES = new Set<RevealPace>(['dramatic_9_5s', 'fast_5s']);

function generateGroupSeed(): string {
  const year = new Date().getFullYear();
  const hex = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `PG-GRP-${year}-${hex}`;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId } = await context.params;
    if (!eventId) {
      return NextResponse.json({ error: 'Thiếu mã nội dung thi đấu.' }, { status: 400 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      rule?: GroupDrawRule;
      revealPace?: RevealPace;
      groupCount?: number;
      advancePerGroup?: number;
      hasThirdPlace?: boolean;
      seededTeamIds?: string[];
      reason?: string | null;
    };

    const rule: GroupDrawRule =
      body.rule && VALID_RULES.has(body.rule) ? body.rule : 'open_random';
    const revealPace: RevealPace =
      body.revealPace && VALID_PACES.has(body.revealPace)
        ? body.revealPace
        : 'dramatic_9_5s';

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`group-draw-exec:${user.id}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const { data: cat, error: catErr } = await supabase
      .from('categories')
      .select(
        'id, tournament_id, type, format, group_count, advancing_per_group, team_size, team_battle_config, tournaments(club_id)',
      )
      .eq('id', eventId)
      .single();

    if (catErr || !cat) {
      return NextResponse.json({ error: 'Không tìm thấy nội dung thi đấu.' }, { status: 404 });
    }

    const tournament = cat.tournaments as unknown as { club_id: string | null } | null;
    const clubId = tournament?.club_id ?? null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: canManage } = await (supabase as any).rpc('is_tournament_manager', {
      p_tournament_id: cat.tournament_id,
    });
    let isAuthorized = Boolean(canManage);
    if (!isAuthorized && clubId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: isStaff } = await (supabase as any).rpc('is_club_staff', {
        p_club_id: clubId,
      });
      isAuthorized = Boolean(isStaff);
    }
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const fmt = String(cat.format);
    if (fmt !== 'rr_to_ko' && fmt !== 'round_robin_knockout' && fmt !== 'knockout') {
      return NextResponse.json(
        { error: 'Chỉ hỗ trợ bốc thăm chia bảng/nhánh cho thể thức Vòng bảng -> Knockout hoặc Loại trực tiếp.' },
        { status: 400 },
      );
    }

    const { data: teamRows, error: teamsErr } = await supabase
      .from('teams')
      .select(
        'id, name, seed, withdrawn, team_roster(player_id, profile_id, is_active, players(club_id), profiles(avatar_url)), team_players(player_id)',
      )
      .eq('category_id', eventId)
      .eq('withdrawn', false)
      .order('seed', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (teamsErr) {
      return NextResponse.json({ error: teamsErr.message }, { status: 400 });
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
      return NextResponse.json(
        {
          error: mlbConfig
            ? `Còn ${unpairedCount} đội MLB chưa đủ tối thiểu ${requiredRosterSize} VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi quay chia bảng.`
            : isTeamBattle
              ? `Còn ${unpairedCount} đội chưa đủ ${requiredRosterSize} VĐV (2 Nam – 2 Nữ). Vui lòng kiểm tra đội hình trước khi quay chia bảng.`
              : `Nội dung Đôi còn ${unpairedCount} đội chưa ghép đủ 2 VĐV. Vui lòng ghép cặp trước khi quay chia bảng.`,
        },
        { status: 400 },
      );
    }

    const seededSet = new Set(body.seededTeamIds ?? []);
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
      return NextResponse.json(
        { error: 'Cần tối thiểu 2 đội tham gia để quay chia bảng / xếp nhánh.' },
        { status: 400 },
      );
    }

    const format = cat.format === 'knockout' ? 'knockout' : 'rr_to_ko';
    const groupCount =
      format === 'knockout'
        ? 0
        : Math.max(2, Math.min(body.groupCount ?? cat.group_count ?? 2, teams.length));
    const advancePerGroup =
      format === 'knockout' ? 0 : Math.max(1, body.advancePerGroup ?? cat.advancing_per_group ?? 2);
    const hasThirdPlace = body.hasThirdPlace ?? true;
    const rngSeed = generateGroupSeed();

    const drawOutput = generateGroupDraw({
      teams,
      format,
      groupCount,
      rule,
      rngSeed,
    });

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

    // Preserve exact knockout bracket slot order when format === 'knockout'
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
      ruleUsed: rule,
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: commitRes, error: commitErr } = await (supabase as any).rpc(
      'commit_group_draw_snapshot',
      {
        p_event_id: eventId,
        p_draw_scope: drawScope,
        p_group_draw_rule: rule,
        p_reveal_pace: revealPace,
        p_rng_seed: rngSeed,
        p_locked_entries: teams,
        p_result_snapshot: resultSnapshot,
        p_reason: body.reason ?? null,
      },
    );

    if (commitErr) {
      const msg = String(commitErr.message ?? '');
      if (msg.includes('REDRAW_REASON_REQUIRED')) {
        return NextResponse.json(
          { error: 'Bắt buộc nhập lý do bốc thăm lại (tối thiểu 5 ký tự) để lưu Nhật ký BTC.' },
          { status: 400 },
        );
      }
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const committed = commitRes as {
      draw_id: string;
      version_number: number;
      reveal_started_at: string;
    };

    return NextResponse.json({
      drawId: committed.draw_id,
      versionNumber: committed.version_number,
      rngSeed,
      revealPace,
      revealStartedAt: committed.reveal_started_at,
      resultSnapshot,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi máy chủ khi quay chia bảng.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
