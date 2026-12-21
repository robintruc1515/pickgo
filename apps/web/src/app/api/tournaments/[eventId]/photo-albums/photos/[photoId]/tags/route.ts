import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient, sendPushToUsers } from '@/lib/server/web-push';

export const preferredRegion = 'sin1';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string; photoId: string }> },
) {
  try {
    const { eventId: tournamentId, photoId } = await context.params;
    if (!UUID_REGEX.test(tournamentId) || !UUID_REGEX.test(photoId)) {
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

    const body = (await request.json().catch(() => null)) as {
      taggedPlayerId?: string | null;
      taggedUserId?: string | null;
      taggedDisplayName?: string;
    } | null;

    const rawPlayerId = body?.taggedPlayerId ? String(body.taggedPlayerId).trim() : null;
    const rawUserId = body?.taggedUserId ? String(body.taggedUserId).trim() : null;
    const taggedDisplayName = String(body?.taggedDisplayName ?? '').trim().slice(0, 120);

    const taggedPlayerId = rawPlayerId && UUID_REGEX.test(rawPlayerId) ? rawPlayerId : null;
    let taggedUserId = rawUserId && UUID_REGEX.test(rawUserId) ? rawUserId : null;

    if (!taggedPlayerId && !taggedUserId) {
      return NextResponse.json(
        { error: 'TAG_TARGET_REQUIRED', message: 'Vui lòng chọn VĐV cần gắn thẻ.' },
        { status: 400 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { data: photo, error: photoErr } = await sb
      .from('tournament_photos')
      .select('id, tournament_id, album_id, tournaments(name, slug, club_id)')
      .eq('id', photoId)
      .eq('tournament_id', tournamentId)
      .maybeSingle();

    if (photoErr || !photo) {
      return NextResponse.json({ error: 'PHOTO_NOT_FOUND' }, { status: 404 });
    }

    let finalDisplayName = taggedDisplayName;
    const admin = getSupabaseAdminClient();

    if (taggedPlayerId && (!taggedUserId || !finalDisplayName)) {
      const lookupClient = admin ?? sb;
      const { data: playerRow } = await lookupClient
        .from('players')
        .select('id, name, profile_id')
        .eq('id', taggedPlayerId)
        .maybeSingle();
      if (playerRow) {
        if (!taggedUserId && playerRow.profile_id) {
          taggedUserId = playerRow.profile_id as string;
        }
        if (!finalDisplayName && playerRow.name) {
          finalDisplayName = String(playerRow.name).slice(0, 120);
        }
      }
    }

    if (!finalDisplayName) {
      finalDisplayName = 'Vận động viên';
    }

    const { data: insertedTag, error: insertErr } = await sb
      .from('tournament_photo_tags')
      .insert({
        photo_id: photoId,
        tournament_id: tournamentId,
        tagged_player_id: taggedPlayerId,
        tagged_user_id: taggedUserId,
        tagged_display_name: finalDisplayName,
        tagged_by_user_id: user.id,
      })
      .select('id, photo_id, tournament_id, tagged_user_id, tagged_player_id, tagged_display_name, tagged_by_user_id, created_at')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        return NextResponse.json({ ok: true, alreadyTagged: true }, { status: 200 });
      }
      return NextResponse.json(
        { error: 'TAG_INSERT_FAILED', message: insertErr.message },
        { status: insertErr.code === '42501' ? 403 : 500 },
      );
    }

    // Dispatch in-app notification + Web Push for linked PickGo user (non-blocking)
    if (taggedUserId && taggedUserId !== user.id) {
      try {
        const tour = photo.tournaments as { name?: string; slug?: string; club_id?: string | null } | null;
        const slug = tour?.slug ?? tournamentId;
        const tournamentName = tour?.name ?? 'giải đấu';
        const targetUrl = `/live/${slug}?tab=photos&photo=${photoId}`;

        const { data: actorProfile } = await sb
          .from('profiles')
          .select('display_name, full_name')
          .eq('id', user.id)
          .maybeSingle();
        const actorName =
          (actorProfile?.display_name as string | null) ||
          (actorProfile?.full_name as string | null) ||
          'Một thành viên';

        const title = `${actorName} đã gắn thẻ bạn`;
        const notifBody = `Trong một ảnh tại giải ${tournamentName}`;

        if (admin) {
          await admin.from('user_notifications').insert({
            recipient_user_id: taggedUserId,
            actor_user_id: user.id,
            club_id: tour?.club_id ?? null,
            type: 'photo_tag',
            category: 'tournament',
            entity_type: 'tournament_photo',
            entity_id: photoId,
            group_key: `photo_tag:${photoId}`,
            title,
            body: notifBody,
            target_url: targetUrl,
            metadata: {
              tournament_id: tournamentId,
              tournament_slug: slug,
              photo_id: photoId,
            },
          });

          await sendPushToUsers(
            [taggedUserId],
            {
              title,
              body: notifBody,
              url: targetUrl,
              tag: `photo-tag-${photoId}`,
              priority: 'normal',
            },
            { adminClient: admin },
          );
        }
      } catch (notifyErr) {
        console.error(
          '[photo-tags] notification warning:',
          notifyErr instanceof Error ? notifyErr.message : notifyErr,
        );
      }
    }

    return NextResponse.json({ ok: true, tag: insertedTag }, { status: 201 });
  } catch (err) {
    console.error('[photo-tags/post] error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Không thể gắn thẻ VĐV.' },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ eventId: string; photoId: string }> },
) {
  try {
    const { eventId: tournamentId, photoId } = await context.params;
    const url = new URL(request.url);
    const tagId = (url.searchParams.get('tagId') ?? '').trim();

    if (!UUID_REGEX.test(tournamentId) || !UUID_REGEX.test(photoId) || !UUID_REGEX.test(tagId)) {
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const { error: delErr } = await sb
      .from('tournament_photo_tags')
      .delete()
      .eq('id', tagId)
      .eq('photo_id', photoId)
      .eq('tournament_id', tournamentId);

    if (delErr) {
      return NextResponse.json({ error: 'DELETE_FAILED', message: delErr.message }, { status: 403 });
    }

    return NextResponse.json({ ok: true, tagId });
  } catch (err) {
    console.error('[photo-tags/delete] error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
