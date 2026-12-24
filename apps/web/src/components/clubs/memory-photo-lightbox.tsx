'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Share2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { SmartImage } from '@/components/ui/smart-image';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';

export interface LightboxMemoryPhoto {
  id: string;
  album_id: string;
  uploaded_by?: string;
  storage_path: string;
  caption: string | null;
  category: string | null;
  taken_at?: string | null;
  created_at: string;
  edited_at?: string | null;
  source_type?: 'upload' | 'google_drive' | 'google_photos';
  drive_subfolder_name?: string | null;
  original_url?: string | null;
  download_url?: string | null;
  signedUrl?: string | null;
}

interface ClubPlayerOption {
  id: string;
  name: string;
}

interface MemoryPhotoLightboxProps {
  photos: LightboxMemoryPhoto[];
  activeIndex: number;
  sourceProvider?: 'google_drive' | 'google_photos' | 'manual' | null;
  tagsByPhoto: Record<string, string[]>;
  clubPlayers: ClubPlayerOption[];
  playerNameById: Map<string, string>;
  categoryLabels: Record<string, string>;
  canDelete: boolean;
  canEdit?: boolean;
  togglingTagId: string | null;
  tagSectionRef?: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onIndexChange: (nextIndex: number) => void;
  onToggleTag: (photoId: string, playerId: string) => void | Promise<void>;
  onDeletePhoto: (photo: LightboxMemoryPhoto) => void | Promise<void>;
  onOpenEdit?: (photo: LightboxMemoryPhoto) => void;
  onOpenZaloShare?: (photo: LightboxMemoryPhoto) => void;
}

export function MemoryPhotoLightbox({
  photos,
  activeIndex,
  sourceProvider,
  tagsByPhoto,
  clubPlayers,
  playerNameById,
  categoryLabels,
  canDelete,
  canEdit = false,
  togglingTagId,
  tagSectionRef,
  onClose,
  onIndexChange,
  onToggleTag,
  onDeletePhoto,
  onOpenEdit,
  onOpenZaloShare,
}: MemoryPhotoLightboxProps) {
  const [tagSearch, setTagSearch] = useState('');
  const [shareHint, setShareHint] = useState('');
  const touchStartX = useRef<number | null>(null);

  const photo = photos[activeIndex];
  const canPrev = activeIndex > 0;
  const canNext = activeIndex < photos.length - 1;

  const goPrev = useCallback(() => {
    if (canPrev) onIndexChange(activeIndex - 1);
  }, [canPrev, activeIndex, onIndexChange]);

  const goNext = useCallback(() => {
    if (canNext) onIndexChange(activeIndex + 1);
  }, [canNext, activeIndex, onIndexChange]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, goPrev, goNext]);

  if (!photo) return null;

  const taggedIds = tagsByPhoto[photo.id] ?? [];
  const isGooglePhotos =
    photo.source_type === 'google_photos' || sourceProvider === 'google_photos';
  const safeDriveDownloadUrl = isGooglePhotos
    ? isSafeHttpUrl(photo.original_url)
      ? photo.original_url!
      : isSafeHttpUrl(photo.download_url)
        ? photo.download_url!
        : null
    : isSafeHttpUrl(photo.download_url)
      ? photo.download_url!
      : isSafeHttpUrl(photo.original_url)
        ? photo.original_url!
        : null;

  const handleShare = async () => {
    const url = safeDriveDownloadUrl || window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: photo.caption || 'Ảnh kỷ niệm CLB trên PickGo', url });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareHint('Đã sao chép link!');
      setTimeout(() => setShareHint(''), 2500);
    } catch {
      setShareHint('Không sao chép được link');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh kỷ niệm"
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#0F172A] truncate">
              {photo.drive_subfolder_name ||
                categoryLabels[photo.category || 'general'] ||
                '📷 Ảnh kỷ niệm'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {activeIndex + 1}/{photos.length} •{' '}
              {new Date(photo.created_at).toLocaleDateString('vi-VN')}
              {photo.edited_at ? ' • Đã chỉnh sửa' : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canEdit && onOpenEdit && (
              <button
                type="button"
                data-testid="memory-photo-edit-btn"
                onClick={() => onOpenEdit(photo)}
                aria-label="Sửa thông tin"
                className="min-h-[44px] px-2.5 rounded-full hover:bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1"
              >
                <Pencil className="w-4 h-4" />
                <span className="hidden sm:inline">Sửa thông tin</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => (onOpenZaloShare ? onOpenZaloShare(photo) : void handleShare())}
              aria-label="Gửi Zalo"
              className="min-h-[44px] px-2.5 rounded-full hover:bg-emerald-50 text-[#0F3D2E] text-xs font-extrabold inline-flex items-center gap-1"
            >
              <Share2 className="w-4 h-4" />
              <span>Gửi Zalo</span>
            </button>
            {canDelete && (
              <button
                type="button"
                onClick={() => void onDeletePhoto(photo)}
                aria-label="Xóa ảnh"
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-rose-50 text-rose-500 flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          className="relative bg-black flex items-center justify-center min-h-[220px]"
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
          {canPrev && (
            <button
              type="button"
              onClick={goPrev}
              aria-label="Ảnh trước"
              className="absolute left-2 z-10 h-10 w-10 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/80"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {photo.signedUrl ? (
            <SmartImage
              src={photo.signedUrl}
              alt={photo.caption || 'Kỷ niệm CLB'}
              priority
              className="w-full max-h-[48vh] bg-black"
              imgClassName="w-full max-h-[48vh] object-contain"
            />
          ) : (
            <div className="py-12 text-xs text-white/70">Đang chuẩn bị ảnh thu nhỏ...</div>
          )}

          {canNext && (
            <button
              type="button"
              onClick={goNext}
              aria-label="Ảnh tiếp theo"
              className="absolute right-2 z-10 h-10 w-10 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/80"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="p-4 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {shareHint && (
            <p className="text-[11px] font-bold text-[#0F3D2E] bg-[#ECFDF5] rounded-lg px-2.5 py-1.5 text-center">
              {shareHint}
            </p>
          )}

          {safeDriveDownloadUrl && (
            <a
              href={safeDriveDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] rounded-2xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] font-extrabold text-sm flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4" />
              {isGooglePhotos
                ? 'Xem / Tải gốc trên Google Photos'
                : 'Tải ảnh gốc HD (Drive)'}
            </a>
          )}

          {photo.caption && <p className="text-sm text-slate-800">{photo.caption}</p>}

          {/* Tagged Players (memory_photo_tags) */}
          <div ref={tagSectionRef} className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <UserPlus className="w-4 h-4 text-[#0F3D2E]" />
              <span>Gắn thẻ VĐV trong ảnh ({taggedIds.length})</span>
            </div>

            {taggedIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {taggedIds.map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => void onToggleTag(photo.id, pid)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 text-[#0F3D2E] px-2.5 py-1 text-xs font-semibold"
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
              className="min-h-[44px] text-[16px]"
            />

            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {clubPlayers
                .filter((p) =>
                  !tagSearch.trim()
                    ? true
                    : p.name.toLowerCase().includes(tagSearch.trim().toLowerCase()),
                )
                .slice(0, 20)
                .map((p) => {
                  const tagged = taggedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={togglingTagId === p.id}
                      onClick={() => void onToggleTag(photo.id, p.id)}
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
  );
}
