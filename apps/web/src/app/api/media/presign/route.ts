import { NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createClient } from '@/lib/supabase/server';
import {
  buildR2PublicUrl,
  getMissingR2EnvNames,
  getR2ServerConfig,
  isR2Configured,
} from '@/lib/r2/config';
import { getR2S3Client } from '@/lib/r2/client';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

const ALLOWED_SCOPES = new Set(['public-assets', 'club-media'] as const);

const MAX_IMAGE_PRESIGN_BYTES = 10 * 1024 * 1024; // 10 MB safety ceiling after client compression
const MAX_VIDEO_PRESIGN_BYTES = 20 * 1024 * 1024; // 20 MB for short <=15s clips

const CONTENT_TYPE_EXT: Record<string, { ext: string; maxBytes: number }> = {
  'image/webp': { ext: 'webp', maxBytes: MAX_IMAGE_PRESIGN_BYTES },
  'image/jpeg': { ext: 'jpg', maxBytes: MAX_IMAGE_PRESIGN_BYTES },
  'image/png': { ext: 'png', maxBytes: MAX_IMAGE_PRESIGN_BYTES },
  'image/gif': { ext: 'gif', maxBytes: MAX_IMAGE_PRESIGN_BYTES },
  'video/mp4': { ext: 'mp4', maxBytes: MAX_VIDEO_PRESIGN_BYTES },
  'video/quicktime': { ext: 'mov', maxBytes: MAX_VIDEO_PRESIGN_BYTES },
  'video/webm': { ext: 'webm', maxBytes: MAX_VIDEO_PRESIGN_BYTES },
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeFolder(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.\.+/g, '')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/\/{2,}/g, '/');
}

function extractClubIdFromFolder(scope: string, folder: string): string | null {
  const parts = folder.split('/').filter(Boolean);
  if (scope === 'club-media' && parts.length > 0 && UUID_REGEX.test(parts[0])) {
    return parts[0];
  }
  if (parts[0] === 'club-logos' && parts[1] && UUID_REGEX.test(parts[1])) {
    return parts[1];
  }
  return null;
}

function extractTournamentIdFromFolder(folder: string): string | null {
  const parts = folder.split('/').filter(Boolean);
  if (
    (parts[0] === 'tournament-logos' ||
      parts[0] === 'tournament-payment-qr' ||
      parts[0] === 'tournament-photos') &&
    parts[1] &&
    UUID_REGEX.test(parts[1])
  ) {
    return parts[1];
  }
  return null;
}

export async function POST(request: Request) {
  try {
    if (!isR2Configured()) {
      const missing = getMissingR2EnvNames();
      console.error('[api/media/presign] R2_NOT_CONFIGURED — missing env vars:', missing);
      return NextResponse.json(
        {
          error: 'R2_NOT_CONFIGURED',
          message: 'Cloudflare R2 chưa được cấu hình đầy đủ trên máy chủ.',
          missing,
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

    const rl = checkRateLimit(`media-presign:${user.id}`, 40, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const body = (await request.json().catch(() => null)) as {
      scope?: string;
      folder?: string;
      contentType?: string;
      fileSize?: number;
      clubId?: string | null;
      suffix?: string;
    } | null;

    if (!body) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
    }

    const scope = String(body.scope ?? '').trim();
    if (scope === 'private-financials') {
      return NextResponse.json(
        { error: 'FORBIDDEN_PRIVATE_BUCKET', message: 'private-financials bắt buộc lưu trên Supabase Storage.' },
        { status: 403 },
      );
    }
    if (!ALLOWED_SCOPES.has(scope as 'public-assets' | 'club-media')) {
      return NextResponse.json({ error: 'INVALID_SCOPE' }, { status: 400 });
    }

    const contentType = String(body.contentType ?? '')
      .split(';')[0]!
      .trim()
      .toLowerCase();
    const typeRule = CONTENT_TYPE_EXT[contentType];
    if (!typeRule) {
      return NextResponse.json(
        { error: 'UNSUPPORTED_CONTENT_TYPE', message: `Định dạng không hỗ trợ: ${contentType}` },
        { status: 400 },
      );
    }

    const fileSize = Number(body.fileSize ?? 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > typeRule.maxBytes) {
      const limitMb = Math.round(typeRule.maxBytes / (1024 * 1024));
      return NextResponse.json(
        { error: 'FILE_TOO_LARGE', message: `Dung lượng vượt giới hạn tối đa ${limitMb}MB.` },
        { status: 400 },
      );
    }

    const folder = sanitizeFolder(String(body.folder ?? ''));
    if (!folder) {
      return NextResponse.json({ error: 'INVALID_FOLDER' }, { status: 400 });
    }

    // Check platform admin bypass once if needed
    const checkPlatformAdmin = async () => {
      const { data } = await (
        supabase as unknown as {
          rpc: (fn: string) => Promise<{ data: unknown }>;
        }
      ).rpc('is_platform_admin');
      return data === true;
    };

    // Authorization checks by folder/scope
    const clubId =
      (body.clubId && UUID_REGEX.test(body.clubId) ? body.clubId : null) ??
      extractClubIdFromFolder(scope, folder);

    if (folder.startsWith('club-logos/')) {
      if (!clubId) {
        return NextResponse.json({ error: 'INVALID_CLUB_ID' }, { status: 400 });
      }
      const { data: membership } = await supabase
        .from('club_members')
        .select('role')
        .eq('club_id', clubId)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .maybeSingle();

      const isClubAdmin = membership && ['owner', 'admin'].includes(membership.role);
      if (!isClubAdmin && !(await checkPlatformAdmin())) {
        return NextResponse.json({ error: 'FORBIDDEN_CLUB_ADMIN_ONLY' }, { status: 403 });
      }
    } else if (
      folder.startsWith('tournament-logos/') ||
      folder.startsWith('tournament-payment-qr/') ||
      folder.startsWith('tournament-photos/')
    ) {
      const tournamentId = extractTournamentIdFromFolder(folder);
      if (!tournamentId) {
        return NextResponse.json({ error: 'INVALID_TOURNAMENT_ID' }, { status: 400 });
      }
      const [{ data: isOrganizer }, { data: isManager }] = await Promise.all([
        (
          supabase as unknown as {
            rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
          }
        ).rpc('is_tournament_organizer', {
          p_tournament_id: tournamentId,
          p_roles: ['director', 'coordinator'],
        }),
        supabase.rpc('is_tournament_manager', {
          p_tournament_id: tournamentId,
        }),
      ]);
      if (isOrganizer !== true && isManager !== true && !(await checkPlatformAdmin())) {
        return NextResponse.json({ error: 'FORBIDDEN_TOURNAMENT_BTC_ONLY' }, { status: 403 });
      }
    } else if (scope === 'club-media') {
      if (!clubId) {
        return NextResponse.json({ error: 'CLUB_ID_REQUIRED' }, { status: 400 });
      }
      const { data: membership } = await supabase
        .from('club_members')
        .select('id')
        .eq('club_id', clubId)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .maybeSingle();

      if (!membership && !(await checkPlatformAdmin())) {
        return NextResponse.json({ error: 'FORBIDDEN_CLUB_MEMBER_ONLY' }, { status: 403 });
      }
    } else if (scope === 'public-assets') {
      const isOwnPersonalFolder =
        folder === `avatars/${user.id}` ||
        folder === `covers/${user.id}` ||
        folder === `feedback/${user.id}`;
      if (!isOwnPersonalFolder && !(await checkPlatformAdmin())) {
        return NextResponse.json({ error: 'FORBIDDEN_PUBLIC_ASSET_FOLDER' }, { status: 403 });
      }
    }

    const cleanSuffix = body.suffix
      ? `-${String(body.suffix).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}`
      : '';
    const objectKey = `${scope}/${folder}/${Date.now()}-${crypto.randomUUID()}${cleanSuffix}.${typeRule.ext}`;

    const cfg = getR2ServerConfig();
    const s3 = getR2S3Client();

    // Sign strictly Bucket + Key + ContentType (no CacheControl or checksum headers)
    // so browser PUT preflight only sends `Content-Type`, matching R2 CORS AllowedHeaders.
    const command = new PutObjectCommand({
      Bucket: cfg.bucketName,
      Key: objectKey,
      ContentType: contentType,
    });

    const signedHeaders: Record<string, string> = {
      'Content-Type': contentType,
    };

    const uploadUrl = await getSignedUrl(s3, command, {
      expiresIn: 300,
      signableHeaders: new Set(['host', 'content-type']),
    });
    const storagePath = `r2:${objectKey}`;
    const publicUrl = buildR2PublicUrl(objectKey);

    return NextResponse.json({
      uploadUrl,
      storagePath,
      publicUrl,
      objectKey,
      contentType,
      headers: signedHeaders,
    });
  } catch (err) {
    console.error('[api/media/presign] failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'PRESIGN_FAILED', message: 'Không thể khởi tạo URL tải ảnh.' }, { status: 500 });
  }
}
