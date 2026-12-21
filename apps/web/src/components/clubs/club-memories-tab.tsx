'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Award,
  Calendar,
  Camera,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Tag,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import {
  isDirectMediaPath,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import type { DriveSubfolderMeta } from '@/lib/drive-photos/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';
import type { LightboxMemoryPhoto } from '@/components/clubs/memory-photo-lightbox';

const ImportDriveToMemoryModal = dynamic(
  () =>
    import('@/components/clubs/import-drive-to-memory-modal').then(
      (m) => m.ImportDriveToMemoryModal,
    ),
  { ssr: false },
);

const MemoryPhotoLightbox = dynamic(
  () =>
    import('@/components/clubs/memory-photo-lightbox').then((m) => m.MemoryPhotoLightbox),
  { ssr: false },
);

const PAGE_SIZE = 36;

interface AlbumRow {
  id: string;
  title: string;
  season_label: string | null;
  event_date: string | null;
  cover_photo_path: string | null;
  drive_folder_url: string | null;
  drive_folder_id: string | null;
  photographer_name: string | null;
  photographer_contact_url: string | null;
  drive_subfolders_json: DriveSubfolderMeta[] | null;
  drive_sync_status: string | null;
  drive_total_discovered: number;
  drive_synced_thumbs: number;
  drive_last_synced_at: string | null;
}

interface PhotoRow extends LightboxMemoryPhoto {
  source_type: 'upload' | 'google_drive';
  drive_subfolder_id: string | null;
  drive_sync_status: 'pending_thumb' | 'synced' | 'failed';
}

interface ClubPlayerOption {
  id: string;
  name: string;
  profile_id?: string | null;
}

type AlbumInnerFilter =
  | { kind: 'all' }
  | { kind: 'subfolder'; subfolderId: string }
  | { kind: 'member_upload' }
  | { kind: 'mine' };

const PHOTO_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'podium', label: '🏆 Podium' },
  { value: 'match', label: '🎾 Thi đấu' },
  { value: 'gala', label: '🥂 Gala' },
  { value: 'highlight', label: '✨ Khoảnh khắc' },
  { value: 'general', label: '📷 Đời thường' },
];

const CATEGORY_LABEL_MAP: Record<string, string> = Object.fromEntries(
  PHOTO_CATEGORIES.map((c) => [c.value, c.label]),
);

export function ClubMemoriesTab({
  clubId,
  isStaff,
  currentUserId,
}: {
  clubId: string;
  isStaff: boolean;
  currentUserId: string;
}) {
  const supabase = createClient();
  const [albums, setAlbums] = useState<AlbumRow[]>([]);
  const [photosByAlbum, setPhotosByAlbum] = useState<Record<string, PhotoRow[]>>({});
  const [totalByAlbum, setTotalByAlbum] = useState<Record<string, number>>({});
  const [hasMixedSourcesByAlbum, setHasMixedSourcesByAlbum] = useState<Record<string, boolean>>({});
  const [failedCountByAlbum, setFailedCountByAlbum] = useState<Record<string, number>>({});
  const [loadingMoreAlbumId, setLoadingMoreAlbumId] = useState<string | null>(null);
  const [tagsByPhoto, setTagsByPhoto] = useState<Record<string, string[]>>({});
  const [clubPlayers, setClubPlayers] = useState<ClubPlayerOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [uploadingAlbumId, setUploadingAlbumId] = useState<string | null>(null);
  const [uploadCategory, setUploadCategory] = useState<string>('highlight');
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [newSeason, setNewSeason] = useState('');
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [notice, setNotice] = useState('');

  const [seasonFilter, setSeasonFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [albumInnerFilters, setAlbumInnerFilters] = useState<Record<string, AlbumInnerFilter>>({});

  // Drive modal & resync states
  const [driveModal, setDriveModal] = useState<{
    open: boolean;
    mode: 'create' | 'attach';
    album?: AlbumRow | null;
  }>({ open: false, mode: 'create' });
  const [retryingAlbumId, setRetryingAlbumId] = useState<string | null>(null);
  const [confirmDeleteAlbumId, setConfirmDeleteAlbumId] = useState<string | null>(null);
  const [deletingAlbumId, setDeletingAlbumId] = useState<string | null>(null);

  // Lightbox state
  const [lightboxState, setLightboxState] = useState<{
    albumId: string;
    index: number;
  } | null>(null);
  const [togglingTagId, setTogglingTagId] = useState<string | null>(null);

  const currentUserPlayerIds = useMemo(
    () => clubPlayers.filter((p) => p.profile_id === currentUserId).map((p) => p.id),
    [clubPlayers, currentUserId],
  );

  const signPhotos = useCallback(
    async (rawPhotos: PhotoRow[]): Promise<PhotoRow[]> => {
      const paths = rawPhotos.map((p) => p.storage_path).filter(Boolean);
      const signedMap = new Map<string, string>();
      const legacyPaths: string[] = [];

      for (const p of paths) {
        if (isDirectMediaPath(p)) {
          const directUrl = resolveMediaUrl(p, 'club-media');
          if (directUrl) signedMap.set(p, directUrl);
        } else {
          legacyPaths.push(p);
        }
      }

      if (legacyPaths.length > 0) {
        const { data: signedList } = await supabase.storage
          .from('club-media')
          .createSignedUrls(legacyPaths, 3600);
        for (const s of signedList ?? []) {
          if (s.path && s.signedUrl) signedMap.set(s.path, s.signedUrl);
        }
      }

      return rawPhotos.map((p) => ({
        ...p,
        signedUrl: p.storage_path ? signedMap.get(p.storage_path) ?? null : null,
      }));
    },
    [supabase],
  );

  const loadTagsForPhotoIds = useCallback(
    async (photoIds: string[], merge = true) => {
      if (photoIds.length === 0) {
        if (!merge) setTagsByPhoto({});
        return;
      }
      const { data: tagData } = await supabase
        .from('memory_photo_tags')
        .select('photo_id, player_id')
        .in('photo_id', photoIds);
      const tagMap: Record<string, string[]> = {};
      for (const t of tagData ?? []) {
        if (!tagMap[t.photo_id]) tagMap[t.photo_id] = [];
        tagMap[t.photo_id].push(t.player_id);
      }
      setTagsByPhoto((prev) => (merge ? { ...prev, ...tagMap } : tagMap));
    },
    [supabase],
  );

  const loadAlbumPhotosPage = useCallback(
    async (albumId: string, offset: number, append: boolean, filterOverride?: AlbumInnerFilter) => {
      if (append) setLoadingMoreAlbumId(albumId);
      try {
        const activeFilter = filterOverride ?? albumInnerFilters[albumId] ?? { kind: 'all' };
        // Non-staff queries omit internal sync columns (`drive_thumbnail_hint`, `drive_sync_error`)
        const selectCols =
          'id, album_id, storage_path, caption, category, created_at, source_type, drive_subfolder_id, drive_subfolder_name, original_url, download_url, drive_sync_status';

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sb = supabase as any;
        let minePhotoIds: string[] | null = null;

        if (activeFilter.kind === 'mine') {
          if (currentUserPlayerIds.length === 0) {
            setPhotosByAlbum((prev) => ({ ...prev, [albumId]: [] }));
            setTotalByAlbum((prev) => ({ ...prev, [albumId]: 0 }));
            return;
          }
          const { data: mineTags } = await sb
            .from('memory_photo_tags')
            .select('photo_id')
            .in('player_id', currentUserPlayerIds)
            .limit(300);
          minePhotoIds = Array.from(
            new Set((mineTags ?? []).map((r: { photo_id: string }) => r.photo_id)),
          );
          if (minePhotoIds.length === 0) {
            setPhotosByAlbum((prev) => ({ ...prev, [albumId]: [] }));
            setTotalByAlbum((prev) => ({ ...prev, [albumId]: 0 }));
            return;
          }
        }

        let query = sb
          .from('memory_photos')
          .select(selectCols, { count: 'exact' })
          .eq('club_id', clubId)
          .eq('album_id', albumId)
          .eq('drive_sync_status', 'synced')
          .order('created_at', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);

        if (categoryFilter !== 'all') {
          query = query.eq('category', categoryFilter);
        }
        if (activeFilter.kind === 'subfolder') {
          query = query.eq('drive_subfolder_id', activeFilter.subfolderId);
        } else if (activeFilter.kind === 'member_upload') {
          query = query.eq('source_type', 'upload');
        } else if (minePhotoIds) {
          query = query.in('id', minePhotoIds);
        }

        const { data, count } = await query;
        const signed = await signPhotos((data ?? []) as PhotoRow[]);

        setPhotosByAlbum((prev) => ({
          ...prev,
          [albumId]: append ? [...(prev[albumId] ?? []), ...signed] : signed,
        }));
        setTotalByAlbum((prev) => ({ ...prev, [albumId]: Number(count ?? signed.length) }));
        await loadTagsForPhotoIds(
          signed.map((p) => p.id),
          true,
        );
      } finally {
        if (append) setLoadingMoreAlbumId(null);
      }
    },
    [albumInnerFilters, categoryFilter, clubId, currentUserPlayerIds, loadTagsForPhotoIds, signPhotos, supabase],
  );

  const loadMemories = useCallback(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const [{ data: alData }, { data: plData }] = await Promise.all([
      sb
        .from('memory_albums')
        .select(
          'id, title, season_label, event_date, cover_photo_path, drive_folder_url, drive_folder_id, photographer_name, photographer_contact_url, drive_subfolders_json, drive_sync_status, drive_total_discovered, drive_synced_thumbs, drive_last_synced_at',
        )
        .eq('club_id', clubId)
        .order('event_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('players')
        .select('id, name, profile_id')
        .eq('club_id', clubId)
        .order('name', { ascending: true }),
    ]);

    const loadedAlbums = (alData ?? []) as AlbumRow[];
    setAlbums(loadedAlbums);
    setClubPlayers((plData ?? []) as ClubPlayerOption[]);

    // Load first page (36 photos) per album plus lightweight source/failed counts
    await Promise.all(
      loadedAlbums.map(async (al) => {
        const [{ data: phData, count }, { count: uploadCount }, { count: failedCount }] =
          await Promise.all([
            sb
              .from('memory_photos')
              .select(
                'id, album_id, storage_path, caption, category, created_at, source_type, drive_subfolder_id, drive_subfolder_name, original_url, download_url, drive_sync_status',
                { count: 'exact' },
              )
              .eq('club_id', clubId)
              .eq('album_id', al.id)
              .eq('drive_sync_status', 'synced')
              .order('created_at', { ascending: false })
              .range(0, PAGE_SIZE - 1),
            al.drive_folder_id
              ? sb
                  .from('memory_photos')
                  .select('id', { count: 'exact', head: true })
                  .eq('club_id', clubId)
                  .eq('album_id', al.id)
                  .eq('source_type', 'upload')
              : Promise.resolve({ count: 0 }),
            isStaff && al.drive_folder_id
              ? sb
                  .from('memory_photos')
                  .select('id', { count: 'exact', head: true })
                  .eq('club_id', clubId)
                  .eq('album_id', al.id)
                  .eq('source_type', 'google_drive')
                  .eq('drive_sync_status', 'failed')
              : Promise.resolve({ count: 0 }),
          ]);

        const signed = await signPhotos((phData ?? []) as PhotoRow[]);
        setPhotosByAlbum((prev) => ({ ...prev, [al.id]: signed }));
        setTotalByAlbum((prev) => ({ ...prev, [al.id]: Number(count ?? signed.length) }));
        setHasMixedSourcesByAlbum((prev) => ({
          ...prev,
          [al.id]: Boolean(al.drive_folder_id) && Number(uploadCount ?? 0) > 0,
        }));
        setFailedCountByAlbum((prev) => ({ ...prev, [al.id]: Number(failedCount ?? 0) }));
        await loadTagsForPhotoIds(
          signed.map((p) => p.id),
          true,
        );
      }),
    );

    setLoading(false);
  }, [clubId, isStaff, loadTagsForPhotoIds, signPhotos, supabase]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  // Reload per-album grids when global category filter changes
  useEffect(() => {
    if (loading || albums.length === 0) return;
    void Promise.all(albums.map((al) => loadAlbumPhotosPage(al.id, 0, false)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter]);

  const seasons = useMemo(() => {
    const s = new Set<string>();
    for (const a of albums) {
      if (a.season_label) s.add(a.season_label);
    }
    return ['all', ...Array.from(s)];
  }, [albums]);

  const visibleAlbums = useMemo(() => {
    if (seasonFilter === 'all') return albums;
    return albums.filter((a) => a.season_label === seasonFilter);
  }, [albums, seasonFilter]);

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlbumTitle.trim()) return;
    setCreatingAlbum(true);
    try {
      await supabase.from('memory_albums').insert({
        club_id: clubId,
        title: newAlbumTitle.trim(),
        season_label: newSeason.trim() || null,
        event_date: new Date().toISOString().slice(0, 10),
        created_by: currentUserId,
      });
      setNewAlbumTitle('');
      setNewSeason('');
      await loadMemories();
    } finally {
      setCreatingAlbum(false);
    }
  };

  const handleUploadPhoto = async (albumId: string, file: File) => {
    setUploadingAlbumId(albumId);
    setNotice('');
    try {
      const webpBlob = await compressImageToWebP(file);
      const uploaded = await uploadMediaToR2(webpBlob, {
        scope: 'club-media',
        folder: `${clubId}/memories/${albumId}`,
        clubId,
        fallbackPath: `${clubId}/memories/${albumId}/${Date.now()}.webp`,
      });
      await supabase.from('memory_photos').insert({
        album_id: albumId,
        club_id: clubId,
        uploaded_by: currentUserId,
        storage_path: uploaded.path,
        category: uploadCategory,
      });
      setNotice('Đã nén ảnh và thêm vào album!');
      await loadAlbumPhotosPage(albumId, 0, false);
      setHasMixedSourcesByAlbum((prev) => ({
        ...prev,
        [albumId]: Boolean(albums.find((a) => a.id === albumId)?.drive_folder_id),
      }));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Không thể tải ảnh lên album.');
    } finally {
      setUploadingAlbumId(null);
    }
  };

  const handleRetryFailedThumbs = async (albumId: string) => {
    setRetryingAlbumId(albumId);
    setNotice('');
    try {
      const res = await fetch(
        `/api/clubs/${clubId}/memories/albums/${albumId}/drive-sync-thumbs`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batchSize: 18, retryFailed: true }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as {
        succeeded?: number;
        failed?: number;
        message?: string;
      };
      if (!res.ok) throw new Error(json.message || 'Thử lại ảnh lỗi thất bại.');
      setNotice(
        `Đã thử lại: +${json.succeeded ?? 0} thành công${json.failed ? `, ${json.failed} vẫn lỗi` : ''}.`,
      );
      await loadMemories();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Không thể thử lại ảnh lỗi.');
    } finally {
      setRetryingAlbumId(null);
    }
  };

  const handleDeleteAlbum = async (albumId: string) => {
    setDeletingAlbumId(albumId);
    try {
      const res = await fetch(`/api/clubs/${clubId}/memories/albums/${albumId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Không thể xóa album.');
      setConfirmDeleteAlbumId(null);
      setNotice('Đã xóa album và dọn sạch thumbnail trên R2 (ảnh gốc Drive vẫn an toàn).');
      await loadMemories();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Xóa album thất bại.');
    } finally {
      setDeletingAlbumId(null);
    }
  };

  const handleToggleTag = async (photoId: string, playerId: string) => {
    setTogglingTagId(playerId);
    try {
      const current = tagsByPhoto[photoId] ?? [];
      const exists = current.includes(playerId);
      if (exists) {
        await supabase
          .from('memory_photo_tags')
          .delete()
          .eq('photo_id', photoId)
          .eq('player_id', playerId);
        setTagsByPhoto((prev) => ({
          ...prev,
          [photoId]: (prev[photoId] ?? []).filter((id) => id !== playerId),
        }));
      } else {
        await supabase.from('memory_photo_tags').insert({
          photo_id: photoId,
          player_id: playerId,
          tagged_by: currentUserId,
        });
        setTagsByPhoto((prev) => ({
          ...prev,
          [photoId]: [...(prev[photoId] ?? []), playerId],
        }));
      }
    } finally {
      setTogglingTagId(null);
    }
  };

  const handleDeletePhoto = async (photo: LightboxMemoryPhoto) => {
    await supabase.from('memory_photos').delete().eq('id', photo.id);
    if (photo.storage_path?.startsWith('r2:')) {
      void fetch('/api/media/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storagePath: photo.storage_path }),
      }).catch(() => undefined);
    }
    setLightboxState(null);
    await loadAlbumPhotosPage(photo.album_id, 0, false);
  };

  const handleSetAlbumInnerFilter = (albumId: string, nextFilter: AlbumInnerFilter) => {
    setAlbumInnerFilters((prev) => ({ ...prev, [albumId]: nextFilter }));
    void loadAlbumPhotosPage(albumId, 0, false, nextFilter);
  };

  const playerNameById = useMemo(
    () => new Map(clubPlayers.map((p) => [p.id, p.name])),
    [clubPlayers],
  );

  const activeLightboxPhotos = lightboxState ? photosByAlbum[lightboxState.albumId] ?? [] : [];

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 px-3 py-2 text-xs text-[#0F3D2E] font-medium">
          {notice}
        </div>
      )}

      {isStaff && (
        <Card className="border-slate-200/80">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0F3D2E]" />
                Tạo Album Kỷ niệm mới
              </CardTitle>
              <Button
                type="button"
                onClick={() => setDriveModal({ open: true, mode: 'create', album: null })}
                className="min-h-[44px] rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] font-extrabold text-xs px-3.5"
              >
                <FolderOpen className="w-4 h-4" />
                📁 Thêm từ Google Drive
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateAlbum} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input
                placeholder="Tên album (VD: Giải Mùa Xuân 2026)"
                value={newAlbumTitle}
                onChange={(e) => setNewAlbumTitle(e.target.value)}
                required
                className="min-h-[44px] text-[16px]"
              />
              <Input
                placeholder="Mùa giải (VD: Xuân 2026)"
                value={newSeason}
                onChange={(e) => setNewSeason(e.target.value)}
                className="min-h-[44px] text-[16px]"
              />
              <Button
                type="submit"
                disabled={creatingAlbum}
                className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] rounded-xl font-bold"
              >
                {creatingAlbum && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo Album
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Bộ lọc Mùa giải & Hạng mục ảnh */}
      {albums.length > 0 && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 space-y-2.5">
          {seasons.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {seasons.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSeasonFilter(s)}
                  className={cn(
                    'min-h-[34px] px-3 rounded-full text-xs font-semibold shrink-0 transition',
                    seasonFilter === s
                      ? 'bg-[#0F3D2E] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                  )}
                >
                  {s === 'all' ? 'Tất cả mùa' : s}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {PHOTO_CATEGORIES.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => setCategoryFilter(c.value)}
                className={cn(
                  'min-h-[34px] px-2.5 rounded-full text-xs font-medium shrink-0 transition border',
                  categoryFilter === c.value
                    ? 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]/25 font-semibold'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-10 flex justify-center text-gray-500 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Đang tải Bảo tàng Kỷ niệm...
        </div>
      ) : visibleAlbums.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <ImageIcon className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm text-gray-600">Chưa có album kỷ niệm nào.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {visibleAlbums.map((al) => {
            const photos = photosByAlbum[al.id] ?? [];
            const totalCount = totalByAlbum[al.id] ?? photos.length;
            const remainingCount = Math.max(0, totalCount - photos.length);
            const subfolders = Array.isArray(al.drive_subfolders_json)
              ? al.drive_subfolders_json
              : [];
            const activeInner = albumInnerFilters[al.id] ?? { kind: 'all' };
            const failedCount = failedCountByAlbum[al.id] ?? 0;
            const hasSafeDriveUrl = isSafeHttpUrl(al.drive_folder_url);
            const hasMixedSources = hasMixedSourcesByAlbum[al.id] ?? false;

            return (
              <Card key={al.id} className="overflow-hidden border-slate-200/90 bg-white">
                <CardContent className="p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-extrabold text-[#0F172A] text-base leading-snug">
                        {al.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                        {al.season_label && <Badge variant="info">{al.season_label}</Badge>}
                        {al.event_date && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {new Date(al.event_date).toLocaleDateString('vi-VN')}
                          </span>
                        )}
                        <span className="tabular-nums font-medium">{totalCount} ảnh</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={uploadCategory}
                        onChange={(e) => setUploadCategory(e.target.value)}
                        aria-label="Hạng mục ảnh"
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                      >
                        {PHOTO_CATEGORIES.filter((c) => c.value !== 'all').map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>

                      <label className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold cursor-pointer hover:bg-[#0F3D2E]/10">
                        {uploadingAlbumId === al.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Upload className="w-4 h-4" />
                        )}
                        Thêm ảnh
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={uploadingAlbumId === al.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadPhoto(al.id, f);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* Drive Credit Header + Open Original Button */}
                  {hasSafeDriveUrl && (
                    <div className="rounded-2xl border border-[#C9A227]/35 bg-[#F8FAFC] p-3 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-xs text-slate-700 min-w-0">
                        <Camera className="w-4 h-4 text-[#C9A227] shrink-0" />
                        {al.photographer_name ? (
                          <span className="truncate">
                            Chụp bởi{' '}
                            {isSafeHttpUrl(al.photographer_contact_url) ? (
                              <a
                                href={al.photographer_contact_url!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-bold text-[#0F3D2E] hover:underline"
                              >
                                {al.photographer_name} ↗
                              </a>
                            ) : (
                              <strong className="text-[#0F3D2E]">{al.photographer_name}</strong>
                            )}
                          </span>
                        ) : (
                          <span className="font-medium text-slate-600">
                            Album đồng bộ từ Google Drive
                          </span>
                        )}
                      </div>
                      <a
                        href={al.drive_folder_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3.5 text-xs font-bold shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Mở trọn bộ gốc trên Google Drive
                      </a>
                    </div>
                  )}

                  {/* Staff Drive & Album Management Actions */}
                  {isStaff && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setDriveModal({ open: true, mode: 'attach', album: al })}
                        className="min-h-[40px] rounded-xl text-xs font-bold border-[#0F3D2E]/25 text-[#0F3D2E]"
                      >
                        {al.drive_folder_id ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            Đồng bộ ảnh mới từ Drive
                          </>
                        ) : (
                          <>
                            <FolderOpen className="w-3.5 h-3.5" />
                            Nhập thêm từ Drive
                          </>
                        )}
                      </Button>

                      {(al.drive_sync_status === 'partial_error' || failedCount > 0) && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={retryingAlbumId === al.id}
                          onClick={() => void handleRetryFailedThumbs(al.id)}
                          className="min-h-[40px] rounded-xl text-xs font-bold border-rose-300 text-rose-700"
                        >
                          {retryingAlbumId === al.id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          )}
                          ↻ Thử lại {failedCount > 0 ? failedCount : ''} ảnh lỗi
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmDeleteAlbumId(al.id)}
                        className="min-h-[40px] rounded-xl text-xs font-bold border-rose-200 text-rose-600 hover:bg-rose-50 ml-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa album
                      </Button>
                    </div>
                  )}

                  {confirmDeleteAlbumId === al.id && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-rose-800">
                        Xóa album &ldquo;{al.title}&rdquo; và toàn bộ thumbnail R2? (Ảnh gốc trên
                        Google Drive vẫn nguyên vẹn.)
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setConfirmDeleteAlbumId(null)}
                          className="min-h-[38px] rounded-lg text-xs font-bold"
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={deletingAlbumId === al.id}
                          onClick={() => void handleDeleteAlbum(al.id)}
                          className="min-h-[38px] rounded-lg bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-bold"
                        >
                          {deletingAlbumId === al.id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          )}
                          Xác nhận xóa
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Inner Album Filter Pills (Subfolders + Member Upload + Tagged Me) */}
                  {(subfolders.length > 0 || hasMixedSources || currentUserPlayerIds.length > 0) && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      <button
                        type="button"
                        onClick={() => handleSetAlbumInnerFilter(al.id, { kind: 'all' })}
                        className={cn(
                          'shrink-0 min-h-[36px] rounded-full px-3 text-xs font-bold border transition',
                          activeInner.kind === 'all'
                            ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                            : 'bg-white border-slate-200 text-slate-700',
                        )}
                      >
                        Tất cả
                      </button>

                      {subfolders.map((sf) => {
                        const isActive =
                          activeInner.kind === 'subfolder' && activeInner.subfolderId === sf.id;
                        return (
                          <button
                            key={sf.id}
                            type="button"
                            onClick={() =>
                              handleSetAlbumInnerFilter(al.id, {
                                kind: 'subfolder',
                                subfolderId: sf.id,
                              })
                            }
                            className={cn(
                              'shrink-0 min-h-[36px] rounded-full px-3 text-xs font-bold border transition',
                              isActive
                                ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                                : 'bg-white border-slate-200 text-slate-700',
                            )}
                          >
                            {sf.name}
                          </button>
                        );
                      })}

                      {hasMixedSources && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSetAlbumInnerFilter(al.id, { kind: 'member_upload' })
                          }
                          className={cn(
                            'shrink-0 min-h-[36px] rounded-full px-3 text-xs font-bold border transition',
                            activeInner.kind === 'member_upload'
                              ? 'bg-[#165B43] border-[#165B43] text-white'
                              : 'bg-white border-slate-200 text-slate-700',
                          )}
                        >
                          Ảnh thành viên đăng
                        </button>
                      )}

                      {currentUserPlayerIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSetAlbumInnerFilter(al.id, { kind: 'mine' })}
                          className={cn(
                            'shrink-0 min-h-[36px] rounded-full px-3 text-xs font-bold border flex items-center gap-1 transition',
                            activeInner.kind === 'mine'
                              ? 'bg-[#C9A227] border-[#C9A227] text-[#0F3D2E]'
                              : 'bg-white border-slate-200 text-slate-700',
                          )}
                        >
                          <User className="w-3.5 h-3.5" />
                          Ảnh có tôi
                        </button>
                      )}
                    </div>
                  )}

                  {photos.length === 0 ? (
                    <p className="text-xs text-slate-400 py-2">
                      {activeInner.kind === 'mine'
                        ? 'Chưa có ảnh nào gắn thẻ bạn trong album này.'
                        : 'Chưa có ảnh nào khớp bộ lọc hiện tại.'}
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-1 sm:gap-2 md:grid-cols-4">
                        {photos.map((ph, idx) => {
                          const tagCount = (tagsByPhoto[ph.id] ?? []).length;
                          return (
                            <button
                              key={ph.id}
                              type="button"
                              onClick={() => setLightboxState({ albumId: al.id, index: idx })}
                              className="relative aspect-square rounded-lg overflow-hidden bg-slate-100 border border-slate-200/70 group text-left"
                            >
                              {ph.signedUrl ? (
                                <SmartImage
                                  src={ph.signedUrl}
                                  alt={ph.caption || al.title}
                                  aspectRatio="1/1"
                                  className="w-full h-full"
                                  imgClassName="group-hover:scale-105 transition-transform"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-300">
                                  <ImageIcon className="w-7 h-7" />
                                </div>
                              )}
                              {tagCount > 0 && (
                                <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-black/65 text-white text-[10px] font-bold tabular-nums">
                                  <Tag className="w-2.5 h-2.5 text-[#C9A227]" />
                                  {tagCount}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {remainingCount > 0 && (
                        <div className="flex justify-center pt-1">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={loadingMoreAlbumId === al.id}
                            onClick={() => void loadAlbumPhotosPage(al.id, photos.length, true)}
                            className="min-h-[44px] rounded-xl px-5 text-xs font-bold border-[#0F3D2E]/25 text-[#0F3D2E]"
                          >
                            {loadingMoreAlbumId === al.id && (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            )}
                            Xem thêm {remainingCount} ảnh nữa...
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {driveModal.open && (
        <ImportDriveToMemoryModal
          open={driveModal.open}
          clubId={clubId}
          currentUserId={currentUserId}
          mode={driveModal.mode}
          album={driveModal.album}
          onClose={() => setDriveModal((prev) => ({ ...prev, open: false }))}
          onCompleted={async () => {
            await loadMemories();
          }}
        />
      )}

      {lightboxState && activeLightboxPhotos.length > 0 && (
        <MemoryPhotoLightbox
          photos={activeLightboxPhotos}
          activeIndex={lightboxState.index}
          tagsByPhoto={tagsByPhoto}
          clubPlayers={clubPlayers}
          playerNameById={playerNameById}
          categoryLabels={CATEGORY_LABEL_MAP}
          canDelete={isStaff}
          togglingTagId={togglingTagId}
          onClose={() => setLightboxState(null)}
          onIndexChange={(nextIndex) =>
            setLightboxState((prev) => (prev ? { ...prev, index: nextIndex } : null))
          }
          onToggleTag={handleToggleTag}
          onDeletePhoto={handleDeletePhoto}
        />
      )}
    </div>
  );
}
