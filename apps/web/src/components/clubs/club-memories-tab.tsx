'use client';

import { useCallback, useEffect, useState } from 'react';
import { Image as ImageIcon, Upload, Award, Tag, Loader2, Calendar } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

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
  created_at: string;
}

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
  const [tagsCountByPhoto, setTagsCountByPhoto] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [uploadingAlbumId, setUploadingAlbumId] = useState<string | null>(null);
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [newSeason, setNewSeason] = useState('');
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [notice, setNotice] = useState('');

  const loadMemories = useCallback(async () => {
    const [{ data: alData }, { data: phData }] = await Promise.all([
      supabase
        .from('memory_albums')
        .select('id, title, season_label, event_date')
        .eq('club_id', clubId)
        .order('event_date', { ascending: false }),
      supabase
        .from('memory_photos')
        .select('id, album_id, storage_path, caption, created_at')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false })
        .limit(60),
    ]);

    setAlbums((alData ?? []) as AlbumRow[]);

    const photosList = (phData ?? []) as PhotoRow[];
    const grouped: Record<string, PhotoRow[]> = {};
    for (const p of photosList) {
      if (!grouped[p.album_id]) grouped[p.album_id] = [];
      grouped[p.album_id].push(p);
    }
    setPhotosByAlbum(grouped);

    if (photosList.length > 0) {
      const { data: tagData } = await supabase
        .from('memory_photo_tags')
        .select('photo_id')
        .in('photo_id', photosList.map((p) => p.id));
      const tagCounts: Record<string, number> = {};
      for (const t of tagData ?? []) {
        tagCounts[t.photo_id] = (tagCounts[t.photo_id] ?? 0) + 1;
      }
      setTagsCountByPhoto(tagCounts);
    } else {
      setTagsCountByPhoto({});
    }
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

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
      const webpBlob = await compressImageToWebP(file, 1600, 0.84);
      const path = `${clubId}/memories/${albumId}/${Date.now()}.webp`;
      const { error: upErr } = await supabase.storage
        .from('club-media')
        .upload(path, webpBlob, { contentType: 'image/webp' });
      if (upErr) {
        setNotice(`Lỗi upload: ${upErr.message}`);
        return;
      }
      await supabase.from('memory_photos').insert({
        album_id: albumId,
        club_id: clubId,
        uploaded_by: currentUserId,
        storage_path: path,
        category: 'general',
      });
      setNotice('Đã nén WebP và thêm ảnh vào album!');
      await loadMemories();
    } finally {
      setUploadingAlbumId(null);
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-[#0068FF] font-medium">
          {notice}
        </div>
      )}

      {isStaff && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Award className="w-4 h-4 text-[#0068FF]" />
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
              <Button type="submit" disabled={creatingAlbum} className="min-h-[48px] bg-[#0068FF] hover:bg-[#0057D9]">
                {creatingAlbum && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo Album
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="py-10 flex justify-center text-gray-500 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Đang tải Bảo tàng Kỷ niệm...
        </div>
      ) : albums.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <ImageIcon className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm text-gray-600">Chưa có album kỷ niệm nào.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {albums.map((al) => {
            const photos = photosByAlbum[al.id] ?? [];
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

                    <label className="inline-flex items-center gap-1.5 px-4 min-h-[48px] rounded-xl border border-[#0068FF]/30 bg-blue-50 text-[#0068FF] text-xs font-semibold cursor-pointer hover:bg-blue-100">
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

                  {photos.length === 0 ? (
                    <p className="text-xs text-gray-400">Chưa có ảnh trong album này.</p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {photos.map((ph) => {
                        const { data: pub } = supabase.storage
                          .from('club-media')
                          .getPublicUrl(ph.storage_path);
                        const tagCount = tagsCountByPhoto[ph.id] ?? 0;
                        return (
                          <div
                            key={ph.id}
                            className="relative aspect-square rounded-xl overflow-hidden bg-gray-100 border"
                          >
                            <img
                              src={pub.publicUrl}
                              alt={ph.caption || al.title}
                              className="w-full h-full object-cover"
                            />
                            {tagCount > 0 && (
                              <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-white text-[10px]">
                                <Tag className="w-3 h-3" />
                                {tagCount}
                              </span>
                            )}
                          </div>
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
    </div>
  );
}
