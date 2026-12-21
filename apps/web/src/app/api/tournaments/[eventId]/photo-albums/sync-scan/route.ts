import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { verifyTournamentBtcAccess } from '@/lib/drive-photos/auth';
import { listDriveFolderRecursive } from '@/lib/drive-photos/drive-client';
import { parseGoogleDriveFolderId } from '@/lib/drive-photos/drive-url';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';
export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId: tournamentId } = await context.params;
    if (!UUID_REGEX.test(tournamentId)) {
      return NextResponse.json({ error: 'INVALID_TOURNAMENT_ID' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    const allowed = await verifyTournamentBtcAccess(supabase, tournamentId);
    if (!allowed) {
      return NextResponse.json({ error: 'FORBIDDEN_TOURNAMENT_BTC_ONLY' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { albumId?: string } | null;
    const albumId = String(body?.albumId ?? '').trim();
    if (!UUID_REGEX.test(albumId)) {
      return NextResponse.json({ error: 'INVALID_ALBUM_ID' }, { status: 400 });
    }

    const apiKey = (process.env.GOOGLE_DRIVE_API_KEY ?? '').trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error: 'DRIVE_API_KEY_MISSING',
          message:
            'Máy chủ chưa cấu hình GOOGLE_DRIVE_API_KEY. BTC có thể tải ảnh nổi bật thủ công hoặc liên hệ quản trị viên thêm key.',
        },
        { status: 503 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album, error: albumError } = await sb
      .from('tournament_photo_albums')
      .select('id, tournament_id, title, drive_folder_id, drive_folder_url, tournaments(club_id)')
      .eq('id', albumId)
      .eq('tournament_id', tournamentId)
      .maybeSingle();

    if (albumError || !album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    const folderId =
      parseGoogleDriveFolderId(album.drive_folder_id) ??
      parseGoogleDriveFolderId(album.drive_folder_url);
    if (!folderId) {
      return NextResponse.json(
        {
          error: 'INVALID_DRIVE_FOLDER',
          message: 'Album chưa có đường link hoặc ID thư mục Google Drive hợp lệ.',
        },
        { status: 400 },
      );
    }

    await sb
      .from('tournament_photo_albums')
      .update({
        drive_folder_id: folderId,
        sync_status: 'scanning',
        sync_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', albumId);

    let scanResult;
    try {
      scanResult = await listDriveFolderRecursive(folderId, apiKey);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Không thể quét thư mục Google Drive.';
      await sb
        .from('tournament_photo_albums')
        .update({
          sync_status: 'error',
          sync_error: message,
          updated_at: new Date().toISOString(),
        })
        .eq('id', albumId);
      return NextResponse.json({ error: 'DRIVE_SCAN_FAILED', message }, { status: 502 });
    }

    // Idempotent insert: ignoreDuplicates preserves is_featured, is_hidden, r2_thumbnail_path, likes & tags
    let insertedOrSkipped = 0;
    const rows = scanResult.files.map((f) => ({
      album_id: albumId,
      tournament_id: tournamentId,
      source_type: 'drive_hybrid',
      drive_file_id: f.driveFileId,
      drive_subfolder_id: f.driveSubfolderId,
      drive_subfolder_name: f.driveSubfolderName,
      category: f.category,
      file_name: f.name,
      mime_type: f.mimeType,
      width: f.width,
      height: f.height,
      file_size_bytes: f.fileSizeBytes,
      taken_at: f.takenAt,
      drive_thumbnail_source_url: f.driveThumbnailSourceUrl,
      drive_view_url: f.driveViewUrl,
      drive_download_url: f.driveDownloadUrl,
      sync_status: 'pending',
    }));

    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const { error: upsertErr } = await sb
        .from('tournament_photos')
        .upsert(chunk, {
          onConflict: 'album_id,drive_file_id',
          ignoreDuplicates: true,
        });
      if (upsertErr) {
        console.error('[sync-scan] upsert error:', upsertErr.message);
        await sb
          .from('tournament_photo_albums')
          .update({
            sync_status: 'error',
            sync_error: 'Lỗi lưu danh sách ảnh vào cơ sở dữ liệu.',
            updated_at: new Date().toISOString(),
          })
          .eq('id', albumId);
        return NextResponse.json(
          { error: 'DB_UPSERT_FAILED', message: upsertErr.message },
          { status: 500 },
        );
      }
      insertedOrSkipped += chunk.length;
    }

    await sb
      .from('tournament_photo_albums')
      .update({
        subfolders: scanResult.subfolders,
        last_scanned_at: new Date().toISOString(),
        sync_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', albumId);

    const { data: counts } = await sb.rpc('refresh_tournament_album_counts', {
      p_album_id: albumId,
    });

    const clubId = (album.tournaments as { club_id?: string | null } | null)?.club_id ?? null;
    await sb.from('audit_logs').insert({
      club_id: clubId,
      tournament_id: tournamentId,
      actor_id: user.id,
      action: 'tournament_photo_album_synced',
      entity_type: 'tournament_photo_album',
      entity_id: albumId,
      details: {
        phase: 'scan',
        album_title: album.title,
        drive_folder_id: folderId,
        scanned_files: insertedOrSkipped,
        subfolder_count: scanResult.subfolders.length,
        truncated: scanResult.truncated,
      },
    });

    return NextResponse.json({
      ok: true,
      albumId,
      scannedFiles: insertedOrSkipped,
      subfolders: scanResult.subfolders,
      truncated: scanResult.truncated,
      counts: counts ?? null,
    });
  } catch (err) {
    console.error('[photo-albums/sync-scan] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Lỗi hệ thống khi quét album Google Drive.' },
      { status: 500 },
    );
  }
}
