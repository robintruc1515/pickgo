import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';

export type ClubPostType =
  | 'post'
  | 'announcement'
  | 'poll'
  | 'tournament_recap'
  | 'auto_highlight'
  | 'tournament_invite'
  | 'partner_finder'
  | 'water_match_card';

export type ClubPostVisibility = 'club_only' | 'public_community';

export interface PostableClubOption {
  id: string;
  name: string;
  logo_url: string | null;
}

export interface PublishClubPostInput {
  clubId: string | null | undefined;
  tournamentId?: string | null;
  postType?: ClubPostType;
  visibility?: ClubPostVisibility;
  title?: string | null;
  content: string;
  metadata?: Record<string, unknown>;
}

export type PublishClubPostResult =
  | { ok: true; postId: string }
  | { ok: false; error: string };

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Translate PostgREST / Postgres errors on `club_posts` into concise Vietnamese UI messages.
 */
export function formatClubPostErrorVi(err: unknown): string {
  if (!err) return 'Không thể đăng bài lên Tường CLB.';

  const errObj =
    typeof err === 'object' && err !== null
      ? (err as { code?: unknown; message?: unknown; details?: unknown })
      : null;

  const code = typeof errObj?.code === 'string' ? errObj.code : '';
  const rawMessage =
    typeof err === 'string'
      ? err
      : typeof errObj?.message === 'string'
        ? errObj.message
        : err instanceof Error
          ? err.message
          : '';
  const lower = rawMessage.toLowerCase();

  if (
    code === '42501' ||
    lower.includes('row-level security') ||
    lower.includes('permission denied')
  ) {
    return 'Bạn chưa có quyền đăng bài trên Tường CLB này (cần là thành viên CLB được cấp quyền đăng bài).';
  }

  if (
    code === '22P02' ||
    lower.includes('invalid input syntax for type uuid')
  ) {
    return 'CLB đích không hợp lệ. Vui lòng chọn lại CLB muốn chia sẻ.';
  }

  if (
    lower.includes('schema cache') ||
    lower.includes('could not find the') ||
    code === '42703' ||
    code === 'PGRST204'
  ) {
    return 'Dữ liệu bài đăng chưa khớp cấu trúc hệ thống. Vui lòng tải lại trang và thử lại.';
  }

  if (code === '23514' || lower.includes('check constraint')) {
    return 'Loại bài viết hoặc chế độ hiển thị không hợp lệ.';
  }

  return rawMessage || 'Không thể đăng bài lên Tường CLB.';
}

/**
 * Publish a strictly-typed post to `public.club_posts` using verified DB column names
 * (`club_id`, `author_user_id`, `content`, `post_type`, `visibility`, `tournament_id`, `title`, `metadata`).
 */
export async function publishClubPost(
  supabase: SupabaseClient<Database>,
  input: PublishClubPostInput,
): Promise<PublishClubPostResult> {
  if (!isValidUuid(input.clubId)) {
    return {
      ok: false,
      error: 'Chưa chọn CLB đích. Vui lòng chọn một CLB bạn đang tham gia.',
    };
  }

  const trimmedContent = input.content.trim();
  if (!trimmedContent) {
    return {
      ok: false,
      error: 'Nội dung bài chia sẻ không được để trống.',
    };
  }

  try {
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return {
        ok: false,
        error: 'Vui lòng đăng nhập để chia sẻ lên Tường CLB.',
      };
    }

    const tournamentId = isValidUuid(input.tournamentId)
      ? input.tournamentId.trim()
      : null;
    const visibility = input.visibility ?? 'club_only';

    const { data, error } = await supabase
      .from('club_posts')
      .insert({
        club_id: input.clubId.trim(),
        author_user_id: user.id,
        tournament_id: tournamentId,
        post_type: input.postType ?? 'post',
        visibility,
        is_public: visibility === 'public_community',
        title: input.title?.trim() || null,
        content: trimmedContent,
        metadata: (input.metadata ?? {}) as Json,
      })
      .select('id')
      .single();

    if (error || !data) {
      return {
        ok: false,
        error: formatClubPostErrorVi(error),
      };
    }

    return { ok: true, postId: data.id };
  } catch (err: unknown) {
    return {
      ok: false,
      error: formatClubPostErrorVi(err),
    };
  }
}

/**
 * Fetch the active clubs that `userId` belongs to so share sheets can let users pick a target club.
 */
export async function fetchUserPostableClubs(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<PostableClubOption[]> {
  if (!isValidUuid(userId)) return [];

  const { data: memberships, error: memErr } = await supabase
    .from('club_members')
    .select('club_id')
    .eq('user_id', userId.trim())
    .eq('status', 'active');

  if (memErr || !memberships || memberships.length === 0) return [];

  const clubIds = Array.from(
    new Set(memberships.map((m) => m.club_id).filter((id): id is string => isValidUuid(id))),
  );
  if (clubIds.length === 0) return [];

  const { data: clubs, error: clubErr } = await supabase
    .from('clubs')
    .select('id, name, logo_url')
    .in('id', clubIds)
    .order('name', { ascending: true });

  if (clubErr || !clubs) return [];

  return clubs.map((c) => ({
    id: c.id,
    name: c.name,
    logo_url: c.logo_url ?? null,
  }));
}

export interface StandingsShareRowInput {
  rank: number;
  teamName: string;
  won: number;
  lost: number;
  pointsDiff: number;
  standingPoints: number;
}

export interface FormatStandingsPostInput {
  tournamentName: string;
  tournamentSlug?: string | null;
  categoryName?: string | null;
  groupName: string;
  isFinalized?: boolean;
  rows: StandingsShareRowInput[];
  origin?: string;
}

export function formatStandingsClubPost(input: FormatStandingsPostInput): {
  title: string;
  content: string;
  metadata: Record<string, unknown>;
} {
  const statusTag = input.isFinalized ? 'Chính thức' : 'Cập nhật mới nhất';
  const title = `🏆 Bảng xếp hạng (${statusTag}) — ${input.tournamentName}`;

  const topLines = input.rows.slice(0, 8).map((r) => {
    const medal =
      r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `#${r.rank}`;
    const diffStr = r.pointsDiff > 0 ? `+${r.pointsDiff}` : `${r.pointsDiff}`;
    return `${medal} ${r.teamName} — ${r.standingPoints}đ (${r.won}T-${r.lost}B, hiệu số ${diffStr})`;
  });

  const livePath = input.tournamentSlug
    ? `${input.origin ? input.origin.replace(/\/$/, '') : ''}/live/${input.tournamentSlug}?tab=standings`
    : null;

  const lines: string[] = [
    `🏆 BẢNG XẾP HẠNG (${statusTag.toUpperCase()}) — ${input.tournamentName}`,
    input.categoryName && input.categoryName !== input.groupName
      ? `📌 ${input.categoryName} • ${input.groupName}`
      : `📌 ${input.groupName}`,
    '',
    ...(topLines.length > 0 ? topLines : ['Đang cập nhật thứ hạng các đội...']),
  ];

  if (input.rows.length > 8) {
    lines.push(`... và ${input.rows.length - 8} đội khác`);
  }

  if (livePath) {
    lines.push('', `📲 Xem chi tiết BXH trực tiếp: ${livePath}`);
  }

  return {
    title,
    content: lines.join('\n'),
    metadata: {
      share_kind: 'tournament_standings',
      group_name: input.groupName,
      category_name: input.categoryName ?? null,
      is_finalized: Boolean(input.isFinalized),
      live_path: input.tournamentSlug
        ? `/live/${input.tournamentSlug}?tab=standings`
        : null,
    },
  };
}

export interface FormatMatchResultPostInput {
  tournamentName?: string | null;
  tournamentSlug?: string | null;
  categoryName?: string | null;
  round: number;
  matchNumber?: number | null;
  team1Name: string;
  team2Name: string;
  scores: Array<{ game_number: number; team1_score: number; team2_score: number }>;
  winnerSide?: 'team1' | 'team2' | null;
  status: string;
  courtName?: string | null;
  origin?: string;
}

export function formatMatchResultClubPost(input: FormatMatchResultPostInput): {
  title: string;
  content: string;
  metadata: Record<string, unknown>;
} {
  const tourTitle = input.tournamentName?.trim() || 'Giải đấu PickGo';
  const matchTag = input.matchNumber
    ? `Vòng ${input.round} • Trận #${String(input.matchNumber).padStart(2, '0')}`
    : `Vòng ${input.round}`;

  const title = `🏓 Kết quả trận đấu (${matchTag}) — ${tourTitle}`;

  const sortedScores = [...input.scores].sort(
    (a, b) => a.game_number - b.game_number,
  );
  const scoreSummary =
    sortedScores.length > 0
      ? sortedScores
          .map((s) => `${s.team1_score}-${s.team2_score}`)
          .join(' | ')
      : input.status === 'walkover'
        ? 'Xử thắng (bỏ cuộc)'
        : 'Đang cập nhật tỷ số';

  const winnerName =
    input.winnerSide === 'team1'
      ? input.team1Name
      : input.winnerSide === 'team2'
        ? input.team2Name
        : null;

  const headerMeta = [
    input.categoryName ? `📌 ${input.categoryName}` : null,
    matchTag,
    input.courtName || null,
  ]
    .filter(Boolean)
    .join(' • ');

  const livePath = input.tournamentSlug
    ? `${input.origin ? input.origin.replace(/\/$/, '') : ''}/live/${input.tournamentSlug}?tab=matches`
    : null;

  const lines: string[] = [
    `🏓 KẾT QUẢ TRẬN ĐẤU — ${tourTitle}`,
    headerMeta,
    '',
    `${input.winnerSide === 'team1' ? '🏆 ' : ''}${input.team1Name}  vs  ${input.winnerSide === 'team2' ? '🏆 ' : ''}${input.team2Name}`,
    `🎯 Tỷ số: ${scoreSummary}`,
    ...(winnerName ? [`✅ Đội thắng: ${winnerName}`] : []),
  ];

  if (livePath) {
    lines.push('', `📲 Xem lịch & kết quả giải: ${livePath}`);
  }

  return {
    title,
    content: lines.join('\n'),
    metadata: {
      share_kind: 'match_result',
      round: input.round,
      match_number: input.matchNumber ?? null,
      live_path: input.tournamentSlug
        ? `/live/${input.tournamentSlug}?tab=matches`
        : null,
    },
  };
}
