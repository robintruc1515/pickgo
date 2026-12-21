import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isR2Configured } from '@/lib/r2/config';
import { verifyClubStaffAccess } from '@/lib/drive-photos/auth';
import { fetchDriveThumbnailBuffer } from '@/lib/drive-photos/drive-client';
import { isSafeGoogleMediaUrl, normalizeDriveThumbnailUrl } from '@/lib/drive-photos/drive-url';
import { optimizeAndUploadDriveThumb } from '@/lib/drive-photos/thumb-uploader';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';
export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONCURRENCY = 5;
const EXTERNAL_SOURCES = ['google_drive', 'google_photos'] as const;

interface PendingMemoryPhoto {
  id: string;
  source_type: 'google_drive' | 'google_photos';
  drive_file_id: string | null;
  drive_thumbnail_hint: string | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ clubId: string; albumId: string }> },
) {
  try {
    const { clubId, albumId } = await context.params;
    if (!UUID_REGEX.test(clubId) || !UUID_REGEX.test(albumId)) {
      return NextResponse.json({ error: 'INVALID_ID' }, { status: 400 });
    }

    if (!isR2Configured()) {
      return NextResponse.json(
        {
          error: 'R2_NOT_CONFIGURED',
          message: 'Cloudflare R2 chưa được cấu hình đầy đủ trên máy chủ.',
        },
        { status: 503 },
      );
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
      batchSize?: number;
      retryFailed?: boolean;
    } | null;

    const rawBatch = Number(body?.batchSize ?? 18);
    const batchSize = Number.isFinite(rawBatch)
      ? Math.max(1, Math.min(25, Math.round(rawBatch)))
      : 18;
    const retryFailed = Boolean(body?.retryFailed);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album, error: albumErr } = await sb
      .from('memory_albums')
      .select('id, club_id, cover_photo_path')
      .eq('id', albumId)
      .eq('club_id', clubId)
      .maybeSingle();

    if (albumErr || !album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    const statuses = retryFailed ? ['pending_thumb', 'failed'] : ['pending_thumb'];
    const { data: batchRows, error: queryErr } = await sb
      .from('memory_photos')
      .select('id, source_type, drive_file_id, drive_thumbnail_hint')
      .eq('album_id', albumId)
      .eq('club_id', clubId)
      .in('source_type', EXTERNAL_SOURCES)
      .in('drive_sync_status', statuses)
      .order('created_at', { ascending: true })
      .limit(batchSize);

    if (queryErr) {
      return NextResponse.json({ error: 'QUERY_FAILED', message: queryErr.message }, { status: 500 });
    }

    const pendingRows = (batchRows ?? []) as PendingMemoryPhoto[];
    let succeeded = 0;
    let failed = 0;
    let firstUploadedPath: string | null = null;

    for (let i = 0; i < pendingRows.length; i += CONCURRENCY) {
      const slice = pendingRows.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(
        slice.map(async (photo) => {
          const driveFileId = photo.drive_file_id;
          if (!driveFileId) {
            throw new Error('MISSING_EXTERNAL_FILE_ID');
          }

          let fetched;
          if (photo.source_type === 'google_photos') {
            const hintUrl = (photo.drive_thumbnail_hint ?? '').trim();
            if (!isSafeGoogleMediaUrl(hintUrl)) {
              throw new Error('INVALID_GOOGLE_PHOTOS_THUMB_URL');
            }
            fetched = await fetchDriveThumbnailBuffer(hintUrl, 8_000);
          } else {
            const sourceUrl =
              normalizeDriveThumbnailUrl(photo.drive_thumbnail_hint, 800) ??
              `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w800`;
            try {
              fetched = await fetchDriveThumbnailBuffer(sourceUrl, 8_000);
            } catch (primaryErr) {
              const fallbackUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w800`;
              if (fallbackUrl !== sourceUrl) {
                fetched = await fetchDriveThumbnailBuffer(fallbackUrl, 8_000);
              } else {
                throw primaryErr;
              }
            }
          }

          const uploaded = await optimizeAndUploadDriveThumb({
            storagePrefix: `club-media/memories/${clubId}/${albumId}`,
            driveFileId,
            buffer: fetched.buffer,
            sourceContentType: fetched.contentType,
          });

          const { error: updErr } = await sb
            .from('memory_photos')
            .update({
              storage_path: uploaded.storagePath,
              drive_sync_status: 'synced',
              drive_sync_error: null,
            })
            .eq('id', photo.id)
            .eq('club_id', clubId);

          if (updErr) {
            throw new Error(updErr.message);
          }
          if (!firstUploadedPath) {
            firstUploadedPath = uploaded.storagePath;
          }
        }),
      );

      for (let idx = 0; idx < results.length; idx++) {
        const res = results[idx]!;
        const photo = slice[idx]!;
        if (res.status === 'fulfilled') {
          succeeded += 1;
        } else {
          failed += 1;
          const errMsg = res.reason instanceof Error ? res.reason.message : 'THUMB_SYNC_FAILED';
          await sb
            .from('memory_photos')
            .update({
              drive_sync_status: 'failed',
              drive_sync_error: errMsg.slice(0, 240),
            })
            .eq('id', photo.id)
            .eq('club_id', clubId);
        }
      }
    }

    const [totalRes, syncedRes, failedRes, pendingRes] = await Promise.all([
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', EXTERNAL_SOURCES),
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', EXTERNAL_SOURCES)
        .eq('drive_sync_status', 'synced'),
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', EXTERNAL_SOURCES)
        .eq('drive_sync_status', 'failed'),
      sb
        .from('memory_photos')
        .select('id', { count: 'exact', head: true })
        .eq('album_id', albumId)
        .eq('club_id', clubId)
        .in('source_type', EXTERNAL_SOURCES)
        .eq('drive_sync_status', 'pending_thumb'),
    ]);

    const totalDiscoveredCount = Number(totalRes.count ?? 0);
    const syncedThumbsCount = Number(syncedRes.count ?? 0);
    const failedCount = Number(failedRes.count ?? 0);
    const remainingPending = Number(pendingRes.count ?? 0);

    const syncStatus =
      remainingPending > 0
        ? 'syncing_thumbs'
        : failedCount > 0
          ? 'partial_error'
          : totalDiscoveredCount > 0
            ? 'synced'
            : 'idle';

    const albumUpdate: Record<string, unknown> = {
      drive_total_discovered: totalDiscoveredCount,
      drive_synced_thumbs: syncedThumbsCount,
      drive_sync_status: syncStatus,
      drive_last_synced_at: new Date().toISOString(),
    };
    if (!album.cover_photo_path && firstUploadedPath) {
      albumUpdate.cover_photo_path = firstUploadedPath;
    }

    await sb
      .from('memory_albums')
      .update(albumUpdate)
      .eq('id', albumId)
      .eq('club_id', clubId);

    return NextResponse.json({
      ok: true,
      processed: pendingRows.length,
      succeeded,
      failed,
      remainingPending,
      syncedThumbsCount,
      totalDiscoveredCount,
      failedCount,
      syncStatus,
    });
  } catch (err) {
    console.error('[memories/drive-sync-thumbs] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Lỗi hệ thống khi đồng bộ thumbnail Bảo tàng.' },
      { status: 500 },
    );
  }
}
