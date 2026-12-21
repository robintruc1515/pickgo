import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { verifyClubStaffAccess } from '@/lib/drive-photos/auth';
import { listDriveFolderRecursive } from '@/lib/drive-photos/drive-client';
import {
  isSafeHttpUrl,
  mapDriveCategoryToMemoryCategory,
  type MemoryPhotoCategory,
} from '@/lib/drive-photos/drive-url';
import {
  detectExternalAlbumSource,
  fetchGooglePhotosPublicAlbum,
} from '@/lib/drive-photos/google-photos';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';
export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_MEMORY_CATEGORIES = new Set<MemoryPhotoCategory>([
  'general',
  'match',
  'podium',
  'gala',
  'highlight',
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ clubId: string; albumId: string }> },
) {
  try {
    const { clubId, albumId } = await context.params;
    if (!UUID_REGEX.test(clubId) || !UUID_REGEX.test(albumId)) {
      return NextResponse.json({ error: 'INVALID_ID' }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    const allowed = await verifyClubStaffAccess(supabase, clubId);
    if (!allowed) {
      return NextResponse.json({ error: 'FORBIDDEN_CLUB_STAFF_ONLY' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as {
      driveFolderUrl?: string;
      photographerName?: string | null;
      photographerContactUrl?: string | null;
      defaultCategory?: string | null;
    } | null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album, error: albumError } = await sb
      .from('memory_albums')
      .select('id, club_id, title, drive_folder_url, drive_folder_id, source_provider')
      .eq('id', albumId)
      .eq('club_id', clubId)
      .maybeSingle();

    if (albumError || !album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    const rawUrl = String(body?.driveFolderUrl ?? album.drive_folder_url ?? album.drive_folder_id ?? '').trim();
    const detected = detectExternalAlbumSource(rawUrl);
    if (!detected) {
      return NextResponse.json(
        {
          error: 'INVALID_EXTERNAL_ALBUM_URL',
          message:
            'Link không hợp lệ. Vui lòng dán link thư mục Google Drive hoặc album chia sẻ Google Photos (photos.app.goo.gl / photos.google.com/share/...).',
        },
        { status: 400 },
      );
    }

    const cleanPhotographerName =
      body?.photographerName !== undefined
        ? String(body.photographerName ?? '').trim().slice(0, 120) || null
        : undefined;

    const rawContactUrl =
      body?.photographerContactUrl !== undefined
        ? String(body.photographerContactUrl ?? '').trim()
        : undefined;
    if (rawContactUrl && !isSafeHttpUrl(rawContactUrl)) {
      return NextResponse.json(
        {
          error: 'INVALID_CONTACT_URL',
          message: 'Link liên hệ thợ chụp ảnh phải bắt đầu bằng https:// hoặc http://',
        },
        { status: 400 },
      );
    }

    const rawDefaultCat = String(body?.defaultCategory ?? '').trim() as MemoryPhotoCategory;
    const defaultCategory: MemoryPhotoCategory = VALID_MEMORY_CATEGORIES.has(rawDefaultCat)
      ? rawDefaultCat
      : 'general';

    const commonMeta: Record<string, unknown> = {
      source_provider: detected.provider,
      drive_folder_url: detected.normalizedUrl,
      drive_sync_error: null,
    };
    if (cleanPhotographerName !== undefined) {
      commonMeta.photographer_name = cleanPhotographerName;
    }
    if (rawContactUrl !== undefined) {
      commonMeta.photographer_contact_url = rawContactUrl || null;
    }

    // ---- Branch A: Google Photos Shared Album ----
    if (detected.provider === 'google_photos') {
      await sb
        .from('memory_albums')
        .update({
          ...commonMeta,
          drive_folder_id: null,
          drive_sync_status: 'scanning',
        })
        .eq('id', albumId)
        .eq('club_id', clubId);

      let gphotoRes;
      try {
        gphotoRes = await fetchGooglePhotosPublicAlbum(detected.normalizedUrl, 1000);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Không thể đọc album Google Photos.';
        await sb
          .from('memory_albums')
          .update({
            ...commonMeta,
            drive_sync_status: 'manual_only',
            drive_sync_error: message.slice(0, 240),
          })
          .eq('id', albumId)
          .eq('club_id', clubId);

        return NextResponse.json({
          ok: true,
          code: 'GOOGLE_PHOTOS_EMPTY_FALLBACK',
          savedLinkOnly: true,
          sourceProvider: 'google_photos',
          message:
            'Chưa tự động trích xuất được danh sách ảnh từ Google Photos. Đã lưu sẵn link gốc trên đầu Album để thành viên mở xem trọn bộ và bạn có thể tải ảnh bìa thủ công.',
        });
      }

      if (gphotoRes.files.length === 0) {
        await sb
          .from('memory_albums')
          .update({
            ...commonMeta,
            drive_folder_url: gphotoRes.finalShareUrl,
            drive_sync_status: 'manual_only',
            drive_sync_error: null,
          })
          .eq('id', albumId)
          .eq('club_id', clubId);

        return NextResponse.json({
          ok: true,
          code: 'GOOGLE_PHOTOS_EMPTY_FALLBACK',
          savedLinkOnly: true,
          sourceProvider: 'google_photos',
          message:
            'Google Photos không trả về ảnh công khai để quét tự động. Đã lưu sẵn link gốc trên đầu Album để thành viên bấm mở trực tiếp.',
        });
      }

      const rows = gphotoRes.files.map((f) => ({
        album_id: albumId,
        club_id: clubId,
        uploaded_by: user.id,
        storage_path: '',
        caption: null,
        category: defaultCategory,
        taken_at: f.takenAt,
        media_type: 'image',
        moderation_status: 'approved',
        source_type: 'google_photos',
        drive_file_id: f.driveFileId,
        drive_subfolder_id: null,
        drive_subfolder_name: null,
        original_url: f.originalUrl,
        download_url: f.downloadUrl,
        drive_thumbnail_hint: f.thumbnailHint,
        drive_sync_status: 'pending_thumb',
      }));

      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error: upsertErr } = await sb
          .from('memory_photos')
          .upsert(chunk, {
            onConflict: 'album_id,drive_file_id',
            ignoreDuplicates: true,
          });
        if (upsertErr) {
          console.error('[memories/drive-sync-scan] gphotos upsert error:', upsertErr.message);
          await sb
            .from('memory_albums')
            .update({
              drive_sync_status: 'partial_error',
              drive_sync_error: 'Lỗi lưu danh sách ảnh Google Photos vào cơ sở dữ liệu.',
            })
            .eq('id', albumId)
            .eq('club_id', clubId);
          return NextResponse.json(
            { error: 'DB_UPSERT_FAILED', message: upsertErr.message },
            { status: 500 },
          );
        }
      }

      const [totalRes, syncedRes, pendingRes] = await Promise.all([
        sb
          .from('memory_photos')
          .select('id', { count: 'exact', head: true })
          .eq('album_id', albumId)
          .eq('club_id', clubId)
          .in('source_type', ['google_drive', 'google_photos']),
        sb
          .from('memory_photos')
          .select('id', { count: 'exact', head: true })
          .eq('album_id', albumId)
          .eq('club_id', clubId)
          .in('source_type', ['google_drive', 'google_photos'])
          .eq('drive_sync_status', 'synced'),
        sb
          .from('memory_photos')
          .select('id', { count: 'exact', head: true })
          .eq('album_id', albumId)
          .eq('club_id', clubId)
          .in('source_type', ['google_drive', 'google_photos'])
          .eq('drive_sync_status', 'pending_thumb'),
      ]);

      const totalDiscovered = Number(totalRes.count ?? rows.length);
      const syncedThumbs = Number(syncedRes.count ?? 0);
      const remainingPending = Number(pendingRes.count ?? 0);
      const nextStatus =
        remainingPending > 0 ? 'syncing_thumbs' : totalDiscovered > 0 ? 'synced' : 'idle';

      await sb
        .from('memory_albums')
        .update({
          ...commonMeta,
          drive_folder_url: gphotoRes.finalShareUrl,
          drive_subfolders_json: [],
          drive_total_discovered: totalDiscovered,
          drive_synced_thumbs: syncedThumbs,
          drive_sync_status: nextStatus,
          drive_sync_error: null,
          drive_last_synced_at: new Date().toISOString(),
        })
        .eq('id', albumId)
        .eq('club_id', clubId);

      await sb.from('audit_logs').insert({
        club_id: clubId,
        actor_id: user.id,
        action: 'memory_album_drive_scan',
        entity_type: 'memory_album',
        entity_id: albumId,
        details: {
          provider: 'google_photos',
          album_title: album.title,
          scanned_files: rows.length,
          total_discovered: totalDiscovered,
          remaining_pending: remainingPending,
          truncated: gphotoRes.truncated,
        },
      });

      return NextResponse.json({
        ok: true,
        albumId,
        sourceProvider: 'google_photos',
        scannedFiles: rows.length,
        totalDiscoveredCount: totalDiscovered,
        syncedThumbsCount: syncedThumbs,
        remainingPending,
        subfolders: [],
        truncated: gphotoRes.truncated,
        syncStatus: nextStatus,
      });
    }

    // ---- Branch B: Google Drive Folder (existing flow preserved 100%) ----
    const folderId = detected.folderId;
    const apiKey = (process.env.GOOGLE_DRIVE_API_KEY ?? '').trim();
    if (!apiKey) {
      await sb
        .from('memory_albums')
        .update({
          ...commonMeta,
          drive_folder_id: folderId,
          drive_sync_status: 'manual_only',
        })
        .eq('id', albumId)
        .eq('club_id', clubId);

      await sb.from('audit_logs').insert({
        club_id: clubId,
        actor_id: user.id,
        action: 'memory_album_drive_scan',
        entity_type: 'memory_album',
        entity_id: albumId,
        details: {
          provider: 'google_drive',
          mode: 'manual_only',
          album_title: album.title,
          drive_folder_id: folderId,
          reason: 'DRIVE_API_KEY_MISSING',
        },
      });

      return NextResponse.json({
        ok: true,
        code: 'DRIVE_API_KEY_MISSING',
        savedLinkOnly: true,
        sourceProvider: 'google_drive',
        driveFolderId: folderId,
        message:
          'Máy chủ chưa cấu hình GOOGLE_DRIVE_API_KEY. Đã lưu sẵn link Google Drive trên đầu Album để thành viên mở xem trọn bộ ảnh gốc.',
      });
    }

    await sb
      .from('memory_albums')
      .update({
        ...commonMeta,
        drive_folder_id: folderId,
        drive_sync_status: 'scanning',
      })
      .eq('id', albumId)
      .eq('club_id', clubId);

    let scanResult;
    try {
      scanResult = await listDriveFolderRecursive(folderId, apiKey);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể quét thư mục Google Drive.';
      await sb
        .from('memory_albums')
        .update({
          drive_sync_status: 'partial_error',
          drive_sync_error: message.slice(0, 240),
        })
        .eq('id', albumId)
        .eq('club_id', clubId);
      return NextResponse.json({ error: 'DRIVE_SCAN_FAILED', message }, { status: 502 });
    }

    const rows = scanResult.files.map((f) => {
      const mappedCat = mapDriveCategoryToMemoryCategory(f.category, f.driveSubfolderName);
      const finalCategory: MemoryPhotoCategory =
        mappedCat === 'general' && f.driveSubfolderName == null ? defaultCategory : mappedCat;

      return {
        album_id: albumId,
        club_id: clubId,
        uploaded_by: user.id,
        storage_path: '',
        caption: null,
        category: finalCategory,
        taken_at: f.takenAt,
        media_type: 'image',
        moderation_status: 'approved',
        source_type: 'google_drive',
        drive_file_id: f.driveFileId,
        drive_subfolder_id: f.driveSubfolderId,
        drive_subfolder_name: f.driveSubfolderName,
        original_url: f.driveViewUrl,
        download_url: f.driveDownloadUrl,
        drive_thumbnail_hint: f.driveThumbnailSourceUrl,
        drive_sync_status: 'pending_thumb',
      };
    });

    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const { error: upsertErr } = await sb
        .from('memory_photos')
        .upsert(chunk, {
          onConflict: 'album_id,drive_file_id',
          ignoreDuplicates: true,
        });
      if (upsertErr) {
        console.error('[memories/drive-sync-scan] upsert error:', upsertErr.message);
        await sb
          .from('memory_albums')
          .update({
            drive_sync_status: 'partial_error',
            drive_sync_error: 'Lỗi lưu danh sách ảnh vào cơ sở dữ liệu.',
          })
          .eq('id', albumId)
          .eq('club_id', clubId);
        return NextResponse.json(
          { error: 'DB_UPSERT_FAILED', message: upsertErr.message },
          { status: 500 },
        );
      }
    }

    const [totalRes, syncedRes, pendingRes] = await Promise.all([
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', ['google_drive', 'google_photos']),
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', ['google_drive', 'google_photos'])
        .eq('drive_sync_status', 'synced'),
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', ['google_drive', 'google_photos'])
        .eq('drive_sync_status', 'pending_thumb'),
    ]);

    const totalDiscovered = Number(totalRes.count ?? rows.length);
    const syncedThumbs = Number(syncedRes.count ?? 0);
    const remainingPending = Number(pendingRes.count ?? 0);
    const nextStatus =
      remainingPending > 0 ? 'syncing_thumbs' : totalDiscovered > 0 ? 'synced' : 'idle';

    await sb
      .from('memory_albums')
      .update({
        drive_subfolders_json: scanResult.subfolders,
        drive_total_discovered: totalDiscovered,
        drive_synced_thumbs: syncedThumbs,
        drive_sync_status: nextStatus,
        drive_sync_error: null,
        drive_last_synced_at: new Date().toISOString(),
      })
      .eq('id', albumId)
      .eq('club_id', clubId);

    await sb.from('audit_logs').insert({
      club_id: clubId,
      actor_id: user.id,
      action: 'memory_album_drive_scan',
      entity_type: 'memory_album',
      entity_id: albumId,
      details: {
        provider: 'google_drive',
        album_title: album.title,
        drive_folder_id: folderId,
        scanned_files: rows.length,
        total_discovered: totalDiscovered,
        remaining_pending: remainingPending,
        subfolder_count: scanResult.subfolders.length,
        truncated: scanResult.truncated,
      },
    });

    return NextResponse.json({
      ok: true,
      albumId,
      sourceProvider: 'google_drive',
      driveFolderId: folderId,
      scannedFiles: rows.length,
      totalDiscoveredCount: totalDiscovered,
      syncedThumbsCount: syncedThumbs,
      remainingPending,
      subfolders: scanResult.subfolders,
      truncated: scanResult.truncated,
      syncStatus: nextStatus,
    });
  } catch (err) {
    console.error('[memories/drive-sync-scan] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Lỗi hệ thống khi quét album.' },
      { status: 500 },
    );
  }
}
