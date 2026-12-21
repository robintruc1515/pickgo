'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Calendar,
  Camera,
  Check,
  Clock,
  ExternalLink,
  Eye,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  Scale,
  ScrollText,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cropAndCompressClubLogo } from '@/lib/image-compress';
import {
  deleteMediaAsset,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { cn, formatDateVN } from '@/lib/utils';
import { EventScoringRulesEditor } from '@/components/tournaments/event-scoring-rules-editor';
import { TournamentPaymentSettingsCard } from '@/components/tournaments/tournament-payment-settings-card';
import {
  TOURNAMENT_NAME_MAX_LENGTH,
  translateRenameTournamentError,
  validateTournamentNameInput,
} from '@/lib/tournaments/rename-tournament';
import type { TournamentPaymentConfig } from '@/lib/tournaments/payment-qr';
import type {
  BtcSettingsCategoryItem,
  PlayerScoreMode,
} from '@/components/tournaments/tournament-btc-settings-sheet';

interface TournamentBtcInlineSettingsProps {
  tournamentId: string;
  tournamentName: string;
  tournamentSlug: string;
  currentLogoUrl: string | null;
  clubLogoUrl?: string | null;
  currentScoreMode: PlayerScoreMode;
  currentStartDate: string;
  currentStartTime?: string | null;
  currentVenueName?: string | null;
  currentVenueAddress?: string | null;
  currentCharterText?: string | null;
  currentCharterUpdatedAt?: string | null;
  hasClub?: boolean;
  paymentConfig?: TournamentPaymentConfig;
  categories?: BtcSettingsCategoryItem[];
  selectedCategoryId?: string | null;
  onLogoUpdated: (nextLogoUrl: string | null) => void;
  onScoreModeUpdated: (nextMode: PlayerScoreMode) => void;
  onCategoryRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
  onVenueScheduleUpdated?: (next: {
    startDate: string;
    startTime: string | null;
    venueName: string | null;
    venueAddress: string | null;
  }) => void;
  onCharterUpdated?: (nextText: string | null, updatedAt: string | null) => void;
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

function mapBtcErrorVi(msg: string): string {
  if (msg.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY') || msg.includes('row-level security')) {
    return 'Chỉ Trưởng BTC, Điều phối viên hoặc Quản trị CLB mới có quyền thay đổi thiết lập này.';
  }
  if (msg.includes('INVALID_TIME_FORMAT')) {
    return 'Giờ thi đấu không đúng định dạng HH:mm (VD: 08:00).';
  }
  if (msg.includes('INVALID_SCORE_MODE')) {
    return 'Chế độ nhập điểm không hợp lệ.';
  }
  if (msg.includes('CHARTER_TOO_LONG')) {
    return 'Thể lệ vượt quá 20.000 ký tự. Vui lòng rút gọn bớt.';
  }
  return `Lỗi: ${msg}`;
}

function formatUpdatedAtVN(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildDefaultCharterTemplate(params: {
  tournamentName: string;
  startDate: string;
  startTime: string;
  venueName: string;
}): string {
  const dateText = params.startDate ? formatDateVN(params.startDate) : '.../.../202...';
  const timeText = params.startTime.trim() || '07:30';
  const venueText = params.venueName.trim() || 'Cụm sân thi đấu (theo thông báo BTC)';

  return [
    `ĐIỀU LỆ GIẢI ${params.tournamentName.toUpperCase()}`,
    '',
    '1. ĐỐI TƯỢNG & NỘI DUNG THI ĐẤU',
    '- Tất cả VĐV phong trào và hội viên CLB đủ sức khỏe tham gia thi đấu.',
    '- VĐV đăng ký đúng trình độ theo quy định của Ban Tổ Chức.',
    '',
    '2. THỂ THỨC & CÁCH TÍNH ĐIỂM',
    '- Áp dụng đúng luật thi đấu hiện hành đã cài đặt cho từng nội dung trên hệ thống.',
    '- Vòng bảng tính thứ tự: Số trận thắng -> Đối đầu trực tiếp -> Hiệu số điểm -> Tổng điểm ghi được.',
    '',
    '3. THỜI GIAN CHECK-IN & QUY ĐỊNH GỌI SÂN',
    `- Thời gian khai mạc: ${timeText} ngày ${dateText}.`,
    `- Địa điểm: ${venueText}.`,
    '- VĐV có mặt trước giờ thi đấu ít nhất 15 phút để điểm danh. Quá 10 phút sau lượt gọi sân sẽ bị xử thua (WO).',
    '',
    '4. KHIẾU NẠI, XỬ LÝ SỰ CỐ & GIẢI THƯỞNG',
    '- Quyết định của Trọng tài điều khiển trận đấu và Trưởng Ban Tổ Chức là quyết định cuối cùng.',
    '- Cơ cấu giải thưởng: Nhất, Nhì, Đồng hạng Ba theo từng nội dung thi đấu.',
  ].join('\n');
}

const COURT_AND_DISPUTE_SNIPPET = [
  '',
  'QUY ĐỊNH GỌI SÂN & KHIẾU NẠI:',
  '- VĐV check-in trước giờ đấu 15 phút; trễ quá 10 phút kể từ lúc gọi sân sẽ xử thua (WO).',
  '- Khi có tranh chấp tình huống trên sân, đội trưởng báo trực tiếp Trọng tài chính tại sân; quyết định của Trọng tài & BTC là quyết định cuối cùng.',
].join('\n');

export function TournamentBtcInlineSettings({
  tournamentId,
  tournamentName,
  tournamentSlug,
  currentLogoUrl,
  clubLogoUrl,
  currentScoreMode,
  currentStartDate,
  currentStartTime,
  currentVenueName,
  currentVenueAddress,
  currentCharterText,
  currentCharterUpdatedAt,
  hasClub = false,
  paymentConfig,
  categories = [],
  selectedCategoryId = null,
  onLogoUpdated,
  onScoreModeUpdated,
  onCategoryRulesUpdated,
  onVenueScheduleUpdated,
  onCharterUpdated,
  onPaymentUpdated,
  onNameUpdated,
}: TournamentBtcInlineSettingsProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tournament Name state
  const [nameDraft, setNameDraft] = useState(tournamentName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  useEffect(() => {
    setNameDraft(tournamentName);
  }, [tournamentName]);

  const nameValidation = validateTournamentNameInput(nameDraft, tournamentName);

  const handleSaveName = async () => {
    if (!nameValidation.valid) {
      setNameFeedback({ type: 'err', text: nameValidation.error ?? 'Tên giải không hợp lệ.' });
      return;
    }
    if (nameValidation.unchanged) return;
    setNameBusy(true);
    setNameFeedback(null);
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
        p_new_name: nameValidation.cleaned,
        p_reason: null,
      });
      if (error) {
        setNameFeedback({ type: 'err', text: translateRenameTournamentError(error.message) });
        return;
      }
      const nextName = data?.new_name || nameValidation.cleaned;
      setNameDraft(nextName);
      setNameFeedback({ type: 'ok', text: `Đã đổi tên giải → "${nextName}"` });
      onNameUpdated?.(nextName);
      router.refresh();
    } catch (err) {
      setNameFeedback({
        type: 'err',
        text: translateRenameTournamentError(
          err instanceof Error ? err.message : 'Lỗi không xác định',
        ),
      });
    } finally {
      setNameBusy(false);
    }
  };

  // Logo state
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoFeedback, setLogoFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Venue & Schedule state
  const [startDate, setStartDate] = useState(currentStartDate);
  const [startTime, setStartTime] = useState(currentStartTime ?? '');
  const [venueName, setVenueName] = useState(currentVenueName ?? '');
  const [venueAddress, setVenueAddress] = useState(currentVenueAddress ?? '');
  const [venueBusy, setVenueBusy] = useState(false);
  const [venueFeedback, setVenueFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Rules & Score mode state
  const [ruleCategoryId, setRuleCategoryId] = useState<string>(
    selectedCategoryId || categories[0]?.id || '',
  );
  const [scoreMode, setScoreMode] = useState<PlayerScoreMode>(currentScoreMode);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeFeedback, setModeFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Charter state
  const [charterText, setCharterText] = useState(currentCharterText ?? '');
  const [charterUpdatedAt, setCharterUpdatedAt] = useState<string | null>(
    currentCharterUpdatedAt ?? null,
  );
  const [charterBusy, setCharterBusy] = useState(false);
  const [charterFeedback, setCharterFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  useEffect(() => {
    setScoreMode(currentScoreMode);
  }, [currentScoreMode]);

  useEffect(() => {
    setStartDate(currentStartDate);
    setStartTime(currentStartTime ?? '');
    setVenueName(currentVenueName ?? '');
    setVenueAddress(currentVenueAddress ?? '');
  }, [currentStartDate, currentStartTime, currentVenueName, currentVenueAddress]);

  useEffect(() => {
    setCharterText(currentCharterText ?? '');
    setCharterUpdatedAt(currentCharterUpdatedAt ?? null);
  }, [currentCharterText, currentCharterUpdatedAt]);

  useEffect(() => {
    if (selectedCategoryId) {
      setRuleCategoryId(selectedCategoryId);
    } else if (categories.length > 0 && !categories.some((c) => c.id === ruleCategoryId)) {
      setRuleCategoryId(categories[0]!.id);
    }
  }, [selectedCategoryId, categories, ruleCategoryId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const effectiveLogoPreview =
    previewUrl ?? resolveMediaUrl(currentLogoUrl ?? clubLogoUrl) ?? null;

  const selectedRuleCat =
    categories.find((c) => c.id === ruleCategoryId) ?? categories[0] ?? null;

  const handleFileChange = async (file: File) => {
    setLogoFeedback(null);
    setConfirmRemoveLogo(false);
    try {
      const compressed = await cropAndCompressClubLogo(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPendingBlob(compressed);
      setPreviewUrl(URL.createObjectURL(compressed));
    } catch (err) {
      setLogoFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể xử lý ảnh logo.',
      });
    }
  };

  const handleSaveLogo = async () => {
    if (!pendingBlob || logoBusy) return;
    setLogoBusy(true);
    setLogoFeedback(null);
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
      setLogoFeedback({ type: 'ok', text: 'Đã cập nhật Logo giải đấu thành công!' });
      router.refresh();
    } catch (err) {
      setLogoFeedback({
        type: 'err',
        text: mapBtcErrorVi(err instanceof Error ? err.message : 'Không thể lưu logo.'),
      });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (logoBusy) return;
    setLogoBusy(true);
    setLogoFeedback(null);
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
      setLogoFeedback({
        type: 'ok',
        text: clubLogoUrl
          ? 'Đã gỡ logo riêng — giải đang dùng lại logo CLB.'
          : 'Đã gỡ logo giải đấu.',
      });
      router.refresh();
    } catch (err) {
      setLogoFeedback({
        type: 'err',
        text: mapBtcErrorVi(err instanceof Error ? err.message : 'Không thể gỡ logo.'),
      });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleSaveVenueSchedule = async () => {
    if (venueBusy) return;
    if (!startDate) {
      setVenueFeedback({ type: 'err', text: 'Vui lòng chọn ngày thi đấu.' });
      return;
    }
    setVenueBusy(true);
    setVenueFeedback(null);
    try {
      const { data, error } = await supabase.rpc('update_tournament_venue_schedule', {
        p_tournament_id: tournamentId,
        p_start_date: startDate,
        p_start_time: startTime.trim() || null,
        p_venue_name: venueName.trim() || null,
        p_venue_address: venueAddress.trim() || null,
      });
      if (error) throw new Error(error.message);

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
      setVenueFeedback({ type: 'ok', text: 'Đã lưu ngày, giờ & địa điểm sân đấu!' });
      router.refresh();
    } catch (err) {
      setVenueFeedback({
        type: 'err',
        text: mapBtcErrorVi(
          err instanceof Error ? err.message : 'Không thể lưu thời gian & sân.',
        ),
      });
    } finally {
      setVenueBusy(false);
    }
  };

  const handleSelectScoreMode = async (nextMode: PlayerScoreMode) => {
    if (modeBusy || nextMode === scoreMode) return;
    const prevMode = scoreMode;
    setScoreMode(nextMode);
    setModeBusy(true);
    setModeFeedback(null);
    try {
      const { error } = await supabase.rpc('update_tournament_player_score_mode', {
        p_tournament_id: tournamentId,
        p_mode: nextMode,
      });
      if (error) throw new Error(error.message);

      onScoreModeUpdated(nextMode);
      setModeFeedback({
        type: 'ok',
        text:
          nextMode === 'director_only'
            ? 'Đã bật chế độ Chỉ xem — chỉ BTC & Trọng tài được nhập điểm.'
            : 'Đã bật chế độ Cho phép VĐV tự nhập điểm & xác nhận.',
      });
      router.refresh();
    } catch (err) {
      setScoreMode(prevMode);
      setModeFeedback({
        type: 'err',
        text: mapBtcErrorVi(
          err instanceof Error ? err.message : 'Không thể cập nhật quyền nhập điểm.',
        ),
      });
    } finally {
      setModeBusy(false);
    }
  };

  const handleSaveCharter = async () => {
    if (charterBusy) return;
    setCharterBusy(true);
    setCharterFeedback(null);
    try {
      const { data, error } = await supabase.rpc('update_tournament_charter', {
        p_tournament_id: tournamentId,
        p_charter_text: charterText.trim() || null,
      });
      if (error) throw new Error(error.message);

      const res = data as {
        charter_text?: string | null;
        charter_updated_at?: string | null;
      } | null;

      const savedText = res?.charter_text ?? (charterText.trim() || null);
      const savedAt = res?.charter_updated_at ?? new Date().toISOString();
      setCharterText(savedText ?? '');
      setCharterUpdatedAt(savedAt);
      onCharterUpdated?.(savedText, savedAt);
      setCharterFeedback({
        type: 'ok',
        text: savedText
          ? 'Đã lưu & công bố thể lệ lên trang công khai Live và Trọng tài!'
          : 'Đã gỡ nội dung thể lệ giải đấu.',
      });
      router.refresh();
    } catch (err) {
      setCharterFeedback({
        type: 'err',
        text: mapBtcErrorVi(err instanceof Error ? err.message : 'Không thể lưu thể lệ giải đấu.'),
      });
    } finally {
      setCharterBusy(false);
    }
  };

  const handleInsertDefaultCharter = () => {
    const template = buildDefaultCharterTemplate({
      tournamentName,
      startDate,
      startTime,
      venueName,
    });
    setCharterText((prev) => (prev.trim() ? `${prev.trim()}\n\n${template}` : template));
    setCharterFeedback(null);
  };

  const handleAppendCourtRule = () => {
    setCharterText((prev) =>
      prev.trim() ? `${prev.trim()}\n${COURT_AND_DISPUTE_SNIPPET}` : COURT_AND_DISPUTE_SNIPPET.trim(),
    );
    setCharterFeedback(null);
  };

  const charterUpdatedLabel = formatUpdatedAtVN(charterUpdatedAt);

  return (
    <div className="space-y-4" data-testid="btc-inline-settings-root">
      {/* Thẻ 1: Logo giải đấu & Thời gian / Địa điểm sân */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A]">
                1. Logo &amp; Thời gian / Sân thi đấu
              </h3>
              <p className="text-[11px] text-slate-500">
                Hiển thị trên Live Portal, thiệp mời và phiếu thi đấu
              </p>
            </div>
          </div>
          <span className="text-[11px] text-slate-400 shrink-0">WebP 1:1</span>
        </div>

        {/* Khối Logo */}
        <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3">
          <div className="w-16 h-16 rounded-2xl border-2 border-[#C9A227] bg-white overflow-hidden flex items-center justify-center shrink-0 shadow-xs">
            {effectiveLogoPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={effectiveLogoPreview}
                alt={tournamentName}
                className="w-full h-full object-cover"
              />
            ) : (
              <Trophy className="w-7 h-7 text-[#C9A227]" />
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

            <div className="flex flex-wrap items-center gap-2">
              {!pendingBlob ? (
                <Button
                  type="button"
                  disabled={logoBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold px-3.5"
                >
                  <ImagePlus className="w-4 h-4 mr-1.5" />
                  Đổi logo giải
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    disabled={logoBusy}
                    onClick={() => void handleSaveLogo()}
                    className="min-h-[40px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-semibold px-3.5"
                  >
                    {logoBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                    ) : (
                      <Check className="w-4 h-4 mr-1.5" />
                    )}
                    Lưu logo mới
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={logoBusy}
                    onClick={() => {
                      if (previewUrl) URL.revokeObjectURL(previewUrl);
                      setPendingBlob(null);
                      setPreviewUrl(null);
                    }}
                    className="min-h-[40px] rounded-xl text-xs"
                  >
                    Hủy
                  </Button>
                </>
              )}

              {currentLogoUrl && !pendingBlob && (
                confirmRemoveLogo ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      disabled={logoBusy}
                      onClick={() => void handleRemoveLogo()}
                      className="min-h-[38px] rounded-xl bg-[#C81E3A] hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      Xác nhận gỡ
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={logoBusy}
                      onClick={() => setConfirmRemoveLogo(false)}
                      className="min-h-[38px] rounded-xl text-xs"
                    >
                      Giữ lại
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={logoBusy}
                    onClick={() => setConfirmRemoveLogo(true)}
                    className="min-h-[40px] rounded-xl text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    Gỡ logo
                  </Button>
                )
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {currentLogoUrl
                ? 'Đang dùng logo riêng của giải đấu.'
                : clubLogoUrl
                  ? 'Chưa đặt logo riêng — giải đang mượn logo CLB.'
                  : 'Chưa có logo — tự động cắt vuông 1:1 & nén ≤ 150KB.'}
            </p>
          </div>
        </div>

        {logoFeedback && (
          <div
            className={cn(
              'rounded-xl px-3 py-2 text-xs font-medium border',
              logoFeedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                : 'bg-rose-50 border-rose-200 text-rose-700',
            )}
          >
            {logoFeedback.text}
          </div>
        )}

        {/* Khối Thời gian & Sân */}
        <div className="space-y-3 pt-1">
          {/* Tên giải đấu (giữ nguyên slug) */}
          <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="btc-inline-tournament-name"
                className="text-xs font-bold text-slate-700"
              >
                Tên giải đấu <span className="text-[#C81E3A]">*</span>
              </label>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                {nameValidation.cleaned.length}/{TOURNAMENT_NAME_MAX_LENGTH}
              </span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="btc-inline-tournament-name"
                data-testid="btc-inline-tournament-name"
                type="text"
                maxLength={TOURNAMENT_NAME_MAX_LENGTH}
                value={nameDraft}
                onChange={(e) => {
                  setNameDraft(e.target.value);
                  if (nameFeedback) setNameFeedback(null);
                }}
                placeholder="Nhập tên giải đấu..."
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
              />
              <Button
                type="button"
                disabled={nameBusy || !nameValidation.valid || nameValidation.unchanged}
                onClick={() => void handleSaveName()}
                data-testid="btc-inline-save-name-btn"
                className="min-h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43] disabled:opacity-50"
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
            {!nameValidation.valid && nameDraft.trim().length > 0 && (
              <p className="text-xs font-medium text-[#C81E3A]">{nameValidation.error}</p>
            )}
            {nameFeedback && (
              <div
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-medium',
                  nameFeedback.type === 'ok'
                    ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-rose-200 bg-rose-50 text-rose-700',
                )}
              >
                {nameFeedback.text}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="space-y-1 block">
              <span className="text-xs font-semibold text-slate-700 flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#0F3D2E]" />
                  Ngày thi đấu
                </span>
                {startDate && (
                  <span className="text-[11px] font-bold text-[#0F3D2E]">
                    {formatDateVN(startDate)}
                  </span>
                )}
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                data-testid="btc-inline-start-date"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#0F3D2E]" />
                Giờ khai mạc
              </span>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                data-testid="btc-inline-start-time"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-[#0F3D2E]" />
              Tên cụm sân / Địa điểm
            </span>
            <input
              type="text"
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              placeholder="VD: Cụm sân Pickleball Thảo Điền"
              data-testid="btc-inline-venue-name"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>

          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700">
              Địa chỉ chi tiết / Link Google Maps
            </span>
            <input
              type="text"
              value={venueAddress}
              onChange={(e) => setVenueAddress(e.target.value)}
              placeholder="VD: 12 Xuân Thủy, Thủ Đức hoặc https://maps.app.goo.gl/..."
              data-testid="btc-inline-venue-address"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>

          {venueFeedback && (
            <div
              className={cn(
                'rounded-xl px-3 py-2 text-xs font-medium border',
                venueFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                  : 'bg-rose-50 border-rose-200 text-rose-700',
              )}
            >
              {venueFeedback.text}
            </div>
          )}

          <Button
            type="button"
            disabled={venueBusy}
            onClick={() => void handleSaveVenueSchedule()}
            data-testid="btc-inline-save-venue-btn"
            className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
          >
            {venueBusy ? (
              <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
            ) : (
              <Check className="w-4 h-4 mr-1.5" />
            )}
            Lưu thời gian &amp; sân
          </Button>
        </div>
      </section>

      {/* Thẻ 2: Luật thi đấu & Quyền nhập điểm của VĐV */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A]">
                2. Luật thi đấu &amp; Quyền nhập điểm
              </h3>
              <p className="text-[11px] text-slate-500">
                Đồng bộ trực tiếp xuống bàn điều khiển &amp; giao diện trọng tài
              </p>
            </div>
          </div>
        </div>

        {/* Luật thi đấu */}
        <div className="space-y-2.5">
          {categories.length > 0 ? (
            <>
              {categories.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setRuleCategoryId(cat.id)}
                      className={cn(
                        'min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold border transition',
                        selectedRuleCat?.id === cat.id
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                      )}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-[#0F3D2E]">
                  Nội dung: {selectedRuleCat?.name}
                </div>
              )}

              {selectedRuleCat && (
                <EventScoringRulesEditor
                  eventId={selectedRuleCat.id}
                  eventName={selectedRuleCat.name}
                  initialRules={selectedRuleCat.scoring_rules}
                  onSaved={(catId, nextRules) => {
                    onCategoryRulesUpdated?.(catId, nextRules);
                  }}
                />
              )}
            </>
          ) : (
            <p className="text-xs text-slate-500 rounded-xl border border-dashed border-slate-200 p-3">
              Giải đấu chưa có nội dung thi đấu nào để cấu hình luật.
            </p>
          )}
        </div>

        {/* Quyền VĐV nhập điểm */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">
              Quyền nhập điểm của VĐV
            </span>
            {modeBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F3D2E]" />}
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => void handleSelectScoreMode('director_only')}
              data-testid="btc-inline-mode-director"
              className={cn(
                'w-full min-h-[56px] rounded-2xl border p-3 text-left transition flex items-start gap-3',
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
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900">
                  Chỉ xem (mặc định &amp; chặt chẽ)
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                  Chỉ BTC và Trọng tài được nhập &amp; chốt tỷ số; VĐV xem lịch &amp; BXH trực tiếp.
                </p>
              </div>
              {scoreMode === 'director_only' && (
                <Check className="w-4 h-4 text-[#0F3D2E] shrink-0 mt-1" />
              )}
            </button>

            <button
              type="button"
              disabled={modeBusy}
              onClick={() => void handleSelectScoreMode('player_submit_confirm')}
              data-testid="btc-inline-mode-player"
              className={cn(
                'w-full min-h-[56px] rounded-2xl border p-3 text-left transition flex items-start gap-3',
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
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900">
                  Cho phép VĐV tự nhập điểm &amp; xác nhận
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                  Phù hợp giải giao hữu: 1 đội gửi tỷ số nháp, đội đối thủ bấm xác nhận.
                </p>
              </div>
              {scoreMode === 'player_submit_confirm' && (
                <Check className="w-4 h-4 text-[#0F3D2E] shrink-0 mt-1" />
              )}
            </button>
          </div>

          {modeFeedback && (
            <div
              className={cn(
                'rounded-xl px-3 py-2 text-xs font-medium border',
                modeFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                  : 'bg-rose-50 border-rose-200 text-rose-700',
              )}
            >
              {modeFeedback.text}
            </div>
          )}
        </div>
      </section>

      {/* Thẻ 3: Form Viết Thể lệ Giải đấu */}
      <section
        id="tournament-charter-editor"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#C9A227]/15 text-[#92400E] flex items-center justify-center shrink-0">
              <ScrollText className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A]">
                3. Thể lệ giải đấu
              </h3>
              <p className="text-[11px] text-slate-500">
                Công bố ngay tại tab &ldquo;Thể lệ&rdquo; trên trang công khai Live &amp; Trọng tài
              </p>
            </div>
          </div>

          <Link
            href={`/live/${tournamentSlug}?tab=charter`}
            target="_blank"
            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100 text-[11px] font-bold text-[#0F3D2E] shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Xem trên Live
          </Link>
        </div>

        {/* Chip gợi ý mẫu nhanh */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleInsertDefaultCharter}
            data-testid="charter-insert-template-btn"
            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/50 bg-amber-50/70 hover:bg-amber-100/70 px-3 py-1 text-xs font-semibold text-[#92400E] transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Chèn khung điều lệ mẫu
          </button>
          <button
            type="button"
            onClick={handleAppendCourtRule}
            className="min-h-[36px] inline-flex items-center gap-1 rounded-full border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 transition"
          >
            + Quy định gọi sân &amp; khiếu nại
          </button>
        </div>

        <label className="block space-y-1.5">
          <span className="sr-only">Nội dung thể lệ giải đấu</span>
          <textarea
            rows={8}
            value={charterText}
            onChange={(e) => setCharterText(e.target.value)}
            maxLength={20000}
            data-testid="charter-textarea"
            placeholder={
              'Nhập thể lệ & điều lệ giải đấu để VĐV, Trọng tài và khán giả theo dõi...\n\nGợi ý nội dung:\n1. Đối tượng & nội dung thi đấu\n2. Thể thức & cách tính điểm\n3. Thời gian check-in & quy định gọi sân (quá 10 phút xử thua WO)\n4. Khiếu nại, xử lý sự cố & cơ cấu giải thưởng'
            }
            className="w-full min-h-[180px] rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {charterUpdatedLabel
              ? `Cập nhật gần nhất: ${charterUpdatedLabel}`
              : 'Chưa có bản thể lệ nào được công bố.'}
          </span>
          <span className="tabular-nums">{charterText.length.toLocaleString('vi-VN')}/20.000</span>
        </div>

        {charterFeedback && (
          <div
            data-testid="charter-feedback"
            className={cn(
              'rounded-xl px-3 py-2 text-xs font-medium border',
              charterFeedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                : 'bg-rose-50 border-rose-200 text-rose-700',
            )}
          >
            {charterFeedback.text}
          </div>
        )}

        <Button
          type="button"
          disabled={charterBusy}
          onClick={() => void handleSaveCharter()}
          data-testid="charter-save-btn"
          className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
        >
          {charterBusy ? (
            <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
          ) : (
            <Check className="w-4 h-4 mr-1.5" />
          )}
          Lưu &amp; Công bố thể lệ
        </Button>
      </section>

      {/* Thẻ 4: Thanh toán lệ phí & Mã QR trên link đăng ký */}
      {paymentConfig && (
        <TournamentPaymentSettingsCard
          tournamentId={tournamentId}
          tournamentSlug={tournamentSlug}
          hasClub={hasClub}
          initialConfig={paymentConfig}
          onPaymentUpdated={onPaymentUpdated}
        />
      )}
    </div>
  );
}
