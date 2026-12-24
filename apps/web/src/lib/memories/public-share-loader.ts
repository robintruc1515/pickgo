import { createClient as createSupabaseJsClient } from '@supabase/supabase-js';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { getSupabaseAdminClient } from '@/lib/server/web-push';

export interface PublicSharedPhoto {
  id: string;
  storage_path: string;
  display_url: string;
  original_url: string | null;
  download_url: string | null;
  caption: string | null;
  category: string | null;
  source_type: string;
  drive_subfolder_name: string | null;
  is_pinned_hero: boolean;
  created_at: string;
  tagged_names: string[];
}

export interface PublicSharedMemoryAlbumPayload {
  ok: true;
  album: {
    id: string;
    title: string;
    season_label: string | null;
    event_date: string | null;
    description: string | null;
    source_provider: string | null;
    drive_folder_url: string | null;
    photographer_name: string | null;
    photographer_contact_url: string | null;
    tournament_name: string | null;
    tournament_slug: string | null;
    public_share_token: string;
  };
  club: {
    id: string;
    name: string;
    slug: string | null;
    logo_url: string | null;
  };
  total_photos: number;
  highlighted_tagged_names: string[];
  photos: PublicSharedPhoto[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createPublicAnonClient() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !anonKey) return null;
  return createSupabaseJsClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function loadPublicSharedMemoryAlbum(
  shareToken: string,
  photoId?: string | null,
): Promise<PublicSharedMemoryAlbumPayload | null> {
  const cleanToken = (shareToken ?? '').trim();
  if (!cleanToken) return null;

  const client = createPublicAnonClient();
  if (!client) return null;

  const cleanPhotoId = photoId && UUID_RE.test(photoId.trim()) ? photoId.trim() : null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client as any).rpc('get_public_shared_memory_album', {
    p_share_token: cleanToken,
    p_photo_id: cleanPhotoId,
  });

  if (error || !data || data.ok !== true) {
    return null;
  }

  const rawPhotos = (Array.isArray(data.photos) ? data.photos : []) as Array<{
    id: string;
    storage_path: string;
    original_url?: string | null;
    download_url?: string | null;
    caption?: string | null;
    category?: string | null;
    source_type?: string;
    drive_subfolder_name?: string | null;
    is_pinned_hero?: boolean;
    created_at: string;
    tagged_names?: string[];
  }>;

  // Collect any legacy non-R2/non-HTTP paths in case an older photo still lives in `club-media`
  const legacyPaths = rawPhotos
    .map((p) => (p.storage_path ?? '').trim())
    .filter((sp) => sp && !sp.startsWith('r2:') && !/^https?:\/\//i.test(sp));

  const legacySignedMap = new Map<string, string>();
  if (legacyPaths.length > 0) {
    const admin = getSupabaseAdminClient();
    if (admin) {
      const { data: signedList } = await admin.storage
        .from('club-media')
        .createSignedUrls(legacyPaths, 3600);
      if (Array.isArray(signedList)) {
        for (const item of signedList) {
          if (item.path && item.signedUrl) {
            legacySignedMap.set(item.path, item.signedUrl);
          }
        }
      }
    }
  }

  const photos: PublicSharedPhoto[] = rawPhotos
    .map((p) => {
      const sp = (p.storage_path ?? '').trim();
      const displayUrl =
        legacySignedMap.get(sp) ?? resolveMediaUrl(sp, 'club-media') ?? '';
      return {
        id: p.id,
        storage_path: sp,
        display_url: displayUrl,
        original_url: p.original_url ?? null,
        download_url: p.download_url ?? null,
        caption: p.caption ?? null,
        category: p.category ?? null,
        source_type: p.source_type ?? 'upload',
        drive_subfolder_name: p.drive_subfolder_name ?? null,
        is_pinned_hero: Boolean(p.is_pinned_hero),
        created_at: p.created_at,
        tagged_names: Array.isArray(p.tagged_names) ? p.tagged_names : [],
      };
    })
    .filter((p) => Boolean(p.display_url));

  const rawClub = data.club as {
    id: string;
    name: string;
    slug?: string | null;
    logo_url?: string | null;
  };
  const resolvedLogo = rawClub?.logo_url ? resolveMediaUrl(rawClub.logo_url, 'public-assets') : null;

  return {
    ok: true,
    album: data.album,
    club: {
      id: rawClub.id,
      name: rawClub.name,
      slug: rawClub.slug ?? null,
      logo_url: resolvedLogo,
    },
    total_photos: Number(data.total_photos ?? photos.length),
    highlighted_tagged_names: Array.isArray(data.highlighted_tagged_names)
      ? data.highlighted_tagged_names
      : [],
    photos,
  };
}
