'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  Calendar,
  Camera,
  Check,
  Clock,
  CreditCard,
  Eye,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  Settings,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressClubLogo } from '@/lib/image-compress';
import { deleteMediaAsset, resolveMediaUrl, uploadMediaToR2 } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { cn, formatDateVN } from '@/lib/utils';
import { EventScoringRulesEditor } from '@/components/tournaments/event-scoring-rules-editor';

const PvnaRulesConfigCard = dynamic(
  () =>
    import('@/components/tournaments/pvna-rules-config-card').then(
      (m) => m.PvnaRulesConfigCard,
    ),
  { ssr: false },
);
import { TournamentPaymentSettingsCard } from '@/components/tournaments/tournament-payment-settings-card';
import {
  TOURNAMENT_NAME_MAX_LENGTH,
  translateRenameTournamentError,
  validateTournamentNameInput,
} from '@/lib/tournaments/rename-tournament';
import type { TournamentPaymentConfig } from '@/lib/tournaments/payment-qr';
import { CourtManagementPanel } from '@/components/tournaments/court-management-panel';
import type {
  DynamicCourtItem,
  DynamicCourtMatchRef,
  DynamicCourtSubMatchRef,
} from '@/lib/tournaments/dynamic-courts';

export type PlayerScoreMode = 'director_only' | 'player_submit_confirm';

export interface BtcSettingsCategoryItem {
  id: string;
  name: string;
  type?: string;
  scoring_rules: unknown;
  pvna_rules?: unknown;
}

interface TournamentBtcSettingsSheetProps {
  open: boolean;
  initialSection?: 'all' | 'logo' | 'rules' | 'payment';
  tournamentId: string;
  tournamentName: string;
  tournamentSlug?: string | null;
  hasClub?: boolean;
  clubName?: string | null;
  currentLogoUrl: string | null;
  clubLogoUrl?: string | null;
  currentScoreMode: PlayerScoreMode;
  currentStartDate: string;
  currentStartTime?: string | null;
  currentVenueName?: string | null;
  currentVenueAddress?: string | null;
  paymentConfig?: TournamentPaymentConfig;
  categories?: BtcSettingsCategoryItem[];
  selectedCategoryId?: string | null;
  courts?: DynamicCourtItem[];
  matches?: DynamicCourtMatchRef[];
  teamSubMatches?: DynamicCourtSubMatchRef[];
  teams?: Array<{ id: string; name: string }>;
  onClose: () => void;
  onLogoUpdated: (nextLogoUrl: string | null) => void;
  onScoreModeUpdated: (nextMode: PlayerScoreMode) => void;
  onCategoryRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
  onVenueScheduleUpdated?: (next: {
    startDate: string;
    startTime: string | null;
    venueName: string | null;
    venueAddress: string | null;
  }) => void;
  onPaymentUpdated?: (next: TournamentPaymentConfig) => void;
  onNameUpdated?: (nextName: string) => void;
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
  tournamentSlug,
  hasClub = false,
  clubName,
  currentLogoUrl,
  clubLogoUrl,
  currentScoreMode,
  currentStartDate,
  currentStartTime,
  currentVenueName,
  currentVenueAddress,
  paymentConfig,
  categories = [],
  selectedCategoryId = null,
  courts = [],
  matches = [],
  teamSubMatches = [],
  teams = [],
  onClose,
  onLogoUpdated,
  onScoreModeUpdated,
  onCategoryRulesUpdated,
  onVenueScheduleUpdated,
  onPaymentUpdated,
  onNameUpdated,
}: TournamentBtcSettingsSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rulesSectionRef = useRef<HTMLElement | null>(null);

  const [ruleCategoryId, setRuleCategoryId] = useState<string>(
    selectedCategoryId || categories[0]?.id || '',
  );

  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);

  const [scoreMode, setScoreMode] = useState<PlayerScoreMode>(currentScoreMode);
  const [modeBusy, setModeBusy] = useState(false);

  const [nameDraft, setNameDraft] = useState(tournamentName);
  const [nameBusy, setNameBusy] = useState(false);

  const [startDate, setStartDate] = useState(currentStartDate);
  const [startTime, setStartTime] = useState(currentStartTime ?? '');
  const [venueName, setVenueName] = useState(currentVenueName ?? '');
  const [venueAddress, setVenueAddress] = useState(currentVenueAddress ?? '');
  const [venueBusy, setVenueBusy] = useState(false);

  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setScoreMode(currentScoreMode);
  }, [currentScoreMode]);

  useEffect(() => {
    setNameDraft(tournamentName);
  }, [tournamentName, open]);

  useEffect(() => {
    setStartDate(currentStartDate);
    setStartTime(currentStartTime ?? '');
    setVenueName(currentVenueName ?? '');
    setVenueAddress(currentVenueAddress ?? '');
  }, [currentStartDate, currentStartTime, currentVenueName, currentVenueAddress, open]);

  useEffect(() => {
    if (selectedCategoryId) {
      setRuleCategoryId(selectedCategoryId);
    } else if (categories.length > 0 && !categories.some((c) => c.id === ruleCategoryId)) {
      setRuleCategoryId(categories[0]!.id);
    }
  }, [selectedCategoryId, categories, ruleCategoryId]);

  useEffect(() => {
    if (open && initialSection === 'rules' && rulesSectionRef.current) {
      const id = setTimeout(() => {
        rulesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return () => clearTimeout(id);
    }
  }, [open, initialSection]);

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

  const effectivePreview =
    previewUrl ?? resolveMediaUrl(currentLogoUrl) ?? resolveMediaUrl(clubLogoUrl) ?? null;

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
      const uploaded = await uploadMediaToR2(pendingBlob, {
        scope: 'public-assets',
        folder: `tournament-logos/${tournamentId}`,
        fallbackPath: `tournament-logos/${tournamentId}/logo-${Date.now()}.webp`,
      });
      const nextStored = uploaded.provider === 'r2' ? uploaded.path : uploaded.publicUrl;

      const { error: rpcErr } = await supabase.rpc('update_tournament_logo', {
        p_tournament_id: tournamentId,
        p_logo_url: nextStored,
      });

      if (rpcErr) {
        await deleteMediaAsset(nextStored, 'public-assets');
        throw new Error(rpcErr.message);
      }

      if (currentLogoUrl && currentLogoUrl !== nextStored) {
        const oldLegacyPath = extractTournamentLogoPath(currentLogoUrl, tournamentId);
        void deleteMediaAsset(oldLegacyPath ?? currentLogoUrl, 'public-assets');
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(null);
      setPreviewUrl(null);
      onLogoUpdated(nextStored);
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

      if (currentLogoUrl) {
        const oldLegacyPath = extractTournamentLogoPath(currentLogoUrl, tournamentId);
        void deleteMediaAsset(oldLegacyPath ?? currentLogoUrl, 'public-assets');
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

  const handleSaveVenueSchedule = async () => {
    if (venueBusy) return;
    if (!startDate) {
      setStatusMsg({ type: 'err', text: 'Vui lòng chọn ngày thi đấu.' });
      return;
    }
    setVenueBusy(true);
    setStatusMsg(null);
    try {
      const { data, error } = await supabase.rpc('update_tournament_venue_schedule', {
        p_tournament_id: tournamentId,
        p_start_date: startDate,
        p_start_time: startTime.trim() || null,
        p_venue_name: venueName.trim() || null,
        p_venue_address: venueAddress.trim() || null,
      });
      if (error) {
        throw new Error(error.message);
      }
      const res = data as {
        start_date?: string;
        start_time?: string | null;
        venue_name?: string | null;
        venue_address?: string | null;
      } | null;
      onVenueScheduleUpdated?.({
        startDate: res?.start_date ?? startDate,
        startTime: res?.start_time ?? (startTime.trim() || null),
        venueName: res?.venue_name ?? (venueName.trim() || null),
        venueAddress: res?.venue_address ?? (venueAddress.trim() || null),
      });
      setStatusMsg({ type: 'ok', text: 'Đã lưu ngày, giờ & sân thi đấu!' });
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể lưu thời gian & sân.';
      setStatusMsg({
        type: 'err',
        text: msg.includes('INVALID_TIME_FORMAT')
          ? 'Giờ thi đấu không đúng định dạng HH:mm (VD: 08:00).'
          : mapBtcSettingsErrorVi(msg),
      });
    } finally {
      setVenueBusy(false);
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
              ) : initialSection === 'payment' ? (
                <CreditCard className="w-4 h-4" />
              ) : (
                <Settings className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {initialSection === 'logo'
                  ? 'Cập nhật Logo giải đấu'
                  : initialSection === 'rules'
                    ? 'Cài đặt Luật thi đấu'
                    : initialSection === 'payment'
                      ? 'Thanh toán lệ phí & Mã QR'
                      : 'Thiết lập Ban Tổ Chức'}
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
          {initialSection === 'payment' && paymentConfig ? (
            <TournamentPaymentSettingsCard
              tournamentId={tournamentId}
              tournamentSlug={tournamentSlug}
              hasClub={hasClub}
              initialConfig={paymentConfig}
              onPaymentUpdated={onPaymentUpdated}
            />
          ) : (
            <>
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

          {/* Khối 2: Tên giải, Thời gian & Sân thi đấu */}
          {initialSection !== 'logo' && (() => {
            const nameVal = validateTournamentNameInput(nameDraft, tournamentName);
            const handleSaveName = async () => {
              if (!nameVal.valid || nameVal.unchanged) return;
              setNameBusy(true);
              setStatusMsg(null);
              try {
                const { data, error } = await (
                  supabase as unknown as {
                    rpc: (
                      fn: string,
                      args: Record<string, unknown>,
                    ) => Promise<{ data: { new_name?: string } | null; error: { message: string } | null }>;
                  }
                ).rpc('update_tournament_name', {
                  p_tournament_id: tournamentId,
                  p_new_name: nameVal.cleaned,
                  p_reason: null,
                });
                if (error) {
                  setStatusMsg({ type: 'err', text: translateRenameTournamentError(error.message) });
                  return;
                }
                const nextName = data?.new_name || nameVal.cleaned;
                setNameDraft(nextName);
                setStatusMsg({ type: 'ok', text: `Đã đổi tên giải → "${nextName}"` });
                onNameUpdated?.(nextName);
                router.refresh();
              } finally {
                setNameBusy(false);
              }
            };
            return (
            <section className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  2. Tên giải, Thời gian &amp; Sân thi đấu
                </h3>
                {startDate && (
                  <span className="text-[11px] font-semibold text-[#0F3D2E] tabular-nums">
                    {formatDateVN(startDate)}
                    {startTime ? ` • ${startTime}` : ''}
                  </span>
                )}
              </div>

              <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="btc-sheet-tournament-name" className="text-xs font-bold text-slate-700">
                    Tên giải đấu <span className="text-[#C81E3A]">*</span>
                  </label>
                  <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    {nameVal.cleaned.length}/{TOURNAMENT_NAME_MAX_LENGTH}
                  </span>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="btc-sheet-tournament-name"
                    type="text"
                    maxLength={TOURNAMENT_NAME_MAX_LENGTH}
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
                  />
                  <Button
                    type="button"
                    disabled={nameBusy || !nameVal.valid || nameVal.unchanged}
                    onClick={() => void handleSaveName()}
                    className="min-h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
                  >
                    {nameBusy ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    ✓ Lưu tên giải
                  </Button>
                </div>
                <p className="text-[11px] text-slate-500">
                  ℹ️ Đường dẫn chia sẻ và mã QR giữ nguyên khi đổi tên giải.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-[#0F3D2E]" />
                    Ngày thi đấu
                  </span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-[#C9A227]" />
                    Giờ khai mạc
                  </span>
                  <input
                    type="time"
                    step={900}
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm tabular-nums"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {['07:30', '08:00', '14:00', '18:30'].map((tPreset) => (
                  <button
                    key={tPreset}
                    type="button"
                    onClick={() => setStartTime(tPreset)}
                    className={cn(
                      'min-h-[32px] px-2.5 rounded-full text-xs font-semibold border tabular-nums transition-colors',
                      startTime === tPreset
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                    )}
                  >
                    ⏰ {tPreset}
                  </button>
                ))}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-[#C9A227]" />
                  Sân thi đấu (Cụm sân / Địa điểm)
                </span>
                <input
                  type="text"
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  placeholder="VD: Cụm sân 91 Club, Sân Pickleball Thanh Khê..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm"
                />
              </label>

              {clubName && clubName !== 'CLB' && clubName !== 'Giải độc lập' && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVenueName(`Sân ${clubName}`)}
                    className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  >
                    📍 Gợi ý: Sân {clubName}
                  </button>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600">
                  Địa chỉ / Link bản đồ (tùy chọn)
                </span>
                <input
                  type="text"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  placeholder="VD: 91 Nguyễn Văn Linh hoặc link Google Maps"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm"
                />
              </label>

              <Button
                type="button"
                disabled={venueBusy}
                onClick={() => void handleSaveVenueSchedule()}
                className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold"
              >
                {venueBusy && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                ✓ Lưu thời gian &amp; sân thi đấu
              </Button>
            </section>
            );
          })()}

          {/* Khối 3: Quyền nhập điểm của VĐV */}
          {initialSection !== 'logo' && (
            <section className="space-y-2.5 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  3. Quyền nhập điểm của VĐV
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

          {/* Khối 4: Cài đặt Luật Thi Đấu */}
          {initialSection !== 'logo' && categories.length > 0 && (() => {
            const activeCat =
              categories.find((c) => c.id === ruleCategoryId) ?? categories[0];
            if (!activeCat) return null;
            return (
              <section
                ref={rulesSectionRef}
                className="space-y-3 pt-2 border-t border-slate-100"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    4. Cài đặt Luật Thi Đấu
                  </h3>
                  <span className="text-[11px] text-slate-500">Đồng bộ xuống Bàn trọng tài</span>
                </div>

                {categories.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    {categories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setRuleCategoryId(c.id)}
                        className={cn(
                          'h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors',
                          c.id === activeCat.id
                            ? 'bg-[#0F3D2E] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                        )}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}

                <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
                  <EventScoringRulesEditor
                    eventId={activeCat.id}
                    eventName={activeCat.name}
                    initialRules={activeCat.scoring_rules}
                    onSaved={(catId, nextRules) => {
                      onCategoryRulesUpdated?.(catId, nextRules);
                      router.refresh();
                    }}
                  />
                </div>

                <PvnaRulesConfigCard
                  categoryId={activeCat.id}
                  categoryName={activeCat.name}
                  categoryType={activeCat.type}
                  initialPvnaRules={activeCat.pvna_rules}
                  onSaved={() => {
                    router.refresh();
                  }}
                />
              </section>
            );
          })()}

          {initialSection !== 'logo' && courts.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <CourtManagementPanel
                tournamentId={tournamentId}
                isAdmin={true}
                courts={courts}
                matches={matches}
                subMatches={teamSubMatches}
                teamMap={new Map(teams.map((t) => [t.id, t.name]))}
                onCourtsChanged={() => router.refresh()}
              />
            </div>
          )}

          {initialSection !== 'logo' && paymentConfig && (
            <div className="pt-2 border-t border-slate-100">
              <TournamentPaymentSettingsCard
                tournamentId={tournamentId}
                tournamentSlug={tournamentSlug}
                hasClub={hasClub}
                initialConfig={paymentConfig}
                onPaymentUpdated={onPaymentUpdated}
              />
            </div>
          )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
