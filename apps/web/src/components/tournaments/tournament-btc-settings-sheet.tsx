'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Camera,
  Check,
  Eye,
  ImagePlus,
  Loader2,
  Pencil,
  Settings,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressClubLogo } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type PlayerScoreMode = 'director_only' | 'player_submit_confirm';

interface TournamentBtcSettingsSheetProps {
  open: boolean;
  initialSection?: 'all' | 'logo';
  tournamentId: string;
  tournamentName: string;
  currentLogoUrl: string | null;
  clubLogoUrl?: string | null;
  currentScoreMode: PlayerScoreMode;
  onClose: () => void;
  onLogoUpdated: (nextLogoUrl: string | null) => void;
  onScoreModeUpdated: (nextMode: PlayerScoreMode) => void;
}

function extractTournamentLogoPath(url: string | null, tournamentId: string): string | null {
  if (!url) return null;
  const marker = `/public-assets/tournament-logos/${tournamentId}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const raw = url.slice(idx + '/public-assets/'.length);
  return raw.split('?')[0] || null;
}

function mapBtcSettingsErrorVi(msg: string): string {
  if (msg.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY') || msg.includes('row-level security')) {
    return 'Chỉ Trưởng BTC, Điều phối viên hoặc Quản trị CLB mới có quyền thay đổi thiết lập này.';
  }
  if (msg.includes('INVALID_SCORE_MODE')) {
    return 'Chế độ nhập điểm không hợp lệ.';
  }
  return `Lỗi: ${msg}`;
}

export function TournamentBtcSettingsSheet({
  open,
  initialSection = 'all',
  tournamentId,
  tournamentName,
  currentLogoUrl,
  clubLogoUrl,
  currentScoreMode,
  onClose,
  onLogoUpdated,
  onScoreModeUpdated,
}: TournamentBtcSettingsSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);

  const [scoreMode, setScoreMode] = useState<PlayerScoreMode>(currentScoreMode);
  const [modeBusy, setModeBusy] = useState(false);

  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setScoreMode(currentScoreMode);
  }, [currentScoreMode]);

  useEffect(() => {
    if (!open) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(null);
      setPreviewUrl(null);
      setConfirmRemoveLogo(false);
      setStatusMsg(null);
    }
  }, [open, previewUrl]);

  if (!open) return null;

  const effectivePreview = previewUrl ?? currentLogoUrl ?? clubLogoUrl ?? null;

  const handleFileChange = async (file: File) => {
    setStatusMsg(null);
    setConfirmRemoveLogo(false);
    try {
      const compressed = await cropAndCompressClubLogo(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(compressed);
      setPreviewUrl(URL.createObjectURL(compressed));
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể xử lý ảnh logo.',
      });
    }
  };

  const handleSaveLogo = async () => {
    if (!pendingBlob || logoBusy) return;
    setLogoBusy(true);
    setStatusMsg(null);
    try {
      const storagePath = `tournament-logos/${tournamentId}/logo-${Date.now()}.webp`;
      const { error: uploadErr } = await supabase.storage
        .from('public-assets')
        .upload(storagePath, pendingBlob, {
          contentType: 'image/webp',
          cacheControl: '31536000',
          upsert: false,
        });

      if (uploadErr) {
        throw new Error(uploadErr.message);
      }

      const { data: pub } = supabase.storage.from('public-assets').getPublicUrl(storagePath);
      const nextUrl = pub.publicUrl;

      const { error: rpcErr } = await supabase.rpc('update_tournament_logo', {
        p_tournament_id: tournamentId,
        p_logo_url: nextUrl,
      });

      if (rpcErr) {
        await supabase.storage.from('public-assets').remove([storagePath]);
        throw new Error(rpcErr.message);
      }

      const oldPath = extractTournamentLogoPath(currentLogoUrl, tournamentId);
      if (oldPath && oldPath !== storagePath) {
        void supabase.storage.from('public-assets').remove([oldPath]);
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(null);
      setPreviewUrl(null);
      onLogoUpdated(nextUrl);
      setStatusMsg({ type: 'ok', text: 'Đã cập nhật Logo giải đấu thành công!' });
      router.refresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: mapBtcSettingsErrorVi(err instanceof Error ? err.message : 'Không thể lưu logo.'),
      });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (logoBusy) return;
    setLogoBusy(true);
    setStatusMsg(null);
    try {
      const { error: rpcErr } = await supabase.rpc('update_tournament_logo', {
        p_tournament_id: tournamentId,
        p_logo_url: null,
      });
      if (rpcErr) throw new Error(rpcErr.message);

      const oldPath = extractTournamentLogoPath(currentLogoUrl, tournamentId);
      if (oldPath) {
        void supabase.storage.from('public-assets').remove([oldPath]);
      }

      setConfirmRemoveLogo(false);
      onLogoUpdated(null);
      setStatusMsg({
        type: 'ok',
        text: clubLogoUrl
          ? 'Đã gỡ logo riêng — giải đang dùng lại logo CLB.'
          : 'Đã gỡ logo giải đấu.',
      });
      router.refresh();
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: mapBtcSettingsErrorVi(err instanceof Error ? err.message : 'Không thể gỡ logo.'),
      });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleSelectScoreMode = async (nextMode: PlayerScoreMode) => {
    if (modeBusy || nextMode === scoreMode) return;
    const prevMode = scoreMode;
    setScoreMode(nextMode);
    setModeBusy(true);
    setStatusMsg(null);
    try {
      const { error } = await supabase.rpc('update_tournament_player_score_mode', {
        p_tournament_id: tournamentId,
        p_mode: nextMode,
      });
      if (error) throw new Error(error.message);

      onScoreModeUpdated(nextMode);
      setStatusMsg({
        type: 'ok',
        text:
          nextMode === 'director_only'
            ? 'Đã bật chế độ Chỉ xem — chỉ BTC & Trọng tài được nhập điểm.'
            : 'Đã bật chế độ Cho phép VĐV tự nhập điểm nháp.',
      });
      router.refresh();
    } catch (err) {
      setScoreMode(prevMode);
      setStatusMsg({
        type: 'err',
        text: mapBtcSettingsErrorVi(
          err instanceof Error ? err.message : 'Không thể cập nhật chế độ nhập điểm.',
        ),
      });
    } finally {
      setModeBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Thiết lập Ban Tổ Chức"
        className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
              {initialSection === 'logo' ? (
                <Camera className="w-4 h-4" />
              ) : (
                <Settings className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {initialSection === 'logo' ? 'Cập nhật Logo giải đấu' : 'Thiết lập Ban Tổ Chức'}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">{tournamentName}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-5">
          {statusMsg && (
            <div
              className={cn(
                'rounded-xl px-3 py-2.5 text-xs font-medium border',
                statusMsg.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                  : 'bg-rose-50 border-rose-200 text-rose-700',
              )}
            >
              {statusMsg.text}
            </div>
          )}

          {/* Khối 1: Logo giải đấu */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                1. Logo giải đấu
              </h3>
              <span className="text-[11px] text-slate-500">Tự cắt 1:1 • WebP ≤ 150KB</span>
            </div>

            <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="w-24 h-24 rounded-2xl border-2 border-[#C9A227] bg-white overflow-hidden flex items-center justify-center shrink-0 shadow-xs">
                {effectivePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={effectivePreview}
                    alt={tournamentName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Trophy className="w-9 h-9 text-[#C9A227]" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileChange(file);
                    e.target.value = '';
                  }}
                />

                {!pendingBlob ? (
                  <Button
                    type="button"
                    disabled={logoBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold"
                  >
                    <ImagePlus className="w-4 h-4 mr-1.5" />
                    Chọn ảnh logo giải
                  </Button>
                ) : (
                  <div className="space-y-1.5">
                    <Button
                      type="button"
                      disabled={logoBusy}
                      onClick={() => void handleSaveLogo()}
                      className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold"
                    >
                      {logoBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                      ) : (
                        <Check className="w-4 h-4 mr-1.5" />
                      )}
                      Lưu logo mới
                    </Button>
                    <button
                      type="button"
                      disabled={logoBusy}
                      onClick={() => {
                        if (previewUrl) URL.revokeObjectURL(previewUrl);
                        setPendingBlob(null);
                        setPreviewUrl(null);
                      }}
                      className="w-full min-h-[36px] text-xs font-medium text-slate-600 hover:text-slate-900"
                    >
                      Chọn lại ảnh khác
                    </button>
                  </div>
                )}

                {currentLogoUrl && !pendingBlob && !confirmRemoveLogo && (
                  <button
                    type="button"
                    disabled={logoBusy}
                    onClick={() => setConfirmRemoveLogo(true)}
                    className="w-full min-h-[38px] rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-[#C81E3A] text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{clubLogoUrl ? 'Gỡ logo (dùng logo CLB)' : 'Gỡ logo giải'}</span>
                  </button>
                )}

                {confirmRemoveLogo && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-2 space-y-1.5">
                    <p className="text-[11px] text-rose-900 font-medium">
                      Xác nhận gỡ logo riêng của giải?
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={logoBusy}
                        onClick={() => setConfirmRemoveLogo(false)}
                        className="min-h-[36px] text-xs bg-white"
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        disabled={logoBusy}
                        onClick={() => void handleRemoveLogo()}
                        className="min-h-[36px] text-xs bg-[#C81E3A] hover:bg-rose-700 text-white"
                      >
                        {logoBusy && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                        Xóa logo
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Khối 2: Quyền nhập điểm của VĐV */}
          {initialSection !== 'logo' && (
            <section className="space-y-2.5 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  2. Quyền nhập điểm của VĐV
                </h3>
                {modeBusy && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#0F3D2E] font-medium">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Đang lưu...
                  </span>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={modeBusy}
                  onClick={() => void handleSelectScoreMode('director_only')}
                  className={cn(
                    'w-full min-h-[56px] text-left rounded-2xl border p-3.5 transition-all flex items-start gap-3',
                    scoreMode === 'director_only'
                      ? 'border-[#0F3D2E] bg-emerald-50/70 ring-1 ring-[#0F3D2E]'
                      : 'border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  <span
                    className={cn(
                      'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                      scoreMode === 'director_only'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    <Eye className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        👁️ Chỉ xem (Khuyến nghị cho giải có Trọng tài / BTC)
                      </span>
                      {scoreMode === 'director_only' && (
                        <Check className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      VĐV và khán giả chỉ xem lịch đấu, BXH và tỷ số trực tiếp. Chỉ BTC &amp; Trọng
                      tài mới được nhập/chốt điểm.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={modeBusy}
                  onClick={() => void handleSelectScoreMode('player_submit_confirm')}
                  className={cn(
                    'w-full min-h-[56px] text-left rounded-2xl border p-3.5 transition-all flex items-start gap-3',
                    scoreMode === 'player_submit_confirm'
                      ? 'border-[#0F3D2E] bg-emerald-50/70 ring-1 ring-[#0F3D2E]'
                      : 'border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  <span
                    className={cn(
                      'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                      scoreMode === 'player_submit_confirm'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    <Pencil className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        ✏️ Cho phép VĐV tự nhập điểm (Giải nhỏ / Mini game)
                      </span>
                      {scoreMode === 'player_submit_confirm' && (
                        <Check className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      VĐV trong trận được nhập điểm nháp; đối thủ hoặc BTC xác nhận mới lưu vào BXH
                      và lịch sử đấu.
                    </p>
                  </div>
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
