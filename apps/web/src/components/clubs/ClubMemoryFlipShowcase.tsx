'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Dices, Image as ImageIcon, Plus, Shuffle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveClubMediaDisplayUrlsBatch, resolveMediaUrl } from '@/lib/media/storage-adapter';
import { SmartImage } from '@/components/ui/smart-image';

interface HighlightMemoryPhoto {
  id: string;
  source: 'memory' | 'tournament';
  memory_album_id: string;
  album_title: string;
  caption: string | null;
  thumb_path: string;
  taken_at: string | null;
  resolvedUrl?: string | null;
}

interface ClubMemoryFlipShowcaseProps {
  clubId: string;
  onOpenCreateStory?: () => void;
  onOpenHighlightStory?: () => void;
  hasHighlightStory?: boolean;
  fallbackStoryPreviewUrl?: string | null;
}

const BATCH_SIZE = 15;
const AUTO_FLIP_MS = 4500;
const FLIP_DURATION_MS = 420;

export function ClubMemoryFlipShowcase({
  clubId,
  onOpenCreateStory,
  onOpenHighlightStory,
  hasHighlightStory = false,
  fallbackStoryPreviewUrl = null,
}: ClubMemoryFlipShowcaseProps) {
  const router = useRouter();
  const supabase = createClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const touchStartX = useRef<number | null>(null);
  const seenIdsRef = useRef<string[]>([]);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const exitTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exitTimeoutRef.current !== null) {
        clearTimeout(exitTimeoutRef.current);
        exitTimeoutRef.current = null;
      }
    };
  }, []);

  const [photos, setPhotos] = useState<HighlightMemoryPhoto[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [exitingPhoto, setExitingPhoto] = useState<HighlightMemoryPhoto | null>(null);
  const [fetchingMore, setFetchingMore] = useState(false);

  const [isPaused, setIsPaused] = useState(false);
  const [isInView, setIsInView] = useState(true);
  const [isTabHidden, setIsTabHidden] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const resolveBatchUrls = useCallback(
    async (raw: HighlightMemoryPhoto[]): Promise<HighlightMemoryPhoto[]> => {
      const paths = raw.map((p) => p.thumb_path).filter(Boolean);
      const map = await resolveClubMediaDisplayUrlsBatch(supabase, paths, 3600);
      return raw
        .map((p) => ({
          ...p,
          resolvedUrl:
            map.get(p.thumb_path.trim()) ?? resolveMediaUrl(p.thumb_path, 'club-media') ?? null,
        }))
        .filter((p) => Boolean(p.resolvedUrl));
    },
    [supabase],
  );

  const fetchBatch = useCallback(
    async (excludeIds: string[], append: boolean) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (append) setFetchingMore(true);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc(
          'get_club_random_memory_highlights',
          {
            p_club_id: clubId,
            p_limit: BATCH_SIZE,
            p_exclude_ids: excludeIds.slice(-120),
          },
        );
        if (error || !data || !mountedRef.current) return;

        const payload = data as { total_count?: number; photos?: HighlightMemoryPhoto[] };
        const total = Number(payload.total_count ?? 0);
        const rawList = Array.isArray(payload.photos) ? payload.photos : [];
        const resolved = await resolveBatchUrls(rawList);
        if (!mountedRef.current) return;

        setTotalCount(total);
        if (resolved.length === 0) {
          if (!append) setPhotos([]);
          return;
        }

        for (const item of resolved) {
          if (!seenIdsRef.current.includes(item.id)) {
            seenIdsRef.current.push(item.id);
          }
        }
        if (seenIdsRef.current.length > 120) {
          seenIdsRef.current = seenIdsRef.current.slice(-120);
        }

        setPhotos((prev) => {
          if (!append) return resolved;
          const existing = new Set(prev.map((x) => x.id));
          const fresh = resolved.filter((x) => !existing.has(x.id));
          return fresh.length > 0 ? [...prev, ...fresh] : resolved;
        });
      } catch {
        // Silent fail: keeps empty state cleanly without crashing feed
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
          setFetchingMore(false);
        }
      }
    },
    [clubId, resolveBatchUrls, supabase],
  );

  useEffect(() => {
    seenIdsRef.current = [];
    setActiveIndex(0);
    setLoading(true);
    void fetchBatch([], false);
  }, [clubId, fetchBatch]);

  // Live-sync edited captions/albums from EditMemoryPhotoSheet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPhotoUpdated = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          clubId?: string;
          photoId?: string;
          caption?: string | null;
          albumId?: string;
        }>
      ).detail;
      if (!detail || detail.clubId !== clubId || !detail.photoId) return;
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === detail.photoId
            ? {
                ...p,
                caption: detail.caption ?? p.caption,
                memory_album_id: detail.albumId ?? p.memory_album_id,
              }
            : p,
        ),
      );
    };
    window.addEventListener('pickgo:memory-photo-updated', onPhotoUpdated);
    return () => window.removeEventListener('pickgo:memory-photo-updated', onPhotoUpdated);
  }, [clubId]);

  // Respect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Pause when tab is hidden
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => setIsTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Pause when scrolled out of viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        setIsInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Preload upcoming photo so flips never flash blank
  useEffect(() => {
    if (photos.length < 3 || typeof window === 'undefined') return;
    const preloadTarget = photos[(activeIndex + 2) % photos.length];
    if (preloadTarget?.resolvedUrl) {
      const img = new window.Image();
      img.decoding = 'async';
      img.src = preloadTarget.resolvedUrl;
    }
  }, [activeIndex, photos]);

  const triggerFlip = useCallback(() => {
    if (photos.length < 2) return;
    const current = photos[activeIndex % photos.length] ?? null;
    if (current) {
      setExitingPhoto(current);
      if (exitTimeoutRef.current !== null) {
        clearTimeout(exitTimeoutRef.current);
      }
      exitTimeoutRef.current = setTimeout(() => {
        exitTimeoutRef.current = null;
        if (mountedRef.current) {
          setExitingPhoto(null);
        }
      }, FLIP_DURATION_MS);
    }
    const nextIdx = (activeIndex + 1) % photos.length;
    setActiveIndex(nextIdx);

    // Silently top up batch when nearing the end and club has more photos
    if (
      !fetchingMore &&
      totalCount > photos.length &&
      photos.length - nextIdx <= 3
    ) {
      void fetchBatch(seenIdsRef.current, true);
    }
  }, [activeIndex, fetchBatch, fetchingMore, photos, totalCount]);

  // Smart auto-flip timer
  useEffect(() => {
    if (
      photos.length < 2 ||
      isPaused ||
      !isInView ||
      isTabHidden ||
      prefersReducedMotion
    ) {
      return;
    }
    const id = setInterval(triggerFlip, AUTO_FLIP_MS);
    return () => clearInterval(id);
  }, [isInView, isPaused, isTabHidden, photos.length, prefersReducedMotion, triggerFlip]);

  const currentPhoto = photos.length > 0 ? photos[activeIndex % photos.length]! : null;
  const secondPhoto = photos.length > 1 ? photos[(activeIndex + 1) % photos.length]! : null;
  const thirdPhoto = photos.length > 2 ? photos[(activeIndex + 2) % photos.length]! : null;
  const fanPhoto1 = photos.length > 3 ? photos[(activeIndex + 3) % photos.length]! : null;
  const fanPhoto2 = photos.length > 4 ? photos[(activeIndex + 4) % photos.length]! : null;

  const captionLine = useMemo(() => {
    if (!currentPhoto) return '';
    return currentPhoto.caption
      ? `${currentPhoto.album_title} • ${currentPhoto.caption}`
      : currentPhoto.album_title;
  }, [currentPhoto]);

  const openPhotoInVault = (photo: HighlightMemoryPhoto) => {
    router.push(`/clubs/${clubId}/memories?album=${photo.memory_album_id}&photo=${photo.id}`);
  };

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocusCapture={() => setIsPaused(true)}
      onBlurCapture={() => setIsPaused(false)}
      className="relative flex-1 min-w-0 h-[164px] md:h-[196px] rounded-2xl overflow-hidden bg-gradient-to-br from-[#F2FBF6] via-[#F7FCF8] to-[#FFFDF4] border border-dashed border-[#0F3D2E]/20 p-3 md:p-4 flex items-center justify-between gap-2.5 md:gap-4"
    >
      {/* Left Column: Label, Title, Dynamic Status & Actions */}
      <div className="min-w-0 flex-1 flex flex-col justify-between h-full">
        <div className="space-y-1 min-w-0">
          <span className="inline-flex items-center rounded-full bg-[#EAEEDB] px-2.5 py-0.5 text-[10px] md:text-[11px] font-semibold text-[#0F3D2E] max-w-full truncate">
            ★ Khoảnh khắc nổi bật của CLB
          </span>
          <p className="text-[12.5px] md:text-[15px] font-extrabold text-[#0F172A] leading-snug line-clamp-2">
            Xem lại ảnh đẹp &amp; chia sẻ tin mới trong 24h
          </p>
          {totalCount > 0 && currentPhoto && (
            <div className="space-y-0.5 min-w-0">
              <p className="text-[10px] md:text-xs text-slate-600 tabular-nums truncate">
                🎲 Đang lật ngẫu nhiên • <strong>{totalCount}+</strong> ảnh kỷ niệm
              </p>
              <p
                key={currentPhoto.id}
                className="text-[10px] md:text-[11px] font-semibold text-[#0F3D2E]/85 truncate transition-opacity duration-300"
              >
                {captionLine}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 md:gap-2">
          {hasHighlightStory && photos.length === 0 && onOpenHighlightStory ? (
            <button
              type="button"
              onClick={onOpenHighlightStory}
              className="inline-flex min-h-[36px] md:min-h-[40px] items-center gap-1.5 px-3 md:px-3.5 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-white text-[11px] md:text-xs font-bold transition"
            >
              Xem ngay
            </button>
          ) : (
            <Link
              href={`/clubs/${clubId}/memories`}
              className="inline-flex min-h-[36px] md:min-h-[40px] items-center gap-1 px-3 md:px-3.5 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-white text-[11px] md:text-xs font-bold transition whitespace-nowrap"
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Xem Bảo tàng</span>
            </Link>
          )}

          {photos.length >= 2 && (
            <button
              type="button"
              onClick={triggerFlip}
              className="hidden sm:inline-flex min-h-[36px] md:min-h-[40px] items-center gap-1 px-3 rounded-full bg-[#0F3D2E]/10 hover:bg-[#0F3D2E]/15 text-[#0F3D2E] text-[11px] md:text-xs font-bold transition whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5 shrink-0" />
              <span>Lật ngẫu nhiên</span>
            </button>
          )}

          {!loading && photos.length === 0 && onOpenCreateStory && (
            <button
              type="button"
              onClick={onOpenCreateStory}
              className="inline-flex min-h-[36px] items-center gap-1 px-2.5 rounded-full bg-[#0F3D2E]/10 hover:bg-[#0F3D2E]/15 text-[#0F3D2E] text-[11px] font-bold transition whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Đăng tin</span>
            </button>
          )}
        </div>
      </div>

      {/* Right Column: Polaroid Random Memory Flip Deck */}
      {loading ? (
        <div className="relative shrink-0 w-[96px] h-[118px] sm:w-[116px] sm:h-[136px] md:w-[230px] md:h-[164px] flex items-center justify-center">
          <div className="w-[86px] h-[108px] md:w-[118px] md:h-[148px] rounded-xl bg-white p-1.5 pb-5 shadow-md -rotate-3 animate-pulse">
            <div className="w-full h-full rounded-lg bg-slate-200/80" />
          </div>
        </div>
      ) : photos.length === 0 ? (
        fallbackStoryPreviewUrl ? (
          <img
            src={fallbackStoryPreviewUrl}
            alt="Khoảnh khắc CLB"
            className="w-16 h-full rounded-xl object-cover shrink-0 border border-white shadow-xs"
          />
        ) : null
      ) : (
        <div
          className="relative shrink-0 w-[98px] h-[126px] sm:w-[116px] sm:h-[136px] md:w-[260px] md:h-[168px] flex items-center justify-start md:pl-2"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null;
            setIsPaused(true);
          }}
          onTouchEnd={(e) => {
            const start = touchStartX.current;
            touchStartX.current = null;
            setIsPaused(false);
            if (start == null) return;
            const delta = (e.changedTouches[0]?.clientX ?? start) - start;
            if (Math.abs(delta) > 36 && photos.length >= 2) {
              triggerFlip();
            }
          }}
        >
          {/* Desktop top-right floating flip pill */}
          {photos.length >= 2 && (
            <button
              type="button"
              onClick={triggerFlip}
              className="hidden md:inline-flex items-center gap-1 absolute -top-0.5 right-0 z-30 rounded-full bg-white/95 hover:bg-white border border-slate-200 shadow-sm px-2.5 py-1 text-[11px] font-bold text-[#0F3D2E] transition"
            >
              <Dices className="w-3.5 h-3.5 text-[#C9A227]" />
              Lật tiếp
            </button>
          )}

          {/* Desktop 2 fanned side preview cards */}
          {fanPhoto2 && (
            <button
              type="button"
              onClick={() => openPhotoInVault(fanPhoto2)}
              aria-label={fanPhoto2.album_title}
              className="hidden md:block absolute right-1 bottom-2 w-[78px] h-[102px] rounded-xl bg-white p-1 pb-4 shadow-md border border-slate-100/80 transition-transform duration-500 ease-out hover:scale-105 hover:z-20"
              style={{ transform: 'translate3d(0,0,0) rotate(9deg)' }}
            >
              <SmartImage
                src={fanPhoto2.resolvedUrl}
                alt={fanPhoto2.caption || fanPhoto2.album_title}
                className="w-full h-full rounded-lg"
              />
            </button>
          )}
          {fanPhoto1 && (
            <button
              type="button"
              onClick={() => openPhotoInVault(fanPhoto1)}
              aria-label={fanPhoto1.album_title}
              className="hidden md:block absolute right-[48px] bottom-1.5 w-[86px] h-[112px] rounded-xl bg-white p-1 pb-4 shadow-md border border-slate-100/80 transition-transform duration-500 ease-out hover:scale-105 hover:z-20"
              style={{ transform: 'translate3d(0,0,0) rotate(4deg)' }}
            >
              <SmartImage
                src={fanPhoto1.resolvedUrl}
                alt={fanPhoto1.caption || fanPhoto1.album_title}
                className="w-full h-full rounded-lg"
              />
            </button>
          )}

          {/* Main 3-card angled Polaroid stack */}
          <div className="relative w-[92px] h-[116px] sm:w-[106px] sm:h-[132px] md:w-[122px] md:h-[152px]">
            {thirdPhoto && (
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-xl bg-white p-1 pb-4 md:p-1.5 md:pb-5 shadow-md border border-slate-100/80 transition-transform duration-500"
                style={{
                  transform: 'translate3d(-6px, 4px, 0) rotate(-6deg) scale(0.94)',
                  zIndex: 1,
                }}
              >
                <SmartImage
                  src={thirdPhoto.resolvedUrl}
                  alt=""
                  className="w-full h-full rounded-lg opacity-85"
                />
              </div>
            )}

            {secondPhoto && (
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-xl bg-white p-1 pb-4 md:p-1.5 md:pb-5 shadow-md border border-slate-100/80 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  transform: exitingPhoto
                    ? 'translate3d(0, 0, 0) rotate(-3deg) scale(1)'
                    : 'translate3d(5px, 2px, 0) rotate(4deg) scale(0.97)',
                  zIndex: 2,
                }}
              >
                <SmartImage
                  src={secondPhoto.resolvedUrl}
                  alt=""
                  className="w-full h-full rounded-lg"
                />
              </div>
            )}

            {currentPhoto && (
              <button
                key={currentPhoto.id}
                type="button"
                onClick={() => openPhotoInVault(currentPhoto)}
                title={captionLine}
                className="absolute inset-0 rounded-xl bg-white p-1 pb-4 md:p-1.5 md:pb-5 shadow-lg border border-slate-100 text-left focus:outline-none focus:ring-2 focus:ring-[#C9A227] transition-all duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95"
                style={{
                  transform:
                    photos.length === 1
                      ? 'translate3d(0, 0, 0) rotate(-2deg) scale(1)'
                      : 'translate3d(0, 0, 0) rotate(-3deg) scale(1)',
                  zIndex: 5,
                }}
              >
                <SmartImage
                  src={currentPhoto.resolvedUrl}
                  alt={currentPhoto.caption || currentPhoto.album_title}
                  priority
                  className="w-full h-full rounded-lg"
                />
                <span className="absolute bottom-1 left-1.5 right-1.5 truncate text-[8px] md:text-[9px] font-bold text-[#0F3D2E]/80 leading-none">
                  {currentPhoto.caption || currentPhoto.album_title}
                </span>
              </button>
            )}

            {/* Exiting top card animates out smoothly via GPU transform + opacity */}
            {exitingPhoto && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-xl bg-white p-1 pb-4 md:p-1.5 md:pb-5 shadow-xl border border-slate-100"
                style={{
                  zIndex: 10,
                  animation: `pickgoPolaroidFlipOut ${FLIP_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1) forwards`,
                }}
              >
                <SmartImage
                  src={exitingPhoto.resolvedUrl}
                  alt=""
                  className="w-full h-full rounded-lg"
                />
              </div>
            )}
          </div>
        </div>
      )}

      <style jsx>{`
        @keyframes pickgoPolaroidFlipOut {
          0% {
            transform: translate3d(0, 0, 0) rotate(-3deg) scale(1);
            opacity: 1;
          }
          100% {
            transform: translate3d(44px, -6px, 0) rotate(12deg) scale(0.92);
            opacity: 0;
          }
        }
      `}</style>
    </div>
  );
}
