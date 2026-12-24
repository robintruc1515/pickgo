'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  Globe,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  MessageCircle,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatZaloMemoryAlbumPost, normalizeShareUrl } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { copyTextWithFallback } from '@/lib/in-app-browser';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';

export interface ShareableMemoryPhoto {
  id: string;
  url: string;
  caption?: string | null;
  created_at?: string | null;
}

export interface ShareableMemoryAlbum {
  id: string;
  title: string;
  season_label?: string | null;
  event_date?: string | null;
  photographer_name?: string | null;
  total_photos: number;
  public_share_token?: string | null;
  is_public_share_enabled?: boolean;
  can_manage_share?: boolean;
}

interface SmartZaloMemoryShareSheetProps {
  open: boolean;
  clubName: string;
  album: ShareableMemoryAlbum;
  photos: ShareableMemoryPhoto[];
  taggedNames?: string[];
  /** When set, opens in compact Single-Photo Share mode from Lightbox. */
  singlePhoto?: ShareableMemoryPhoto | null;
  onClose: () => void;
  onShareStateUpdated?: (next: {
    albumId: string;
    isPublicShareEnabled: boolean;
    publicShareToken: string | null;
  }) => void;
}

type AlbumTab = 'post' | 'collage' | 'batch';
type CollageRatio = '4:5' | '9:16';

async function fetchImageBitmapCors(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  return await createImageBitmap(blob);
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: ImageBitmap,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  radius = 18,
) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(dx, dy, dw, dh, radius);
  ctx.clip();

  const imgRatio = img.width / img.height;
  const boxRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;

  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  ctx.restore();
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function shareFilesOrDownload(files: File[], title: string, fallbackText?: string): Promise<'shared' | 'downloaded'> {
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };
  if (typeof nav.share === 'function' && typeof nav.canShare === 'function') {
    try {
      if (nav.canShare({ files })) {
        await nav.share({ files, title, text: fallbackText });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
    }
  }
  for (const file of files) {
    triggerBlobDownload(file, file.name);
  }
  return 'downloaded';
}

export function SmartZaloMemoryShareSheet({
  open,
  clubName,
  album,
  photos,
  taggedNames = [],
  singlePhoto = null,
  onClose,
  onShareStateUpdated,
}: SmartZaloMemoryShareSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [isPublicEnabled, setIsPublicEnabled] = useState<boolean>(
    Boolean(album.is_public_share_enabled),
  );
  const [shareToken, setShareToken] = useState<string | null>(
    album.public_share_token ?? null,
  );
  const [togglingPublic, setTogglingPublic] = useState(false);

  const [tab, setTab] = useState<AlbumTab>('post');
  const [draftText, setDraftText] = useState('');
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  // Collage + QR states
  const [collageRatio, setCollageRatio] = useState<CollageRatio>('4:5');
  const [collageSelectedIds, setCollageSelectedIds] = useState<string[]>([]);
  const [collagePreviewUrl, setCollagePreviewUrl] = useState<string | null>(null);
  const [collageBlob, setCollageBlob] = useState<Blob | null>(null);
  const [generatingCollage, setGeneratingCollage] = useState(false);

  // Multi-photo (1-5) states
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [sendingBatch, setSendingBatch] = useState(false);

  // Single-photo Lightbox mode states
  const [frameSinglePhoto, setFrameSinglePhoto] = useState(false);
  const [sendingSingle, setSendingSingle] = useState(false);

  useEffect(() => {
    setIsPublicEnabled(Boolean(album.is_public_share_enabled));
    setShareToken(album.public_share_token ?? null);
  }, [album.id, album.is_public_share_enabled, album.public_share_token]);

  useEffect(() => {
    if (!open) return;
    setErrorNotice(null);
    setCopiedNotice(null);
    const firstFour = photos.slice(0, 4).map((p) => p.id);
    setCollageSelectedIds(firstFour);
    setBatchSelectedIds(photos.slice(0, 1).map((p) => p.id));
  }, [open, album.id, photos]);

  const shareUrl = useMemo(() => {
    if (!shareToken) return '';
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://pickgo.live';
    const base = normalizeShareUrl(`${origin}/memories/share/${shareToken}`);
    if (singlePhoto) {
      return `${base}?photo=${encodeURIComponent(singlePhoto.id)}`;
    }
    return base;
  }, [shareToken, singlePhoto]);

  useEffect(() => {
    if (!open) return;
    setDraftText(
      formatZaloMemoryAlbumPost({
        clubName,
        albumTitle: album.title,
        seasonLabel: album.season_label,
        totalPhotos: album.total_photos,
        photographerName: album.photographer_name,
        taggedNames,
        shareUrl: shareUrl || 'https://pickgo.live',
        photoId: singlePhoto?.id ?? null,
      }),
    );
  }, [
    open,
    clubName,
    album.title,
    album.season_label,
    album.total_photos,
    album.photographer_name,
    taggedNames,
    shareUrl,
    singlePhoto?.id,
  ]);

  const ensurePublicShareEnabled = useCallback(async (): Promise<string | null> => {
    if (isPublicEnabled && shareToken) return shareToken;
    if (!album.can_manage_share) return shareToken;
    setTogglingPublic(true);
    setErrorNotice(null);
    try {
      const { data, error } = await db.rpc('toggle_memory_album_public_share', {
        p_album_id: album.id,
        p_enabled: true,
        p_regenerate_token: false,
      });
      if (error) {
        setErrorNotice(error.message || 'Không bật được link công khai.');
        return null;
      }
      const nextEnabled = Boolean(data?.is_public_share_enabled);
      const nextToken = (data?.public_share_token as string | null) ?? null;
      setIsPublicEnabled(nextEnabled);
      setShareToken(nextToken);
      onShareStateUpdated?.({
        albumId: album.id,
        isPublicShareEnabled: nextEnabled,
        publicShareToken: nextToken,
      });
      return nextToken;
    } finally {
      setTogglingPublic(false);
    }
  }, [album.can_manage_share, album.id, db, isPublicEnabled, onShareStateUpdated, shareToken]);

  const handleTogglePublicShare = async () => {
    if (!album.can_manage_share || togglingPublic) return;
    setTogglingPublic(true);
    setErrorNotice(null);
    try {
      const { data, error } = await db.rpc('toggle_memory_album_public_share', {
        p_album_id: album.id,
        p_enabled: !isPublicEnabled,
        p_regenerate_token: false,
      });
      if (error) {
        setErrorNotice(error.message || 'Không cập nhật được trạng thái chia sẻ.');
        return;
      }
      const nextEnabled = Boolean(data?.is_public_share_enabled);
      const nextToken = (data?.public_share_token as string | null) ?? null;
      setIsPublicEnabled(nextEnabled);
      setShareToken(nextToken);
      onShareStateUpdated?.({
        albumId: album.id,
        isPublicShareEnabled: nextEnabled,
        publicShareToken: nextToken,
      });
    } finally {
      setTogglingPublic(false);
    }
  };

  const showCopied = (msg: string) => {
    setCopiedNotice(msg);
    setTimeout(() => setCopiedNotice((curr) => (curr === msg ? null : curr)), 2600);
  };

  const handleCopyZaloPost = async () => {
    const token = await ensurePublicShareEnabled();
    const effectiveUrl = token
      ? normalizeShareUrl(`/memories/share/${token}`)
      : shareUrl;
    const textToCopy = token
      ? formatZaloMemoryAlbumPost({
          clubName,
          albumTitle: album.title,
          seasonLabel: album.season_label,
          totalPhotos: album.total_photos,
          photographerName: album.photographer_name,
          taggedNames,
          shareUrl: effectiveUrl,
        })
      : draftText;

    const ok = await copyTextWithFallback(textToCopy);
    if (ok) showCopied('Đã copy bản tin! Mở Zalo và dán ngay.');
    else setErrorNotice('Không thể copy tự động trên trình duyệt này.');
  };

  const handleNativeShareText = async () => {
    const token = await ensurePublicShareEnabled();
    const url = token ? normalizeShareUrl(`/memories/share/${token}`) : shareUrl;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${album.title} — ${clubName}`,
          text: draftText,
          url: url || undefined,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopyZaloPost();
  };

  // Generate HD Collage + QR on HTML5 Canvas when Tab 2 is active
  const generateCollageCanvas = useCallback(async () => {
    const chosen = photos.filter((p) => collageSelectedIds.includes(p.id)).slice(0, 4);
    if (chosen.length === 0) return;
    setGeneratingCollage(true);
    setErrorNotice(null);
    try {
      const token = await ensurePublicShareEnabled();
      const targetUrl = token
        ? normalizeShareUrl(`/memories/share/${token}`)
        : normalizeShareUrl('/clubs');

      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }

      const width = 1080;
      const height = collageRatio === '9:16' ? 1920 : 1350;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D không khả dụng.');

      // Background gradient (Nordic Pine)
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#0F3D2E');
      grad.addColorStop(1, '#165B43');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Gold outer border
      ctx.strokeStyle = '#C9A227';
      ctx.lineWidth = 10;
      ctx.strokeRect(24, 24, width - 48, height - 48);

      // Header text
      const fontStack = '"Be Vietnam Pro", system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.font = `800 26px ${fontStack}`;
      ctx.fillText(`BẢO TÀNG KỶ NIỆM • ${clubName.toUpperCase()}`, 60, 88);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 44px ${fontStack}`;
      const titleText = album.title.length > 34 ? `${album.title.slice(0, 33)}…` : album.title;
      ctx.fillText(titleText, 60, 148);

      ctx.fillStyle = '#D1FAE5';
      ctx.font = `600 24px ${fontStack}`;
      const metaLine = `${album.total_photos} khoảnh khắc${
        album.photographer_name ? ` • Nhiếp ảnh: ${album.photographer_name}` : ''
      }`;
      ctx.fillText(metaLine.slice(0, 56), 60, 190);

      // 4-Photo grid area
      const gridTop = 224;
      const footerHeight = 250;
      const gridHeight = height - gridTop - footerHeight;
      const gridWidth = width - 120;
      const gap = 18;

      const bitmaps = await Promise.all(
        chosen.map((p) => fetchImageBitmapCors(p.url).catch(() => null)),
      );

      const cellW = chosen.length === 1 ? gridWidth : (gridWidth - gap) / 2;
      const cellH =
        chosen.length <= 2 ? gridHeight : (gridHeight - gap) / 2;

      chosen.forEach((_, idx) => {
        const bmp = bitmaps[idx];
        const col = chosen.length <= 2 ? idx : idx % 2;
        const row = chosen.length <= 2 ? 0 : Math.floor(idx / 2);
        const x = 60 + col * (cellW + gap);
        const y = gridTop + row * (cellH + gap);

        ctx.fillStyle = '#09261C';
        ctx.beginPath();
        ctx.roundRect(x, y, cellW, cellH, 20);
        ctx.fill();

        if (bmp) {
          drawCoverImage(ctx, bmp, x, y, cellW, cellH, 20);
          bmp.close();
        }
        ctx.strokeStyle = 'rgba(201, 162, 39, 0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(x, y, cellW, cellH, 20);
        ctx.stroke();
      });

      // Footer QR + PickGo branding
      const footerY = height - footerHeight + 28;
      const qrSize = 176;
      const qrCanvas = document.createElement('canvas');
      await QRCode.toCanvas(qrCanvas, targetUrl, {
        width: qrSize,
        margin: 1,
        color: { dark: '#0F3D2E', light: '#FFFFFF' },
      });

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(width - 60 - qrSize - 16, footerY - 8, qrSize + 16, qrSize + 16, 18);
      ctx.fill();
      ctx.drawImage(qrCanvas, width - 60 - qrSize - 8, footerY);

      ctx.fillStyle = '#C9A227';
      ctx.font = `800 30px ${fontStack}`;
      ctx.fillText('Quét mã QR xem trọn Album HD', 60, footerY + 56);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = `600 22px ${fontStack}`;
      ctx.fillText('Lưu trữ vĩnh viễn trên PickGo — không lo Zalo xóa hạn', 60, footerY + 98);

      ctx.fillStyle = '#A7F3D0';
      ctx.font = `600 20px ${fontStack}`;
      ctx.fillText(targetUrl.replace(/^https?:\/\//, '').slice(0, 52), 60, footerY + 138);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!blob) throw new Error('Không xuất được ảnh Collage.');

      setCollageBlob(blob);
      setCollagePreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Không thể tạo ảnh Collage từ nguồn ảnh hiện tại.',
      );
    } finally {
      setGeneratingCollage(false);
    }
  }, [
    album.photographer_name,
    album.title,
    album.total_photos,
    clubName,
    collageRatio,
    collageSelectedIds,
    ensurePublicShareEnabled,
    photos,
  ]);

  useEffect(() => {
    if (open && !singlePhoto && tab === 'collage') {
      void generateCollageCanvas();
    }
  }, [open, singlePhoto, tab, generateCollageCanvas]);

  useEffect(() => {
    return () => {
      if (collagePreviewUrl) URL.revokeObjectURL(collagePreviewUrl);
    };
  }, [collagePreviewUrl]);

  const handleShareCollage = async () => {
    if (!collageBlob) return;
    const file = new File([collageBlob], `pickgo-collage-${album.id.slice(0, 6)}.png`, {
      type: 'image/png',
    });
    try {
      const outcome = await shareFilesOrDownload([file], `${album.title} — ${clubName}`);
      showCopied(
        outcome === 'shared'
          ? 'Đã mở bảng chia sẻ sang Zalo!'
          : 'Đã lưu ảnh Collage — bạn có thể gửi thẳng vào nhóm Zalo.',
      );
    } catch {
      // User cancelled native share
    }
  };

  const handleSendBatchPhotos = async () => {
    const selected = photos.filter((p) => batchSelectedIds.includes(p.id)).slice(0, 5);
    if (selected.length === 0) return;
    setSendingBatch(true);
    setErrorNotice(null);
    try {
      const files = await Promise.all(
        selected.map(async (p, idx) => {
          const res = await fetch(p.url, { mode: 'cors' });
          if (!res.ok) throw new Error(`Không tải được ảnh #${idx + 1}`);
          const blob = await res.blob();
          const ext = blob.type.includes('png') ? 'png' : blob.type.includes('jpeg') ? 'jpg' : 'webp';
          return new File([blob], `pickgo-photo-${idx + 1}.${ext}`, {
            type: blob.type || 'image/webp',
          });
        }),
      );
      const outcome = await shareFilesOrDownload(files, `${album.title} — ${clubName}`);
      showCopied(
        outcome === 'shared'
          ? `Đã gửi ${files.length} ảnh sang Zalo!`
          : `Trình duyệt không hỗ trợ gửi nhiều file — đã tải ${files.length} ảnh về máy.`,
      );
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setErrorNotice(err instanceof Error ? err.message : 'Lỗi tải ảnh chia sẻ.');
      }
    } finally {
      setSendingBatch(false);
    }
  };

  const handleSendSinglePhoto = async () => {
    if (!singlePhoto) return;
    setSendingSingle(true);
    setErrorNotice(null);
    try {
      let fileToShare: File;
      if (frameSinglePhoto) {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready;
        }
        const bmp = await fetchImageBitmapCors(singlePhoto.url);
        const barH = Math.max(96, Math.round(bmp.height * 0.14));
        const canvas = document.createElement('canvas');
        canvas.width = bmp.width;
        canvas.height = bmp.height + barH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas không khả dụng.');

        ctx.drawImage(bmp, 0, 0);
        bmp.close();

        ctx.fillStyle = '#0F3D2E';
        ctx.fillRect(0, bmp.height, canvas.width, barH);
        ctx.fillStyle = '#C9A227';
        ctx.fillRect(0, bmp.height, canvas.width, 5);

        const padX = Math.max(24, Math.round(canvas.width * 0.035));
        const titlePx = Math.max(20, Math.round(barH * 0.3));
        const subPx = Math.max(16, Math.round(barH * 0.22));
        const fontStack = '"Be Vietnam Pro", system-ui, sans-serif';

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 ${titlePx}px ${fontStack}`;
        ctx.fillText(`${clubName} • ${album.title}`.slice(0, 54), padX, bmp.height + Math.round(barH * 0.45));

        ctx.fillStyle = '#FDE68A';
        ctx.font = `600 ${subPx}px ${fontStack}`;
        const dateStr = album.event_date
          ? new Date(album.event_date).toLocaleDateString('vi-VN')
          : 'Bảo tàng Kỷ niệm PickGo';
        ctx.fillText(dateStr, padX, bmp.height + Math.round(barH * 0.78));

        const pngBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png'),
        );
        if (!pngBlob) throw new Error('Không đóng khung được ảnh.');
        fileToShare = new File([pngBlob], `pickgo-framed-${singlePhoto.id.slice(0, 6)}.png`, {
          type: 'image/png',
        });
      } else {
        const res = await fetch(singlePhoto.url, { mode: 'cors' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const ext = blob.type.includes('png') ? 'png' : blob.type.includes('jpeg') ? 'jpg' : 'webp';
        fileToShare = new File([blob], `pickgo-${singlePhoto.id.slice(0, 6)}.${ext}`, {
          type: blob.type || 'image/webp',
        });
      }

      const outcome = await shareFilesOrDownload([fileToShare], `${album.title} — ${clubName}`);
      showCopied(
        outcome === 'shared'
          ? 'Đã gửi ảnh sang Zalo!'
          : 'Đã lưu ảnh về máy để bạn gửi vào Zalo.',
      );
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setErrorNotice(err instanceof Error ? err.message : 'Không tải được ảnh để chia sẻ.');
      }
    } finally {
      setSendingSingle(false);
    }
  };

  const handleCopySinglePhotoLink = async () => {
    if (!singlePhoto) return;
    const token = await ensurePublicShareEnabled();
    const url = token
      ? normalizeShareUrl(`/memories/share/${token}?photo=${encodeURIComponent(singlePhoto.id)}`)
      : shareUrl;
    if (!url) {
      setErrorNotice('Cần bật chia sẻ công khai trước khi copy link ảnh.');
      return;
    }
    const ok = await copyTextWithFallback(url);
    if (ok) showCopied('Đã copy link ảnh (có ảnh preview đẹp khi dán vào Zalo)!');
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[105] bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chia sẻ Bảo tàng qua Zalo"
    >
      <div
        className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white px-4 py-3.5 flex items-center justify-between gap-2 rounded-t-3xl">
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold text-[#FDE68A] uppercase tracking-wider">
              Chia sẻ thông minh qua Zalo
            </div>
            <h3 className="text-sm sm:text-base font-extrabold truncate">{album.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/15 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Public Share Switch */}
          {album.can_manage_share && (
            <button
              type="button"
              onClick={() => void handleTogglePublicShare()}
              disabled={togglingPublic}
              className={cn(
                'w-full min-h-[48px] rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition',
                isPublicEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-[#0F3D2E]'
                  : 'border-slate-200 bg-slate-50 text-slate-700',
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe
                  className={cn(
                    'w-4 h-4 shrink-0',
                    isPublicEnabled ? 'text-[#165B43]' : 'text-slate-400',
                  )}
                />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold">
                    Cho phép xem qua link không cần đăng nhập
                  </div>
                  <div className="text-[11px] opacity-80 truncate">
                    {isPublicEnabled
                      ? 'Đang bật — thành viên Zalo bấm là xem được ngay'
                      : 'Đang tắt — tự bật khi copy/gửi link Zalo'}
                  </div>
                </div>
              </div>
              <span
                className={cn(
                  'inline-flex h-6 w-11 items-center rounded-full p-0.5 transition shrink-0',
                  isPublicEnabled ? 'bg-[#0F3D2E] justify-end' : 'bg-slate-300 justify-start',
                )}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
              </span>
            </button>
          )}

          {copiedNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{copiedNotice}</span>
            </div>
          )}

          {errorNotice && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]">
              {errorNotice}
            </div>
          )}

          {/* SINGLE-PHOTO MODE (from Lightbox) */}
          {singlePhoto ? (
            <div className="space-y-3">
              <div className="rounded-2xl overflow-hidden border border-slate-200 bg-black flex items-center justify-center max-h-56">
                <SmartImage
                  src={singlePhoto.url}
                  alt={singlePhoto.caption || album.title}
                  className="w-full max-h-56"
                  imgClassName="w-full max-h-56 object-contain"
                />
              </div>

              <label className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs font-bold text-slate-800">
                  🏷 Đóng khung kỷ niệm PickGo (tên CLB + Album)
                </span>
                <input
                  type="checkbox"
                  checked={frameSinglePhoto}
                  onChange={(e) => setFrameSinglePhoto(e.target.checked)}
                  className="h-4 w-4 accent-[#0F3D2E]"
                />
              </label>

              <button
                type="button"
                disabled={sendingSingle}
                onClick={() => void handleSendSinglePhoto()}
                className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {sendingSingle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Share2 className="w-4 h-4" />
                )}
                📸 Gửi thẳng ảnh này sang Zalo
              </button>

              <button
                type="button"
                disabled={togglingPublic}
                onClick={() => void handleCopySinglePhotoLink()}
                className="w-full min-h-[48px] rounded-2xl border border-[#0F3D2E]/25 bg-emerald-50 hover:bg-emerald-100 text-[#0F3D2E] text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Link2 className="w-4 h-4" />
                🔗 Copy link ảnh (hiện preview trong Zalo)
              </button>
            </div>
          ) : (
            /* ALBUM MODE (3 tabs) */
            <>
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setTab('post')}
                  className={cn(
                    'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-xs font-extrabold transition',
                    tab === 'post' ? 'bg-[#0F3D2E] text-white shadow-xs' : 'text-slate-600',
                  )}
                >
                  📋 Bản tin + Link
                </button>
                <button
                  type="button"
                  onClick={() => setTab('collage')}
                  className={cn(
                    'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-xs font-extrabold transition',
                    tab === 'collage' ? 'bg-[#0F3D2E] text-white shadow-xs' : 'text-slate-600',
                  )}
                >
                  🖼️ Collage + QR
                </button>
                <button
                  type="button"
                  onClick={() => setTab('batch')}
                  className={cn(
                    'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-xs font-extrabold transition',
                    tab === 'batch' ? 'bg-[#0F3D2E] text-white shadow-xs' : 'text-slate-600',
                  )}
                >
                  📸 Gửi 1–5 ảnh
                </button>
              </div>

              {tab === 'post' && (
                <div className="space-y-3">
                  {/* Zalo Link Card Preview */}
                  <div className="rounded-2xl border border-slate-200 overflow-hidden bg-white shadow-xs">
                    <div className="grid grid-cols-4 gap-0.5 bg-slate-200 h-24">
                      {photos.slice(0, 4).map((p) => (
                        <SmartImage
                          key={p.id}
                          src={p.url}
                          alt={album.title}
                          className="w-full h-24"
                          imgClassName="w-full h-full object-cover"
                        />
                      ))}
                    </div>
                    <div className="p-2.5 bg-slate-50">
                      <div className="text-[11px] font-bold text-[#165B43]">pickgo.live</div>
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {album.title} — {clubName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {album.total_photos} ảnh • Lưu vĩnh viễn trên Bảo tàng PickGo
                      </div>
                    </div>
                  </div>

                  <textarea
                    rows={7}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 p-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={togglingPublic}
                      onClick={() => void handleCopyZaloPost()}
                      className="min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Copy className="w-4 h-4 shrink-0" />
                      Copy tin dán Zalo
                    </button>
                    <button
                      type="button"
                      disabled={togglingPublic}
                      onClick={() => void handleNativeShareText()}
                      className="min-h-[48px] rounded-2xl bg-[#C9A227] hover:brightness-105 text-[#0F3D2E] text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      Chia sẻ nhanh
                    </button>
                  </div>
                </div>
              )}

              {tab === 'collage' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">
                      Khung hình ({collageSelectedIds.length}/4 ảnh)
                    </span>
                    <div className="flex gap-1.5">
                      {(['4:5', '9:16'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setCollageRatio(r)}
                          className={cn(
                            'min-h-[36px] rounded-xl px-3 text-xs font-extrabold border',
                            collageRatio === r
                              ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                              : 'border-slate-200 bg-white text-slate-700',
                          )}
                        >
                          {r === '4:5' ? 'Nhóm Zalo 4:5' : 'Story 9:16'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Photo picker strip */}
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {photos.slice(0, 16).map((p) => {
                      const picked = collageSelectedIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setCollageSelectedIds((prev) => {
                              if (prev.includes(p.id)) {
                                return prev.length > 1 ? prev.filter((x) => x !== p.id) : prev;
                              }
                              return prev.length >= 4 ? [...prev.slice(1), p.id] : [...prev, p.id];
                            });
                          }}
                          className={cn(
                            'relative w-14 h-14 rounded-xl overflow-hidden shrink-0 border-2',
                            picked ? 'border-[#C9A227] ring-2 ring-[#0F3D2E]' : 'border-transparent opacity-70',
                          )}
                        >
                          <SmartImage
                            src={p.url}
                            alt=""
                            className="w-full h-full"
                            imgClassName="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Collage Preview */}
                  <div className="rounded-2xl border border-slate-200 bg-slate-100 p-2 flex items-center justify-center min-h-[220px]">
                    {generatingCollage ? (
                      <div className="flex items-center gap-2 text-xs font-bold text-[#0F3D2E]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Đang ghép ảnh Collage + mã QR...
                      </div>
                    ) : collagePreviewUrl ? (
                      <img
                        src={collagePreviewUrl}
                        alt="Collage preview"
                        className="max-h-72 rounded-xl shadow-sm object-contain"
                      />
                    ) : (
                      <div className="text-xs text-slate-500">Chưa có ảnh để ghép</div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!collageBlob || generatingCollage}
                      onClick={() => void handleShareCollage()}
                      className="min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Share2 className="w-4 h-4" />
                      Gửi ảnh sang Zalo
                    </button>
                    <button
                      type="button"
                      disabled={!collageBlob || generatingCollage}
                      onClick={() =>
                        collageBlob &&
                        triggerBlobDownload(
                          collageBlob,
                          `pickgo-collage-${album.id.slice(0, 6)}.png`,
                        )
                      }
                      className="min-h-[48px] rounded-2xl bg-[#C9A227] hover:brightness-105 text-[#0F3D2E] text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      Lưu ảnh Collage
                    </button>
                  </div>
                </div>
              )}

              {tab === 'batch' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                    <span>Chọn tối đa 5 ảnh ({batchSelectedIds.length}/5)</span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Tải từ R2 → gửi file gốc
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 max-h-60 overflow-y-auto">
                    {photos.slice(0, 24).map((p) => {
                      const checked = batchSelectedIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            setBatchSelectedIds((prev) =>
                              prev.includes(p.id)
                                ? prev.filter((x) => x !== p.id)
                                : prev.length >= 5
                                  ? prev
                                  : [...prev, p.id],
                            )
                          }
                          className={cn(
                            'relative aspect-square rounded-xl overflow-hidden border-2',
                            checked ? 'border-[#0F3D2E]' : 'border-transparent',
                          )}
                        >
                          <SmartImage
                            src={p.url}
                            alt=""
                            className="w-full h-full"
                            imgClassName="w-full h-full object-cover"
                          />
                          <span
                            className={cn(
                              'absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold',
                              checked
                                ? 'bg-[#0F3D2E] text-white'
                                : 'bg-black/45 text-white',
                            )}
                          >
                            {checked ? '✓' : '+'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={batchSelectedIds.length === 0 || sendingBatch}
                    onClick={() => void handleSendBatchPhotos()}
                    className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {sendingBatch ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Layers className="w-4 h-4" />
                    )}
                    Gửi {batchSelectedIds.length} ảnh sang Zalo
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
