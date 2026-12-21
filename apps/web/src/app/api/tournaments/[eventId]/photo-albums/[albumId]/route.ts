import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isR2Configured } from '@/lib/r2/config';
import { verifyTournamentBtcAccess } from '@/lib/drive-photos/auth';
import { deleteR2AlbumObjects } from '@/lib/drive-photos/thumb-uploader';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ eventId: string; albumId: string }> },
) {
  try {
    const { eventId: tournamentId, albumId } = await context.params;
    if (!UUID_REGEX.test(tournamentId) || !UUID_REGEX.test(albumId)) {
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

    const allowed = await verifyTournamentBtcAccess(supabase, tournamentId);
    if (!allowed) {
      return NextResponse.json({ error: 'FORBIDDEN_TOURNAMENT_BTC_ONLY' }, { status: 403 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: album } = await sb
      .from('tournament_photo_albums')
      .select('id, title, tournament_id, tournaments(club_id)')
      .eq('id', albumId)
      .eq('tournament_id', tournamentId)
      .maybeSingle();

    if (!album) {
      return NextResponse.json({ error: 'ALBUM_NOT_FOUND' }, { status: 404 });
    }

    const { data: photoPaths } = await sb
      .from('tournament_photos')
      .select('r2_thumbnail_path')
      .eq('album_id', albumId)
      .not('r2_thumbnail_path', 'is', null);

    const { error: delErr } = await sb
      .from('tournament_photo_albums')
      .delete()
      .eq('id', albumId)
      .eq('tournament_id', tournamentId);

    if (delErr) {
      return NextResponse.json({ error: 'DELETE_FAILED', message: delErr.message }, { status: 500 });
    }

    let r2Deleted = 0;
    if (isR2Configured() && Array.isArray(photoPaths) && photoPaths.length > 0) {
      try {
        r2Deleted = await deleteR2AlbumObjects(
          photoPaths.map((p: { r2_thumbnail_path?: string | null }) => p.r2_thumbnail_path),
        );
      } catch (r2Err) {
        console.error('[photo-albums/delete] R2 cleanup warning:', r2Err instanceof Error ? r2Err.message : r2Err);
      }
    }

    const clubId = (album.tournaments as { club_id?: string | null } | null)?.club_id ?? null;
    await sb.from('audit_logs').insert({
      club_id: clubId,
      tournament_id: tournamentId,
      actor_id: user.id,
      action: 'tournament_photo_album_deleted',
      entity_type: 'tournament_photo_album',
      entity_id: albumId,
      details: {
        album_title: album.title,
        r2_objects_deleted: r2Deleted,
      },
    });

    return NextResponse.json({ ok: true, albumId, r2Deleted });
  } catch (err) {
    console.error('[photo-albums/delete] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Không thể xóa album ảnh.' },
      { status: 500 },
    );
  }
}
