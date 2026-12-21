import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isR2Configured } from '@/lib/r2/config';
import { verifyClubStaffAccess } from '@/lib/drive-photos/auth';
import { deleteR2AlbumObjects } from '@/lib/drive-photos/thumb-uploader';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album } = await sb
      .from('memory_albums')
      .select('id, title, club_id, source_tournament_album_id')
      .eq('id', albumId)
      .eq('club_id', clubId)
      .maybeSingle();

    if (!album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    if (album.source_tournament_album_id) {
      return NextResponse.json(
        {
          error: 'USE_REMOVE_CURATED_RPC',
          message:
            'Album liên kết từ giải đấu cần gỡ qua chức năng "Gỡ khỏi Bảo tàng" để bảo vệ ảnh gốc giải đấu.',
        },
        { status: 409 },
      );
    }

    const { data: photoRows } = await sb
      .from('memory_photos')
      .select('storage_path')
      .eq('album_id', albumId)
      .eq('club_id', clubId);

    const { error: delErr } = await sb
      .from('memory_albums')
      .delete()
      .eq('id', albumId)
      .eq('club_id', clubId);

    if (delErr) {
      return NextResponse.json({ error: 'DELETE_FAILED', message: delErr.message }, { status: 500 });
    }

    let r2Deleted = 0;
    if (isR2Configured() && Array.isArray(photoRows) && photoRows.length > 0) {
      try {
        const memoryOnlyPaths = photoRows
          .map((p: { storage_path?: string | null }) => p.storage_path)
          .filter(
            (p: string | null | undefined): p is string =>
              typeof p === 'string' && p.startsWith('r2:club-media/memories/'),
          );
        if (memoryOnlyPaths.length > 0) {
          r2Deleted = await deleteR2AlbumObjects(memoryOnlyPaths);
        }
      } catch (r2Err) {
        console.error(
          '[memories/album-delete] R2 cleanup warning:',
          r2Err instanceof Error ? r2Err.message : r2Err,
        );
      }
    }

    await sb.from('audit_logs').insert({
      club_id: clubId,
      actor_id: user.id,
      action: 'memory_album_deleted',
      entity_type: 'memory_album',
      entity_id: albumId,
      details: {
        album_title: album.title,
        r2_objects_deleted: r2Deleted,
      },
    });

    return NextResponse.json({ ok: true, albumId, r2Deleted });
  } catch (err) {
    console.error('[memories/album-delete] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Không thể xóa album Bảo tàng.' },
      { status: 500 },
    );
  }
}
