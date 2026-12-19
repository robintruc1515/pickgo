import { NextResponse } from 'next/server';
import {
  mirrorProPlayerAvatarToStorage,
  PRO_PLAYER_AVATARS_BUCKET,
  PRO_PLAYER_AVATARS_PREFIX,
  slugifyProPlayerKey,
} from '@/lib/external-rankings/avatar-sync';
import type { ExternalAvatarSource } from '@/lib/external-rankings/types';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

interface JsonUpdateBody {
  pro_player_id?: string;
  image_url?: string | null;
  uploaded_public_url?: string | null;
  storage_path?: string | null;
  lock?: boolean;
  aliases?: string[] | null;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { ok: false, code: 'UNAUTHORIZED', error: 'Vui lòng đăng nhập Super Admin.' },
        { status: 401 },
      );
    }

    const { data: isAdmin } = await (
      supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown }>;
      }
    ).rpc('is_platform_admin');

    if (isAdmin !== true) {
      return NextResponse.json(
        {
          ok: false,
          code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY',
          error: 'Chỉ Super Admin mới được phép cập nhật ảnh VĐV chuyên nghiệp.',
        },
        { status: 403 },
      );
    }

    const storageClient = getSupabaseAdminClient() ?? supabase;

    const contentType = (request.headers.get('content-type') || '').toLowerCase();

    let proPlayerId = '';
    let avatarUrl: string | null = null;
    let avatarStoragePath: string | null = null;
    let avatarSource: ExternalAvatarSource = 'admin_upload';
    let lock = true;
    let aliases: string[] | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      proPlayerId = String(form.get('pro_player_id') ?? '').trim();
      const lockRaw = form.get('lock');
      if (lockRaw !== null) {
        lock = String(lockRaw) !== 'false';
      }
      const aliasesRaw = form.get('aliases');
      if (typeof aliasesRaw === 'string' && aliasesRaw.trim()) {
        try {
          const parsed = JSON.parse(aliasesRaw);
          if (Array.isArray(parsed)) aliases = parsed.map((v) => String(v));
        } catch {
          aliases = aliasesRaw.split(',').map((s) => s.trim()).filter(Boolean);
        }
      }

      const file = form.get('file');
      if (!proPlayerId || !(file instanceof Blob)) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu ID VĐV hoặc tệp ảnh tải lên.' },
          { status: 400 },
        );
      }
      if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Ảnh nén vượt quá giới hạn tối đa 2MB.' },
          { status: 400 },
        );
      }

      // Fetch pro player slug cleanly
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: proRow } = await (storageClient as any)
        .from('external_pro_players')
        .select('id, name_normalized')
        .eq('id', proPlayerId)
        .maybeSingle();

      if (!proRow) {
        return NextResponse.json(
          { ok: false, error: 'Không tìm thấy VĐV trong danh bạ.' },
          { status: 404 },
        );
      }

      const slug = slugifyProPlayerKey(
        (proRow as { name_normalized?: string }).name_normalized ?? '',
        proPlayerId,
      );
      const fileType = (file.type || 'image/webp').toLowerCase();
      const ext = fileType === 'image/png' ? 'png' : fileType === 'image/jpeg' ? 'jpg' : 'webp';
      const storagePath = `${PRO_PLAYER_AVATARS_PREFIX}/${slug}.${ext}`;
      const bytes = new Uint8Array(await file.arrayBuffer());

      const { error: uploadErr } = await storageClient.storage
        .from(PRO_PLAYER_AVATARS_BUCKET)
        .upload(storagePath, bytes, {
          contentType: fileType || 'image/webp',
          cacheControl: '604800',
          upsert: true,
        });

      if (uploadErr) {
        return NextResponse.json(
          { ok: false, error: `Lỗi lưu ảnh lên Storage: ${uploadErr.message}` },
          { status: 500 },
        );
      }

      const {
        data: { publicUrl },
      } = storageClient.storage.from(PRO_PLAYER_AVATARS_BUCKET).getPublicUrl(storagePath);

      avatarUrl = `${publicUrl}?v=${Date.now()}`;
      avatarStoragePath = storagePath;
      avatarSource = 'admin_upload';
    } else {
      const body = (await request.json().catch(() => ({}))) as JsonUpdateBody;
      proPlayerId = (body.pro_player_id ?? '').trim();
      if (!proPlayerId) {
        return NextResponse.json(
          { ok: false, error: 'Thiếu pro_player_id.' },
          { status: 400 },
        );
      }
      if (typeof body.lock === 'boolean') lock = body.lock;
      if (Array.isArray(body.aliases)) aliases = body.aliases;

      if (body.uploaded_public_url?.trim()) {
        avatarUrl = body.uploaded_public_url.trim();
        avatarStoragePath = body.storage_path?.trim() ?? null;
        avatarSource = 'admin_upload';
      } else if (body.image_url?.trim()) {
        // Fetch pro player slug for stable storage path
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: proRow } = await (storageClient as any)
          .from('external_pro_players')
          .select('id, name_normalized')
          .eq('id', proPlayerId)
          .maybeSingle();

        if (!proRow) {
          return NextResponse.json(
            { ok: false, error: 'Không tìm thấy VĐV trong danh bạ.' },
            { status: 404 },
          );
        }

        const slug = slugifyProPlayerKey(
          (proRow as { name_normalized?: string }).name_normalized ?? '',
          proPlayerId,
        );
        const mirrored = await mirrorProPlayerAvatarToStorage(
          storageClient,
          body.image_url.trim(),
          slug,
        );
        if (!mirrored.ok || !mirrored.publicUrl) {
          return NextResponse.json(
            { ok: false, error: mirrored.error || 'Không thể kéo ảnh từ URL này.' },
            { status: 422 },
          );
        }
        avatarUrl = mirrored.publicUrl;
        avatarStoragePath = mirrored.storagePath ?? null;
        avatarSource = 'admin_url';
      }
    }

    // Call RPC using the Super Admin session client so audit_logs records actor_id cleanly
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: updatedPlayer, error: rpcErr } = await (supabase as any).rpc(
      'upsert_external_pro_player_avatar',
      {
        p_pro_player_id: proPlayerId,
        p_avatar_url: avatarUrl,
        p_avatar_storage_path: avatarStoragePath,
        p_avatar_source: avatarSource,
        p_lock: lock,
        p_aliases: aliases,
      },
    );

    if (rpcErr) {
      return NextResponse.json(
        { ok: false, error: rpcErr.message },
        { status: rpcErr.message.includes('FORBIDDEN') ? 403 : 400 },
      );
    }

    // Sync avatar_discovery_status cleanly without modifying the existing upsert RPC
    const updatedRow = (updatedPlayer ?? null) as { avatar_url?: string | null } | null;
    if (avatarUrl) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (storageClient as any)
        .from('external_pro_players')
        .update({
          avatar_discovery_status: 'manual',
          avatar_next_retry_at: null,
        })
        .eq('id', proPlayerId);
    } else if (lock === true && updatedRow?.avatar_url) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (storageClient as any)
        .from('external_pro_players')
        .update({ avatar_discovery_status: 'verified' })
        .eq('id', proPlayerId);
    }

    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json({ ok: true, player: updatedPlayer });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi lưu ảnh VĐV.',
      },
      { status: 500 },
    );
  }
}
