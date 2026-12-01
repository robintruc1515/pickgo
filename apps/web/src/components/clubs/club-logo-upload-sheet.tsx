'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Check, ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressClubLogo } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';

interface ClubLogoUploadSheetProps {
  open: boolean;
  clubId: string;
  clubName: string;
  currentLogoUrl: string | null;
  onClose: () => void;
  onUpdated: (nextLogoUrl: string | null) => void;
  onToast?: (msg: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'PG';
}

function extractClubLogoStoragePath(url: string | null, clubId: string): string | null {
  if (!url) return null;
  const marker = `/public-assets/club-logos/${clubId}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const raw = url.slice(idx + '/public-assets/'.length);
  return raw.split('?')[0] || null;
}

export function ClubLogoUploadSheet({
  open,
  clubId,
  clubName,
  currentLogoUrl,
  onClose,
  onUpdated,
  onToast,
}: ClubLogoUploadSheetProps) {
  const supabase = createClient();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(null);
      setPreviewUrl(null);
      setConfirmRemove(false);
      setErrorMsg(null);
    }
  }, [open, previewUrl]);

  if (!open) return null;

  const displayedLogo = previewUrl ?? currentLogoUrl;

  const handleFileChange = async (file: File) => {
    setErrorMsg(null);
    setConfirmRemove(false);
    try {
      const compressed = await cropAndCompressClubLogo(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(compressed);
      setPreviewUrl(URL.createObjectURL(compressed));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xử lý ảnh logo.');
    }
  };

  const handleSaveLogo = async () => {
    if (!pendingBlob) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const storagePath = `club-logos/${clubId}/logo-${Date.now()}.webp`;
      const { error: uploadErr } = await supabase.storage
        .from('public-assets')
        .upload(storagePath, pendingBlob, {
          contentType: 'image/webp',
          cacheControl: '31536000',
          upsert: false,
        });

      if (uploadErr) {
        throw new Error(`Lỗi tải ảnh lên Storage: ${uploadErr.message}`);
      }

      const { data: pub } = supabase.storage.from('public-assets').getPublicUrl(storagePath);
      const nextUrl = pub.publicUrl;

      const { error: rpcErr } = await supabase.rpc('update_club_logo', {
        p_club_id: clubId,
        p_logo_url: nextUrl,
      });

      if (rpcErr) {
        await supabase.storage.from('public-assets').remove([storagePath]);
        throw new Error(rpcErr.message);
      }

      // Remove old logo from storage if it belongs to club-logos/<clubId>/
      const oldPath = extractClubLogoStoragePath(currentLogoUrl, clubId);
      if (oldPath && oldPath !== storagePath) {
        void supabase.storage.from('public-assets').remove([oldPath]);
      }

      onUpdated(nextUrl);
      onToast?.('Đã cập nhật Logo CLB thành công!');
      router.refresh();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu logo CLB.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveLogo = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const { error: rpcErr } = await supabase.rpc('update_club_logo', {
        p_club_id: clubId,
        p_logo_url: null,
      });

      if (rpcErr) {
        throw new Error(rpcErr.message);
      }

      const oldPath = extractClubLogoStoragePath(currentLogoUrl, clubId);
      if (oldPath) {
        void supabase.storage.from('public-assets').remove([oldPath]);
      }

      onUpdated(null);
      onToast?.('Đã gỡ logo CLB, chuyển về chữ viết tắt.');
      router.refresh();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể gỡ logo CLB.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-[#0F3D2E]" />
            <h2 className="text-base font-extrabold text-[#0F172A]">Cập nhật Logo CLB</h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Preview Stage (112x112px circle on Nordic Pine backdrop) */}
        <div className="flex flex-col items-center justify-center rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] py-6 px-4 text-center">
          <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-full border-[3px] border-[#C9A227] bg-[#09241B] text-3xl font-black text-[#C9A227] shadow-lg">
            {displayedLogo ? (
              <img
                src={displayedLogo}
                alt={clubName}
                className="h-full w-full object-cover"
              />
            ) : (
              <span>{getInitials(clubName)}</span>
            )}
          </div>
          <p className="mt-3 text-sm font-bold text-white truncate max-w-full">{clubName}</p>
          <p className="mt-0.5 text-xs text-emerald-100/80">
            Tự cắt vuông 1:1 (512×512px) • Nén WebP ≤ 150KB
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFileChange(f);
            e.target.value = '';
          }}
        />

        {errorMsg && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 space-y-2.5">
          {pendingBlob ? (
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[48px] rounded-xl border-slate-300 text-sm font-semibold"
              >
                Chọn ảnh khác
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveLogo()}
                className="min-h-[48px] rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
              >
                {busy ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    Đang lưu...
                  </>
                ) : (
                  <>
                    <Check className="mr-1.5 h-4 w-4 text-[#C9A227]" />
                    Lưu logo CLB
                  </>
                )}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
            >
              <ImagePlus className="mr-2 h-4 w-4 text-[#C9A227]" />
              Chọn ảnh logo mới
            </Button>
          )}

          {currentLogoUrl && !pendingBlob && (
            !confirmRemove ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmRemove(true)}
                className="min-h-[46px] w-full rounded-xl border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Gỡ logo (dùng chữ viết tắt)
              </Button>
            ) : (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                <p className="text-xs font-semibold text-slate-700 text-center">
                  Xác nhận gỡ ảnh logo và quay lại chữ viết tắt?
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmRemove(false)}
                    className="min-h-[42px] bg-white text-xs font-semibold"
                  >
                    Hủy
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveLogo()}
                    className="min-h-[42px] bg-[#C81E3A] text-xs font-bold text-white hover:bg-red-700"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Xác nhận gỡ'}
                  </Button>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
