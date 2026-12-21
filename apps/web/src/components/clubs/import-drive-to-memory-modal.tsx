'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  Pause,
  RefreshCw,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { isSafeHttpUrl } from '@/lib/drive-photos/drive-url';
import { detectExternalAlbumSource } from '@/lib/drive-photos/google-photos';

export interface ExistingMemoryAlbumTarget {
  id: string;
  title: string;
  drive_folder_url?: string | null;
  photographer_name?: string | null;
  photographer_contact_url?: string | null;
}

interface ClubTournamentOption {
  id: string;
  name: string;
  start_date: string | null;
}

interface ImportDriveToMemoryModalProps {
  open: boolean;
  clubId: string;
  currentUserId: string;
  mode: 'create' | 'attach';
  album?: ExistingMemoryAlbumTarget | null;
  onClose: () => void;
  onCompleted: (albumId: string) => void | Promise<void>;
}

export function ImportDriveToMemoryModal({
  open,
  clubId,
  currentUserId,
  mode,
  album,
  onClose,
  onCompleted,
}: ImportDriveToMemoryModalProps) {
  const supabase = createClient();
  const pauseRef = useRef(false);

  const [title, setTitle] = useState('');
  const [seasonLabel, setSeasonLabel] = useState('');
  const [tournamentId, setTournamentId] = useState('');
  const [tournaments, setTournaments] = useState<ClubTournamentOption[]>([]);
  const [driveUrl, setDriveUrl] = useState('');
  const [photographerName, setPhotographerName] = useState('');
  const [photographerContactUrl, setPhotographerContactUrl] = useState('');
  const [defaultCategory, setDefaultCategory] = useState('general');

  const [syncing, setSyncing] = useState(false);
  const [stageText, setStageText] = useState('');
  const [progress, setProgress] = useState<{ synced: number; total: number; failed: number } | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualOnlyMsg, setManualOnlyMsg] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [createdAlbumId, setCreatedAlbumId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setManualOnlyMsg(null);
    setDoneMsg(null);
    setProgress(null);
    setStageText('');
    setCreatedAlbumId(null);
    pauseRef.current = false;

    if (mode === 'attach' && album) {
      setTitle(album.title);
      setDriveUrl(album.drive_folder_url ?? '');
      setPhotographerName(album.photographer_name ?? '');
      setPhotographerContactUrl(album.photographer_contact_url ?? '');
    } else {
      setTitle('');
      setSeasonLabel('');
      setTournamentId('');
      setDriveUrl('');
      setPhotographerName('');
      setPhotographerContactUrl('');
      setDefaultCategory('general');
    }
  }, [open, mode, album]);

  useEffect(() => {
    if (!open || mode !== 'create') return;
    let active = true;
    supabase
      .from('tournaments')
      .select('id, name, start_date')
      .eq('club_id', clubId)
      .is('deleted_at', null)
      .order('start_date', { ascending: false })
      .limit(25)
      .then(({ data }) => {
        if (!active) return;
        setTournaments((data ?? []) as ClubTournamentOption[]);
      });
    return () => {
      active = false;
    };
  }, [open, mode, clubId, supabase]);

  if (!open) return null;

  const detectedSource = driveUrl.trim() ? detectExternalAlbumSource(driveUrl) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setManualOnlyMsg(null);
    setDoneMsg(null);

    if (mode === 'create' && !title.trim()) {
      setErrorMsg('Vui lòng nhập tên Album.');
      return;
    }

    const rawDrive = driveUrl.trim();
    const detected = detectExternalAlbumSource(rawDrive);
    if (!detected) {
      setErrorMsg(
        'Link không hợp lệ. Hỗ trợ thư mục Google Drive hoặc album chia sẻ Google Photos (photos.app.goo.gl / photos.google.com/share/...).',
      );
      return;
    }

    const cleanContact = photographerContactUrl.trim();
    if (cleanContact && !isSafeHttpUrl(cleanContact)) {
      setErrorMsg('Link liên hệ thợ chụp ảnh phải bắt đầu bằng https:// hoặc http://');
      return;
    }

    pauseRef.current = false;
    setSyncing(true);

    try {
      let targetAlbumId = mode === 'attach' && album ? album.id : '';

      if (mode === 'create') {
        const selectedTournament = tournaments.find((t) => t.id === tournamentId);
        if (createdAlbumId) {
          // Reuse already-created album when retrying after a failed scan
          targetAlbumId = createdAlbumId;
          setStageText('Đang cập nhật thông tin Album đã tạo...');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (supabase as any)
            .from('memory_albums')
            .update({
              tournament_id: tournamentId || null,
              season_label: seasonLabel.trim() || null,
              title: title.trim(),
              source_provider: detected.provider,
              drive_folder_url: detected.normalizedUrl,
              drive_folder_id: detected.provider === 'google_drive' ? detected.folderId : null,
              photographer_name: photographerName.trim() || null,
              photographer_contact_url: cleanContact || null,
            })
            .eq('id', createdAlbumId)
            .eq('club_id', clubId);
        } else {
          setStageText('Đang khởi tạo Album trong Bảo tàng...');
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: created, error: createErr } = await (supabase as any)
            .from('memory_albums')
            .insert({
              club_id: clubId,
              tournament_id: tournamentId || null,
              season_label: seasonLabel.trim() || null,
              title: title.trim(),
              event_date: selectedTournament?.start_date || new Date().toISOString().slice(0, 10),
              source_provider: detected.provider,
              drive_folder_url: detected.normalizedUrl,
              drive_folder_id: detected.provider === 'google_drive' ? detected.folderId : null,
              photographer_name: photographerName.trim() || null,
              photographer_contact_url: cleanContact || null,
              created_by: currentUserId,
            })
            .select('id')
            .single();

          if (createErr || !created?.id) {
            throw new Error(createErr?.message || 'Không thể tạo Album Bảo tàng mới.');
          }
          targetAlbumId = created.id as string;
          setCreatedAlbumId(targetAlbumId);
        }
      }

      // Phase 1: Scan Google Drive folder
      setStageText(
        detected.provider === 'google_photos'
          ? 'Bước 1/2: Đang quét album Google Photos...'
          : 'Bước 1/2: Đang quét thư mục Google Drive...',
      );
      const scanRes = await fetch(
        `/api/clubs/${clubId}/memories/albums/${targetAlbumId}/drive-sync-scan`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            driveFolderUrl: rawDrive,
            photographerName: photographerName.trim() || null,
            photographerContactUrl: cleanContact || null,
            defaultCategory,
          }),
        },
      );
      const scanJson = (await scanRes.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        savedLinkOnly?: boolean;
        message?: string;
        totalDiscoveredCount?: number;
        syncedThumbsCount?: number;
        remainingPending?: number;
      };

      if (!scanRes.ok) {
        throw new Error(scanJson.message || 'Quét thư mục Google Drive thất bại.');
      }

      if (scanJson.savedLinkOnly || scanJson.code === 'DRIVE_API_KEY_MISSING') {
        setManualOnlyMsg(
          scanJson.message ||
            'Chưa cấu hình GOOGLE_DRIVE_API_KEY trên máy chủ. Đã lưu sẵn link Drive trên đầu Album.',
        );
        await onCompleted(targetAlbumId);
        return;
      }

      const initialTotal = Number(scanJson.totalDiscoveredCount ?? 0);
      const initialSynced = Number(scanJson.syncedThumbsCount ?? 0);
      setProgress({ synced: initialSynced, total: initialTotal, failed: 0 });

      if (Number(scanJson.remainingPending ?? 0) === 0) {
        setDoneMsg(
          initialTotal === 0
            ? 'Thư mục Drive không có ảnh mới nào.'
            : `Đã đồng bộ xong toàn bộ ${initialSynced}/${initialTotal} ảnh (không có ảnh trùng mới).`,
        );
        await onCompleted(targetAlbumId);
        return;
      }

      // Phase 2: Chunked WebP thumbnail worker (18 per batch)
      let round = 0;
      let latestSynced = initialSynced;
      let latestTotal = initialTotal;
      let latestFailed = 0;

      while (!pauseRef.current && round < 120) {
        round += 1;
        const pct = latestTotal > 0 ? Math.min(100, Math.round((latestSynced / latestTotal) * 100)) : 0;
        setStageText(
          `Đang nén thumbnail: ${latestSynced} / ${latestTotal} ảnh (${pct}%) — lô ${round}`,
        );

        const thumbRes = await fetch(
          `/api/clubs/${clubId}/memories/albums/${targetAlbumId}/drive-sync-thumbs`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ batchSize: 18, retryFailed: false }),
          },
        );
        const thumbJson = (await thumbRes.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          processed?: number;
          remainingPending?: number;
          syncedThumbsCount?: number;
          totalDiscoveredCount?: number;
          failedCount?: number;
        };

        if (!thumbRes.ok) {
          throw new Error(thumbJson.message || 'Đồng bộ thumbnail lên R2 thất bại.');
        }

        latestSynced = Number(thumbJson.syncedThumbsCount ?? latestSynced);
        latestTotal = Number(thumbJson.totalDiscoveredCount ?? latestTotal);
        latestFailed = Number(thumbJson.failedCount ?? latestFailed);
        setProgress({ synced: latestSynced, total: latestTotal, failed: latestFailed });

        if (Number(thumbJson.remainingPending ?? 0) === 0 || Number(thumbJson.processed ?? 0) === 0) {
          break;
        }
      }

      if (pauseRef.current) {
        setDoneMsg(
          `Đã tạm dừng ở ${latestSynced}/${latestTotal} ảnh. Bạn có thể bấm "Đồng bộ ảnh mới từ Drive" để chạy tiếp.`,
        );
      } else if (latestFailed > 0) {
        setDoneMsg(
          `Hoàn tất ${latestSynced}/${latestTotal} ảnh (${latestFailed} ảnh lỗi có thể bấm Thử lại).`,
        );
      } else {
        setDoneMsg(`Đã đồng bộ xong ${latestSynced}/${latestTotal} ảnh vào Bảo tàng Kỷ niệm!`);
      }

      await onCompleted(targetAlbumId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Có lỗi xảy ra khi đồng bộ Google Drive.');
    } finally {
      setSyncing(false);
      setStageText('');
    }
  };

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.synced / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={() => {
        if (!syncing) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Nhập ảnh từ Google Drive vào Bảo tàng"
    >
      <div
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#F8FAFC] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
              <FolderOpen className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                {mode === 'create'
                  ? 'Tạo Album Bảo tàng từ Drive / Google Photos'
                  : 'Nhập / Đồng bộ từ Drive / Google Photos'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Ảnh gốc HD giữ ở nguồn · Thumbnail WebP siêu nhẹ lưu R2
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-slate-100 disabled:opacity-40"
          >
            <X className="h-5 w-5 text-slate-600" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
          {mode === 'create' && (
            <>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Tên Album *</label>
                <input
                  type="text"
                  required
                  disabled={syncing}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: 5H Dawn Cup – Christmas 2026 hoặc Tiệc Gala Cuối Năm"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Thời gian / Mùa giải
                  </label>
                  <input
                    type="text"
                    disabled={syncing}
                    value={seasonLabel}
                    onChange={(e) => setSeasonLabel(e.target.value)}
                    placeholder="VD: Đông 2026"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">
                    Liên kết Giải đấu (tùy chọn)
                  </label>
                  <select
                    disabled={syncing}
                    value={tournamentId}
                    onChange={(e) => setTournamentId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
                  >
                    <option value="">Không liên kết giải</option>
                    {tournaments.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              Link thư mục Google Drive hoặc Album Google Photos *
            </label>
            <input
              type="url"
              required
              disabled={syncing}
              value={driveUrl}
              onChange={(e) => setDriveUrl(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/... hoặc https://photos.app.goo.gl/..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F3D2E] focus:border-[#0F3D2E] focus:outline-none"
            />
            <p className="text-[11px] text-slate-500">
              Bật chia sẻ: <strong>Bất kỳ ai có đường liên kết đều xem được</strong>.
            </p>
            {driveUrl.trim() && (
              <p
                className={`text-[11px] font-semibold ${
                  detectedSource ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {detectedSource?.provider === 'google_drive'
                  ? `✓ Đã nhận diện thư mục Google Drive: ${detectedSource.folderId.slice(0, 14)}…`
                  : detectedSource?.provider === 'google_photos'
                    ? '✓ Đã nhận diện Album Google Photos (sẽ kéo ảnh thu nhỏ WebP về R2)'
                    : '✕ Chưa nhận diện được link Google Drive folder hoặc album Google Photos hợp lệ'}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-700">
                Tên thợ chụp ảnh / Studio
              </label>
              <input
                type="text"
                disabled={syncing}
                value={photographerName}
                onChange={(e) => setPhotographerName(e.target.value)}
                placeholder="VD: Studio Thể Thao 5H"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-700">
                Link liên hệ (tùy chọn)
              </label>
              <input
                type="url"
                disabled={syncing}
                value={photographerContactUrl}
                onChange={(e) => setPhotographerContactUrl(e.target.value)}
                placeholder="https://facebook.com/..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              Hạng mục mặc định (ảnh nằm ở thư mục gốc)
            </label>
            <select
              disabled={syncing}
              value={defaultCategory}
              onChange={(e) => setDefaultCategory(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-[#0F172A] focus:border-[#0F3D2E] focus:outline-none"
            >
              <option value="general">📷 Đời thường / Tổng hợp</option>
              <option value="match">🎾 Thi đấu</option>
              <option value="podium">🏆 Podium / Trao giải</option>
              <option value="gala">🥂 Gala / Giao lưu</option>
              <option value="highlight">✨ Khoảnh khắc nổi bật</option>
            </select>
          </div>

          {progress && (
            <div className="rounded-2xl border border-[#C9A227]/40 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[#0F3D2E] tabular-nums">
                <span>
                  Đang nén thumbnail: {progress.synced} / {progress.total} ảnh ({progressPct}%)
                </span>
                {progress.failed > 0 && (
                  <span className="text-rose-600">{progress.failed} lỗi</span>
                )}
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0F3D2E] to-[#C9A227] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {syncing && stageText && (
                <p className="text-[11px] font-medium text-slate-600 flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F3D2E]" />
                  {stageText}
                </p>
              )}
            </div>
          )}

          {manualOnlyMsg && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <p>{manualOnlyMsg}</p>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {errorMsg}
            </div>
          )}

          {doneMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
              <p>{doneMsg}</p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            {syncing ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  pauseRef.current = true;
                }}
                className="min-h-[48px] flex-1 rounded-xl border-amber-300 text-amber-800 text-sm font-bold"
              >
                <Pause className="h-4 w-4" />
                Tạm dừng
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  className="min-h-[48px] rounded-xl px-4 text-sm font-bold"
                >
                  {doneMsg || manualOnlyMsg ? 'Đóng' : 'Hủy'}
                </Button>
                <Button
                  type="submit"
                  className="min-h-[48px] flex-1 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
                >
                  <RefreshCw className="h-4 w-4" />
                  {mode === 'create' ? 'Tạo Album & Đồng bộ ảnh' : 'Lưu & Đồng bộ ảnh'}
                </Button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
