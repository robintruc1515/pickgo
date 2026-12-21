import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isR2Configured } from '@/lib/r2/config';
import { verifyTournamentBtcAccess } from '@/lib/drive-photos/auth';
import { fetchDriveThumbnailBuffer } from '@/lib/drive-photos/drive-client';
import { normalizeDriveThumbnailUrl } from '@/lib/drive-photos/drive-url';
import { optimizeAndUploadTournamentThumb } from '@/lib/drive-photos/thumb-uploader';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';
export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONCURRENCY = 5;

interface PendingPhotoRow {
  id: string;
  drive_file_id: string | null;
  drive_thumbnail_source_url: string | null;
  width: number | null;
  height: number | null;
  sync_attempts: number;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  try {
    const { eventId: tournamentId } = await context.params;
    if (!UUID_REGEX.test(tournamentId)) {
      return NextResponse.json({ error: 'INVALID_TOURNAMENT_ID' }, { status: 400 });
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

    const allowed = await verifyTournamentBtcAccess(supabase, tournamentId);
    if (!allowed) {
      return NextResponse.json({ error: 'FORBIDDEN_TOURNAMENT_BTC_ONLY' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as {
      albumId?: string;
      batchSize?: number;
      retryFailed?: boolean;
    } | null;

    const albumId = String(body?.albumId ?? '').trim();
    if (!UUID_REGEX.test(albumId)) {
      return NextResponse.json({ error: 'INVALID_ALBUM_ID' }, { status: 400 });
    }

    const rawBatch = Number(body?.batchSize ?? 15);
    const batchSize = Number.isFinite(rawBatch) ? Math.max(1, Math.min(25, Math.round(rawBatch))) : 15;
    const retryFailed = Boolean(body?.retryFailed);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album, error: albumErr } = await sb
      .from('tournament_photo_albums')
      .select('id, tournament_id')
      .eq('id', albumId)
      .eq('tournament_id', tournamentId)
      .maybeSingle();

    if (albumErr || !album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    const statuses = retryFailed ? ['pending', 'failed'] : ['pending'];
    const { data: batchRows, error: queryErr } = await sb
      .from('tournament_photos')
      .select('id, drive_file_id, drive_thumbnail_source_url, width, height, sync_attempts')
      .eq('album_id', albumId)
      .eq('tournament_id', tournamentId)
      .eq('source_type', 'drive_hybrid')
      .in('sync_status', statuses)
      .order('sync_attempts', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(batchSize);

    if (queryErr) {
      return NextResponse.json({ error: 'QUERY_FAILED', message: queryErr.message }, { status: 500 });
    }

    const pendingRows = (batchRows ?? []) as PendingPhotoRow[];
    if (pendingRows.length === 0) {
      const { data: counts } = await sb.rpc('refresh_tournament_album_counts', {
        p_album_id: albumId,
      });
      return NextResponse.json({
        ok: true,
        albumId,
        processed: 0,
        succeeded: 0,
        failed: 0,
        done: true,
        counts: counts ?? null,
      });
    }

    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < pendingRows.length; i += CONCURRENCY) {
      const slice = pendingRows.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(
        slice.map(async (photo) => {
          const driveFileId = photo.drive_file_id;
          if (!driveFileId) {
            throw new Error('MISSING_DRIVE_FILE_ID');
          }
          const sourceUrl =
            normalizeDriveThumbnailUrl(photo.drive_thumbnail_source_url, 800) ??
            `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w800`;

          let fetched;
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

          const uploaded = await optimizeAndUploadTournamentThumb({
            tournamentId,
            albumId,
            driveFileId,
            buffer: fetched.buffer,
            sourceContentType: fetched.contentType,
          });

          const { error: updErr } = await sb
            .from('tournament_photos')
            .update({
              r2_thumbnail_path: uploaded.storagePath,
              r2_thumbnail_url: uploaded.publicUrl,
              sync_status: 'synced',
              sync_error: null,
              sync_attempts: (photo.sync_attempts ?? 0) + 1,
              width: photo.width ?? uploaded.width,
              height: photo.height ?? uploaded.height,
              updated_at: new Date().toISOString(),
            })
            .eq('id', photo.id);

          if (updErr) {
            throw new Error(updErr.message);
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
            .from('tournament_photos')
            .update({
              sync_status: 'failed',
              sync_error: errMsg.slice(0, 240),
              sync_attempts: (photo.sync_attempts ?? 0) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq('id', photo.id);
        }
      }
    }

    const { data: counts } = await sb.rpc('refresh_tournament_album_counts', {
      p_album_id: albumId,
    });

    const pendingCount = Number((counts as { pending_count?: number } | null)?.pending_count ?? 0);

    return NextResponse.json({
      ok: true,
      albumId,
      processed: pendingRows.length,
      succeeded,
      failed,
      done: pendingCount === 0 && (!retryFailed || pendingRows.length < batchSize),
      counts: counts ?? null,
    });
  } catch (err) {
    console.error('[photo-albums/sync-thumbs] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Lỗi hệ thống khi đồng bộ ảnh thu nhỏ.' },
      { status: 500 },
    );
  }
}
