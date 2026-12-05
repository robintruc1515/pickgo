import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  formatClubPostErrorVi,
  formatMatchResultClubPost,
  formatStandingsClubPost,
  publishClubPost,
} from '../club-post-share';

const CLUB_UUID = '11111111-1111-4111-8111-111111111111';
const USER_UUID = '22222222-2222-4222-8222-222222222222';
const TOUR_UUID = '33333333-3333-4333-8333-333333333333';
const POST_UUID = '44444444-4444-4444-8444-444444444444';

function createMockSupabase({
  userId = USER_UUID,
  insertResult = { data: { id: POST_UUID }, error: null },
}: {
  userId?: string | null;
  insertResult?: { data: { id: string } | null; error: unknown };
}) {
  const singleSpy = vi.fn().mockResolvedValue(insertResult);
  const selectSpy = vi.fn(() => ({ single: singleSpy }));
  const insertSpy = vi.fn((_row: Record<string, unknown>) => ({ select: selectSpy }));
  const fromSpy = vi.fn(() => ({ insert: insertSpy }));

  const supabase = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: userId ? { id: userId } : null },
        error: null,
      }),
    },
    from: fromSpy,
  } as unknown as SupabaseClient<Database>;

  return { supabase, fromSpy, insertSpy };
}

describe('publishClubPost', () => {
  it('inserts using author_user_id (never author_id) and valid schema fields', async () => {
    const { supabase, fromSpy, insertSpy } = createMockSupabase({});

    const res = await publishClubPost(supabase, {
      clubId: CLUB_UUID,
      tournamentId: TOUR_UUID,
      postType: 'tournament_recap',
      visibility: 'club_only',
      title: 'Bảng xếp hạng chính thức',
      content: '  🏆 Bảng A hoàn tất  ',
      metadata: { share_kind: 'tournament_standings' },
    });

    expect(res).toEqual({ ok: true, postId: POST_UUID });
    expect(fromSpy).toHaveBeenCalledWith('club_posts');
    expect(insertSpy).toHaveBeenCalledTimes(1);

    const payload = insertSpy.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(payload).toEqual({
      club_id: CLUB_UUID,
      author_user_id: USER_UUID,
      tournament_id: TOUR_UUID,
      post_type: 'tournament_recap',
      visibility: 'club_only',
      is_public: false,
      title: 'Bảng xếp hạng chính thức',
      content: '🏆 Bảng A hoàn tất',
      metadata: { share_kind: 'tournament_standings' },
    });
    expect('author_id' in payload).toBe(false);
  });

  it('sets is_public=true when visibility is public_community', async () => {
    const { supabase, insertSpy } = createMockSupabase({});

    const res = await publishClubPost(supabase, {
      clubId: CLUB_UUID,
      postType: 'post',
      visibility: 'public_community',
      content: 'Chia sẻ cộng đồng',
    });

    expect(res).toEqual({ ok: true, postId: POST_UUID });
    const payload = insertSpy.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(payload.visibility).toBe('public_community');
    expect(payload.is_public).toBe(true);
    expect(payload.author_user_id).toBe(USER_UUID);
    expect('author_id' in payload).toBe(false);
  });

  it('rejects missing or invalid clubId without touching database', async () => {
    const { supabase, fromSpy } = createMockSupabase({});

    const emptyRes = await publishClubPost(supabase, {
      clubId: '',
      content: 'Nội dung test',
    });
    expect(emptyRes.ok).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();

    const nullRes = await publishClubPost(supabase, {
      clubId: null,
      content: 'Nội dung test',
    });
    expect(nullRes.ok).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated user cleanly', async () => {
    const { supabase, fromSpy } = createMockSupabase({ userId: null });

    const res = await publishClubPost(supabase, {
      clubId: CLUB_UUID,
      content: 'Nội dung test',
    });

    expect(res).toEqual({
      ok: false,
      error: 'Vui lòng đăng nhập để chia sẻ lên Tường CLB.',
    });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it('translates Postgres RLS 42501 error into clear Vietnamese guidance', async () => {
    const { supabase } = createMockSupabase({
      insertResult: {
        data: null,
        error: {
          code: '42501',
          message: 'new row violates row-level security policy for table "club_posts"',
        },
      },
    });

    const res = await publishClubPost(supabase, {
      clubId: CLUB_UUID,
      content: 'Test RLS',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('chưa có quyền đăng bài');
    }
  });
});

describe('formatClubPostErrorVi', () => {
  it('translates schema cache errors cleanly', () => {
    const msg = formatClubPostErrorVi({
      code: 'PGRST204',
      message: "Could not find the 'author_id' column of 'club_posts' in the schema cache",
    });
    expect(msg).toContain('chưa khớp cấu trúc hệ thống');
  });
});

describe('formatStandingsClubPost & formatMatchResultClubPost', () => {
  it('formats standings post with medals, points, diff and live link', () => {
    const res = formatStandingsClubPost({
      tournamentName: 'Pick Nữ Thách Đấu',
      tournamentSlug: 'pick-nu-thach-dau',
      categoryName: 'Đôi Nữ',
      groupName: 'Bảng xếp hạng — Đôi Nữ',
      isFinalized: true,
      rows: [
        { rank: 1, teamName: 'Lan - Mai', won: 5, lost: 0, pointsDiff: 28, standingPoints: 10 },
        { rank: 2, teamName: 'Hà - Linh', won: 4, lost: 1, pointsDiff: 15, standingPoints: 8 },
      ],
      origin: 'https://pickgo.vn',
    });

    expect(res.content).toContain('BẢNG XẾP HẠNG (CHÍNH THỨC)');
    expect(res.content).toContain('🥇 Lan - Mai — 10đ (5T-0B, hiệu số +28)');
    expect(res.content).toContain('🥈 Hà - Linh — 8đ (4T-1B, hiệu số +15)');
    expect(res.content).toContain('https://pickgo.vn/live/pick-nu-thach-dau?tab=standings');
  });

  it('formats match result post with set scores and winner', () => {
    const res = formatMatchResultClubPost({
      tournamentName: 'Pick Nữ Thách Đấu',
      tournamentSlug: 'pick-nu-thach-dau',
      categoryName: 'Đôi Nữ',
      round: 2,
      matchNumber: 5,
      team1Name: 'Lan - Mai',
      team2Name: 'Hà - Linh',
      scores: [
        { game_number: 1, team1_score: 11, team2_score: 7 },
        { game_number: 2, team1_score: 11, team2_score: 9 },
      ],
      winnerSide: 'team1',
      status: 'completed',
      courtName: 'Sân 1',
      origin: 'https://pickgo.vn',
    });

    expect(res.content).toContain('Vòng 2 • Trận #05 • Sân 1');
    expect(res.content).toContain('🎯 Tỷ số: 11-7 | 11-9');
    expect(res.content).toContain('✅ Đội thắng: Lan - Mai');
    expect(res.content).toContain('https://pickgo.vn/live/pick-nu-thach-dau?tab=matches');
  });
});
