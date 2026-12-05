export const CHEER_REACTIONS = ['🔥', '👏', '🏆', '💪', '🏓'] as const;
export type CheerReactionEmoji = (typeof CHEER_REACTIONS)[number];

export interface ClubLiveScoreboardState {
  team_a_name: string;
  team_b_name: string;
  score_a: number;
  score_b: number;
  set_label: string;
  note: string;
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

export const CLUB_LIVE_SET_LABELS = ['Set 1', 'Set 2', 'Set 3', 'Trận đơn'] as const;

export function normalizeClubLiveScoreboard(
  raw: unknown,
): ClubLiveScoreboardState {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const teamA =
    typeof obj.team_a_name === 'string' && obj.team_a_name.trim()
      ? obj.team_a_name.trim().slice(0, 80)
      : 'Đội nhà';
  const teamB =
    typeof obj.team_b_name === 'string' && obj.team_b_name.trim()
      ? obj.team_b_name.trim().slice(0, 80)
      : 'Đối thủ';
  const setLabel =
    typeof obj.set_label === 'string' && obj.set_label.trim()
      ? obj.set_label.trim().slice(0, 32)
      : 'Set 1';
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 160) : '';

  const parsedA = Number(obj.score_a);
  const parsedB = Number(obj.score_b);

  return {
    team_a_name: teamA,
    team_b_name: teamB,
    score_a: Number.isFinite(parsedA) ? Math.max(0, Math.floor(parsedA)) : 0,
    score_b: Number.isFinite(parsedB) ? Math.max(0, Math.floor(parsedB)) : 0,
    set_label: setLabel,
    note,
  };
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
  const lines: string[] = [
    `📺 Kết thúc Livestream: ${title.trim()}`,
    externalTournamentName?.trim()
      ? `🏆 Giải đấu: ${externalTournamentName.trim()}`
      : null,
    scoreboardEnabled
      ? `🏓 Tỷ số cuối (${sb.set_label}): ${sb.team_a_name} ${sb.score_a} - ${sb.score_b} ${sb.team_b_name}`
      : null,
    sb.note ? `📝 ${sb.note}` : null,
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
