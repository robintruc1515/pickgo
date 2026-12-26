'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Share2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { SmartImage } from '@/components/ui/smart-image';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import { copyTextWithFallback } from '@/lib/in-app-browser';
import type {
  PublicSharedMemoryAlbumPayload,
  PublicSharedPhoto,
} from '@/lib/memories/public-share-loader';

const PAGE_SIZE = 36;

export function PublicSharedMemoryAlbumClient({
  payload,
  initialPhotoId = null,
  isLoggedIn = false,
}: {
  payload: PublicSharedMemoryAlbumPayload;
  initialPhotoId?: string | null;
  isLoggedIn?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [activeIndex, setActiveIndex] = useState<number | null>(() => {
    if (!initialPhotoId) return null;
    const idx = payload.photos.findIndex((p) => p.id === initialPhotoId);
    return idx >= 0 ? idx : null;
  });
  const [toast, setToast] = useState<string | null>(null);
  const touchStartX = useRef<number | null>(null);

  const visiblePhotos = useMemo(
    () => payload.photos.slice(0, page * PAGE_SIZE),
    [payload.photos, page],
  );
  const hasMore = visiblePhotos.length < payload.photos.length;

  const activePhoto: PublicSharedPhoto | null =
    activeIndex !== null ? (payload.photos[activeIndex] ?? null) : null;

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) =>
      prev !== null && prev < payload.photos.length - 1 ? prev + 1 : prev,
    );
  }, [payload.photos.length]);

  useEffect(() => {
    if (activeIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveIndex(null);
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, goPrev, goNext]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  };

  const handleDownloadPhoto = async (photo: PublicSharedPhoto) => {
    const safeExternal = isSafeHttpUrl(photo.download_url)
      ? photo.download_url!
      : isSafeHttpUrl(photo.original_url)
        ? photo.original_url!
        : null;
    if (safeExternal) {
      window.open(safeExternal, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      const res = await fetch(photo.display_url, { mode: 'cors' });
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `pickgo-${photo.id.slice(0, 8)}.webp`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      showToast('Đã tải ảnh xuống!');
    } catch {
      window.open(photo.display_url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleSharePhotoLink = async (photo: PublicSharedPhoto) => {
    const url = `${window.location.origin}/memories/share/${payload.album.public_share_token}?photo=${photo.id}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${payload.album.title} — ${payload.club.name}`,
          url,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    const ok = await copyTextWithFallback(url);
    showToast(ok ? 'Đã copy link ảnh!' : 'Không copy được link.');
  };

  const safeDriveUrl = isSafeHttpUrl(payload.album.drive_folder_url)
    ? payload.album.drive_folder_url!
    : null;
  const safePhotographerUrl = isSafeHttpUrl(payload.album.photographer_contact_url)
    ? payload.album.photographer_contact_url!
    : null;

  return (
    <div
      className={`min-h-[100dvh] bg-[#F8FAFC] ${
        isLoggedIn ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-10' : 'pb-12'
      }`}
    >
      <StandalonePageHeader
        title={payload.album.title}
        subtitle={payload.club.name}
        fallbackHref={isLoggedIn ? '/clubs' : '/'}
        tone="emerald"
      />
      {/* Nordic Sporty Header */}
      <header className="bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43] text-white px-4 pt-5 pb-6 shadow-md">
        <div className="max-w-3xl mx-auto space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {payload.club.logo_url ? (
                <SmartImage
                  src={payload.club.logo_url}
                  alt={payload.club.name}
                  className="w-11 h-11 rounded-xl border border-[#C9A227]/60 shrink-0 overflow-hidden bg-white"
                  imgClassName="w-full h-full object-cover"
                />
              ) : (
                <div className="w-11 h-11 rounded-xl bg-[#C9A227] text-[#0F3D2E] font-extrabold text-sm flex items-center justify-center shrink-0">
                  {payload.club.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
                  Bảo tàng Kỷ niệm • PickGo
                </div>
                <div className="text-sm font-extrabold truncate">{payload.club.name}</div>
              </div>
            </div>

            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-[#C9A227]/40 px-2.5 py-1 text-[11px] font-bold text-[#FDE68A] shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              Lưu vĩnh viễn
            </span>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-extrabold leading-snug break-words">
              {payload.album.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-100/90">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227] text-[#0F3D2E] px-2.5 py-0.5 font-extrabold tabular-nums">
                <ImageIcon className="w-3.5 h-3.5" />
                {payload.total_photos} ảnh
              </span>
              {payload.album.season_label && (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-bold">
                  {payload.album.season_label}
                </span>
              )}
              {payload.album.event_date && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  {new Date(payload.album.event_date).toLocaleDateString('vi-VN')}
                </span>
              )}
            </div>
          </div>

          {(payload.album.photographer_name || safeDriveUrl) && (
            <div className="rounded-2xl bg-white/10 border border-white/15 p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs text-emerald-50 min-w-0">
                <Camera className="w-4 h-4 text-[#C9A227] shrink-0" />
                {payload.album.photographer_name ? (
                  <span className="truncate">
                    Nhiếp ảnh:{' '}
                    {safePhotographerUrl ? (
                      <a
                        href={safePhotographerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-extrabold text-[#FDE68A] underline"
                      >
                        {payload.album.photographer_name} ↗
                      </a>
                    ) : (
                      <strong className="text-[#FDE68A]">{payload.album.photographer_name}</strong>
                    )}
                  </span>
                ) : (
                  <span>Album đồng bộ từ thư mục ảnh gốc</span>
                )}
              </div>

              {safeDriveUrl && (
                <a
                  href={safeDriveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C9A227] text-[#0F3D2E] px-3 text-xs font-extrabold hover:brightness-105 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở Drive / Photos gốc
                </a>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 pt-4 space-y-4">
        {/* Soft CTA to join club */}
        <div className="rounded-2xl border border-[#0F3D2E]/15 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-[#0F3D2E] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#C9A227]" />
            </div>
            <p className="text-xs text-slate-700 leading-snug">
              Tham gia <strong>{payload.club.name}</strong> trên PickGo để thả tim, gắn thẻ đồng
              đội &amp; xem lịch thi đấu.
            </p>
          </div>
          <Link
            href={payload.club.slug ? `/clubs` : `/login`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] text-white px-3.5 text-xs font-extrabold hover:bg-[#165B43] shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Tham gia PickGo
          </Link>
        </div>

        {/* 3-column photo grid */}
        {payload.photos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
            Album hiện chưa có ảnh nào.
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {visiblePhotos.map((photo, idx) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className="group relative aspect-square overflow-hidden rounded-xl bg-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]"
              >
                <SmartImage
                  src={photo.display_url}
                  alt={photo.caption || payload.album.title}
                  className="w-full h-full"
                  imgClassName="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                {photo.tagged_names.length > 0 && (
                  <span className="absolute bottom-1 right-1 rounded-full bg-black/65 text-white px-1.5 py-0.5 text-[10px] font-bold">
                    {photo.tagged_names.length}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {hasMore && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              className="min-h-[44px] rounded-2xl border border-[#0F3D2E]/25 bg-white px-5 text-xs font-extrabold text-[#0F3D2E] hover:bg-emerald-50 shadow-xs"
            >
              Xem thêm ảnh ({payload.photos.length - visiblePhotos.length} còn lại)
            </button>
          </div>
        )}
      </main>

      {/* Public Lightbox */}
      {activePhoto && activeIndex !== null && (
        <div
          className="fixed inset-0 z-[90] bg-black/90 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActiveIndex(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-slate-900 truncate">
                  {payload.album.title}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {activeIndex + 1}/{payload.photos.length} •{' '}
                  {new Date(activePhoto.created_at).toLocaleDateString('vi-VN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Đóng"
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              className="relative bg-black flex items-center justify-center min-h-[240px]"
              onTouchStart={(e) => {
                touchStartX.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const start = touchStartX.current;
                touchStartX.current = null;
                if (start == null) return;
                const delta = (e.changedTouches[0]?.clientX ?? start) - start;
                if (delta > 50) goPrev();
                else if (delta < -50) goNext();
              }}
            >
              {activeIndex > 0 && (
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Ảnh trước"
                  className="absolute left-2 z-10 h-10 w-10 rounded-full bg-black/55 text-white flex items-center justify-center"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <SmartImage
                src={activePhoto.display_url}
                alt={activePhoto.caption || payload.album.title}
                priority
                className="w-full max-h-[55vh] bg-black"
                imgClassName="w-full max-h-[55vh] object-contain"
              />

              {activeIndex < payload.photos.length - 1 && (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Ảnh tiếp theo"
                  className="absolute right-2 z-10 h-10 w-10 rounded-full bg-black/55 text-white flex items-center justify-center"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="p-4 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {activePhoto.caption && (
                <p className="text-sm text-slate-800">{activePhoto.caption}</p>
              )}
              {activePhoto.tagged_names.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activePhoto.tagged_names.map((name, i) => (
                    <span
                      key={i}
                      className="rounded-full bg-emerald-50 border border-[#0F3D2E]/20 px-2.5 py-1 text-xs font-bold text-[#0F3D2E]"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadPhoto(activePhoto)}
                  className="min-h-[48px] rounded-2xl bg-[#C9A227] text-[#0F3D2E] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 hover:brightness-105"
                >
                  <Download className="w-4 h-4" />
                  Tải ảnh
                </button>
                <button
                  type="button"
                  onClick={() => void handleSharePhotoLink(activePhoto)}
                  className="min-h-[48px] rounded-2xl bg-[#0F3D2E] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 hover:bg-[#165B43]"
                >
                  <Share2 className="w-4 h-4" />
                  Gửi link ảnh
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] rounded-full bg-[#0F3D2E] text-white px-4 py-2.5 text-xs font-bold shadow-xl border border-[#C9A227]/50 whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
