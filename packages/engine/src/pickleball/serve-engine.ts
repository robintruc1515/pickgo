// ============================================================================
// PickGo International Pickleball Serve & Court Positioning Engine
// ============================================================================
// Pure domain engine reusable across Kèo Nước ("water_matches") and Official
// Tournament Referee Console (`/referee/[token]`). Zero UI or Supabase imports.
// ============================================================================

import {
  evaluateWaterSetCompletion,
  normalizeWaterScoringRules,
  type WaterMatchFormat,
  type WaterScoringMode,
  type WaterScoringRules,
  type WaterSetCompletionCheck,
  type WaterSetScore,
  type WaterSide,
} from '../water/water-match.js';

export type PickleballCourtTheme = 'us_open_blue' | 'nordic_pickgo';

export interface PickleballCourtPlayer {
  id: string;
  name: string;
  avatarUrl?: string | null;
}

export interface PickleballBoxPositions {
  right_player_id: string | null;
  left_player_id: string | null;
}

export interface PickleballLiveStateJson {
  serving_side: WaterSide;
  server_number: 1 | 2;
  active_server_player_id: string | null;
  positions: {
    a: PickleballBoxPositions;
    b: PickleballBoxPositions;
  };
  court_swapped: boolean;
  court_theme: PickleballCourtTheme;
}

export interface PickleballRallyLogItem {
  id: string;
  timeLabel: string;
  kind: 'point' | 'fault' | 'info' | 'undo';
  text: string;
}

export interface PickleballServeSnapshot {
  sets: WaterSetScore[];
  activeSetIdx: number;
  servingSide: WaterSide;
  serverNumber: 1 | 2;
  positions: {
    a: PickleballBoxPositions;
    b: PickleballBoxPositions;
  };
  activeServerPlayerId: string | null;
  courtSwapped: boolean;
  midBannerDismissed: boolean;
}

export interface PickleballServeState {
  format: WaterMatchFormat;
  scoringMode: WaterScoringMode;
  targetScore: number;
  winByTwo: boolean;
  capScore: number | null;
  bestOfSets: number;
  teamA: PickleballCourtPlayer[];
  teamB: PickleballCourtPlayer[];
  sets: WaterSetScore[];
  activeSetIdx: number;
  servingSide: WaterSide;
  serverNumber: 1 | 2;
  positions: {
    a: PickleballBoxPositions;
    b: PickleballBoxPositions;
  };
  activeServerPlayerId: string | null;
  courtSwapped: boolean;
  courtTheme: PickleballCourtTheme;
  midBannerDismissed: boolean;
  history: PickleballServeSnapshot[];
  logs: PickleballRallyLogItem[];
}

export interface PickleballServerReceiverInfo {
  serverId: string | null;
  serverName: string;
  serverBox: 'right' | 'left';
  receiverId: string | null;
  receiverName: string;
  receiverBox: 'right' | 'left';
  partnerServerId: string | null;
  partnerServerName: string | null;
  partnerReceiverId: string | null;
  partnerReceiverName: string | null;
}

export interface PickleballCallout {
  formatted: string;
  prompt: string;
  info: PickleballServerReceiverInfo;
}

export interface PickleballSetStatus {
  completion: WaterSetCompletionCheck;
  finished: boolean;
  isDeuce: boolean;
  isMatchPoint: boolean;
  showMidSwap: boolean;
  halfMark: number;
}

export interface PickleballCourtToken {
  playerId: string;
  name: string;
  xPct: number;
  yPct: number;
  box: 'right' | 'left';
  logicalSide: WaterSide;
  isServer: boolean;
  isReceiver: boolean;
  isReceiverPartner: boolean;
}

export interface PickleballServePath {
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type PickleballServeAction =
  | { type: 'UNDO' }
  | { type: 'SET_FIRST_SERVER'; side: WaterSide }
  | { type: 'TOGGLE_COURT_SWAP' }
  | { type: 'DISMISS_MID_BANNER' }
  | { type: 'SET_COURT_THEME'; theme: PickleballCourtTheme }
  | { type: 'SWAP_TEAM_BOXES'; side: WaterSide }
  | { type: 'SERVING_SCORES' }
  | { type: 'SERVING_FAULT' }
  | { type: 'RALLY_POINT'; side: WaterSide }
  | { type: 'ADJUST_SCORE_MANUAL'; side: WaterSide; delta: number }
  | { type: 'FLIP_SET_SCORE' }
  | { type: 'SWITCH_SET'; setIdx: number }
  | { type: 'ADD_SET' }
  | {
      type: 'SUBSTITUTE_PLAYER';
      side: WaterSide;
      playerOutId: string;
      playerIn: PickleballCourtPlayer;
      note?: string;
    }
  | {
      type: 'UPDATE_RULE';
      scoringMode?: WaterScoringMode;
      targetScore?: number;
      winByTwo?: boolean;
      capScore?: number | null;
      bestOfSets?: 1 | 3;
    };

export const PICKLEBALL_COURT_THEMES: Record<
  PickleballCourtTheme,
  {
    key: PickleballCourtTheme;
    name: string;
    surround: string;
    court: string;
    kitchen: string;
  }
> = {
  us_open_blue: {
    key: 'us_open_blue',
    name: 'Sân US Open Blue',
    surround: '#143D2B',
    court: '#1E5FA8',
    kitchen: '#0F766E',
  },
  nordic_pickgo: {
    key: 'nordic_pickgo',
    name: 'Sân Nordic PickGo',
    surround: '#0A291F',
    court: '#165B43',
    kitchen: '#0F3D2E',
  },
};

function formatNowLabel(): string {
  try {
    return new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '00:00:00';
  }
}

function getPlayerName(
  playerId: string | null,
  playerMap: Map<string, PickleballCourtPlayer>,
  fallback: string,
): string {
  if (!playerId) return fallback;
  return playerMap.get(playerId)?.name ?? fallback;
}

function buildPlayerMap(state: Pick<PickleballServeState, 'teamA' | 'teamB'>) {
  const m = new Map<string, PickleballCourtPlayer>();
  for (const p of [...state.teamA, ...state.teamB]) {
    m.set(p.id, p);
  }
  return m;
}

function cloneSnapshot(s: PickleballServeState): PickleballServeSnapshot {
  return {
    sets: s.sets.map((st) => ({ ...st })),
    activeSetIdx: s.activeSetIdx,
    servingSide: s.servingSide,
    serverNumber: s.serverNumber,
    positions: {
      a: { ...s.positions.a },
      b: { ...s.positions.b },
    },
    activeServerPlayerId: s.activeServerPlayerId,
    courtSwapped: s.courtSwapped,
    midBannerDismissed: s.midBannerDismissed,
  };
}

export interface InitPickleballServeOptions {
  format: WaterMatchFormat;
  scoringRules?: Partial<WaterScoringRules> | null;
  teamA: PickleballCourtPlayer[];
  teamB: PickleballCourtPlayer[];
  sets?: WaterSetScore[];
  initialLiveState?: Partial<PickleballLiveStateJson> | null;
  firstServingSide?: WaterSide;
  courtTheme?: PickleballCourtTheme;
}

/**
 * Creates a clean serve state or hydrates from saved Supabase `live_state` JSONB.
 */
export function initPickleballServeState(
  opts: InitPickleballServeOptions,
): PickleballServeState {
  const normRules = normalizeWaterScoringRules(opts.scoringRules);
  const format: WaterMatchFormat = opts.format === 'singles' ? 'singles' : 'doubles';
  const sets: WaterSetScore[] =
    Array.isArray(opts.sets) && opts.sets.length > 0
      ? opts.sets.map((st) => ({ ...st }))
      : [{ set_number: 1, score_a: 0, score_b: 0 }];

  const defaultPos = {
    a: {
      right_player_id: opts.teamA[0]?.id ?? null,
      left_player_id: format === 'doubles' ? opts.teamA[1]?.id ?? null : null,
    },
    b: {
      right_player_id: opts.teamB[0]?.id ?? null,
      left_player_id: format === 'doubles' ? opts.teamB[1]?.id ?? null : null,
    },
  };

  const validIds = new Set([...opts.teamA, ...opts.teamB].map((p) => p.id));
  const saved = opts.initialLiveState;
  const savedPos = saved?.positions;

  const sanitizeSidePos = (
    team: PickleballCourtPlayer[],
    fallback: PickleballBoxPositions,
    raw?: Partial<PickleballBoxPositions>,
  ): PickleballBoxPositions => {
    const teamIds = new Set(team.map((p) => p.id));
    if (
      raw?.right_player_id &&
      teamIds.has(raw.right_player_id) &&
      (format === 'singles' ||
        (raw.left_player_id && teamIds.has(raw.left_player_id) && raw.left_player_id !== raw.right_player_id))
    ) {
      return {
        right_player_id: raw.right_player_id,
        left_player_id: format === 'doubles' ? raw.left_player_id ?? null : null,
      };
    }
    return fallback;
  };

  const positions = {
    a: sanitizeSidePos(opts.teamA, defaultPos.a, savedPos?.a),
    b: sanitizeSidePos(opts.teamB, defaultPos.b, savedPos?.b),
  };

  const servingSide: WaterSide =
    saved?.serving_side === 'a' || saved?.serving_side === 'b'
      ? saved.serving_side
      : opts.firstServingSide ?? 'a';

  const defaultServerNum: 1 | 2 =
    format === 'doubles' && normRules.scoring_mode === 'side_out' ? 2 : 1;
  const serverNumber: 1 | 2 =
    format === 'doubles' && normRules.scoring_mode === 'side_out'
      ? saved?.server_number === 1 || saved?.server_number === 2
        ? saved.server_number
        : defaultServerNum
      : 1;

  const activeServerPlayerId =
    saved?.active_server_player_id && validIds.has(saved.active_server_player_id)
      ? saved.active_server_player_id
      : positions[servingSide].right_player_id;

  const courtTheme: PickleballCourtTheme =
    saved?.court_theme === 'nordic_pickgo' || saved?.court_theme === 'us_open_blue'
      ? saved.court_theme
      : opts.courtTheme ?? 'us_open_blue';

  return {
    format,
    scoringMode: normRules.scoring_mode,
    targetScore: normRules.target_score,
    winByTwo: normRules.win_by_two,
    capScore: normRules.cap_score,
    bestOfSets: normRules.best_of_sets,
    teamA: opts.teamA,
    teamB: opts.teamB,
    sets,
    activeSetIdx: Math.max(0, sets.length - 1),
    servingSide,
    serverNumber,
    positions,
    activeServerPlayerId,
    courtSwapped: Boolean(saved?.court_swapped),
    courtTheme,
    midBannerDismissed: false,
    history: [],
    logs: [],
  };
}

/**
 * Serializes live court/serve fields for database `live_state` persistence & Realtime sync.
 */
export function extractPickleballLiveStateJson(
  state: PickleballServeState,
): PickleballLiveStateJson {
  return {
    serving_side: state.servingSide,
    server_number: state.serverNumber,
    active_server_player_id: state.activeServerPlayerId,
    positions: {
      a: { ...state.positions.a },
      b: { ...state.positions.b },
    },
    court_swapped: state.courtSwapped,
    court_theme: state.courtTheme,
  };
}

/**
 * Resolves exact active server, diagonal receiver, and box positions.
 */
export function getPickleballServerReceiver(
  state: PickleballServeState,
): PickleballServerReceiverInfo {
  const playerMap = buildPlayerMap(state);
  const currentSet = state.sets[state.activeSetIdx] ?? {
    set_number: 1,
    score_a: 0,
    score_b: 0,
  };
  const recSide: WaterSide = state.servingSide === 'a' ? 'b' : 'a';
  const sScore = state.servingSide === 'a' ? currentSet.score_a : currentSet.score_b;

  if (state.format === 'doubles') {
    const sPos = state.positions[state.servingSide];
    const rPos = state.positions[recSide];
    const serverBox: 'right' | 'left' =
      state.activeServerPlayerId === sPos.right_player_id ? 'right' : 'left';
    const serverId =
      serverBox === 'right' ? sPos.right_player_id : sPos.left_player_id;
    const partnerServerId =
      serverBox === 'right' ? sPos.left_player_id : sPos.right_player_id;
    const receiverBox = serverBox;
    const receiverId =
      receiverBox === 'right' ? rPos.right_player_id : rPos.left_player_id;
    const partnerReceiverId =
      receiverBox === 'right' ? rPos.left_player_id : rPos.right_player_id;

    return {
      serverId,
      serverName: getPlayerName(serverId, playerMap, 'Người giao'),
      serverBox,
      receiverId,
      receiverName: getPlayerName(receiverId, playerMap, 'Người nhận'),
      receiverBox,
      partnerServerId,
      partnerServerName: getPlayerName(partnerServerId, playerMap, 'Đồng đội'),
      partnerReceiverId,
      partnerReceiverName: getPlayerName(partnerReceiverId, playerMap, 'Sát lưới'),
    };
  }

  // Singles 1v1: even score -> right box, odd score -> left box
  const serverBox: 'right' | 'left' = sScore % 2 === 0 ? 'right' : 'left';
  const serverId = state.positions[state.servingSide].right_player_id;
  const receiverId = state.positions[recSide].right_player_id;
  return {
    serverId,
    serverName: getPlayerName(serverId, playerMap, 'Đội giao'),
    serverBox,
    receiverId,
    receiverName: getPlayerName(receiverId, playerMap, 'Đội nhận'),
    receiverBox: serverBox,
    partnerServerId: null,
    partnerServerName: null,
    partnerReceiverId: null,
    partnerReceiverName: null,
  };
}

/**
 * Computes official referee callout string (`0 - 0 - 2`) and serving prompt.
 */
export function getPickleballCallout(
  state: PickleballServeState,
): PickleballCallout {
  const currentSet = state.sets[state.activeSetIdx] ?? {
    set_number: 1,
    score_a: 0,
    score_b: 0,
  };
  const sScore = state.servingSide === 'a' ? currentSet.score_a : currentSet.score_b;
  const rScore = state.servingSide === 'a' ? currentSet.score_b : currentSet.score_a;
  const isDoublesSideOut =
    state.format === 'doubles' && state.scoringMode === 'side_out';
  const formatted = isDoublesSideOut
    ? `${sScore} - ${rScore} - ${state.serverNumber}`
    : `${sScore} - ${rScore}`;
  const info = getPickleballServerReceiver(state);
  const boxText = info.serverBox === 'right' ? 'Ô PHẢI' : 'Ô TRÁI';

  return {
    formatted,
    prompt: `📣 ${info.serverName} giao ${boxText} → ${info.receiverName}`,
    info,
  };
}

/**
 * Evaluates active set finish, Deuce, Match Point, and mid-game side-change reminder.
 */
export function checkPickleballSetStatus(
  state: PickleballServeState,
): PickleballSetStatus {
  const currentSet = state.sets[state.activeSetIdx] ?? {
    set_number: 1,
    score_a: 0,
    score_b: 0,
  };
  const completion = evaluateWaterSetCompletion(
    currentSet.score_a,
    currentSet.score_b,
    {
      target_score: state.targetScore,
      win_by_two: state.winByTwo,
      cap_score: state.capScore,
    },
  );
  const high = Math.max(currentSet.score_a, currentSet.score_b);
  const low = Math.min(currentSet.score_a, currentSet.score_b);
  const diff = high - low;
  const finished = completion.canFinish;
  const isDeuce =
    state.winByTwo &&
    !finished &&
    high >= state.targetScore - 1 &&
    low >= state.targetScore - 1 &&
    diff < 2;
  const isMatchPoint =
    !finished &&
    ((!state.winByTwo && high === state.targetScore - 1) ||
      (state.winByTwo &&
        high >= state.targetScore - 1 &&
        (diff >= 1 || (state.capScore !== null && high === state.capScore - 1))));
  const halfMark =
    state.targetScore > 21
      ? Math.ceil(state.targetScore / 2)
      : state.targetScore >= 21
        ? 11
        : state.targetScore >= 15
          ? 8
          : 6;
  const showMidSwap =
    !state.courtSwapped &&
    !state.midBannerDismissed &&
    high >= halfMark &&
    !finished;

  return {
    completion,
    finished,
    isDeuce,
    isMatchPoint,
    showMidSwap,
    halfMark,
  };
}

/**
 * Applies a pure deterministic referee action, returning the updated immutable state.
 */
export function applyPickleballServeAction(
  prev: PickleballServeState,
  action: PickleballServeAction,
): PickleballServeState {
  const timeLabel = formatNowLabel();
  const next: PickleballServeState = {
    ...prev,
    sets: prev.sets.map((st) => ({ ...st })),
    positions: {
      a: { ...prev.positions.a },
      b: { ...prev.positions.b },
    },
    history: [...prev.history],
    logs: [...prev.logs],
  };

  const makeLog = (
    kind: PickleballRallyLogItem['kind'],
    text: string,
  ): PickleballRallyLogItem => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timeLabel,
    kind,
    text,
  });

  const beforeCallout = getPickleballCallout(prev).formatted;
  const playerMap = buildPlayerMap(next);

  if (action.type === 'UNDO') {
    const snap = next.history.pop();
    if (!snap) return prev;
    next.sets = snap.sets.map((st) => ({ ...st }));
    next.activeSetIdx = snap.activeSetIdx;
    next.servingSide = snap.servingSide;
    next.serverNumber = snap.serverNumber;
    next.positions = { a: { ...snap.positions.a }, b: { ...snap.positions.b } };
    next.activeServerPlayerId = snap.activeServerPlayerId;
    next.courtSwapped = snap.courtSwapped;
    next.midBannerDismissed = snap.midBannerDismissed;
    next.logs.unshift(
      makeLog('undo', `↶ Hoàn tác về ${getPickleballCallout(next).formatted}`),
    );
    return next;
  }

  if (action.type === 'DISMISS_MID_BANNER') {
    next.midBannerDismissed = true;
    return next;
  }

  if (action.type === 'SET_COURT_THEME') {
    next.courtTheme = action.theme;
    return next;
  }

  if (action.type === 'SET_FIRST_SERVER') {
    const cur = next.sets[next.activeSetIdx];
    if (!cur || cur.score_a !== 0 || cur.score_b !== 0) return prev;
    next.servingSide = action.side;
    next.serverNumber =
      next.format === 'doubles' && next.scoringMode === 'side_out' ? 2 : 1;
    next.activeServerPlayerId = next.positions[action.side].right_player_id;
    return next;
  }

  if (action.type === 'TOGGLE_COURT_SWAP') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    next.courtSwapped = !next.courtSwapped;
    next.logs.unshift(makeLog('info', '⇄ Đổi bên sân (Đội Trái ↔ Đội Phải)'));
    return next;
  }

  if (action.type === 'SWAP_TEAM_BOXES') {
    if (next.format !== 'doubles') return prev;
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const side = action.side;
    const tmp = next.positions[side].right_player_id;
    next.positions[side].right_player_id = next.positions[side].left_player_id;
    next.positions[side].left_player_id = tmp;

    const cur = next.sets[next.activeSetIdx];
    if (
      side === next.servingSide &&
      cur &&
      cur.score_a === 0 &&
      cur.score_b === 0
    ) {
      next.activeServerPlayerId = next.positions[side].right_player_id;
    }

    const rName = getPlayerName(
      next.positions[side].right_player_id,
      playerMap,
      'Phải',
    );
    const lName = getPlayerName(
      next.positions[side].left_player_id,
      playerMap,
      'Trái',
    );
    next.logs.unshift(
      makeLog(
        'info',
        `⇄ Đổi ô Đội ${side.toUpperCase()}: ${rName} (Ô Phải) / ${lName} (Ô Trái)`,
      ),
    );
    return next;
  }

  if (action.type === 'SERVING_SCORES') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const sSide = next.servingSide;
    const cur = next.sets[next.activeSetIdx];
    if (!cur) return prev;

    if (sSide === 'a') cur.score_a += 1;
    else cur.score_b += 1;

    if (next.format === 'doubles') {
      const tmp = next.positions[sSide].right_player_id;
      next.positions[sSide].right_player_id = next.positions[sSide].left_player_id;
      next.positions[sSide].left_player_id = tmp;
    }

    const srvName = getPlayerName(next.activeServerPlayerId, playerMap, 'Giao bóng');
    const afterCallout = getPickleballCallout(next).formatted;
    next.logs.unshift(
      makeLog(
        'point',
        `+1 Đội ${sSide.toUpperCase()} (${srvName} giao) • ${beforeCallout} → ${afterCallout}${
          next.format === 'doubles' ? ' • Tự đổi ô đội giao' : ''
        }`,
      ),
    );
    return next;
  }

  if (action.type === 'SERVING_FAULT') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const sSide = next.servingSide;
    let note = '';

    if (next.format === 'doubles' && next.serverNumber === 1) {
      next.serverNumber = 2;
      const pos = next.positions[sSide];
      next.activeServerPlayerId =
        next.activeServerPlayerId === pos.right_player_id
          ? pos.left_player_id
          : pos.right_player_id;
      const nextSrvName = getPlayerName(
        next.activeServerPlayerId,
        playerMap,
        'Giao 2',
      );
      note = `Chuyển Giao 2 (${nextSrvName})`;
    } else {
      const newSide: WaterSide = sSide === 'a' ? 'b' : 'a';
      next.servingSide = newSide;
      next.serverNumber = 1;
      next.activeServerPlayerId = next.positions[newSide].right_player_id;
      const nextSrvName = getPlayerName(
        next.activeServerPlayerId,
        playerMap,
        'Giao 1',
      );
      note = `ĐỔI GIAO sang Đội ${newSide.toUpperCase()} (${nextSrvName} đứng Ô Phải → Giao 1)`;
    }

    const afterCallout = getPickleballCallout(next).formatted;
    next.logs.unshift(
      makeLog('fault', `🔄 Chặn giao • ${beforeCallout} → ${afterCallout} • ${note}`),
    );
    return next;
  }

  if (action.type === 'RALLY_POINT') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const side = action.side;
    const cur = next.sets[next.activeSetIdx];
    if (!cur) return prev;

    if (side === 'a') cur.score_a += 1;
    else cur.score_b += 1;
    const sc = side === 'a' ? cur.score_a : cur.score_b;

    if (side === next.servingSide) {
      if (next.format === 'doubles') {
        const tmp = next.positions[side].right_player_id;
        next.positions[side].right_player_id = next.positions[side].left_player_id;
        next.positions[side].left_player_id = tmp;
      }
    } else {
      next.servingSide = side;
      next.serverNumber = 1;
      if (next.format === 'doubles') {
        next.activeServerPlayerId =
          sc % 2 === 0
            ? next.positions[side].right_player_id
            : next.positions[side].left_player_id;
      } else {
        next.activeServerPlayerId = next.positions[side].right_player_id;
      }
    }

    const afterCallout = getPickleballCallout(next).formatted;
    next.logs.unshift(
      makeLog('point', `⚡ Rally +1 Đội ${side.toUpperCase()} • ${beforeCallout} → ${afterCallout}`),
    );
    return next;
  }

  if (action.type === 'ADJUST_SCORE_MANUAL') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const cur = next.sets[next.activeSetIdx];
    if (!cur) return prev;
    if (action.side === 'a') cur.score_a = Math.max(0, cur.score_a + action.delta);
    else cur.score_b = Math.max(0, cur.score_b + action.delta);
    const afterCallout = getPickleballCallout(next).formatted;
    next.logs.unshift(
      makeLog(
        'info',
        `✏️ Chỉnh tay ${action.delta >= 0 ? `+${action.delta}` : action.delta} Đội ${action.side.toUpperCase()} • ${afterCallout}`,
      ),
    );
    return next;
  }

  if (action.type === 'FLIP_SET_SCORE') {
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    const cur = next.sets[next.activeSetIdx];
    if (!cur) return prev;
    const tmp = cur.score_a;
    cur.score_a = cur.score_b;
    cur.score_b = tmp;
    next.logs.unshift(makeLog('info', '⇄ Đảo ngược tỷ số ván đấu'));
    return next;
  }

  if (action.type === 'SWITCH_SET') {
    if (action.setIdx < 0 || action.setIdx >= next.sets.length) return prev;
    next.activeSetIdx = action.setIdx;
    return next;
  }

  if (action.type === 'SUBSTITUTE_PLAYER') {
    const side = action.side;
    const outName = getPlayerName(action.playerOutId, playerMap, 'VĐV ra');
    const inPlayer = action.playerIn;
    if (side === 'a') {
      next.teamA = next.teamA.map((p) => (p.id === action.playerOutId ? inPlayer : p));
    } else {
      next.teamB = next.teamB.map((p) => (p.id === action.playerOutId ? inPlayer : p));
    }
    if (next.positions[side].right_player_id === action.playerOutId) {
      next.positions[side].right_player_id = inPlayer.id;
    }
    if (next.positions[side].left_player_id === action.playerOutId) {
      next.positions[side].left_player_id = inPlayer.id;
    }
    if (next.activeServerPlayerId === action.playerOutId) {
      next.activeServerPlayerId = inPlayer.id;
    }
    // Also remap playerOutId -> inPlayer.id inside existing history snapshots so UNDO keeps the substituted player on court
    next.history = prev.history.map((snap) => ({
      ...snap,
      positions: {
        a: {
          right_player_id:
            side === 'a' && snap.positions.a.right_player_id === action.playerOutId
              ? inPlayer.id
              : snap.positions.a.right_player_id,
          left_player_id:
            side === 'a' && snap.positions.a.left_player_id === action.playerOutId
              ? inPlayer.id
              : snap.positions.a.left_player_id,
        },
        b: {
          right_player_id:
            side === 'b' && snap.positions.b.right_player_id === action.playerOutId
              ? inPlayer.id
              : snap.positions.b.right_player_id,
          left_player_id:
            side === 'b' && snap.positions.b.left_player_id === action.playerOutId
              ? inPlayer.id
              : snap.positions.b.left_player_id,
        },
      },
      activeServerPlayerId:
        snap.activeServerPlayerId === action.playerOutId
          ? inPlayer.id
          : snap.activeServerPlayerId,
    }));
    next.logs.unshift(
      makeLog(
        'info',
        `⏱ Thay người Đội ${side.toUpperCase()}: ${outName} → ${inPlayer.name}${
          action.note ? ` (${action.note})` : ''
        }`,
      ),
    );
    return next;
  }

  if (action.type === 'ADD_SET') {
    if (next.sets.length >= 3) return prev;
    next.history = [...prev.history.slice(-24), cloneSnapshot(prev)];
    next.sets.push({
      set_number: next.sets.length + 1,
      score_a: 0,
      score_b: 0,
    });
    next.activeSetIdx = next.sets.length - 1;
    next.serverNumber =
      next.format === 'doubles' && next.scoringMode === 'side_out' ? 2 : 1;
    next.activeServerPlayerId = next.positions[next.servingSide].right_player_id;
    next.midBannerDismissed = false;
    next.logs.unshift(makeLog('info', `🎾 Bắt đầu Ván ${next.sets.length}`));
    return next;
  }

  if (action.type === 'UPDATE_RULE') {
    next.scoringMode = action.scoringMode ?? next.scoringMode;
    next.targetScore = action.targetScore ?? next.targetScore;
    next.bestOfSets = action.bestOfSets ?? next.bestOfSets;
    next.winByTwo =
      typeof action.winByTwo === 'boolean' ? action.winByTwo : next.winByTwo;
    next.capScore = next.winByTwo
      ? action.capScore !== undefined
        ? action.capScore
        : next.capScore
      : null;

    if (
      next.format === 'doubles' &&
      next.scoringMode === 'side_out' &&
      next.sets[next.activeSetIdx]?.score_a === 0 &&
      next.sets[next.activeSetIdx]?.score_b === 0
    ) {
      next.serverNumber = 2;
      next.activeServerPlayerId = next.positions[next.servingSide].right_player_id;
    } else if (next.scoringMode === 'rally') {
      next.serverNumber = 1;
    }
    return next;
  }

  return prev;
}

/**
 * Computes tactical court token coordinates (% relative to 44ft x 20ft canvas)
 * for all active players on Left and Right halves.
 */
export function getPickleballCourtTokens(
  state: PickleballServeState,
): PickleballCourtToken[] {
  const playerMap = buildPlayerMap(state);
  const info = getPickleballServerReceiver(state);
  const leftSide: WaterSide = state.courtSwapped ? 'b' : 'a';
  const rightSide: WaterSide = state.courtSwapped ? 'a' : 'b';
  const tokens: PickleballCourtToken[] = [];

  const buildHalf = (logicalSide: WaterSide, isLeftHalf: boolean) => {
    const teamIsServing = state.servingSide === logicalSide;
    const xBaseline = isLeftHalf ? 9 : 91;
    const xKitchen = isLeftHalf ? 31 : 69;

    // Facing net:
    // Left half faces RIGHT -> Left box (Odd) = top 25%, Right box (Even) = bottom 75%
    // Right half faces LEFT -> Right box (Even) = top 25%, Left box (Odd) = bottom 75%
    const yForBox = (box: 'right' | 'left'): number => {
      if (isLeftHalf) return box === 'left' ? 25 : 75;
      return box === 'right' ? 25 : 75;
    };

    if (state.format === 'doubles') {
      (['right', 'left'] as const).forEach((box) => {
        const pid =
          box === 'right'
            ? state.positions[logicalSide].right_player_id
            : state.positions[logicalSide].left_player_id;
        if (!pid) return;
        const isServer = teamIsServing && info.serverBox === box;
        const isReceiver = !teamIsServing && info.receiverBox === box;
        const isReceiverPartner = !teamIsServing && info.receiverBox !== box;

        tokens.push({
          playerId: pid,
          name: getPlayerName(pid, playerMap, 'VĐV'),
          xPct: isReceiverPartner ? xKitchen : xBaseline,
          yPct: yForBox(box),
          box,
          logicalSide,
          isServer,
          isReceiver,
          isReceiverPartner,
        });
      });
    } else {
      const box = teamIsServing ? info.serverBox : info.receiverBox;
      const pid = state.positions[logicalSide].right_player_id;
      if (!pid) return;
      tokens.push({
        playerId: pid,
        name: getPlayerName(pid, playerMap, 'VĐV'),
        xPct: xBaseline,
        yPct: yForBox(box),
        box,
        logicalSide,
        isServer: teamIsServing,
        isReceiver: !teamIsServing,
        isReceiverPartner: false,
      });
    }
  };

  buildHalf(leftSide, true);
  buildHalf(rightSide, false);
  return tokens;
}

/**
 * Computes diagonal quadratic Bezier SVG curve path (in 500x240 viewBox)
 * from Server token to diagonal Receiver token.
 */
export function getPickleballServeCurve(
  tokens: PickleballCourtToken[],
): PickleballServePath | null {
  const srv = tokens.find((t) => t.isServer);
  const rec = tokens.find((t) => t.isReceiver);
  if (!srv || !rec) return null;

  const x1 = (srv.xPct / 100) * 500;
  const y1 = (srv.yPct / 100) * 240;
  const x2 = (rec.xPct / 100) * 500;
  const y2 = (rec.yPct / 100) * 240;
  const ctrlX = 250;
  const ctrlY = (y1 + y2) / 2 - 22;

  return {
    d: `M ${x1} ${y1} Q ${ctrlX} ${ctrlY} ${x2} ${y2}`,
    x1,
    y1,
    x2,
    y2,
  };
}
