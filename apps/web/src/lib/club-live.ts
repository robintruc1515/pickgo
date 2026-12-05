import {
  determineWaterMatchWinner,
  evaluateWaterSetCompletion,
  formatWaterScoringRuleBadge,
  getWaterCapOptions,
  normalizeWaterScoringRules,
  type WaterMatchFormat,
  type WaterScoringRules,
  type WaterSetCompletionCheck,
  type WaterSetScore,
  type WaterSide,
} from '@tournament-os/engine';

export {
  evaluateWaterSetCompletion,
  formatWaterScoringRuleBadge,
  getWaterCapOptions,
  normalizeWaterScoringRules,
};

export const CHEER_REACTIONS = ['🔥', '👏', '🏆', '💪', '🏓'] as const;
export type CheerReactionEmoji = (typeof CHEER_REACTIONS)[number];

export interface ClubLiveRules extends WaterScoringRules {
  format: WaterMatchFormat;
}

export type ClubLiveSetHistoryItem = WaterSetScore;

export interface ClubLiveLiveState {
  team_a_name: string;
  team_b_name: string;
  current_set: number;
  score_a: number;
  score_b: number;
  serving_side: WaterSide;
  server_number: 1 | 2;
  sets_history: ClubLiveSetHistoryItem[];
  winner_side: WaterSide | null;
  note: string;
}

export interface ClubLiveUndoSnapshot {
  current_set: number;
  score_a: number;
  score_b: number;
  serving_side: WaterSide;
  server_number: 1 | 2;
  sets_history: ClubLiveSetHistoryItem[];
  winner_side: WaterSide | null;
}

export interface ClubLiveScoreboardState {
  rules: ClubLiveRules;
  live: ClubLiveLiveState;
  undo_stack: ClubLiveUndoSnapshot[];
}

export interface ClubLiveRoomItem {
  id: string;
  club_id: string;
  host_user_id: string;
  co_scorer_user_id: string | null;
  title: string;
  external_tournament_name: string | null;
  stream_source_type: 'youtube' | 'facebook' | 'custom' | 'native';
  stream_url: string;
  status: 'live' | 'ended';
  scoreboard_enabled: boolean;
  scoreboard_state: ClubLiveScoreboardState;
  viewer_peak_count: number;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
  host_name?: string;
  host_avatar_url?: string | null;
  co_scorer_name?: string | null;
}

export interface ClubLiveMessageItem {
  id: string;
  room_id: string;
  club_id: string;
  sender_user_id: string;
  content: string;
  created_at: string;
  sender_name?: string;
  sender_avatar_url?: string | null;
}

export type ClubLiveScoreAction =
  | { type: 'SERVING_POINT' }
  | { type: 'SERVING_FAULT' }
  | { type: 'RALLY_POINT'; side: WaterSide }
  | { type: 'MANUAL_ADJUST'; side: WaterSide; delta: number }
  | { type: 'SWITCH_SERVE' }
  | { type: 'COMPLETE_SET' }
  | { type: 'UNDO' }
  | { type: 'UPDATE_RULES'; rules: Partial<ClubLiveRules> }
  | { type: 'UPDATE_META'; team_a_name?: string; team_b_name?: string; note?: string };

const MAX_UNDO_STACK = 20;

export function createDefaultClubLiveScoreboard(opts?: {
  team_a_name?: string;
  team_b_name?: string;
  rules?: Partial<ClubLiveRules>;
  note?: string;
}): ClubLiveScoreboardState {
  const baseRules = normalizeWaterScoringRules(opts?.rules);
  const format: WaterMatchFormat =
    opts?.rules?.format === 'singles' ? 'singles' : 'doubles';

  return {
    rules: {
      format,
      ...baseRules,
    },
    live: {
      team_a_name: opts?.team_a_name?.trim().slice(0, 80) || 'Đội nhà',
      team_b_name: opts?.team_b_name?.trim().slice(0, 80) || 'Đối thủ',
      current_set: 1,
      score_a: 0,
      score_b: 0,
      serving_side: 'a',
      server_number: format === 'doubles' && baseRules.scoring_mode === 'side_out' ? 2 : 1,
      sets_history: [],
      winner_side: null,
      note: opts?.note?.trim().slice(0, 160) || '',
    },
    undo_stack: [],
  };
}

function normalizeSetsHistory(raw: unknown): ClubLiveSetHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ClubLiveSetHistoryItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const setNum = Number(obj.set_number ?? i + 1);
    const scoreA = Number(obj.score_a ?? 0);
    const scoreB = Number(obj.score_b ?? 0);
    items.push({
      set_number: Number.isFinite(setNum) ? Math.max(1, Math.floor(setNum)) : i + 1,
      score_a: Number.isFinite(scoreA) ? Math.max(0, Math.floor(scoreA)) : 0,
      score_b: Number.isFinite(scoreB) ? Math.max(0, Math.floor(scoreB)) : 0,
    });
  }
  return items;
}

function normalizeUndoSnapshot(raw: unknown): ClubLiveUndoSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const curSet = Number(obj.current_set ?? 1);
  const sA = Number(obj.score_a ?? 0);
  const sB = Number(obj.score_b ?? 0);
  return {
    current_set: Number.isFinite(curSet) ? Math.max(1, Math.floor(curSet)) : 1,
    score_a: Number.isFinite(sA) ? Math.max(0, Math.floor(sA)) : 0,
    score_b: Number.isFinite(sB) ? Math.max(0, Math.floor(sB)) : 0,
    serving_side: obj.serving_side === 'b' ? 'b' : 'a',
    server_number: obj.server_number === 1 ? 1 : 2,
    sets_history: normalizeSetsHistory(obj.sets_history),
    winner_side: obj.winner_side === 'a' || obj.winner_side === 'b' ? obj.winner_side : null,
  };
}

export function normalizeClubLiveScoreboard(raw: unknown): ClubLiveScoreboardState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const hasCanonical = Boolean(
    obj.rules && typeof obj.rules === 'object' && obj.live && typeof obj.live === 'object',
  );

  const rawRules =
    obj.rules && typeof obj.rules === 'object'
      ? (obj.rules as Partial<ClubLiveRules>)
      : {};
  const baseRules = normalizeWaterScoringRules(rawRules);
  const format: WaterMatchFormat = rawRules.format === 'singles' ? 'singles' : 'doubles';

  const rawLive =
    hasCanonical
      ? (obj.live as Record<string, unknown>)
      : obj;

  const teamA =
    typeof rawLive.team_a_name === 'string' && rawLive.team_a_name.trim()
      ? rawLive.team_a_name.trim().slice(0, 80)
      : 'Đội nhà';
  const teamB =
    typeof rawLive.team_b_name === 'string' && rawLive.team_b_name.trim()
      ? rawLive.team_b_name.trim().slice(0, 80)
      : 'Đối thủ';

  let currentSet = 1;
  if (rawLive.current_set !== undefined) {
    const parsed = Number(rawLive.current_set);
    if (Number.isFinite(parsed)) currentSet = Math.max(1, Math.min(5, Math.floor(parsed)));
  } else if (typeof rawLive.set_label === 'string') {
    const m = rawLive.set_label.match(/(\d+)/);
    if (m) currentSet = Math.max(1, Math.min(5, Number(m[1])));
  }

  const parsedA = Number(rawLive.score_a ?? 0);
  const parsedB = Number(rawLive.score_b ?? 0);
  const servingSide: WaterSide = rawLive.serving_side === 'b' ? 'b' : 'a';
  const serverNumber: 1 | 2 =
    format === 'singles' || baseRules.scoring_mode === 'rally'
      ? 1
      : rawLive.server_number === 1
        ? 1
        : 2;
  const setsHistory = normalizeSetsHistory(rawLive.sets_history);
  const winnerSide: WaterSide | null =
    rawLive.winner_side === 'a' || rawLive.winner_side === 'b' ? rawLive.winner_side : null;
  const note = typeof rawLive.note === 'string' ? rawLive.note.trim().slice(0, 160) : '';

  const undoRaw = Array.isArray(obj.undo_stack) ? obj.undo_stack : [];
  const undoStack = undoRaw
    .map(normalizeUndoSnapshot)
    .filter((x): x is ClubLiveUndoSnapshot => x !== null)
    .slice(-MAX_UNDO_STACK);

  return {
    rules: {
      format,
      ...baseRules,
    },
    live: {
      team_a_name: teamA,
      team_b_name: teamB,
      current_set: currentSet,
      score_a: Number.isFinite(parsedA) ? Math.max(0, Math.floor(parsedA)) : 0,
      score_b: Number.isFinite(parsedB) ? Math.max(0, Math.floor(parsedB)) : 0,
      serving_side: servingSide,
      server_number: serverNumber,
      sets_history: setsHistory,
      winner_side: winnerSide,
      note,
    },
    undo_stack: undoStack,
  };
}

export function getClubLiveCallout(sb: ClubLiveScoreboardState): string {
  const sScore = sb.live.serving_side === 'a' ? sb.live.score_a : sb.live.score_b;
  const rScore = sb.live.serving_side === 'a' ? sb.live.score_b : sb.live.score_a;
  if (sb.rules.format === 'doubles' && sb.rules.scoring_mode === 'side_out') {
    return `${sScore}-${rScore}-${sb.live.server_number}`;
  }
  return `${sScore}-${rScore}`;
}

export function getClubLiveSetStatus(sb: ClubLiveScoreboardState): WaterSetCompletionCheck {
  return evaluateWaterSetCompletion(sb.live.score_a, sb.live.score_b, sb.rules);
}

function makeUndoSnapshot(live: ClubLiveLiveState): ClubLiveUndoSnapshot {
  return {
    current_set: live.current_set,
    score_a: live.score_a,
    score_b: live.score_b,
    serving_side: live.serving_side,
    server_number: live.server_number,
    sets_history: live.sets_history.map((s) => ({ ...s })),
    winner_side: live.winner_side,
  };
}

export function applyClubLiveScoreAction(
  current: ClubLiveScoreboardState,
  action: ClubLiveScoreAction,
): ClubLiveScoreboardState {
  const sb = normalizeClubLiveScoreboard(current);
  const { rules, live, undo_stack } = sb;

  if (action.type === 'UNDO') {
    if (undo_stack.length === 0) return sb;
    const prevSnap = undo_stack[undo_stack.length - 1];
    return {
      rules,
      live: {
        ...live,
        current_set: prevSnap.current_set,
        score_a: prevSnap.score_a,
        score_b: prevSnap.score_b,
        serving_side: prevSnap.serving_side,
        server_number:
          rules.format === 'doubles' && rules.scoring_mode === 'side_out'
            ? prevSnap.server_number
            : 1,
        sets_history: prevSnap.sets_history,
        winner_side: prevSnap.winner_side,
      },
      undo_stack: undo_stack.slice(0, -1),
    };
  }

  if (action.type === 'UPDATE_RULES') {
    const mergedRaw: Partial<ClubLiveRules> = {
      ...rules,
      ...action.rules,
      scoring_mode:
        action.rules.scoring_mode ??
        (action.rules.rally_scoring !== undefined
          ? action.rules.rally_scoring
            ? 'rally'
            : 'side_out'
          : rules.scoring_mode),
    };
    const nextWaterRules = normalizeWaterScoringRules(mergedRaw);
    const nextFormat: WaterMatchFormat =
      mergedRaw.format === 'singles' ? 'singles' : 'doubles';
    return {
      rules: {
        format: nextFormat,
        ...nextWaterRules,
      },
      live: {
        ...live,
        server_number:
          nextFormat === 'doubles' && nextWaterRules.scoring_mode === 'side_out'
            ? live.server_number
            : 1,
      },
      undo_stack,
    };
  }

  if (action.type === 'UPDATE_META') {
    return {
      rules,
      live: {
        ...live,
        team_a_name:
          action.team_a_name !== undefined
            ? action.team_a_name.trim().slice(0, 80) || 'Đội nhà'
            : live.team_a_name,
        team_b_name:
          action.team_b_name !== undefined
            ? action.team_b_name.trim().slice(0, 80) || 'Đối thủ'
            : live.team_b_name,
        note:
          action.note !== undefined ? action.note.trim().slice(0, 160) : live.note,
      },
      undo_stack,
    };
  }

  const nextUndo = [...undo_stack, makeUndoSnapshot(live)].slice(-MAX_UNDO_STACK);

  if (action.type === 'SERVING_POINT') {
    return {
      rules,
      live: {
        ...live,
        score_a: live.serving_side === 'a' ? live.score_a + 1 : live.score_a,
        score_b: live.serving_side === 'b' ? live.score_b + 1 : live.score_b,
      },
      undo_stack: nextUndo,
    };
  }

  if (action.type === 'SERVING_FAULT') {
    if (rules.format === 'doubles' && rules.scoring_mode === 'side_out' && live.server_number === 1) {
      return {
        rules,
        live: {
          ...live,
          server_number: 2,
        },
        undo_stack: nextUndo,
      };
    }
    return {
      rules,
      live: {
        ...live,
        serving_side: live.serving_side === 'a' ? 'b' : 'a',
        server_number: 1,
      },
      undo_stack: nextUndo,
    };
  }

  if (action.type === 'RALLY_POINT') {
    return {
      rules,
      live: {
        ...live,
        score_a: action.side === 'a' ? live.score_a + 1 : live.score_a,
        score_b: action.side === 'b' ? live.score_b + 1 : live.score_b,
        serving_side: action.side,
        server_number: 1,
      },
      undo_stack: nextUndo,
    };
  }

  if (action.type === 'MANUAL_ADJUST') {
    const nextA =
      action.side === 'a' ? Math.max(0, live.score_a + action.delta) : live.score_a;
    const nextB =
      action.side === 'b' ? Math.max(0, live.score_b + action.delta) : live.score_b;
    return {
      rules,
      live: {
        ...live,
        score_a: nextA,
        score_b: nextB,
      },
      undo_stack: nextUndo,
    };
  }

  if (action.type === 'SWITCH_SERVE') {
    return {
      rules,
      live: {
        ...live,
        serving_side: live.serving_side === 'a' ? 'b' : 'a',
        server_number: 1,
      },
      undo_stack: nextUndo,
    };
  }

  if (action.type === 'COMPLETE_SET') {
    const finishedSet: ClubLiveSetHistoryItem = {
      set_number: live.current_set,
      score_a: live.score_a,
      score_b: live.score_b,
    };
    const nextHistory = [
      ...live.sets_history.filter((s) => s.set_number !== live.current_set),
      finishedSet,
    ].sort((x, y) => x.set_number - y.set_number);

    let setsWonA = 0;
    let setsWonB = 0;
    for (const s of nextHistory) {
      if (s.score_a > s.score_b) setsWonA += 1;
      else if (s.score_b > s.score_a) setsWonB += 1;
    }

    const setsNeeded = rules.best_of_sets === 3 ? 2 : 1;
    const matchWinner: WaterSide | null =
      setsWonA >= setsNeeded
        ? 'a'
        : setsWonB >= setsNeeded
          ? 'b'
          : nextHistory.length >= rules.best_of_sets
            ? determineWaterMatchWinner(nextHistory, rules.best_of_sets)
            : null;

    if (matchWinner) {
      return {
        rules,
        live: {
          ...live,
          sets_history: nextHistory,
          winner_side: matchWinner,
        },
        undo_stack: nextUndo,
      };
    }

    return {
      rules,
      live: {
        ...live,
        current_set: Math.min(5, nextHistory.length + 1),
        score_a: 0,
        score_b: 0,
        serving_side: 'a',
        server_number:
          rules.format === 'doubles' && rules.scoring_mode === 'side_out' ? 2 : 1,
        sets_history: nextHistory,
        winner_side: null,
      },
      undo_stack: nextUndo,
    };
  }

  return sb;
}

export function formatClubLiveScoreSummary(sb: ClubLiveScoreboardState): string {
  const { live } = normalizeClubLiveScoreboard(sb);
  if (live.winner_side && live.sets_history.length > 0) {
    return live.sets_history.map((s) => `${s.score_a}-${s.score_b}`).join(' · ');
  }
  const past = live.sets_history
    .filter((s) => s.set_number < live.current_set)
    .map((s) => `${s.score_a}-${s.score_b}`);
  past.push(`${live.score_a}-${live.score_b}`);
  return past.join(' · ');
}

export function formatClubLiveReplayPost({
  title,
  externalTournamentName,
  scoreboardEnabled,
  scoreboardState,
  replayUrl,
  streamUrl,
}: {
  title: string;
  externalTournamentName?: string | null;
  scoreboardEnabled: boolean;
  scoreboardState: ClubLiveScoreboardState;
  replayUrl: string;
  streamUrl?: string | null;
}): { title: string; content: string; metadata: Record<string, unknown> } {
  const sb = normalizeClubLiveScoreboard(scoreboardState);
  const scoreSummary = formatClubLiveScoreSummary(sb);
  const ruleBadge = formatWaterScoringRuleBadge(sb.rules);
  const formatLabel = sb.rules.format === 'singles' ? 'Đơn' : 'Đôi';
  const lines: string[] = [
    `📺 Kết thúc Livestream: ${title.trim()}`,
    externalTournamentName?.trim()
      ? `🏆 Giải đấu: ${externalTournamentName.trim()}`
      : null,
    scoreboardEnabled ? `⚙️ Thể thức: ${formatLabel} · ${ruleBadge}` : null,
    scoreboardEnabled
      ? `🏓 Tỷ số: ${sb.live.team_a_name} (${scoreSummary}) ${sb.live.team_b_name}`
      : null,
    sb.live.note ? `📝 ${sb.live.note}` : null,
    `📼 Xem lại trận đấu & chat cổ vũ trên PickGo: ${replayUrl}`,
    streamUrl ? `🔗 Video gốc: ${streamUrl}` : null,
  ].filter((x): x is string => Boolean(x));

  return {
    title: `📺 Kết quả Live: ${title.trim()}`,
    content: lines.join('\n'),
    metadata: {
      kind: 'club_live_replay',
      title: title.trim(),
      external_tournament_name: externalTournamentName ?? null,
      scoreboard_enabled: scoreboardEnabled,
      scoreboard_state: sb,
      replay_url: replayUrl,
      stream_url: streamUrl ?? null,
    },
  };
}
