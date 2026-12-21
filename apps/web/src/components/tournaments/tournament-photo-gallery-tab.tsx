'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Camera,
  ExternalLink,
  Heart,
  Loader2,
  Star,
  Tag,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { SmartImage } from '@/components/ui/smart-image';
import { Button } from '@/components/ui/button';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import type {
  RosterTagOption,
  TournamentPhotoAlbumSummary,
  TournamentPhotoItem,
} from '@/lib/drive-photos/types';

const TournamentPhotoLightbox = dynamic(
  () =>
    import('@/components/tournaments/tournament-photo-lightbox').then(
      (m) => m.TournamentPhotoLightbox,
    ),
  { ssr: false },
);

const PAGE_SIZE = 36;

interface TournamentPhotoGalleryTabProps {
  tournamentId: string;
  tournamentSlug: string;
  albums: TournamentPhotoAlbumSummary[];
  currentUserId: string | null;
  isAdmin?: boolean;
  rosterOptions: RosterTagOption[];
  initialPhotoId?: string | null;
}

type FilterMode =
  | { kind: 'all' }
  | { kind: 'featured' }
  | { kind: 'mine' }
  | { kind: 'subfolder'; subfolderId: string; label: string };

export function TournamentPhotoGalleryTab({
  tournamentId,
  tournamentSlug,
  albums,
  currentUserId,
  isAdmin = false,
  rosterOptions,
  initialPhotoId = null,
}: TournamentPhotoGalleryTabProps) {
  const supabase = createClient();
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const toast = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setNotice({ text, tone });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const [selectedAlbumId, setSelectedAlbumId] = useState<string>(albums[0]?.id ?? 'all');
  const [filter, setFilter] = useState<FilterMode>({ kind: 'all' });
  const [photos, setPhotos] = useState<TournamentPhotoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [likedPhotoIds, setLikedPhotoIds] = useState<Set<string>>(new Set());
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);

  const activeAlbum = useMemo(
    () => (selectedAlbumId === 'all' ? null : albums.find((a) => a.id === selectedAlbumId) ?? null),
    [albums, selectedAlbumId],
  );

  const subfolderTabs = useMemo(() => {
    const source = activeAlbum ? [activeAlbum] : albums;
    const list: Array<{ id: string; name: string; photo_count: number }> = [];
    for (const alb of source) {
      for (const sf of alb.subfolders ?? []) {
        if ((sf.photo_count ?? 0) > 0 && !list.some((x) => x.id === sf.id)) {
          list.push(sf);
        }
      }
    }
    return list;
  }, [activeAlbum, albums]);

  const fetchPhotos = useCallback(
    async (offset: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);

      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sb = supabase as any;
        let minePhotoIds: string[] | null = null;

        if (filter.kind === 'mine') {
          if (!currentUserId) {
            setPhotos([]);
            setHasMore(false);
            return;
          }
          const { data: tagRows } = await sb
            .from('tournament_photo_tags')
            .select('photo_id')
            .eq('tournament_id', tournamentId)
            .eq('tagged_user_id', currentUserId)
            .limit(200);
          minePhotoIds = Array.from(
            new Set((tagRows ?? []).map((r: { photo_id: string }) => r.photo_id)),
          );
          if (minePhotoIds.length === 0) {
            setPhotos([]);
            setHasMore(false);
            return;
          }
        }

        let query = sb
          .from('tournament_photos')
          .select('*')
          .eq('tournament_id', tournamentId)
          .eq('is_hidden', false)
          .eq('sync_status', 'synced')
          .order('taken_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);

        if (selectedAlbumId !== 'all') {
          query = query.eq('album_id', selectedAlbumId);
        }
        if (filter.kind === 'featured') {
          query = query.eq('is_featured', true);
        } else if (filter.kind === 'subfolder') {
          query = query.eq('drive_subfolder_id', filter.subfolderId);
        } else if (minePhotoIds) {
          query = query.in('id', minePhotoIds);
        }

        const { data, error } = await query;
        if (error) throw error;
        const rows = (data ?? []) as TournamentPhotoItem[];

        setPhotos((prev) => (append ? [...prev, ...rows] : rows));
        setHasMore(rows.length === PAGE_SIZE);

        if (currentUserId && rows.length > 0) {
          const ids = rows.map((r) => r.id);
          const { data: likeRows } = await sb
            .from('tournament_photo_likes')
            .select('photo_id')
            .eq('user_id', currentUserId)
            .in('photo_id', ids);
          if (likeRows) {
            setLikedPhotoIds((prev) => {
              const next = new Set(append ? prev : []);
              for (const lr of likeRows as Array<{ photo_id: string }>) {
                next.add(lr.photo_id);
              }
              return next;
            });
          }
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Không tải được thư viện ảnh.', 'error');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [supabase, tournamentId, selectedAlbumId, filter, currentUserId],
  );

  useEffect(() => {
    void fetchPhotos(0, false);
  }, [fetchPhotos]);

  // Handle deep-link `?tab=photos&photo=<id>`
  useEffect(() => {
    if (!initialPhotoId || deepLinkHandled || loading) return;
    const foundIdx = photos.findIndex((p) => p.id === initialPhotoId);
    if (foundIdx >= 0) {
      setLightboxIndex(foundIdx);
      setDeepLinkHandled(true);
      return;
    }
    setDeepLinkHandled(true);
    // Fetch the specific photo if it's on a later page
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('tournament_photos')
      .select('*')
      .eq('id', initialPhotoId)
      .eq('tournament_id', tournamentId)
      .eq('is_hidden', false)
      .eq('sync_status', 'synced')
      .maybeSingle()
      .then(({ data }: { data: TournamentPhotoItem | null }) => {
        if (!data) return;
        setPhotos((prev) => {
          if (prev.some((p) => p.id === data.id)) return prev;
          return [data, ...prev];
        });
        setLightboxIndex(0);
      });
  }, [initialPhotoId, deepLinkHandled, loading, photos, supabase, tournamentId]);

  const handleToggleLike = useCallback(
    async (photo: TournamentPhotoItem) => {
      if (!currentUserId) {
        toast('Vui lòng đăng nhập để thả tim ảnh.', 'info');
        return;
      }
      const alreadyLiked = likedPhotoIds.has(photo.id);
      const delta = alreadyLiked ? -1 : 1;

      setLikedPhotoIds((prev) => {
        const next = new Set(prev);
        if (alreadyLiked) next.delete(photo.id);
        else next.add(photo.id);
        return next;
      });
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photo.id ? { ...p, like_count: Math.max(0, p.like_count + delta) } : p,
        ),
      );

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
        // Revert optimistic state
        setLikedPhotoIds((prev) => {
          const next = new Set(prev);
          if (alreadyLiked) next.add(photo.id);
          else next.delete(photo.id);
          return next;
        });
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === photo.id ? { ...p, like_count: Math.max(0, p.like_count - delta) } : p,
          ),
        );
        toast('Không cập nhật được lượt thích.', 'error');
      }
    },
    [currentUserId, likedPhotoIds, supabase],
  );

  const handleTagCountDelta = useCallback((photoId: string, delta: number) => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photoId ? { ...p, tag_count: Math.max(0, p.tag_count + delta) } : p,
      ),
    );
  }, []);

  if (albums.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-2">
        <Camera className="h-8 w-8 mx-auto text-slate-300" />
        <p className="text-sm font-bold text-slate-700">Album ảnh đang được cập nhật</p>
        <p className="text-xs text-slate-500">BTC sẽ sớm đăng ảnh chính thức của giải đấu tại đây.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {notice && (
        <div
          className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[100] max-w-[92vw] rounded-xl px-4 py-2.5 text-xs font-bold shadow-lg ${
            notice.tone === 'success'
              ? 'bg-[#0F3D2E] text-white'
              : notice.tone === 'error'
                ? 'bg-[#C81E3A] text-white'
                : 'bg-slate-800 text-white'
          }`}
        >
          {notice.text}
        </div>
      )}
      {/* Album switcher when multiple albums exist */}
      {albums.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => {
              setSelectedAlbumId('all');
              setFilter({ kind: 'all' });
            }}
            className={`shrink-0 min-h-[40px] rounded-full px-3.5 text-xs font-bold border transition ${
              selectedAlbumId === 'all'
                ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            Tất cả Album
          </button>
          {albums.map((alb) => (
            <button
              key={alb.id}
              type="button"
              onClick={() => {
                setSelectedAlbumId(alb.id);
                setFilter({ kind: 'all' });
              }}
              className={`shrink-0 min-h-[40px] rounded-full px-3.5 text-xs font-bold border transition ${
                selectedAlbumId === alb.id
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              {alb.title} ({alb.synced_count})
            </button>
          ))}
        </div>
      )}

      {/* Filter Pills */}
      <div className="sticky top-0 z-20 -mx-1 px-1 py-2 bg-[#F8FAFC]/95 backdrop-blur-sm flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setFilter({ kind: 'all' })}
          className={`shrink-0 min-h-[38px] rounded-full px-3 text-xs font-bold border transition ${
            filter.kind === 'all'
              ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
              : 'bg-white border-slate-200 text-slate-700'
          }`}
        >
          Tất cả
        </button>

        <button
          type="button"
          onClick={() => setFilter({ kind: 'featured' })}
          className={`shrink-0 min-h-[38px] rounded-full px-3 text-xs font-bold border flex items-center gap-1 transition ${
            filter.kind === 'featured'
              ? 'bg-[#C9A227] border-[#C9A227] text-[#0F3D2E]'
              : 'bg-white border-slate-200 text-slate-700'
          }`}
        >
          <Star className="h-3.5 w-3.5" fill={filter.kind === 'featured' ? 'currentColor' : 'none'} />
          Nổi bật
        </button>

        {currentUserId && (
          <button
            type="button"
            onClick={() => setFilter({ kind: 'mine' })}
            className={`shrink-0 min-h-[38px] rounded-full px-3 text-xs font-bold border flex items-center gap-1 transition ${
              filter.kind === 'mine'
                ? 'bg-[#165B43] border-[#165B43] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            <User className="h-3.5 w-3.5" />
            Ảnh có tôi
          </button>
        )}

        {subfolderTabs.map((sf) => {
          const isActive = filter.kind === 'subfolder' && filter.subfolderId === sf.id;
          return (
            <button
              key={sf.id}
              type="button"
              onClick={() => setFilter({ kind: 'subfolder', subfolderId: sf.id, label: sf.name })}
              className={`shrink-0 min-h-[38px] rounded-full px-3 text-xs font-bold border transition ${
                isActive
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              {sf.name} ({sf.photo_count})
            </button>
          );
        })}
      </div>

      {/* Photo Grid */}
      {loading ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 sm:gap-2">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-lg bg-slate-200/70 animate-pulse" />
          ))}
        </div>
      ) : photos.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-1.5">
          <Camera className="h-7 w-7 mx-auto text-slate-300" />
          <p className="text-sm font-bold text-slate-700">
            {filter.kind === 'mine'
              ? 'Chưa có ảnh nào gắn thẻ bạn trong giải này.'
              : 'Không có ảnh nào khớp bộ lọc hiện tại.'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 sm:gap-2">
            {photos.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setLightboxIndex(index)}
                className="group relative aspect-square overflow-hidden rounded-lg bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#C9A227]"
              >
                <SmartImage
                  src={photo.r2_thumbnail_path || photo.r2_thumbnail_url}
                  aspectRatio="1/1"
                  alt={photo.caption || photo.file_name || 'Ảnh giải đấu'}
                  className="h-full w-full"
                  imgClassName="transition-transform duration-300 group-hover:scale-105"
                />
                {photo.is_featured && (
                  <span className="absolute top-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#C9A227] text-[#0F3D2E] shadow-xs">
                    <Star className="h-3 w-3" fill="currentColor" />
                  </span>
                )}
                {(photo.like_count > 0 || photo.tag_count > 0) && (
                  <div className="absolute bottom-1 right-1 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                    {photo.like_count > 0 && (
                      <span className="flex items-center gap-0.5">
                        <Heart className="h-2.5 w-2.5 text-rose-400" fill="currentColor" />
                        {photo.like_count}
                      </span>
                    )}
                    {photo.tag_count > 0 && (
                      <span className="flex items-center gap-0.5">
                        <Tag className="h-2.5 w-2.5 text-[#C9A227]" />
                        {photo.tag_count}
                      </span>
                    )}
                  </div>
                )}
              </button>
            ))}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={() => void fetchPhotos(photos.length, true)}
                className="min-h-[44px] rounded-xl px-6 text-xs font-bold border-[#0F3D2E]/30 text-[#0F3D2E]"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                Tải thêm ảnh
              </Button>
            </div>
          )}
        </>
      )}

      {/* Photographer Credit Footer */}
      {activeAlbum?.photographer_name && (
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            📸 Ảnh thực hiện bởi <strong className="text-[#0F3D2E]">{activeAlbum.photographer_name}</strong>
          </span>
          {isSafeHttpUrl(activeAlbum.photographer_url) && (
            <a
              href={activeAlbum.photographer_url!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[#0F3D2E] hover:underline"
            >
              Liên hệ
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}

      {lightboxIndex !== null && (
        <TournamentPhotoLightbox
          tournamentId={tournamentId}
          tournamentSlug={tournamentSlug}
          photos={photos}
          activeIndex={lightboxIndex}
          likedPhotoIds={likedPhotoIds}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          rosterOptions={rosterOptions}
          onClose={() => setLightboxIndex(null)}
          onIndexChange={setLightboxIndex}
          onToggleLike={handleToggleLike}
          onTagCountDelta={handleTagCountDelta}
        />
      )}
    </div>
  );
}
