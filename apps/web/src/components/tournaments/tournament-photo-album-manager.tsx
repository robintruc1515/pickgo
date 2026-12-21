'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Image as ImageIcon,
  Landmark,
  Loader2,
  Pause,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { SmartImage } from '@/components/ui/smart-image';
import { Button } from '@/components/ui/button';
import {
  isSafeHttpUrl,
  parseGoogleDriveFolderId,
} from '@/lib/drive-photos/drive-url';
import type {
  TournamentPhotoAlbumSummary,
  TournamentPhotoItem,
} from '@/lib/drive-photos/types';

const CurateAlbumToClubVaultModal = dynamic(
  () =>
    import('./curate-album-to-club-vault-modal').then(
      (m) => m.CurateAlbumToClubVaultModal,
    ),
  { ssr: false },
);

interface TournamentPhotoAlbumManagerProps {
  tournamentId: string;
  tournamentSlug: string;
}

const SYNC_STATUS_LABEL: Record<string, { label: string; className: string }> = {
  idle: { label: 'Chưa đồng bộ', className: 'bg-slate-100 text-slate-600' },
  scanning: { label: 'Đang quét Drive…', className: 'bg-sky-50 text-sky-700' },
  syncing_thumbs: { label: 'Đang nén WebP…', className: 'bg-amber-50 text-amber-800' },
  synced: { label: 'Đã đồng bộ', className: 'bg-emerald-50 text-emerald-700' },
  partial: { label: 'Còn ảnh lỗi', className: 'bg-amber-50 text-amber-800' },
  error: { label: 'Lỗi đồng bộ', className: 'bg-rose-50 text-rose-700' },
};

export function TournamentPhotoAlbumManager({
  tournamentId,
  tournamentSlug,
}: TournamentPhotoAlbumManagerProps) {
  const supabase = createClient();
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setNotice({ text, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setNotice(null), 4000);
  }, []);
  const [albums, setAlbums] = useState<TournamentPhotoAlbumSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [title, setTitle] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [photographerName, setPhotographerName] = useState('');
  const [photographerUrl, setPhotographerUrl] = useState('');
  const [isPublished, setIsPublished] = useState(true);
  const [creating, setCreating] = useState(false);

  // Sync state
  const [activeSyncAlbumId, setActiveSyncAlbumId] = useState<string | null>(null);
  const [syncStageText, setSyncStageText] = useState('');
  const [driveKeyMissingMsg, setDriveKeyMissingMsg] = useState<string | null>(null);
  const pauseRef = useRef(false);

  // Photo management drawer per album
  const [expandedAlbumId, setExpandedAlbumId] = useState<string | null>(null);
  const [albumPhotos, setAlbumPhotos] = useState<Record<string, TournamentPhotoItem[]>>({});
  const [loadingPhotosId, setLoadingPhotosId] = useState<string | null>(null);
  const [uploadingManualId, setUploadingManualId] = useState<string | null>(null);
  const [confirmDeleteAlbumId, setConfirmDeleteAlbumId] = useState<string | null>(null);
  const [deletingAlbumId, setDeletingAlbumId] = useState<string | null>(null);
  const [curateTargetAlbum, setCurateTargetAlbum] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const detectedFolderId = driveUrl.trim() ? parseGoogleDriveFolderId(driveUrl) : null;

  const loadAlbums = useCallback(async () => {
    setLoading(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('tournament_photo_albums')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false });
      if (error) throw error;
      setAlbums((data ?? []) as TournamentPhotoAlbumSummary[]);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không tải được danh sách album ảnh.', 'error');
    } finally {
      setLoading(false);
    }
  }, [supabase, tournamentId]);

  useEffect(() => {
    void loadAlbums();
  }, [loadAlbums]);

  const loadAlbumPhotos = useCallback(
    async (albumId: string) => {
      setLoadingPhotosId(albumId);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any)
          .from('tournament_photos')
          .select('*')
          .eq('album_id', albumId)
          .eq('tournament_id', tournamentId)
          .order('is_featured', { ascending: false })
          .order('taken_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .limit(60);
        if (error) throw error;
        setAlbumPhotos((prev) => ({ ...prev, [albumId]: (data ?? []) as TournamentPhotoItem[] }));
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Không tải được ảnh trong album.', 'error');
      } finally {
        setLoadingPhotosId(null);
      }
    },
    [supabase, tournamentId],
  );

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast('Vui lòng nhập tên album ảnh.', 'error');
      return;
    }
    const rawDrive = driveUrl.trim();
    const folderId = rawDrive ? parseGoogleDriveFolderId(rawDrive) : null;
    if (rawDrive && !folderId) {
      toast('Link thư mục Google Drive không hợp lệ (chỉ hỗ trợ link folder, không phải file lẻ).', 'error');
      return;
    }

    const cleanPhotoUrl = photographerUrl.trim();
    if (cleanPhotoUrl && !isSafeHttpUrl(cleanPhotoUrl)) {
      toast('Link nhiếp ảnh gia phải bắt đầu bằng https:// hoặc http://', 'error');
      return;
    }

    setCreating(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('tournament_photo_albums')
        .insert({
          tournament_id: tournamentId,
          title: cleanTitle,
          photographer_name: photographerName.trim() || null,
          photographer_url: cleanPhotoUrl || null,
          drive_folder_id: folderId,
          drive_folder_url: rawDrive || null,
          source_mode: folderId ? 'hybrid_drive' : 'manual_r2',
          sync_status: 'idle',
          is_published: isPublished,
          created_by: user?.id ?? null,
        })
        .select('*')
        .single();

      if (error) throw error;

      toast('Đã tạo album ảnh giải đấu!', 'success');
      setTitle('');
      setDriveUrl('');
      setPhotographerName('');
      setPhotographerUrl('');
      setShowCreateForm(false);
      setAlbums((prev) => [data as TournamentPhotoAlbumSummary, ...prev]);

      // Start initial sync immediately if a Google Drive folder was linked
      if (folderId && data?.id) {
        void handleStartSync(data.id as string, { retryFailed: false });
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể tạo album ảnh.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleStartSync = async (
    albumId: string,
    opts: { retryFailed?: boolean; skipScan?: boolean } = {},
  ) => {
    if (activeSyncAlbumId) return;
    pauseRef.current = false;
    setActiveSyncAlbumId(albumId);
    setDriveKeyMissingMsg(null);

    try {
      if (!opts.skipScan) {
        setSyncStageText('Bước 1/2: Đang quét cấu trúc thư mục Google Drive…');
        const scanRes = await fetch(`/api/tournaments/${tournamentId}/photo-albums/sync-scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ albumId }),
        });
        const scanJson = (await scanRes.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
          scannedFiles?: number;
        };
        if (!scanRes.ok) {
          if (scanJson.error === 'DRIVE_API_KEY_MISSING') {
            setDriveKeyMissingMsg(
              scanJson.message ||
                'Chưa cấu hình GOOGLE_DRIVE_API_KEY trên máy chủ. Bạn vẫn có thể tải ảnh nổi bật thủ công bên dưới.',
            );
            return;
          }
          throw new Error(scanJson.message || 'Quét thư mục Google Drive thất bại.');
        }
        toast(`Đã quét ${scanJson.scannedFiles ?? 0} ảnh từ Google Drive`, 'success');
        await loadAlbums();
      }

      // Phase 2: chunked thumbnail optimization & upload to R2
      let round = 0;
      while (!pauseRef.current && round < 120) {
        round += 1;
        setSyncStageText(`Bước 2/2: Đang tối ưu & lưu WebP lên R2 (lô ${round})…`);
        const thumbRes = await fetch(`/api/tournaments/${tournamentId}/photo-albums/sync-thumbs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            albumId,
            batchSize: 15,
            retryFailed: Boolean(opts.retryFailed && round === 1),
          }),
        });
        const thumbJson = (await thumbRes.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          processed?: number;
          succeeded?: number;
          failed?: number;
          done?: boolean;
          counts?: Partial<TournamentPhotoAlbumSummary>;
        };
        if (!thumbRes.ok) {
          throw new Error(thumbJson.message || 'Đồng bộ ảnh thu nhỏ thất bại.');
        }

        if (thumbJson.counts) {
          setAlbums((prev) =>
            prev.map((a) =>
              a.id === albumId
                ? {
                    ...a,
                    total_files_found:
                      Number(thumbJson.counts?.total_files_found ?? a.total_files_found),
                    synced_count: Number(thumbJson.counts?.synced_count ?? a.synced_count),
                    failed_count: Number(thumbJson.counts?.failed_count ?? a.failed_count),
                    sync_status: thumbJson.counts?.sync_status ?? a.sync_status,
                    cover_photo_id: thumbJson.counts?.cover_photo_id ?? a.cover_photo_id,
                    cover_thumbnail_url:
                      thumbJson.counts?.cover_thumbnail_url ?? a.cover_thumbnail_url,
                  }
                : a,
            ),
          );
        }

        if (thumbJson.done || (thumbJson.processed ?? 0) === 0) {
          break;
        }
      }

      if (pauseRef.current) {
        toast('Đã tạm dừng đồng bộ. Bạn có thể bấm "Đồng bộ tiếp" bất cứ lúc nào.', 'info');
      } else {
        toast('Hoàn tất đồng bộ album ảnh giải đấu!', 'success');
      }
      await loadAlbums();
      if (expandedAlbumId === albumId) {
        await loadAlbumPhotos(albumId);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Đồng bộ album thất bại.', 'error');
      await loadAlbums();
    } finally {
      setActiveSyncAlbumId(null);
      setSyncStageText('');
    }
  };

  const handleManualUpload = async (albumId: string, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadingManualId(albumId);
    let okCount = 0;

    try {
      for (const file of Array.from(fileList).slice(0, 10)) {
        if (!file.type.startsWith('image/')) continue;
        const presignRes = await fetch('/api/media/presign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope: 'public-assets',
            folder: `tournament-photos/${tournamentId}/${albumId}`,
            contentType: file.type,
            fileSize: file.size,
            suffix: 'hl',
          }),
        });
        const presignJson = (await presignRes.json().catch(() => ({}))) as {
          uploadUrl?: string;
          storagePath?: string;
          publicUrl?: string;
          headers?: Record<string, string>;
          message?: string;
        };
        if (!presignRes.ok || !presignJson.uploadUrl || !presignJson.storagePath) {
          throw new Error(presignJson.message || 'Không khởi tạo được link tải ảnh lên R2.');
        }

        const putRes = await fetch(presignJson.uploadUrl, {
          method: 'PUT',
          headers: presignJson.headers ?? { 'Content-Type': file.type },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Tải ảnh ${file.name} lên R2 thất bại.`);
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: insertErr } = await (supabase as any).from('tournament_photos').insert({
          album_id: albumId,
          tournament_id: tournamentId,
          source_type: 'manual_highlight',
          category: 'general',
          file_name: file.name,
          mime_type: file.type,
          file_size_bytes: file.size,
          r2_thumbnail_path: presignJson.storagePath,
          r2_thumbnail_url: presignJson.publicUrl ?? null,
          sync_status: 'synced',
          is_featured: true,
        });
        if (insertErr) throw insertErr;
        okCount += 1;
      }

      if (okCount > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase as any).rpc('refresh_tournament_album_counts', { p_album_id: albumId });
        toast(`Đã tải ${okCount} ảnh nổi bật lên album!`, 'success');
        await loadAlbums();
        if (expandedAlbumId === albumId) {
          await loadAlbumPhotos(albumId);
        }
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Tải ảnh thủ công thất bại.', 'error');
    } finally {
      setUploadingManualId(null);
    }
  };

  const handleTogglePhotoFlag = async (
    albumId: string,
    photo: TournamentPhotoItem,
    field: 'is_featured' | 'is_hidden',
  ) => {
    const nextVal = !photo[field];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from('tournament_photos')
      .update({ [field]: nextVal, updated_at: new Date().toISOString() })
      .eq('id', photo.id);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    setAlbumPhotos((prev) => ({
      ...prev,
      [albumId]: (prev[albumId] ?? []).map((p) =>
        p.id === photo.id ? { ...p, [field]: nextVal } : p,
      ),
    }));
  };

  const handleSetAlbumCover = async (albumId: string, photo: TournamentPhotoItem) => {
    const coverPath = photo.r2_thumbnail_path || photo.r2_thumbnail_url;
    if (!coverPath) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any)
      .from('tournament_photo_albums')
      .update({
        cover_photo_id: photo.id,
        cover_thumbnail_url: coverPath,
        updated_at: new Date().toISOString(),
      })
      .eq('id', albumId);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    setAlbums((prev) =>
      prev.map((a) =>
        a.id === albumId
          ? { ...a, cover_photo_id: photo.id, cover_thumbnail_url: coverPath }
          : a,
      ),
    );
    toast('Đã đặt làm ảnh bìa album!', 'success');
  };

  const handleDeleteAlbum = async (albumId: string) => {
    setDeletingAlbumId(albumId);
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/photo-albums/${albumId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Không thể xóa album.');
      setAlbums((prev) => prev.filter((a) => a.id !== albumId));
      setConfirmDeleteAlbumId(null);
      if (expandedAlbumId === albumId) setExpandedAlbumId(null);
      toast('Đã xóa album ảnh và dọn dữ liệu thumbnail.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Xóa album thất bại.', 'error');
    } finally {
      setDeletingAlbumId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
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
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
            <Camera className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-extrabold text-[#0F172A]">
              Album ảnh giải đấu (Google Drive + R2)
            </h3>
            <p className="text-xs text-slate-500">
              Ảnh gốc HD giữ trên Drive · Thumbnail WebP siêu nhẹ lưu trên PickGo
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/live/${tournamentSlug}?tab=photos`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Xem trang Ảnh
          </a>
          <Button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold px-3.5"
          >
            <FolderPlus className="h-4 w-4" />
            {showCreateForm ? 'Đóng form' : 'Thêm Album'}
          </Button>
        </div>
      </div>

      {driveKeyMissingMsg && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <div className="space-y-1">
            <p className="font-bold">Chế độ dự phòng (chưa có GOOGLE_DRIVE_API_KEY)</p>
            <p>{driveKeyMissingMsg}</p>
          </div>
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleCreateAlbum}
          className="rounded-2xl border border-[#C9A227]/40 bg-[#F8FAFC] p-3.5 space-y-3"
        >
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">Tên album *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Ngày thi đấu chính thức 20/12"
              required
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              Link thư mục Google Drive (bỏ trống nếu chỉ tải ảnh thủ công)
            </label>
            <input
              type="url"
              value={driveUrl}
              onChange={(e) => setDriveUrl(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
            />
            {driveUrl.trim() && (
              <p
                className={`text-[11px] font-semibold ${
                  detectedFolderId ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {detectedFolderId
                  ? `✓ Đã nhận diện thư mục Drive: ${detectedFolderId.slice(0, 12)}…`
                  : '✕ Chưa nhận diện được ID thư mục (hãy dán link folder được chia sẻ công khai)'}
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-700">Nhiếp ảnh gia / Studio</label>
              <input
                type="text"
                value={photographerName}
                onChange={(e) => setPhotographerName(e.target.value)}
                placeholder="VD: Studio Thể Thao 5H"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-700">Link Facebook / Web thợ ảnh</label>
              <input
                type="url"
                value={photographerUrl}
                onChange={(e) => setPhotographerUrl(e.target.value)}
                placeholder="https://facebook.com/..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
              className="h-4 w-4 rounded accent-[#0F3D2E]"
            />
            Hiển thị công khai trên trang Live giải đấu ngay khi có ảnh
          </label>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCreateForm(false)}
              className="min-h-[44px] rounded-xl text-xs font-bold"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={creating}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold px-4"
            >
              {creating && <Loader2 className="h-4 w-4 animate-spin" />}
              Lưu &amp; Tạo Album
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-6 text-slate-500 text-xs gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Đang tải danh sách album…
        </div>
      ) : albums.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-1.5">
          <ImageIcon className="h-7 w-7 mx-auto text-slate-400" />
          <p className="text-sm font-bold text-slate-700">Chưa có album ảnh nào</p>
          <p className="text-xs text-slate-500">
            Dán link thư mục Google Drive của thợ chụp ảnh để tạo album HD &amp; tự động nén WebP siêu nhẹ.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {albums.map((album) => {
            const statusMeta = SYNC_STATUS_LABEL[album.sync_status] ?? SYNC_STATUS_LABEL.idle;
            const isSyncing = activeSyncAlbumId === album.id;
            const pct =
              album.total_files_found > 0
                ? Math.min(100, Math.round((album.synced_count / album.total_files_found) * 100))
                : 0;
            const pendingCount = Math.max(
              0,
              album.total_files_found - album.synced_count - album.failed_count,
            );
            const isExpanded = expandedAlbumId === album.id;
            const photos = albumPhotos[album.id] ?? [];

            return (
              <div
                key={album.id}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                    {album.cover_thumbnail_url ? (
                      <SmartImage
                        src={album.cover_thumbnail_url}
                        aspectRatio="1/1"
                        alt={album.title}
                        className="h-full w-full"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-400">
                        <Camera className="h-6 w-6" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="text-sm font-extrabold text-[#0F172A] truncate">
                        {album.title}
                      </h4>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Đã đồng bộ <strong>{album.synced_count}</strong>/{album.total_files_found} ảnh
                      {album.failed_count > 0 ? ` · ${album.failed_count} lỗi` : ''}
                      {album.photographer_name ? ` · ${album.photographer_name}` : ''}
                    </p>
                    {album.sync_error && (
                      <p className="text-[11px] font-medium text-rose-600">{album.sync_error}</p>
                    )}
                  </div>
                </div>

                {(isSyncing || album.total_files_found > 0) && (
                  <div className="space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0F3D2E] to-[#C9A227] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {isSyncing && syncStageText && (
                      <p className="text-[11px] font-semibold text-[#0F3D2E] flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {syncStageText}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {album.drive_folder_id &&
                    (isSyncing ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          pauseRef.current = true;
                        }}
                        className="min-h-[40px] rounded-xl text-xs font-bold border-amber-300 text-amber-800"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Tạm dừng
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          onClick={() => void handleStartSync(album.id)}
                          disabled={Boolean(activeSyncAlbumId)}
                          className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {album.synced_count > 0 ? 'Quét ảnh mới' : 'Đồng bộ từ Drive'}
                        </Button>
                        {pendingCount > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void handleStartSync(album.id, { skipScan: true })}
                            disabled={Boolean(activeSyncAlbumId)}
                            className="min-h-[40px] rounded-xl text-xs font-bold border-[#C9A227] text-[#0F3D2E]"
                          >
                            Đồng bộ tiếp ({pendingCount})
                          </Button>
                        )}
                        {album.failed_count > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              void handleStartSync(album.id, { skipScan: true, retryFailed: true })
                            }
                            disabled={Boolean(activeSyncAlbumId)}
                            className="min-h-[40px] rounded-xl text-xs font-bold border-rose-300 text-rose-700"
                          >
                            Thử lại lỗi ({album.failed_count})
                          </Button>
                        )}
                      </>
                    ))}

                  <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">
                    {uploadingManualId === album.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    Tải ảnh nổi bật
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={uploadingManualId === album.id}
                      onChange={(e) => {
                        void handleManualUpload(album.id, e.target.files);
                        e.currentTarget.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (isExpanded) {
                        setExpandedAlbumId(null);
                      } else {
                        setExpandedAlbumId(album.id);
                        void loadAlbumPhotos(album.id);
                      }
                    }}
                    className="min-h-[40px] rounded-xl text-xs font-bold"
                  >
                    {isExpanded ? 'Thu gọn ảnh' : 'Quản lý ảnh'}
                  </Button>

                  {(album.synced_count > 0 || album.is_published) && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setCurateTargetAlbum({ id: album.id, title: album.title })
                      }
                      className="min-h-[40px] rounded-xl text-xs font-bold border-[#C9A227]/60 bg-amber-50/60 text-[#0F3D2E] hover:bg-amber-100"
                    >
                      <Landmark className="h-3.5 w-3.5 text-[#C9A227]" />
                      Đưa vào Bảo tàng CLB
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmDeleteAlbumId(album.id)}
                    className="min-h-[40px] rounded-xl text-xs font-bold border-rose-200 text-rose-600 hover:bg-rose-50 ml-auto"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xóa
                  </Button>
                </div>

                {confirmDeleteAlbumId === album.id && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-rose-800">
                      Xóa album &ldquo;{album.title}&rdquo; và toàn bộ thumbnail trên PickGo? (Ảnh gốc Drive vẫn an toàn.)
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmDeleteAlbumId(null)}
                        className="min-h-[36px] rounded-lg text-xs font-bold"
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        disabled={deletingAlbumId === album.id}
                        onClick={() => void handleDeleteAlbum(album.id)}
                        className="min-h-[36px] rounded-lg bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-bold"
                      >
                        {deletingAlbumId === album.id && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Xác nhận xóa
                      </Button>
                    </div>
                  </div>
                )}

                {isExpanded && (
                  <div className="border-t border-slate-100 pt-3 space-y-2.5">
                    {loadingPhotosId === album.id ? (
                      <div className="flex items-center justify-center py-6 text-xs text-slate-500 gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Đang tải ảnh…
                      </div>
                    ) : photos.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-4">
                        Chưa có ảnh nào trong album này.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                        {photos.map((photo) => {
                          const isCover = album.cover_photo_id === photo.id;
                          return (
                            <div
                              key={photo.id}
                              className={`rounded-xl border overflow-hidden bg-slate-50 ${
                                photo.is_hidden ? 'opacity-50 border-slate-300' : 'border-slate-200'
                              }`}
                            >
                              <div className="relative aspect-square">
                                <SmartImage
                                  src={photo.r2_thumbnail_path || photo.r2_thumbnail_url}
                                  aspectRatio="1/1"
                                  alt={photo.file_name ?? ''}
                                  className="h-full w-full"
                                />
                                {photo.is_featured && (
                                  <span className="absolute top-1 left-1 rounded-full bg-[#C9A227] px-1.5 py-0.5 text-[9px] font-extrabold text-[#0F3D2E]">
                                    ★ Nổi bật
                                  </span>
                                )}
                                {isCover && (
                                  <span className="absolute bottom-1 left-1 rounded-full bg-[#0F3D2E]/90 px-1.5 py-0.5 text-[9px] font-bold text-white flex items-center gap-0.5">
                                    <CheckCircle2 className="h-2.5 w-2.5" /> Bìa
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-3 divide-x divide-slate-200 bg-white">
                                <button
                                  type="button"
                                  title="Đánh dấu Nổi bật"
                                  onClick={() => void handleTogglePhotoFlag(album.id, photo, 'is_featured')}
                                  className={`min-h-[36px] flex items-center justify-center ${
                                    photo.is_featured ? 'text-[#C9A227] bg-amber-50' : 'text-slate-500'
                                  }`}
                                >
                                  <Star className="h-3.5 w-3.5" fill={photo.is_featured ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                  type="button"
                                  title="Đặt làm ảnh bìa album"
                                  onClick={() => void handleSetAlbumCover(album.id, photo)}
                                  className={`min-h-[36px] flex items-center justify-center text-[10px] font-bold ${
                                    isCover ? 'text-[#0F3D2E] bg-emerald-50' : 'text-slate-500'
                                  }`}
                                >
                                  Bìa
                                </button>
                                <button
                                  type="button"
                                  title={photo.is_hidden ? 'Hiện ảnh' : 'Ẩn ảnh'}
                                  onClick={() => void handleTogglePhotoFlag(album.id, photo, 'is_hidden')}
                                  className={`min-h-[36px] flex items-center justify-center ${
                                    photo.is_hidden ? 'text-rose-600 bg-rose-50' : 'text-slate-500'
                                  }`}
                                >
                                  {photo.is_hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {curateTargetAlbum && (
        <CurateAlbumToClubVaultModal
          open={Boolean(curateTargetAlbum)}
          sourceAlbumId={curateTargetAlbum.id}
          sourceAlbumTitle={curateTargetAlbum.title}
          onClose={() => setCurateTargetAlbum(null)}
          onCurated={() => {
            toast('Đã đưa album vào Bảo tàng CLB (không nhân bản ảnh trên R2)!', 'success');
          }}
        />
      )}
    </section>
  );
}
