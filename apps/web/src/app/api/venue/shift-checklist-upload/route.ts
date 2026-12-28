import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@/lib/supabase/server';
import { getR2S3Client } from '@/lib/r2/client';
import { getR2ServerConfig, isR2Configured } from '@/lib/r2/config';

export const preferredRegion = 'sin1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/**
 * POST /api/venue/shift-checklist-upload
 * Uploads a shift-checklist verification photo directly to Cloudflare R2
 * under `club-media/<clubId>/shift-checks/<shiftId>-<uuid>.webp|jpg|png`.
 * Returns `{ path: 'r2:club-media/...' }` — ZERO Supabase createSignedUrl calls.
 */
export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    }

    if (!isR2Configured()) {
      return NextResponse.json({ error: 'R2_NOT_CONFIGURED' }, { status: 503 });
    }

    const formData = await req.formData();
    const file = formData.get('file');
    const clubId = String(formData.get('clubId') ?? '').trim();
    const shiftId = String(formData.get('shiftId') ?? '').trim();

    if (!UUID_RE.test(clubId) || !UUID_RE.test(shiftId)) {
      return NextResponse.json({ error: 'INVALID_IDS' }, { status: 400 });
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'FILE_REQUIRED' }, { status: 400 });
    }

    const mime = (file.type || '').toLowerCase();
    const ext = ALLOWED_MIME_EXT[mime];
    if (!ext) {
      return NextResponse.json(
        { error: 'UNSUPPORTED_IMAGE_TYPE: Chỉ chấp nhận ảnh WebP, JPEG hoặc PNG.' },
        { status: 400 },
      );
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'IMAGE_TOO_LARGE: Ảnh phải nhỏ hơn hoặc bằng 2 MB.' },
        { status: 400 },
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    const [{ data: clubRow }, { data: hasPro }, { data: isMgr }, { data: shiftRow }] =
      await Promise.all([
        db
          .from('clubs')
          .select('id, club_type, is_venue_owner, deleted_at')
          .eq('id', clubId)
          .maybeSingle(),
        db.rpc('has_club_feature', {
          p_club_id: clubId,
          p_feature_key: 'venue_court_management',
        }),
        db.rpc('has_venue_permission', {
          p_club_id: clubId,
          p_permission: 'manage_staff',
        }),
        db
          .from('venue_staff_shifts')
          .select('id, club_id, user_id, status')
          .eq('id', shiftId)
          .eq('club_id', clubId)
          .maybeSingle(),
      ]);

    if (
      !clubRow ||
      clubRow.deleted_at ||
      !(clubRow.club_type === 'venue_host' || clubRow.is_venue_owner === true)
    ) {
      return NextResponse.json({ error: 'CLUB_NOT_VENUE_HOST' }, { status: 403 });
    }

    if (!hasPro) {
      return NextResponse.json({ error: 'FEATURE_REQUIRES_PRO' }, { status: 403 });
    }

    if (!shiftRow) {
      return NextResponse.json({ error: 'SHIFT_NOT_FOUND' }, { status: 404 });
    }

    const isOwnOpenShift = shiftRow.user_id === user.id && shiftRow.status === 'open';
    if (!isOwnOpenShift && !isMgr) {
      return NextResponse.json({ error: 'FORBIDDEN_SHIFT_ACCESS' }, { status: 403 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const { bucketName } = getR2ServerConfig();
    const objectKey = `club-media/${clubId}/shift-checks/${shiftId}-${crypto.randomUUID()}.${ext}`;

    await getR2S3Client().send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
        Body: bytes,
        ContentType: mime,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );

    return NextResponse.json({ path: `r2:${objectKey}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'UPLOAD_FAILED';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
