'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Award,
  Calendar,
  Camera,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Share2,
  Tag,
  Trash2,
  Trophy,
  Upload,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import {
  resolveClubMediaDisplayUrlsBatch,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import type {
  DriveSubfolderMeta,
  RosterTagOption,
  TournamentPhotoItem,
} from '@/lib/drive-photos/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';
import type { LightboxMemoryPhoto } from '@/components/clubs/memory-photo-lightbox';
import { EditMemoryPhotoSheet } from '@/components/clubs/EditMemoryPhotoSheet';

const ImportDriveToMemoryModal = dynamic(
  () =>
    import('@/components/clubs/import-drive-to-memory-modal').then(
      (m) => m.ImportDriveToMemoryModal,
    ),
  { ssr: false },
);

const PickTournamentAlbumForVaultModal = dynamic(
  () =>
    import('@/components/clubs/pick-tournament-album-for-vault-modal').then(
      (m) => m.PickTournamentAlbumForVaultModal,
    ),
  { ssr: false },
);

const MemoryPhotoLightbox = dynamic(
  () =>
    import('@/components/clubs/memory-photo-lightbox').then((m) => m.MemoryPhotoLightbox),
  { ssr: false },
);

const TournamentPhotoLightbox = dynamic(
  () =>
    import('@/components/tournaments/tournament-photo-lightbox').then(
      (m) => m.TournamentPhotoLightbox,
    ),
  { ssr: false },
);

const SmartZaloMemoryShareSheet = dynamic(
  () =>
    import('@/components/memories/SmartZaloMemoryShareSheet').then(
      (m) => m.SmartZaloMemoryShareSheet,
    ),
  { ssr: false },
);

const PAGE_SIZE = 36;

interface LinkedSourceTournamentAlbum {
  id: string;
  tournament_id: string;
  title: string;
  cover_thumbnail_url: string | null;
  photographer_name: string | null;
  photographer_url: string | null;
  drive_folder_url: string | null;
  synced_count: number;
  total_files_found: number;
  subfolders: DriveSubfolderMeta[] | null;
  is_published: boolean;
  tournaments: {
    name: string;
    slug: string;
  } | null;
}

interface AlbumRow {
  id: string;
  tournament_id: string | null;
  source_tournament_album_id: string | null;
  title: string;
  season_label: string | null;
  event_date: string | null;
  cover_photo_path: string | null;
  source_provider?: 'google_drive' | 'google_photos' | 'manual' | null;
  drive_folder_url: string | null;
  drive_folder_id: string | null;
  photographer_name: string | null;
  photographer_contact_url: string | null;
  drive_subfolders_json: DriveSubfolderMeta[] | null;
  drive_sync_status: string | null;
  drive_total_discovered: number;
  drive_synced_thumbs: number;
  drive_last_synced_at: string | null;
  public_share_token?: string | null;
  is_public_share_enabled?: boolean;
  created_by?: string;
  source_tournament_album?: LinkedSourceTournamentAlbum | null;
}

interface PhotoRow extends LightboxMemoryPhoto {
  source_type: 'upload' | 'google_drive' | 'google_photos';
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
  { value: 'opening', label: '🎉 Khai mạc' },
  { value: 'podium', label: '🏆 Trao giải' },
  { value: 'match', label: '🎾 Thi đấu' },
  { value: 'gala', label: '🥂 Gala' },
  { value: 'highlight', label: '✨ Khoảnh khắc' },
  { value: 'general', label: '📷 Giao lưu' },
];

const CATEGORY_LABEL_MAP: Record<string, string> = Object.fromEntries(
  PHOTO_CATEGORIES.map((c) => [c.value, c.label]),
);

export function ClubMemoriesTab({
  clubId,
  clubName = 'CLB Pickleball',
  isStaff,
  currentUserId,
  initialAlbumId = null,
  initialPhotoId = null,
}: {
  clubId: string;
  clubName?: string;
  isStaff: boolean;
  currentUserId: string;
  initialAlbumId?: string | null;
  initialPhotoId?: string | null;
}) {
  const supabase = createClient();
  const [albums, setAlbums] = useState<AlbumRow[]>([]);
  const [photosByAlbum, setPhotosByAlbum] = useState<Record<string, PhotoRow[]>>({});
  const [tourPhotosByAlbum, setTourPhotosByAlbum] = useState<Record<string, TournamentPhotoItem[]>>({});
  const [likedTourPhotoIds, setLikedTourPhotoIds] = useState<Set<string>>(new Set());
  const [totalByAlbum, setTotalByAlbum] = useState<Record<string, number>>({});
  const [communityCountByAlbum, setCommunityCountByAlbum] = useState<Record<string, number>>({});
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

  // Modals & management states
  const [driveModal, setDriveModal] = useState<{
    open: boolean;
    mode: 'create' | 'attach';
    album?: AlbumRow | null;
  }>({ open: false, mode: 'create' });
  const [pickTourModalOpen, setPickTourModalOpen] = useState(false);
  const [retryingAlbumId, setRetryingAlbumId] = useState<string | null>(null);
  const [confirmDeleteAlbumId, setConfirmDeleteAlbumId] = useState<string | null>(null);
  const [confirmUnlinkAlbumId, setConfirmUnlinkAlbumId] = useState<string | null>(null);
  const [keepCommunityOnUnlink, setKeepCommunityOnUnlink] = useState(true);
  const [deletingAlbumId, setDeletingAlbumId] = useState<string | null>(null);
  const [zaloShareState, setZaloShareState] = useState<{
    album: AlbumRow;
    singlePhoto?: { id: string; url: string; caption?: string | null; created_at?: string | null } | null;
  } | null>(null);

  // Lightbox states (MemoryPhotoLightbox for club uploads/Drive; TournamentPhotoLightbox for curated source photos)
  const [lightboxState, setLightboxState] = useState<{
    albumId: string;
    index: number;
  } | null>(null);
  const [tourLightboxState, setTourLightboxState] = useState<{
    albumId: string;
    index: number;
  } | null>(null);
  const [togglingTagId, setTogglingTagId] = useState<string | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<LightboxMemoryPhoto | null>(null);
  const [editToast, setEditToast] = useState<string | null>(null);
  const tagSectionRef = useRef<HTMLDivElement | null>(null);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);

  const currentUserPlayerIds = useMemo(
    () => clubPlayers.filter((p) => p.profile_id === currentUserId).map((p) => p.id),
    [clubPlayers, currentUserId],
  );

  const rosterOptions = useMemo<RosterTagOption[]>(
    () =>
      clubPlayers.map((p) => ({
        playerId: p.id,
        profileId: p.profile_id ?? null,
        displayName: p.name,
        source: 'club',
      })),
    [clubPlayers],
  );

  const signPhotos = useCallback(
    async (rawPhotos: PhotoRow[]): Promise<PhotoRow[]> => {
      const paths = rawPhotos.map((p) => p.storage_path).filter(Boolean);
      const signedMap = await resolveClubMediaDisplayUrlsBatch(supabase, paths, 3600);

      return rawPhotos.map((p) => ({
        ...p,
        signedUrl: p.storage_path ? signedMap.get(p.storage_path.trim()) ?? null : null,
      }));
    },
    [supabase],
  );

  const loadTagsForPhotoIds = useCallback(
    async (photoIds: string[]) => {
      if (photoIds.length === 0) return;
      const { data: tagData } = await supabase
        .from('memory_photo_tags')
        .select('photo_id, player_id')
        .in('photo_id', photoIds);
      const tagMap: Record<string, string[]> = {};
      for (const t of tagData ?? []) {
        if (!tagMap[t.photo_id]) tagMap[t.photo_id] = [];
        tagMap[t.photo_id].push(t.player_id);
      }
      setTagsByPhoto((prev) => ({ ...prev, ...tagMap }));
    },
    [supabase],
  );

  const loadCuratedTourPhotosPage = useCallback(
    async (
      album: AlbumRow,
      offset: number,
      append: boolean,
      filterOverride?: AlbumInnerFilter,
    ) => {
      const source = album.source_tournament_album;
      if (!source || !source.is_published) {
        setTourPhotosByAlbum((prev) => ({ ...prev, [album.id]: [] }));
        setTotalByAlbum((prev) => ({ ...prev, [album.id]: 0 }));
        return;
      }

      if (append) setLoadingMoreAlbumId(album.id);
      try {
        const activeFilter = filterOverride ?? albumInnerFilters[album.id] ?? { kind: 'all' };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sb = supabase as any;
        let minePhotoIds: string[] | null = null;

        if (activeFilter.kind === 'mine') {
          const { data: mineTags } = await sb
            .from('tournament_photo_tags')
            .select('photo_id')
            .eq('tournament_id', source.tournament_id)
            .eq('tagged_user_id', currentUserId)
            .limit(300);
          minePhotoIds = Array.from(
            new Set((mineTags ?? []).map((r: { photo_id: string }) => r.photo_id)),
          );
          if (minePhotoIds.length === 0) {
            setTourPhotosByAlbum((prev) => ({ ...prev, [album.id]: [] }));
            setTotalByAlbum((prev) => ({ ...prev, [album.id]: 0 }));
            return;
          }
        }

        let query = sb
          .from('tournament_photos')
          .select('*', { count: 'exact' })
          .eq('album_id', source.id)
          .eq('is_hidden', false)
          .eq('sync_status', 'synced')
          .order('taken_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);

        if (activeFilter.kind === 'subfolder') {
          query = query.eq('drive_subfolder_id', activeFilter.subfolderId);
        } else if (minePhotoIds) {
          query = query.in('id', minePhotoIds);
        }

        const { data, count } = await query;
        const rows = (data ?? []) as TournamentPhotoItem[];

        setTourPhotosByAlbum((prev) => ({
          ...prev,
          [album.id]: append ? [...(prev[album.id] ?? []), ...rows] : rows,
        }));
        setTotalByAlbum((prev) => ({ ...prev, [album.id]: Number(count ?? rows.length) }));

        if (rows.length > 0) {
          const { data: likeRows } = await sb
            .from('tournament_photo_likes')
            .select('photo_id')
            .eq('user_id', currentUserId)
            .in('photo_id', rows.map((r) => r.id));
          if (likeRows) {
            setLikedTourPhotoIds((prev) => {
              const next = new Set(prev);
              for (const lr of likeRows as Array<{ photo_id: string }>) {
                next.add(lr.photo_id);
              }
              return next;
            });
          }
        }
      } finally {
        if (append) setLoadingMoreAlbumId(null);
      }
    },
    [albumInnerFilters, currentUserId, supabase],
  );

  const loadAlbumPhotosPage = useCallback(
    async (albumId: string, offset: number, append: boolean, filterOverride?: AlbumInnerFilter) => {
      if (append) setLoadingMoreAlbumId(albumId);
      try {
        const activeFilter = filterOverride ?? albumInnerFilters[albumId] ?? { kind: 'all' };
        const selectCols =
          'id, album_id, uploaded_by, storage_path, caption, category, taken_at, created_at, edited_at, source_type, drive_subfolder_id, drive_subfolder_name, original_url, download_url, drive_sync_status';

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
        await loadTagsForPhotoIds(signed.map((p) => p.id));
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
          'id, tournament_id, source_tournament_album_id, title, season_label, event_date, cover_photo_path, source_provider, drive_folder_url, drive_folder_id, photographer_name, photographer_contact_url, drive_subfolders_json, drive_sync_status, drive_total_discovered, drive_synced_thumbs, drive_last_synced_at, public_share_token, is_public_share_enabled, created_by, source_tournament_album:tournament_photo_albums(id, tournament_id, title, cover_thumbnail_url, photographer_name, photographer_url, drive_folder_url, synced_count, total_files_found, subfolders, is_published, tournaments(name, slug))',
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

    await Promise.all(
      loadedAlbums.map(async (al) => {
        if (al.source_tournament_album_id) {
          const [{ count: uploadCount }] = await Promise.all([
            sb
              .from('memory_photos')
              .select('id', { count: 'exact', head: true })
              .eq('club_id', clubId)
              .eq('album_id', al.id)
              .eq('source_type', 'upload'),
            loadCuratedTourPhotosPage(al, 0, false, { kind: 'all' }),
          ]);
          const commCount = Number(uploadCount ?? 0);
          setCommunityCountByAlbum((prev) => ({ ...prev, [al.id]: commCount }));
          setHasMixedSourcesByAlbum((prev) => ({ ...prev, [al.id]: commCount > 0 }));
          if (commCount > 0) {
            const { data: phData } = await sb
              .from('memory_photos')
              .select(
                'id, album_id, storage_path, caption, category, created_at, source_type, drive_subfolder_id, drive_subfolder_name, original_url, download_url, drive_sync_status',
              )
              .eq('club_id', clubId)
              .eq('album_id', al.id)
              .eq('source_type', 'upload')
              .order('created_at', { ascending: false })
              .limit(PAGE_SIZE);
            const signed = await signPhotos((phData ?? []) as PhotoRow[]);
            setPhotosByAlbum((prev) => ({ ...prev, [al.id]: signed }));
            await loadTagsForPhotoIds(signed.map((p) => p.id));
          }
          return;
        }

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
            al.drive_folder_id || al.drive_folder_url
              ? sb
                  .from('memory_photos')
                  .select('id', { count: 'exact', head: true })
                  .eq('club_id', clubId)
                  .eq('album_id', al.id)
                  .eq('source_type', 'upload')
              : Promise.resolve({ count: 0 }),
            isStaff && (al.drive_folder_id || al.drive_folder_url)
              ? sb
                  .from('memory_photos')
                  .select('id', { count: 'exact', head: true })
                  .eq('club_id', clubId)
                  .eq('album_id', al.id)
                  .in('source_type', ['google_drive', 'google_photos'])
                  .eq('drive_sync_status', 'failed')
              : Promise.resolve({ count: 0 }),
          ]);

        const signed = await signPhotos((phData ?? []) as PhotoRow[]);
        setPhotosByAlbum((prev) => ({ ...prev, [al.id]: signed }));
        setTotalByAlbum((prev) => ({ ...prev, [al.id]: Number(count ?? signed.length) }));
        setHasMixedSourcesByAlbum((prev) => ({
          ...prev,
          [al.id]: Boolean(al.drive_folder_id || al.drive_folder_url) && Number(uploadCount ?? 0) > 0,
        }));
        setFailedCountByAlbum((prev) => ({ ...prev, [al.id]: Number(failedCount ?? 0) }));
        await loadTagsForPhotoIds(signed.map((p) => p.id));
      }),
    );

    setLoading(false);
  }, [clubId, isStaff, loadCuratedTourPhotosPage, loadTagsForPhotoIds, signPhotos, supabase]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  // Deep-link support from Polaroid Flip Showcase: `?album=<id>&photo=<id>`
  useEffect(() => {
    if (loading || deepLinkHandled || (!initialAlbumId && !initialPhotoId)) return;
    setDeepLinkHandled(true);

    const targetAlbum = initialAlbumId
      ? albums.find((a) => a.id === initialAlbumId)
      : undefined;

    if (targetAlbum && typeof document !== 'undefined') {
      const el = document.getElementById(`memory-album-${targetAlbum.id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    if (!initialPhotoId || !targetAlbum) return;

    if (targetAlbum.source_tournament_album_id && targetAlbum.source_tournament_album?.is_published) {
      const list = tourPhotosByAlbum[targetAlbum.id] ?? [];
      const foundIdx = list.findIndex((p) => p.id === initialPhotoId);
      if (foundIdx >= 0) {
        setTourLightboxState({ albumId: targetAlbum.id, index: foundIdx });
        return;
      }
      // Fetch single photo if it wasn't on page 1
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('tournament_photos')
        .select('*')
        .eq('id', initialPhotoId)
        .eq('album_id', targetAlbum.source_tournament_album.id)
        .eq('is_hidden', false)
        .eq('sync_status', 'synced')
        .maybeSingle()
        .then(({ data }: { data: TournamentPhotoItem | null }) => {
          if (!data) return;
          setTourPhotosByAlbum((prev) => ({
            ...prev,
            [targetAlbum.id]: [
              data,
              ...(prev[targetAlbum.id] ?? []).filter((p) => p.id !== data.id),
            ],
          }));
          setTourLightboxState({ albumId: targetAlbum.id, index: 0 });
        });
      return;
    }

    const list = photosByAlbum[targetAlbum.id] ?? [];
    const foundIdx = list.findIndex((p) => p.id === initialPhotoId);
    if (foundIdx >= 0) {
      setLightboxState({ albumId: targetAlbum.id, index: foundIdx });
      return;
    }
    // Fetch single memory photo if it wasn't on page 1
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('memory_photos')
      .select(
        'id, album_id, storage_path, caption, category, created_at, source_type, drive_subfolder_id, drive_subfolder_name, original_url, download_url, drive_sync_status',
      )
      .eq('id', initialPhotoId)
      .eq('album_id', targetAlbum.id)
      .eq('club_id', clubId)
      .eq('drive_sync_status', 'synced')
      .maybeSingle()
      .then(async ({ data }: { data: PhotoRow | null }) => {
        if (!data) return;
        const [signed] = await signPhotos([data]);
        if (!signed) return;
        setPhotosByAlbum((prev) => ({
          ...prev,
          [targetAlbum.id]: [
            signed,
            ...(prev[targetAlbum.id] ?? []).filter((p) => p.id !== signed.id),
          ],
        }));
        setLightboxState({ albumId: targetAlbum.id, index: 0 });
      });
  }, [
    albums,
    clubId,
    deepLinkHandled,
    initialAlbumId,
    initialPhotoId,
    loading,
    photosByAlbum,
    signPhotos,
    supabase,
    tourPhotosByAlbum,
  ]);

  useEffect(() => {
    if (loading || albums.length === 0) return;
    void Promise.all(
      albums
        .filter((al) => !al.source_tournament_album_id)
        .map((al) => loadAlbumPhotosPage(al.id, 0, false)),
    );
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

  const handleUploadPhoto = async (album: AlbumRow, file: File) => {
    setUploadingAlbumId(album.id);
    setNotice('');
    try {
      const webpBlob = await compressImageToWebP(file);
      const uploaded = await uploadMediaToR2(webpBlob, {
        scope: 'club-media',
        folder: `${clubId}/memories/${album.id}`,
        clubId,
        fallbackPath: `${clubId}/memories/${album.id}/${Date.now()}.webp`,
      });
      await supabase.from('memory_photos').insert({
        album_id: album.id,
        club_id: clubId,
        uploaded_by: currentUserId,
        storage_path: uploaded.path,
        category: uploadCategory,
      });
      setNotice('Đã nén ảnh và thêm vào album!');
      await loadMemories();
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

  const handleUnlinkCuratedAlbum = async (album: AlbumRow) => {
    setDeletingAlbumId(album.id);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'remove_curated_tournament_album_from_vault',
        {
          p_memory_album_id: album.id,
          p_keep_community_photos: keepCommunityOnUnlink,
        },
      );
      if (error) throw error;
      const mode = (data as { mode?: string } | null)?.mode;
      setConfirmUnlinkAlbumId(null);
      setNotice(
        mode === 'unlinked_kept_community_photos'
          ? 'Đã gỡ liên kết giải đấu và giữ lại các ảnh thành viên tự đăng. Ảnh gốc giải đấu còn nguyên vẹn!'
          : 'Đã gỡ album khỏi Bảo tàng CLB. Ảnh gốc trên giải đấu vẫn giữ nguyên!',
      );
      await loadMemories();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Không thể gỡ album khỏi Bảo tàng.');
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
    if (photo.storage_path?.startsWith('r2:club-media/memories/')) {
      void fetch('/api/media/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storagePath: photo.storage_path }),
      }).catch(() => undefined);
    }
    setLightboxState(null);
    await loadMemories();
  };

  const handleToggleTourPhotoLike = useCallback(
    async (albumId: string, photo: TournamentPhotoItem) => {
      const alreadyLiked = likedTourPhotoIds.has(photo.id);
      const delta = alreadyLiked ? -1 : 1;

      setLikedTourPhotoIds((prev) => {
        const next = new Set(prev);
        if (alreadyLiked) next.delete(photo.id);
        else next.add(photo.id);
        return next;
      });
      setTourPhotosByAlbum((prev) => ({
        ...prev,
        [albumId]: (prev[albumId] ?? []).map((p) =>
          p.id === photo.id ? { ...p, like_count: Math.max(0, p.like_count + delta) } : p,
        ),
      }));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sb = supabase as any;
      const { error } = alreadyLiked
        ? await sb
            .from('tournament_photo_likes')
            .delete()
            .eq('photo_id', photo.id)
            .eq('user_id', currentUserId)
        : await sb
            .from('tournament_photo_likes')
            .insert({ photo_id: photo.id, user_id: currentUserId });

      if (error) {
        setLikedTourPhotoIds((prev) => {
          const next = new Set(prev);
          if (alreadyLiked) next.add(photo.id);
          else next.delete(photo.id);
          return next;
        });
        setTourPhotosByAlbum((prev) => ({
          ...prev,
          [albumId]: (prev[albumId] ?? []).map((p) =>
            p.id === photo.id ? { ...p, like_count: Math.max(0, p.like_count - delta) } : p,
          ),
        }));
      }
    },
    [currentUserId, likedTourPhotoIds, supabase],
  );

  const handleSetAlbumInnerFilter = (album: AlbumRow, nextFilter: AlbumInnerFilter) => {
    setAlbumInnerFilters((prev) => ({ ...prev, [album.id]: nextFilter }));
    if (album.source_tournament_album_id && nextFilter.kind !== 'member_upload') {
      void loadCuratedTourPhotosPage(album, 0, false, nextFilter);
    } else {
      void loadAlbumPhotosPage(album.id, 0, false, nextFilter);
    }
  };

  const playerNameById = useMemo(
    () => new Map(clubPlayers.map((p) => [p.id, p.name])),
    [clubPlayers],
  );

  const activeLightboxAlbum = lightboxState
    ? albums.find((a) => a.id === lightboxState.albumId) ?? null
    : null;
  const activeLightboxPhotos = lightboxState ? photosByAlbum[lightboxState.albumId] ?? [] : [];
  const activeTourAlbum = tourLightboxState
    ? albums.find((a) => a.id === tourLightboxState.albumId) ?? null
    : null;
  const activeTourPhotos = tourLightboxState
    ? tourPhotosByAlbum[tourLightboxState.albumId] ?? []
    : [];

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
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  onClick={() => setPickTourModalOpen(true)}
                  className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-xs px-3"
                >
                  <FolderInput className="w-4 h-4 text-[#C9A227]" />
                  📥 Chọn từ Giải đấu
                </Button>
                <Button
                  type="button"
                  onClick={() => setDriveModal({ open: true, mode: 'create', album: null })}
                  className="min-h-[44px] rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] font-extrabold text-xs px-3"
                >
                  <FolderOpen className="w-4 h-4" />
                  📁 Thêm từ Drive / Photos
                </Button>
              </div>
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
            const isCurated = Boolean(al.source_tournament_album_id);
            const source = al.source_tournament_album;
            const activeInner = albumInnerFilters[al.id] ?? { kind: 'all' };
            const showingTourPhotos = isCurated && activeInner.kind !== 'member_upload';
            const tourPhotos = tourPhotosByAlbum[al.id] ?? [];
            const photos = photosByAlbum[al.id] ?? [];
            const commCount = communityCountByAlbum[al.id] ?? 0;

            const displayCount = showingTourPhotos
              ? totalByAlbum[al.id] ?? source?.synced_count ?? tourPhotos.length
              : totalByAlbum[al.id] ?? photos.length;
            const remainingCount = showingTourPhotos
              ? Math.max(0, displayCount - tourPhotos.length)
              : Math.max(0, displayCount - photos.length);

            const subfolders = isCurated
              ? Array.isArray(source?.subfolders)
                ? source!.subfolders!
                : []
              : Array.isArray(al.drive_subfolders_json)
                ? al.drive_subfolders_json
                : [];

            const failedCount = failedCountByAlbum[al.id] ?? 0;
            const driveHref = isCurated
              ? source?.drive_folder_url || al.drive_folder_url
              : al.drive_folder_url;
            const hasSafeDriveUrl = isSafeHttpUrl(driveHref);
            const photographerName = isCurated
              ? source?.photographer_name || al.photographer_name
              : al.photographer_name;
            const photographerUrl = isCurated
              ? source?.photographer_url || al.photographer_contact_url
              : al.photographer_contact_url;
            const hasMixedSources = hasMixedSourcesByAlbum[al.id] ?? false;

            return (
              <Card
                key={al.id}
                id={`memory-album-${al.id}`}
                className="overflow-hidden border-slate-200/90 bg-white scroll-mt-4"
              >
                <CardContent className="p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-extrabold text-[#0F172A] text-base leading-snug">
                          {al.title}
                        </h3>
                        {isCurated && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227]/20 border border-[#C9A227]/50 px-2 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                            <Trophy className="w-3 h-3 text-[#C9A227]" />
                            Từ giải đấu
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                        {al.season_label && <Badge variant="info">{al.season_label}</Badge>}
                        {al.event_date && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {new Date(al.event_date).toLocaleDateString('vi-VN')}
                          </span>
                        )}
                        <span className="tabular-nums font-medium">
                          {isCurated && source
                            ? `${source.synced_count}${commCount > 0 ? ` + ${commCount}` : ''} ảnh`
                            : `${displayCount} ảnh`}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid={`memory-album-zalo-share-${al.id}`}
                        onClick={() => setZaloShareState({ album: al, singlePhoto: null })}
                        className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold shadow-xs transition"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        ↗ Chia sẻ Zalo
                      </button>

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
                            if (f) void handleUploadPhoto(al, f);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* Drive / Tournament Credit Header */}
                  {(hasSafeDriveUrl || (isCurated && source?.tournaments?.slug)) && (
                    <div className="rounded-2xl border border-[#C9A227]/35 bg-[#F8FAFC] p-3 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-xs text-slate-700 min-w-0">
                        <Camera className="w-4 h-4 text-[#C9A227] shrink-0" />
                        {photographerName ? (
                          <span className="truncate">
                            Chụp bởi{' '}
                            {isSafeHttpUrl(photographerUrl) ? (
                              <a
                                href={photographerUrl!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-bold text-[#0F3D2E] hover:underline"
                              >
                                {photographerName} ↗
                              </a>
                            ) : (
                              <strong className="text-[#0F3D2E]">{photographerName}</strong>
                            )}
                          </span>
                        ) : (
                          <span className="font-medium text-slate-600">
                            {isCurated
                              ? 'Liên kết trực tiếp từ Giải đấu'
                              : al.source_provider === 'google_photos'
                                ? 'Album đồng bộ từ Google Photos'
                                : 'Album đồng bộ từ Google Drive'}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isCurated && source?.tournaments?.slug && (
                          <Link
                            href={`/live/${source.tournaments.slug}`}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#0F3D2E]/25 bg-white px-3 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50"
                          >
                            Xem kết quả giải →
                          </Link>
                        )}
                        {hasSafeDriveUrl && (
                          <a
                            href={driveHref!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3.5 text-xs font-bold shrink-0"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            {!isCurated && al.source_provider === 'google_photos'
                              ? 'Mở trọn bộ trên Google Photos'
                              : 'Mở toàn bộ trên Google Drive'}
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Staff Actions */}
                  {isStaff && (
                    <div className="flex flex-wrap items-center gap-2">
                      {!isCurated && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setDriveModal({ open: true, mode: 'attach', album: al })}
                          className="min-h-[40px] rounded-xl text-xs font-bold border-[#0F3D2E]/25 text-[#0F3D2E]"
                        >
                          {al.drive_folder_id || al.drive_folder_url ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              {al.source_provider === 'google_photos'
                                ? 'Đồng bộ ảnh mới từ Photos'
                                : 'Đồng bộ ảnh mới từ Drive'}
                            </>
                          ) : (
                            <>
                              <FolderOpen className="w-3.5 h-3.5" />
                              Nhập thêm từ Drive / Photos
                            </>
                          )}
                        </Button>
                      )}

                      {!isCurated &&
                        (al.drive_sync_status === 'partial_error' || failedCount > 0) && (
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

                      {isCurated ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setKeepCommunityOnUnlink(true);
                            setConfirmUnlinkAlbumId(al.id);
                          }}
                          className="min-h-[40px] rounded-xl text-xs font-bold border-amber-300 text-amber-800 hover:bg-amber-50 ml-auto"
                        >
                          Gỡ khỏi Bảo tàng
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setConfirmDeleteAlbumId(al.id)}
                          className="min-h-[40px] rounded-xl text-xs font-bold border-rose-200 text-rose-600 hover:bg-rose-50 ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa album
                        </Button>
                      )}
                    </div>
                  )}

                  {confirmUnlinkAlbumId === al.id && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2.5">
                      <p className="text-xs font-semibold text-amber-900">
                        Chỉ gỡ khỏi Bảo tàng CLB, ảnh gốc trên giải đấu vẫn giữ nguyên.
                      </p>
                      {commCount > 0 && (
                        <label className="flex items-center gap-2 text-xs text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={keepCommunityOnUnlink}
                            onChange={(e) => setKeepCommunityOnUnlink(e.target.checked)}
                            className="h-4 w-4 accent-[#0F3D2E]"
                          />
                          Giữ lại {commCount} ảnh thành viên đã tự đăng trong album này
                        </label>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setConfirmUnlinkAlbumId(null)}
                          className="min-h-[38px] rounded-lg text-xs font-bold"
                        >
                          Hủy
                        </Button>
                        <Button
                          type="button"
                          disabled={deletingAlbumId === al.id}
                          onClick={() => void handleUnlinkCuratedAlbum(al)}
                          className="min-h-[38px] rounded-lg bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                        >
                          {deletingAlbumId === al.id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          )}
                          Xác nhận gỡ
                        </Button>
                      </div>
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

                  {/* Source hidden/removed warning (never crashes) */}
                  {isCurated && (!source || !source.is_published) && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                      Album gốc của giải đấu hiện đang tạm ẩn hoặc đã gỡ.
                    </div>
                  )}

                  {/* Inner Album Filter Pills */}
                  {(subfolders.length > 0 ||
                    hasMixedSources ||
                    currentUserPlayerIds.length > 0 ||
                    isCurated) && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      <button
                        type="button"
                        onClick={() => handleSetAlbumInnerFilter(al, { kind: 'all' })}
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
                              handleSetAlbumInnerFilter(al, {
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
                            handleSetAlbumInnerFilter(al, { kind: 'member_upload' })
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

                      <button
                        type="button"
                        onClick={() => handleSetAlbumInnerFilter(al, { kind: 'mine' })}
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
                    </div>
                  )}

                  {/* Photo Grid */}
                  {showingTourPhotos ? (
                    tourPhotos.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">
                        {activeInner.kind === 'mine'
                          ? 'Chưa có ảnh nào gắn thẻ bạn trong album giải đấu này.'
                          : 'Chưa có ảnh nào hiển thị từ giải đấu.'}
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-3 gap-1 sm:gap-2 md:grid-cols-4">
                          {tourPhotos.map((ph, idx) => (
                            <button
                              key={ph.id}
                              type="button"
                              onClick={() => setTourLightboxState({ albumId: al.id, index: idx })}
                              className="relative aspect-square rounded-lg overflow-hidden bg-slate-100 border border-slate-200/70 group text-left"
                            >
                              <SmartImage
                                src={ph.r2_thumbnail_path || ph.r2_thumbnail_url}
                                alt={ph.caption || ph.file_name || al.title}
                                aspectRatio="1/1"
                                className="w-full h-full"
                                imgClassName="group-hover:scale-105 transition-transform"
                              />
                              {(ph.like_count > 0 || ph.tag_count > 0) && (
                                <span className="absolute bottom-1 right-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/65 text-white text-[10px] font-bold tabular-nums">
                                  {ph.like_count > 0 && (
                                    <span className="inline-flex items-center gap-0.5">
                                      <Heart className="w-2.5 h-2.5 text-rose-400" fill="currentColor" />
                                      {ph.like_count}
                                    </span>
                                  )}
                                  {ph.tag_count > 0 && (
                                    <span className="inline-flex items-center gap-0.5">
                                      <Tag className="w-2.5 h-2.5 text-[#C9A227]" />
                                      {ph.tag_count}
                                    </span>
                                  )}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>

                        {remainingCount > 0 && (
                          <div className="flex justify-center pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={loadingMoreAlbumId === al.id}
                              onClick={() =>
                                void loadCuratedTourPhotosPage(al, tourPhotos.length, true)
                              }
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
                    )
                  ) : photos.length === 0 ? (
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

      {pickTourModalOpen && (
        <PickTournamentAlbumForVaultModal
          open={pickTourModalOpen}
          clubId={clubId}
          onClose={() => setPickTourModalOpen(false)}
          onAdded={async () => {
            setNotice('Đã đưa album giải đấu vào Bảo tàng CLB (không nhân bản ảnh trên R2)!');
            await loadMemories();
          }}
        />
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
          sourceProvider={activeLightboxAlbum?.source_provider}
          tagsByPhoto={tagsByPhoto}
          clubPlayers={clubPlayers}
          playerNameById={playerNameById}
          categoryLabels={CATEGORY_LABEL_MAP}
          canDelete={
            isStaff ||
            activeLightboxPhotos[lightboxState.index]?.uploaded_by === currentUserId
          }
          canEdit={
            isStaff ||
            activeLightboxPhotos[lightboxState.index]?.uploaded_by === currentUserId
          }
          togglingTagId={togglingTagId}
          tagSectionRef={tagSectionRef}
          onClose={() => setLightboxState(null)}
          onIndexChange={(nextIndex) =>
            setLightboxState((prev) => (prev ? { ...prev, index: nextIndex } : null))
          }
          onToggleTag={handleToggleTag}
          onDeletePhoto={handleDeletePhoto}
          onOpenEdit={(photo) => setEditingPhoto(photo)}
          onOpenZaloShare={(photo) => {
            if (activeLightboxAlbum && photo.signedUrl) {
              setZaloShareState({
                album: activeLightboxAlbum,
                singlePhoto: {
                  id: photo.id,
                  url: photo.signedUrl,
                  caption: photo.caption,
                  created_at: photo.created_at,
                },
              });
            }
          }}
        />
      )}

      {editingPhoto && (
        <EditMemoryPhotoSheet
          open={Boolean(editingPhoto)}
          clubId={clubId}
          photo={editingPhoto}
          writableAlbums={albums
            .filter((al) => !al.source_tournament_album_id)
            .map((al) => ({ id: al.id, title: al.title }))}
          onClose={() => setEditingPhoto(null)}
          onFocusTags={() => {
            setTimeout(() => {
              tagSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 120);
          }}
          onSaved={({ photoId, caption, category, album_id, edited_at }) => {
            setPhotosByAlbum((prev) => {
              const next: Record<string, PhotoRow[]> = {};
              let movedPhoto: PhotoRow | null = null;
              for (const [aid, list] of Object.entries(prev)) {
                const updated: PhotoRow[] = [];
                for (const item of list) {
                  if (item.id === photoId) {
                    const patched: PhotoRow = {
                      ...item,
                      caption,
                      category,
                      album_id,
                      edited_at,
                    };
                    if (aid !== album_id) {
                      movedPhoto = patched;
                      continue;
                    }
                    updated.push(patched);
                  } else {
                    updated.push(item);
                  }
                }
                next[aid] = updated;
              }
              if (movedPhoto) {
                next[album_id] = [movedPhoto, ...(next[album_id] ?? [])];
                setLightboxState({ albumId: album_id, index: 0 });
              }
              return next;
            });
            setEditToast('✓ Đã cập nhật ảnh kỷ niệm');
            setTimeout(() => setEditToast(null), 2600);
          }}
        />
      )}

      {editToast && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[110] rounded-full bg-[#0F3D2E] text-white px-4 py-2.5 text-xs font-bold shadow-xl border border-[#C9A227]/50 whitespace-nowrap"
        >
          {editToast}
        </div>
      )}

      {tourLightboxState && activeTourAlbum?.source_tournament_album && activeTourPhotos.length > 0 && (
        <TournamentPhotoLightbox
          tournamentId={activeTourAlbum.source_tournament_album.tournament_id}
          tournamentSlug={activeTourAlbum.source_tournament_album.tournaments?.slug ?? ''}
          photos={activeTourPhotos}
          activeIndex={tourLightboxState.index}
          likedPhotoIds={likedTourPhotoIds}
          currentUserId={currentUserId}
          isAdmin={isStaff}
          rosterOptions={rosterOptions}
          onClose={() => setTourLightboxState(null)}
          onIndexChange={(nextIndex) =>
            setTourLightboxState((prev) => (prev ? { ...prev, index: nextIndex } : null))
          }
          onToggleLike={(photo) => void handleToggleTourPhotoLike(activeTourAlbum.id, photo)}
          onTagCountDelta={(photoId, delta) => {
            setTourPhotosByAlbum((prev) => ({
              ...prev,
              [activeTourAlbum.id]: (prev[activeTourAlbum.id] ?? []).map((p) =>
                p.id === photoId ? { ...p, tag_count: Math.max(0, p.tag_count + delta) } : p,
              ),
            }));
          }}
          onOpenZaloShare={(photo) => {
            const url = photo.r2_thumbnail_url || photo.drive_view_url || photo.drive_download_url;
            if (activeTourAlbum && url) {
              setZaloShareState({
                album: activeTourAlbum,
                singlePhoto: {
                  id: photo.id,
                  url,
                  caption: photo.caption,
                  created_at: photo.created_at,
                },
              });
            }
          }}
        />
      )}

      {zaloShareState && (
        <SmartZaloMemoryShareSheet
          open={Boolean(zaloShareState)}
          clubName={clubName}
          album={{
            id: zaloShareState.album.id,
            title: zaloShareState.album.title,
            season_label: zaloShareState.album.season_label,
            event_date: zaloShareState.album.event_date,
            photographer_name:
              zaloShareState.album.source_tournament_album?.photographer_name ||
              zaloShareState.album.photographer_name,
            total_photos:
              (zaloShareState.album.source_tournament_album?.synced_count ?? 0) +
              (totalByAlbum[zaloShareState.album.id] ??
                (photosByAlbum[zaloShareState.album.id]?.length ?? 0)),
            public_share_token: zaloShareState.album.public_share_token,
            is_public_share_enabled: zaloShareState.album.is_public_share_enabled,
            can_manage_share:
              isStaff || zaloShareState.album.created_by === currentUserId,
          }}
          photos={[
            ...(photosByAlbum[zaloShareState.album.id] ?? [])
              .filter((p) => Boolean(p.signedUrl))
              .map((p) => ({
                id: p.id,
                url: p.signedUrl!,
                caption: p.caption,
                created_at: p.created_at,
              })),
            ...(tourPhotosByAlbum[zaloShareState.album.id] ?? [])
              .filter((tp) => Boolean(tp.r2_thumbnail_url || tp.drive_view_url || tp.drive_download_url))
              .map((tp) => ({
                id: tp.id,
                url: (tp.r2_thumbnail_url || tp.drive_view_url || tp.drive_download_url)!,
                caption: tp.caption,
                created_at: tp.created_at,
              })),
          ]}
          taggedNames={Array.from(
            new Set(
              (photosByAlbum[zaloShareState.album.id] ?? [])
                .flatMap((p) => tagsByPhoto[p.id] ?? [])
                .map((pid) => playerNameById.get(pid) || '')
                .filter(Boolean),
            ),
          )}
          singlePhoto={zaloShareState.singlePhoto ?? null}
          onClose={() => setZaloShareState(null)}
          onShareStateUpdated={({ albumId, isPublicShareEnabled, publicShareToken }) => {
            setAlbums((prev) =>
              prev.map((a) =>
                a.id === albumId
                  ? {
                      ...a,
                      is_public_share_enabled: isPublicShareEnabled,
                      public_share_token: publicShareToken,
                    }
                  : a,
              ),
            );
          }}
        />
      )}
    </div>
  );
}
