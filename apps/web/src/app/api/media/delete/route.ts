import { NextResponse } from 'next/server';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@/lib/supabase/server';
import { getR2ServerConfig, isR2Configured } from '@/lib/r2/config';
import { getR2S3Client } from '@/lib/r2/client';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    if (!isR2Configured()) {
      return NextResponse.json({ ok: false, skipped: 'R2_NOT_CONFIGURED' }, { status: 200 });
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
      storagePath?: string;
    } | null;

    const rawPath = String(body?.storagePath ?? '').trim();
    if (!rawPath.startsWith('r2:')) {
      return NextResponse.json({ error: 'INVALID_R2_PATH' }, { status: 400 });
    }

    const objectKey = rawPath.slice(3).replace(/^\/+/, '');
    if (!objectKey || objectKey.includes('..')) {
      return NextResponse.json({ error: 'INVALID_OBJECT_KEY' }, { status: 400 });
    }

    // Authorize deletion based on path prefix
    const parts = objectKey.split('/').filter(Boolean);
    const scope = parts[0];
    if (scope !== 'public-assets' && scope !== 'club-media') {
      return NextResponse.json({ error: 'FORBIDDEN_SCOPE' }, { status: 403 });
    }

    let allowed = false;
    const subFolder = parts[1];
    const ownerOrEntityId = parts[2];

    if (
      scope === 'public-assets' &&
      (subFolder === 'avatars' || subFolder === 'covers') &&
      ownerOrEntityId === user.id
    ) {
      allowed = true;
    } else if (
      scope === 'public-assets' &&
      subFolder === 'club-logos' &&
      ownerOrEntityId &&
      UUID_REGEX.test(ownerOrEntityId)
    ) {
      const { data: membership } = await supabase
        .from('club_members')
        .select('role')
        .eq('club_id', ownerOrEntityId)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .maybeSingle();
      allowed = Boolean(membership && ['owner', 'admin'].includes(membership.role));
    } else if (
      scope === 'public-assets' &&
      (subFolder === 'tournament-logos' ||
        subFolder === 'tournament-payment-qr' ||
        subFolder === 'tournament-photos') &&
      ownerOrEntityId &&
      UUID_REGEX.test(ownerOrEntityId)
    ) {
      const [{ data: isOrganizer }, { data: isManager }] = await Promise.all([
        (
          supabase as unknown as {
            rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
          }
        ).rpc('is_tournament_organizer', {
          p_tournament_id: ownerOrEntityId,
          p_roles: ['director', 'coordinator'],
        }),
        supabase.rpc('is_tournament_manager', {
          p_tournament_id: ownerOrEntityId,
        }),
      ]);
      allowed = isOrganizer === true || isManager === true;
    } else if (scope === 'club-media' && subFolder && UUID_REGEX.test(subFolder)) {
      const { data: membership } = await supabase
        .from('club_members')
        .select('role')
        .eq('club_id', subFolder)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .maybeSingle();
      allowed = Boolean(membership && ['owner', 'admin'].includes(membership.role));
    }

    if (!allowed) {
      const { data: isPlatformAdmin } = await (
        supabase as unknown as {
          rpc: (fn: string) => Promise<{ data: unknown }>;
        }
      ).rpc('is_platform_admin');
      allowed = isPlatformAdmin === true;
    }

    if (!allowed) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const cfg = getR2ServerConfig();
    const s3 = getR2S3Client();
    await s3.send(
      new DeleteObjectCommand({
        Bucket: cfg.bucketName,
        Key: objectKey,
      }),
    );

    return NextResponse.json({ ok: true, deletedKey: objectKey });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Delete failed';
    return NextResponse.json({ error: 'DELETE_FAILED', message }, { status: 500 });
  }
}
