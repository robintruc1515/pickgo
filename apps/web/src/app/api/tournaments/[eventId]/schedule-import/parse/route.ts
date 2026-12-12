import { NextResponse } from 'next/server';
import {
  isClubVsClubBattleFormat,
  normalizeImportedClubBattleSchedule,
  type ClubBattleImportRosterPlayer,
  type RawImportedClubBattleMatch,
} from '@tournament-os/engine';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import {
  extractClubBattleScheduleWithGemini,
  parseExcelOrCsvToClubBattleMatches,
} from '@/lib/tournaments/club-battle-schedule-parser';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

function inferImageMime(filename: string, rawType: string): string | null {
  const lowerType = rawType.toLowerCase().trim();
  if (ALLOWED_IMAGE_MIME.has(lowerType)) {
    return lowerType === 'image/jpg' ? 'image/jpeg' : lowerType;
  }
  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  return null;
}

function isSpreadsheetFile(filename: string, rawType: string): boolean {
  const lowerName = filename.toLowerCase();
  const lowerType = rawType.toLowerCase();
  return (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv') ||
    lowerType.includes('spreadsheet') ||
    lowerType.includes('excel') ||
    lowerType === 'text/csv'
  );
}

export async function POST(
  req: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const caller = await getServerUser();
    if (!caller) {
      return NextResponse.json({ error: 'Vui lòng đăng nhập lại.' }, { status: 401 });
    }

    const rl = checkRateLimit(`club-battle-schedule-parse:${caller.id}`, 15, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const { eventId: routeId } = await context.params;
    const supabase = await createClient();

    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: 'Thiếu dữ liệu tải lên (FormData).' }, { status: 400 });
    }

    const fileEntry = formData.get('file');
    if (!fileEntry || typeof (fileEntry as Blob).arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'Vui lòng chọn ảnh hoặc file Excel/CSV.' }, { status: 400 });
    }

    const fileObj = fileEntry as File;
    const filename = typeof fileObj.name === 'string' && fileObj.name ? fileObj.name : 'upload';
    const rawMime = typeof fileObj.type === 'string' ? fileObj.type : '';
    const imageMime = inferImageMime(filename, rawMime);
    const isSpreadsheet = !imageMime && isSpreadsheetFile(filename, rawMime);

    if (!imageMime && !isSpreadsheet) {
      return NextResponse.json(
        { error: 'Định dạng không hỗ trợ. Chọn ảnh (.jpg, .png, .webp) hoặc bảng tính (.xlsx, .xls, .csv).' },
        { status: 400 },
      );
    }

    const byteSize = fileObj.size ?? 0;
    if (imageMime && byteSize > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'Ảnh vượt quá giới hạn tối đa 8MB.' }, { status: 400 });
    }
    if (isSpreadsheet && byteSize > MAX_SPREADSHEET_BYTES) {
      return NextResponse.json({ error: 'File Excel/CSV vượt quá giới hạn tối đa 5MB.' }, { status: 400 });
    }

    const requestedEventIdRaw = formData.get('eventId');
    const requestedEventId =
      typeof requestedEventIdRaw === 'string' && requestedEventIdRaw.trim()
        ? requestedEventIdRaw.trim()
        : null;
    const requestedDateRaw = formData.get('tournamentDate');
    const requestedDate =
      typeof requestedDateRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(requestedDateRaw.trim())
        ? requestedDateRaw.trim()
        : null;

    // Resolve tournament & club_vs_club_battle category flexibly
    let tournament: {
      id: string;
      name: string;
      start_date: string;
      club_id: string | null;
    } | null = null;
    let eventCategory: {
      id: string;
      format: string;
      club_battle_config: unknown;
      team_battle_config: unknown;
    } | null = null;

    const { data: tourHit } = await supabase
      .from('tournaments')
      .select('id, name, start_date, club_id')
      .eq('id', routeId)
      .maybeSingle();

    if (tourHit) {
      tournament = tourHit;
      const { data: catRows } = await supabase
        .from('categories')
        .select('id, format, club_battle_config, team_battle_config')
        .eq('tournament_id', tourHit.id)
        .order('created_at', { ascending: true });

      const candidates = catRows ?? [];
      eventCategory =
        (requestedEventId
          ? candidates.find((c) => c.id === requestedEventId)
          : undefined) ??
        candidates.find((c) => isClubVsClubBattleFormat(c)) ??
        null;
    } else {
      const { data: catHit } = await supabase
        .from('categories')
        .select('id, tournament_id, format, club_battle_config, team_battle_config')
        .eq('id', routeId)
        .maybeSingle();

      if (catHit) {
        eventCategory = catHit;
        const { data: parentTour } = await supabase
          .from('tournaments')
          .select('id, name, start_date, club_id')
          .eq('id', catHit.tournament_id)
          .maybeSingle();
        if (parentTour) tournament = parentTour;
      }
    }

    if (!tournament || !eventCategory) {
      return NextResponse.json(
        { error: 'Không tìm thấy giải đấu hoặc nội dung Giao lưu 2 CLB.' },
        { status: 404 },
      );
    }

    if (!isClubVsClubBattleFormat(eventCategory)) {
      return NextResponse.json(
        { error: 'Tính năng này chỉ áp dụng cho thể thức Giao lưu 2 CLB (club_vs_club_battle).' },
        { status: 403 },
      );
    }

    // Strict BTC / Organizer / Club Staff / Super Admin gate
    const rpcClient = supabase as unknown as {
      rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown }>;
    };
    const [
      { data: isPlatformAdmin },
      { data: isManager },
      { data: isOrganizer },
      { data: isClubStaff },
    ] = await Promise.all([
      rpcClient.rpc('is_platform_admin'),
      rpcClient.rpc('is_tournament_manager', { p_tournament_id: tournament.id }),
      rpcClient.rpc('is_tournament_organizer', {
        p_tournament_id: tournament.id,
        p_roles: ['director', 'coordinator'],
      }),
      tournament.club_id
        ? rpcClient.rpc('is_club_staff', { p_club_id: tournament.club_id })
        : Promise.resolve({ data: false }),
    ]);

    if (
      isPlatformAdmin !== true &&
      isManager !== true &&
      isOrganizer !== true &&
      isClubStaff !== true
    ) {
      return NextResponse.json(
        { error: 'Chỉ Ban tổ chức hoặc Quản trị viên mới có quyền nhập lịch thi đấu.' },
        { status: 403 },
      );
    }

    // Load Teams, Rosters, and Courts
    const [{ data: teamsRows }, { data: rosterRows }, { data: courtsRows }] = await Promise.all([
      supabase
        .from('teams')
        .select('id, name, seed')
        .eq('category_id', eventCategory.id)
        .eq('withdrawn', false)
        .order('seed', { ascending: true })
        .order('created_at', { ascending: true }),
      (
        supabase as unknown as {
          from: (t: string) => {
            select: (cols: string) => {
              eq: (col: string, val: string) => Promise<{
                data: Array<{
                  team_id: string;
                  roster_players: Array<{ player_id: string; name: string; gender?: string | null }>;
                }> | null;
              }>;
            };
          };
        }
      )
        .from('club_battle_rosters')
        .select('team_id, roster_players')
        .eq('event_id', eventCategory.id),
      supabase
        .from('courts')
        .select('id, name, display_order')
        .eq('tournament_id', tournament.id)
        .eq('is_active', true)
        .order('display_order', { ascending: true }),
    ]);

    const teamA = teamsRows?.[0] ?? null;
    const teamB = teamsRows?.[1] ?? null;
    if (!teamA || !teamB) {
      return NextResponse.json(
        { error: 'Giải cần có đủ 2 đội (CLB A & CLB B) trước khi nhập lịch.' },
        { status: 400 },
      );
    }

    const rosterMap = new Map(
      (rosterRows ?? []).map((r) => [r.team_id, r.roster_players ?? []]),
    );

    let rosterA: ClubBattleImportRosterPlayer[] = (rosterMap.get(teamA.id) ?? []).map((p) => ({
      id: p.player_id,
      name: p.name,
      gender: p.gender ?? null,
    }));
    let rosterB: ClubBattleImportRosterPlayer[] = (rosterMap.get(teamB.id) ?? []).map((p) => ({
      id: p.player_id,
      name: p.name,
      gender: p.gender ?? null,
    }));

    // Fallback to `team_roster` if captain hasn't saved `club_battle_rosters` yet
    if (rosterA.length === 0 || rosterB.length === 0) {
      const { data: fallbackRoster } = await (
        supabase as unknown as {
          from: (t: string) => {
            select: (cols: string) => {
              in: (col: string, vals: string[]) => {
                eq: (col: string, val: boolean) => Promise<{
                  data: Array<{
                    team_id: string;
                    player_id: string | null;
                    player_name: string | null;
                    gender: string | null;
                  }> | null;
                }>;
              };
            };
          };
        }
      )
        .from('team_roster')
        .select('team_id, player_id, player_name, gender')
        .in('team_id', [teamA.id, teamB.id])
        .eq('is_active', true);

      if (rosterA.length === 0) {
        rosterA = (fallbackRoster ?? [])
          .filter((r) => r.team_id === teamA.id && r.player_id && r.player_name)
          .map((r) => ({ id: r.player_id!, name: r.player_name!, gender: r.gender }));
      }
      if (rosterB.length === 0) {
        rosterB = (fallbackRoster ?? [])
          .filter((r) => r.team_id === teamB.id && r.player_id && r.player_name)
          .map((r) => ({ id: r.player_id!, name: r.player_name!, gender: r.gender }));
      }
    }

    const courts = (courtsRows ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      display_order: c.display_order,
    }));
    const tournamentDate = requestedDate || tournament.start_date || new Date().toISOString().slice(0, 10);

    const arrayBuffer = await fileObj.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let rawMatches: RawImportedClubBattleMatch[] = [];
    let usedAi = false;
    let parserModel = 'deterministic-spreadsheet';

    if (imageMime) {
      usedAi = true;
      const aiRes = await extractClubBattleScheduleWithGemini({
        imageBase64: buffer.toString('base64'),
        mimeType: imageMime,
        teamAName: teamA.name,
        teamBName: teamB.name,
        rosterA,
        rosterB,
        courts,
        tournamentDate,
      });
      rawMatches = aiRes.rawMatches;
      parserModel = aiRes.modelUsed;
    } else {
      const sheetOutcome = parseExcelOrCsvToClubBattleMatches(buffer, filename);
      if (sheetOutcome.usedDeterministic && sheetOutcome.rawMatches.length > 0) {
        rawMatches = sheetOutcome.rawMatches;
      } else if (sheetOutcome.markdownTable) {
        usedAi = true;
        const aiRes = await extractClubBattleScheduleWithGemini({
          spreadsheetMarkdown: sheetOutcome.markdownTable,
          teamAName: teamA.name,
          teamBName: teamB.name,
          rosterA,
          rosterB,
          courts,
          tournamentDate,
        });
        rawMatches = aiRes.rawMatches;
        parserModel = aiRes.modelUsed;
      } else {
        return NextResponse.json(
          { error: 'File Excel/CSV không có dữ liệu bảng lịch hợp lệ.' },
          { status: 400 },
        );
      }
    }

    const normalized = normalizeImportedClubBattleSchedule({
      rawMatches,
      rosterA,
      rosterB,
      courts,
      tournamentDate,
      defaultDurationMinutes: 15,
    });

    return NextResponse.json({
      ok: true,
      usedAi,
      parserModel,
      tournamentId: tournament.id,
      eventId: eventCategory.id,
      tournamentName: tournament.name,
      tournamentDate,
      teamAName: teamA.name,
      teamBName: teamB.name,
      rosterA,
      rosterB,
      courts,
      matches: normalized.matches,
      missingCourtNames: normalized.missingCourtNames,
      summary: normalized.summary,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi phân tích lịch thi đấu.';
    console.error('[schedule-import/parse] Error:', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
