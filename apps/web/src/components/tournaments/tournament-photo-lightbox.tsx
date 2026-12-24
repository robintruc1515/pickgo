'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Loader2,
  Search,
  Share2,
  Tag,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { SmartImage } from '@/components/ui/smart-image';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import {
  PHOTO_CATEGORY_LABELS_VI,
  type RosterTagOption,
  type TournamentPhotoItem,
  type TournamentPhotoTagItem,
} from '@/lib/drive-photos/types';

interface TournamentPhotoLightboxProps {
  tournamentId: string;
  tournamentSlug: string;
  photos: TournamentPhotoItem[];
  activeIndex: number;
  likedPhotoIds: Set<string>;
  currentUserId: string | null;
  isAdmin?: boolean;
  rosterOptions: RosterTagOption[];
  onClose: () => void;
  onIndexChange: (nextIndex: number) => void;
  onToggleLike: (photo: TournamentPhotoItem) => void;
  onTagCountDelta: (photoId: string, delta: number) => void;
  onOpenZaloShare?: (photo: TournamentPhotoItem) => void;
}

export function TournamentPhotoLightbox({
  tournamentId,
  tournamentSlug,
  photos,
  activeIndex,
  likedPhotoIds,
  currentUserId,
  isAdmin = false,
  rosterOptions,
  onClose,
  onIndexChange,
  onToggleLike,
  onTagCountDelta,
  onOpenZaloShare,
}: TournamentPhotoLightboxProps) {
  const supabase = createClient();
  const photo = photos[activeIndex];
  const touchStartX = useRef<number | null>(null);

  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const toast = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setNotice({ text, tone });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);
  const [tags, setTags] = useState<TournamentPhotoTagItem[]>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [submittingTagKey, setSubmittingTagKey] = useState<string | null>(null);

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
      if (e.key === 'Escape') {
        if (tagSheetOpen) setTagSheetOpen(false);
        else onClose();
      } else if (e.key === 'ArrowLeft' && !tagSheetOpen) {
        goPrev();
      } else if (e.key === 'ArrowRight' && !tagSheetOpen) {
        goNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, goPrev, goNext, tagSheetOpen]);

  useEffect(() => {
    if (!photo) return;
    let active = true;
    setLoadingTags(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('tournament_photo_tags')
      .select('id, photo_id, tournament_id, tagged_user_id, tagged_player_id, tagged_display_name, tagged_by_user_id, created_at')
      .eq('photo_id', photo.id)
      .order('created_at', { ascending: true })
      .then(({ data }: { data: TournamentPhotoTagItem[] | null }) => {
        if (!active) return;
        setTags(data ?? []);
        setLoadingTags(false);
      })
      .catch(() => {
        if (active) setLoadingTags(false);
      });
    return () => {
      active = false;
    };
  }, [photo, supabase]);

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rosterOptions.slice(0, 40);
    return rosterOptions
      .filter(
        (opt) =>
          opt.displayName.toLowerCase().includes(q) ||
          (opt.teamName ?? '').toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [rosterOptions, searchQuery]);

  if (!photo) return null;

  const isLiked = likedPhotoIds.has(photo.id);
  const safeDownloadHref = isSafeHttpUrl(photo.drive_download_url)
    ? photo.drive_download_url!
    : isSafeHttpUrl(photo.drive_view_url)
      ? photo.drive_view_url!
      : null;

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/live/${tournamentSlug}?tab=photos&photo=${photo.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Khoảnh khắc giải đấu trên PickGo', url: shareUrl });
        return;
      } catch {
        // User cancelled or share failed; fall back to copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast('Đã sao chép link ảnh!', 'success');
    } catch {
      toast('Không sao chép được link ảnh.', 'error');
    }
  };

  const handleAddTag = async (opt: RosterTagOption) => {
    if (!currentUserId) {
      toast('Vui lòng đăng nhập để gắn thẻ VĐV.', 'info');
      return;
    }
    setSubmittingTagKey(opt.playerId);
    try {
      const res = await fetch(
        `/api/tournaments/${tournamentId}/photo-albums/photos/${photo.id}/tags`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taggedPlayerId: opt.playerId,
            taggedUserId: opt.profileId,
            taggedDisplayName: opt.displayName,
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyTagged?: boolean;
        tag?: TournamentPhotoTagItem;
        message?: string;
      };
      if (!res.ok) throw new Error(json.message || 'Không thể gắn thẻ VĐV.');
      if (json.alreadyTagged) {
        toast(`${opt.displayName} đã được gắn thẻ trong ảnh này.`, 'info');
      } else if (json.tag) {
        setTags((prev) => [...prev, json.tag!]);
        onTagCountDelta(photo.id, 1);
        toast(`Đã gắn thẻ ${opt.displayName}!`, 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Lỗi gắn thẻ VĐV.', 'error');
    } finally {
      setSubmittingTagKey(null);
    }
  };

  const handleRemoveTag = async (tag: TournamentPhotoTagItem) => {
    try {
      const res = await fetch(
        `/api/tournaments/${tournamentId}/photo-albums/photos/${photo.id}/tags?tagId=${encodeURIComponent(tag.id)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error('Không thể gỡ thẻ này.');
      setTags((prev) => prev.filter((t) => t.id !== tag.id));
      onTagCountDelta(photo.id, -1);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Lỗi gỡ thẻ.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-black/95 text-white select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh giải đấu"
    >
      {notice && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-[110] max-w-[90vw] rounded-xl px-4 py-2 text-xs font-bold shadow-lg ${
            notice.tone === 'success'
              ? 'bg-[#0F3D2E] text-white border border-[#C9A227]/60'
              : notice.tone === 'error'
                ? 'bg-[#C81E3A] text-white'
                : 'bg-slate-800 text-white'
          }`}
        >
          {notice.text}
        </div>
      )}
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 bg-gradient-to-b from-black/70 to-transparent">
        <button
          type="button"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition"
          aria-label="Đóng"
        >
          <X className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-xs font-extrabold tabular-nums">
            {activeIndex + 1} / {photos.length}
          </p>
          <p className="text-[11px] text-white/70 truncate">
            {photo.drive_subfolder_name || PHOTO_CATEGORY_LABELS_VI[photo.category] || 'Ảnh giải đấu'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => (onOpenZaloShare ? onOpenZaloShare(photo) : void handleShare())}
          className="flex min-h-[44px] px-3 items-center justify-center gap-1 rounded-full bg-white/15 hover:bg-white/25 text-xs font-extrabold transition"
          aria-label="Gửi Zalo"
        >
          <Share2 className="h-4 w-4" />
          <span>Gửi Zalo</span>
        </button>
      </div>

      {/* Main Image Viewport with swipe */}
      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden px-2"
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = touchStartX.current;
          touchStartX.current = null;
          if (start == null) return;
          const end = e.changedTouches[0]?.clientX ?? start;
          const delta = end - start;
          if (delta > 50) goPrev();
          else if (delta < -50) goNext();
        }}
      >
        {canPrev && (
          <button
            type="button"
            onClick={goPrev}
            className="hidden sm:flex absolute left-3 z-10 h-11 w-11 items-center justify-center rounded-full bg-black/50 hover:bg-black/80"
            aria-label="Ảnh trước"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <div className="w-full max-w-4xl max-h-full flex items-center justify-center">
          <SmartImage
            src={photo.r2_thumbnail_path || photo.r2_thumbnail_url}
            alt={photo.caption || photo.file_name || 'Ảnh giải đấu'}
            priority
            className="max-h-[68vh] w-auto max-w-full rounded-lg bg-black/40"
            imgClassName="max-h-[68vh] w-auto max-w-full object-contain"
          />
        </div>

        {canNext && (
          <button
            type="button"
            onClick={goNext}
            className="hidden sm:flex absolute right-3 z-10 h-11 w-11 items-center justify-center rounded-full bg-black/50 hover:bg-black/80"
            aria-label="Ảnh tiếp theo"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Existing Tags Strip */}
      {tags.length > 0 && (
        <div className="px-4 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {tags.map((t) => {
            const canRemove =
              isAdmin ||
              (currentUserId &&
                (t.tagged_by_user_id === currentUserId || t.tagged_user_id === currentUserId));
            return (
              <span
                key={t.id}
                className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                <Tag className="h-3 w-3 text-[#C9A227]" />
                {t.tagged_display_name}
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveTag(t)}
                    className="ml-0.5 text-white/70 hover:text-white"
                    aria-label="Gỡ thẻ"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Bottom Action Bar */}
      <div className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/85 to-transparent">
        <div className="max-w-lg mx-auto grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onToggleLike(photo)}
            className={`min-h-[48px] rounded-2xl flex items-center justify-center gap-1.5 text-xs font-bold tabular-nums transition ${
              isLiked
                ? 'bg-[#C81E3A] text-white'
                : 'bg-white/12 text-white hover:bg-white/20'
            }`}
          >
            <Heart className="h-4 w-4" fill={isLiked ? 'currentColor' : 'none'} />
            <span>{photo.like_count > 0 ? photo.like_count : 'Thích'}</span>
          </button>

          <button
            type="button"
            onClick={() => setTagSheetOpen(true)}
            className="min-h-[48px] rounded-2xl bg-white/12 hover:bg-white/20 text-white flex items-center justify-center gap-1.5 text-xs font-bold tabular-nums transition"
          >
            <Tag className="h-4 w-4 text-[#C9A227]" />
            <span>{tags.length > 0 ? `Thẻ (${tags.length})` : 'Gắn thẻ'}</span>
          </button>

          {safeDownloadHref ? (
            <a
              href={safeDownloadHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[48px] rounded-2xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] flex items-center justify-center gap-1.5 text-xs font-extrabold transition"
            >
              <Download className="h-4 w-4" />
              <span>Ảnh gốc HD</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={() => void handleShare()}
              className="min-h-[48px] rounded-2xl bg-white/12 hover:bg-white/20 text-white flex items-center justify-center gap-1.5 text-xs font-bold transition"
            >
              <Share2 className="h-4 w-4" />
              <span>Chia sẻ</span>
            </button>
          )}
        </div>
      </div>

      {/* Tag Athlete Bottom Sheet */}
      {tagSheetOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/60"
          onClick={() => setTagSheetOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[75vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white text-[#0F172A] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <h4 className="text-sm font-extrabold text-[#0F3D2E]">
                Gắn thẻ VĐV trong ảnh
              </h4>
              <button
                type="button"
                onClick={() => setTagSheetOpen(false)}
                className="h-10 w-10 flex items-center justify-center rounded-full hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-100">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên VĐV hoặc tên đội…"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-[16px] focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {loadingTags ? (
                <div className="py-6 flex items-center justify-center text-xs text-slate-500 gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Đang tải thẻ…
                </div>
              ) : filteredRoster.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Không tìm thấy VĐV phù hợp.
                </p>
              ) : (
                filteredRoster.map((opt) => {
                  const already = tags.some(
                    (t) =>
                      (opt.playerId && t.tagged_player_id === opt.playerId) ||
                      (opt.profileId && t.tagged_user_id === opt.profileId),
                  );
                  return (
                    <button
                      key={opt.playerId}
                      type="button"
                      disabled={already || submittingTagKey === opt.playerId}
                      onClick={() => void handleAddTag(opt)}
                      className="w-full min-h-[48px] flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0F172A] truncate">
                          {opt.displayName}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {opt.teamName ? `Đội: ${opt.teamName}` : 'VĐV trong giải'}
                          {!opt.profileId ? ' · Chưa liên kết TK' : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          already
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-[#0F3D2E] text-white'
                        }`}
                      >
                        {submittingTagKey === opt.playerId
                          ? '…'
                          : already
                            ? 'Đã gắn'
                            : 'Gắn thẻ'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
