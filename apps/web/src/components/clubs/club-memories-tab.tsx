'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Award,
  Tag,
  Loader2,
  Calendar,
  X,
  Check,
  UserPlus,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import {
  isDirectMediaPath,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';

interface AlbumRow {
  id: string;
  title: string;
  season_label: string | null;
  event_date: string | null;
}

interface PhotoRow {
  id: string;
  album_id: string;
  storage_path: string;
  caption: string | null;
  category: string | null;
  created_at: string;
  signedUrl?: string | null;
}

interface ClubPlayerOption {
  id: string;
  name: string;
}

const PHOTO_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'podium', label: '🏆 Podium' },
  { value: 'match', label: '🎾 Thi đấu' },
  { value: 'gala', label: '🥂 Gala' },
  { value: 'highlight', label: '✨ Khoảnh khắc' },
  { value: 'general', label: '📷 Đời thường' },
];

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
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoRow | null>(null);
  const [tagSearch, setTagSearch] = useState('');
  const [togglingTagId, setTogglingTagId] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    const [{ data: alData }, { data: phData }, { data: plData }] = await Promise.all([
      supabase
        .from('memory_albums')
        .select('id, title, season_label, event_date')
        .eq('club_id', clubId)
        .order('event_date', { ascending: false }),
      supabase
        .from('memory_photos')
        .select('id, album_id, storage_path, caption, category, created_at')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false })
        .limit(60),
      supabase
        .from('players')
        .select('id, name')
        .eq('club_id', clubId)
        .order('name', { ascending: true }),
    ]);

    setAlbums((alData ?? []) as AlbumRow[]);
    setClubPlayers((plData ?? []) as ClubPlayerOption[]);

    const rawPhotos = (phData ?? []) as PhotoRow[];
    const photoPaths = rawPhotos.map((p) => p.storage_path).filter(Boolean);
    const signedMap = new Map<string, string>();
    const legacyPaths: string[] = [];
    for (const p of photoPaths) {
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
    const signedPhotos = rawPhotos.map((p) => ({
      ...p,
      signedUrl: signedMap.get(p.storage_path) ?? null,
    }));

    const grouped: Record<string, PhotoRow[]> = {};
    for (const p of signedPhotos) {
      if (!grouped[p.album_id]) grouped[p.album_id] = [];
      grouped[p.album_id].push(p);
    }
    setPhotosByAlbum(grouped);

    if (rawPhotos.length > 0) {
      const { data: tagData } = await supabase
        .from('memory_photo_tags')
        .select('photo_id, player_id')
        .in('photo_id', rawPhotos.map((p) => p.id));
      const tagMap: Record<string, string[]> = {};
      for (const t of tagData ?? []) {
        if (!tagMap[t.photo_id]) tagMap[t.photo_id] = [];
        tagMap[t.photo_id].push(t.player_id);
      }
      setTagsByPhoto(tagMap);
    } else {
      setTagsByPhoto({});
    }
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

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
      await loadMemories();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Không thể tải ảnh lên album.');
    } finally {
      setUploadingAlbumId(null);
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

  const handleDeletePhoto = async (photo: PhotoRow) => {
    await supabase.from('memory_photos').delete().eq('id', photo.id);
    setLightboxPhoto(null);
    await loadMemories();
  };

  const playerNameById = useMemo(
    () => new Map(clubPlayers.map((p) => [p.id, p.name])),
    [clubPlayers],
  );

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 px-3 py-2 text-xs text-[#0F3D2E] font-medium">
          {notice}
        </div>
      )}

      {isStaff && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Award className="w-4 h-4 text-[#0F3D2E]" />
              Tạo Album Kỷ niệm mới
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateAlbum} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input
                placeholder="Tên album (VD: Giải Mùa Xuân 2026)"
                value={newAlbumTitle}
                onChange={(e) => setNewAlbumTitle(e.target.value)}
                required
              />
              <Input
                placeholder="Mùa giải (VD: Xuân 2026)"
                value={newSeason}
                onChange={(e) => setNewSeason(e.target.value)}
              />
              <Button type="submit" disabled={creatingAlbum} className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">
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
            const allPhotos = photosByAlbum[al.id] ?? [];
            const photos =
              categoryFilter === 'all'
                ? allPhotos
                : allPhotos.filter((p) => (p.category || 'general') === categoryFilter);

            return (
              <Card key={al.id} className="overflow-hidden border-gray-200">
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-gray-900 text-base">{al.title}</h3>
                      <div className="flex items-center gap-2 text-xs text-gray-500 mt-0.5">
                        {al.season_label && <Badge variant="info">{al.season_label}</Badge>}
                        {al.event_date && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {new Date(al.event_date).toLocaleDateString('vi-VN')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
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

                      <label className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-semibold cursor-pointer hover:bg-[#0F3D2E]/10">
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
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {photos.length === 0 ? (
                    <p className="text-xs text-gray-400">
                      {allPhotos.length === 0
                        ? 'Chưa có ảnh trong album này.'
                        : 'Không có ảnh nào khớp bộ lọc hiện tại.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {photos.map((ph) => {
                        const tagCount = (tagsByPhoto[ph.id] ?? []).length;
                        return (
                          <button
                            key={ph.id}
                            type="button"
                            onClick={() => setLightboxPhoto(ph)}
                            className="relative aspect-square rounded-xl overflow-hidden bg-gray-100 border group text-left"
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
                              <div className="w-full h-full flex items-center justify-center text-gray-300">
                                <ImageIcon className="w-8 h-8" />
                              </div>
                            )}
                            {tagCount > 0 && (
                              <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-white text-[10px]">
                                <Tag className="w-3 h-3" />
                                {tagCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Lightbox Modal + Gắn thẻ VĐV (memory_photo_tags) */}
      {lightboxPhoto && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 bg-white border-b px-4 py-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {PHOTO_CATEGORIES.find((c) => c.value === lightboxPhoto.category)?.label || '📷 Ảnh kỷ niệm'}
                {' • '}
                {new Date(lightboxPhoto.created_at).toLocaleDateString('vi-VN')}
              </span>
              <div className="flex items-center gap-1">
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => void handleDeletePhoto(lightboxPhoto)}
                    aria-label="Xóa ảnh"
                    className="min-w-[40px] min-h-[40px] rounded-full hover:bg-red-50 text-red-500 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxPhoto(null)}
                  aria-label="Đóng"
                  className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {lightboxPhoto.signedUrl && (
              <div className="bg-black flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={lightboxPhoto.signedUrl}
                  alt={lightboxPhoto.caption || 'Kỷ niệm CLB'}
                  className="w-full max-h-[45vh] object-contain"
                />
              </div>
            )}

            <div className="p-4 space-y-3">
              {lightboxPhoto.caption && (
                <p className="text-sm text-slate-800">{lightboxPhoto.caption}</p>
              )}

              {/* Tagged Players */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <UserPlus className="w-4 h-4 text-[#0F3D2E]" />
                  <span>Gắn thẻ VĐV trong ảnh ({(tagsByPhoto[lightboxPhoto.id] ?? []).length})</span>
                </div>

                {(tagsByPhoto[lightboxPhoto.id] ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(tagsByPhoto[lightboxPhoto.id] ?? []).map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => void handleToggleTag(lightboxPhoto.id, pid)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 text-[#0F3D2E] px-2.5 py-1 text-xs font-semibold"
                      >
                        <span>{playerNameById.get(pid) || 'VĐV'}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}

                <Input
                  placeholder="Tìm tên VĐV để gắn thẻ..."
                  value={tagSearch}
                  onChange={(e) => setTagSearch(e.target.value)}
                />

                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border rounded-xl">
                  {clubPlayers
                    .filter((p) =>
                      !tagSearch.trim()
                        ? true
                        : p.name.toLowerCase().includes(tagSearch.trim().toLowerCase()),
                    )
                    .slice(0, 15)
                    .map((p) => {
                      const tagged = (tagsByPhoto[lightboxPhoto.id] ?? []).includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={togglingTagId === p.id}
                          onClick={() => void handleToggleTag(lightboxPhoto.id, p.id)}
                          className="w-full min-h-[44px] px-3 flex items-center justify-between text-xs hover:bg-slate-50 text-left"
                        >
                          <span className="font-medium text-slate-800">{p.name}</span>
                          {tagged ? (
                            <span className="inline-flex items-center gap-1 text-[#0F3D2E] font-semibold">
                              <Check className="w-3.5 h-3.5" /> Đã gắn
                            </span>
                          ) : (
                            <span className="text-slate-400">+ Gắn thẻ</span>
                          )}
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
