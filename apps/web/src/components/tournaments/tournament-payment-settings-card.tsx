'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Building2,
  Check,
  CreditCard,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  QrCode,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { processImageForFeedOrStory } from '@/lib/media-client';
import {
  deleteMediaAsset,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import {
  findBankByBin,
  inferBankBinFromName,
  renderPaymentMemoTemplate,
  resolveTournamentPaymentQrImageUrl,
  VIETNAM_POPULAR_BANKS,
  type TournamentPaymentConfig,
} from '@/lib/tournaments/payment-qr';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface TournamentPaymentSettingsCardProps {
  tournamentId: string;
  tournamentSlug?: string | null;
  hasClub?: boolean;
  initialConfig: TournamentPaymentConfig;
  onPaymentUpdated?: (next: TournamentPaymentConfig) => void;
}

export function TournamentPaymentSettingsCard({
  tournamentId,
  tournamentSlug,
  hasClub = false,
  initialConfig,
  onPaymentUpdated,
}: TournamentPaymentSettingsCardProps) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  const [paymentEnabled, setPaymentEnabled] = useState<boolean>(
    initialConfig.paymentEnabled,
  );
  const [bankName, setBankName] = useState<string>(
    initialConfig.paymentBankName ?? '',
  );
  const [bankBin, setBankBin] = useState<string>(
    initialConfig.paymentBankBin ?? '',
  );
  const [accountNumber, setAccountNumber] = useState<string>(
    initialConfig.paymentAccountNumber ?? '',
  );
  const [accountHolder, setAccountHolder] = useState<string>(
    initialConfig.paymentAccountHolder ?? '',
  );
  const [feeInput, setFeeInput] = useState<string>(
    initialConfig.paymentFeeAmount !== null && initialConfig.paymentFeeAmount !== undefined
      ? String(initialConfig.paymentFeeAmount)
      : '',
  );
  const [memoTemplate, setMemoTemplate] = useState<string>(
    initialConfig.paymentMemoTemplate ?? 'DK {ten_vdv}',
  );
  const [paymentQrUrl, setPaymentQrUrl] = useState<string | null>(
    initialConfig.paymentQrUrl ?? null,
  );
  const [paymentNote, setPaymentNote] = useState<string>(
    initialConfig.paymentNote ?? '',
  );

  const [uploadingQr, setUploadingQr] = useState(false);
  const [fetchingClubChannel, setFetchingClubChannel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  useEffect(() => {
    setPaymentEnabled(initialConfig.paymentEnabled);
    setBankName(initialConfig.paymentBankName ?? '');
    setBankBin(initialConfig.paymentBankBin ?? '');
    setAccountNumber(initialConfig.paymentAccountNumber ?? '');
    setAccountHolder(initialConfig.paymentAccountHolder ?? '');
    setFeeInput(
      initialConfig.paymentFeeAmount !== null && initialConfig.paymentFeeAmount !== undefined
        ? String(initialConfig.paymentFeeAmount)
        : '',
    );
    setMemoTemplate(initialConfig.paymentMemoTemplate ?? 'DK {ten_vdv}');
    setPaymentQrUrl(initialConfig.paymentQrUrl ?? null);
    setPaymentNote(initialConfig.paymentNote ?? '');
  }, [initialConfig]);

  const parsedFeeAmount = useMemo(() => {
    const digits = feeInput.replace(/[^0-9]/g, '');
    if (!digits) return null;
    const num = Number.parseInt(digits, 10);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }, [feeInput]);

  const previewQr = useMemo(() => {
    const sampleMemo = renderPaymentMemoTemplate(memoTemplate, {
      playerName: 'Nguyen Van A',
      categoryName: 'Doi Nam',
    });
    return resolveTournamentPaymentQrImageUrl(
      {
        paymentQrUrl,
        paymentBankBin: bankBin || inferBankBinFromName(bankName),
        paymentBankName: bankName,
        paymentAccountNumber: accountNumber,
        paymentAccountHolder: accountHolder,
      },
      {
        amount: parsedFeeAmount,
        memo: sampleMemo,
      },
    );
  }, [paymentQrUrl, bankBin, bankName, accountNumber, accountHolder, parsedFeeAmount, memoTemplate]);

  const selectedPresetBin = useMemo(() => {
    const cleanBin = bankBin.replace(/[^0-9]/g, '');
    if (cleanBin && VIETNAM_POPULAR_BANKS.some((b) => b.bin === cleanBin)) {
      return cleanBin;
    }
    return inferBankBinFromName(bankName) ?? '';
  }, [bankBin, bankName]);

  const handleSelectBankPreset = (nextBin: string) => {
    setFeedback(null);
    if (!nextBin) {
      setBankBin('');
      return;
    }
    const found = findBankByBin(nextBin);
    if (found) {
      setBankBin(found.bin);
      setBankName(found.shortName);
    }
  };

  const handleAutofillFromClub = async () => {
    if (fetchingClubChannel) return;
    setFetchingClubChannel(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc(
        'get_tournament_club_default_payment_channel',
        { p_tournament_id: tournamentId },
      );
      if (error) throw new Error(error.message);
      const channel = data as {
        label?: string | null;
        channel_type?: string | null;
        bank_bin?: string | null;
        account_number?: string | null;
        account_holder?: string | null;
        qr_storage_path?: string | null;
      } | null;

      if (!channel || (!channel.account_number && !channel.qr_storage_path)) {
        setFeedback({
          type: 'err',
          text: 'CLB chưa cấu hình kênh nhận tiền hoặc mã QR mặc định trong mục Quỹ CLB.',
        });
        return;
      }

      const matchedBank = findBankByBin(channel.bank_bin);
      if (channel.bank_bin) setBankBin(channel.bank_bin);
      if (matchedBank) {
        setBankName(matchedBank.shortName);
      } else if (channel.channel_type === 'momo_group_qr') {
        setBankName('Ví MoMo');
        setBankBin('');
      } else if (channel.label) {
        setBankName(channel.label);
      }

      if (channel.account_number) setAccountNumber(channel.account_number);
      if (channel.account_holder) setAccountHolder(channel.account_holder);
      if (channel.qr_storage_path && !paymentQrUrl) {
        const resolved = resolveMediaUrl(channel.qr_storage_path);
        if (resolved) setPaymentQrUrl(channel.qr_storage_path);
      }
      setPaymentEnabled(true);
      if (!memoTemplate.trim()) {
        setMemoTemplate('DK {ten_vdv}');
      }
      setFeedback({
        type: 'ok',
        text: 'Đã lấy thông tin tài khoản từ CLB — hãy kiểm tra cú pháp và bấm Lưu thông tin thanh toán.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? `Không thể lấy cấu hình CLB: ${err.message}`
            : 'Không thể lấy cấu hình thanh toán CLB.',
      });
    } finally {
      setFetchingClubChannel(false);
    }
  };

  const handleUploadQrImage = async (file: File) => {
    if (uploadingQr) return;
    setUploadingQr(true);
    setFeedback(null);
    try {
      const processed = await processImageForFeedOrStory(file);
      const uploaded = await uploadMediaToR2(processed.blob, {
        scope: 'public-assets',
        folder: `tournament-payment-qr/${tournamentId}`,
        fallbackPath: `tournament-payment-qr/${tournamentId}/qr-${Date.now()}.webp`,
      });
      const storedPath = uploaded.provider === 'r2' ? uploaded.path : uploaded.publicUrl;
      if (paymentQrUrl && paymentQrUrl.startsWith('r2:') && paymentQrUrl !== storedPath) {
        void deleteMediaAsset(paymentQrUrl, 'public-assets');
      }
      setPaymentQrUrl(storedPath);
      setPaymentEnabled(true);
      setFeedback({
        type: 'ok',
        text: 'Đã tải ảnh mã QR lên! Bấm "Lưu thông tin thanh toán" để áp dụng lên link đăng ký.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể tải ảnh mã QR lên.',
      });
    } finally {
      setUploadingQr(false);
    }
  };

  const handleClearUploadedQr = () => {
    if (paymentQrUrl && paymentQrUrl.startsWith('r2:')) {
      void deleteMediaAsset(paymentQrUrl, 'public-assets');
    }
    setPaymentQrUrl(null);
  };

  const handleAppendVariable = (token: '{ten_vdv}' | '{noidung}') => {
    setMemoTemplate((prev) => {
      const trimmed = prev.trim();
      if (trimmed.toLowerCase().includes(token)) return prev;
      return trimmed ? `${trimmed} ${token}` : `DK ${token}`;
    });
  };

  const handleSavePaymentSettings = async () => {
    if (saving) return;
    if (paymentEnabled && !accountNumber.trim() && !paymentQrUrl) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng nhập Số tài khoản hoặc tải ảnh mã QR trước khi bật hiển thị đóng phí.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const effectiveBin =
        bankBin.replace(/[^0-9]/g, '').trim() || inferBankBinFromName(bankName) || null;
      const cleanMemo = memoTemplate.trim() || 'DK {ten_vdv}';

      const { data, error } = await supabase.rpc('update_tournament_payment_settings', {
        p_tournament_id: tournamentId,
        p_payment_enabled: paymentEnabled,
        p_payment_bank_name: bankName.trim() || null,
        p_payment_bank_bin: effectiveBin,
        p_payment_account_number: accountNumber.replace(/\s+/g, '').trim() || null,
        p_payment_account_holder: accountHolder.trim() || null,
        p_payment_fee_amount: parsedFeeAmount,
        p_payment_memo_template: cleanMemo,
        p_payment_qr_url: paymentQrUrl,
        p_payment_note: paymentNote.trim() || null,
      });

      if (error) throw new Error(error.message);

      const res = data as {
        payment_enabled?: boolean;
        payment_bank_name?: string | null;
        payment_bank_bin?: string | null;
        payment_account_number?: string | null;
        payment_account_holder?: string | null;
        payment_fee_amount?: number | null;
        payment_memo_template?: string | null;
        payment_qr_url?: string | null;
        payment_note?: string | null;
        payment_updated_at?: string | null;
      } | null;

      const updated: TournamentPaymentConfig = {
        paymentEnabled: res?.payment_enabled ?? paymentEnabled,
        paymentBankName: res?.payment_bank_name ?? (bankName.trim() || null),
        paymentBankBin: res?.payment_bank_bin ?? effectiveBin,
        paymentAccountNumber:
          res?.payment_account_number ?? (accountNumber.replace(/\s+/g, '').trim() || null),
        paymentAccountHolder: res?.payment_account_holder ?? (accountHolder.trim() || null),
        paymentFeeAmount:
          res?.payment_fee_amount !== undefined ? res.payment_fee_amount : parsedFeeAmount,
        paymentMemoTemplate: res?.payment_memo_template ?? cleanMemo,
        paymentQrUrl: res?.payment_qr_url !== undefined ? res.payment_qr_url : paymentQrUrl,
        paymentNote: res?.payment_note ?? (paymentNote.trim() || null),
        paymentUpdatedAt: res?.payment_updated_at ?? new Date().toISOString(),
      };

      onPaymentUpdated?.(updated);
      setFeedback({
        type: 'ok',
        text: updated.paymentEnabled
          ? 'Đã lưu & bật hiển thị thông tin đóng lệ phí / QR trên link đăng ký!'
          : 'Đã lưu cấu hình (đang tắt hiển thị trên phiếu đăng ký).',
      });
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể lưu cấu hình thanh toán.';
      setFeedback({
        type: 'err',
        text: msg.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY')
          ? 'Chỉ Ban Tổ Chức hoặc Quản trị CLB mới có quyền cập nhật thông tin thanh toán.'
          : `Lỗi: ${msg}`,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="tournament-payment-settings"
      data-testid="btc-payment-settings-card"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-[#0F3D2E]/10 text-[#0F3D2E] flex items-center justify-center shrink-0">
            <CreditCard className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Thanh toán lệ phí &amp; QR
            </h3>
            <p className="text-[11px] text-slate-500">
              Hiển thị STK &amp; mã QR ngay trên phiếu đăng ký cho VĐV quét chuyển khoản
            </p>
          </div>
        </div>

        {tournamentSlug && (
          <Link
            href={`/register/${tournamentSlug}`}
            target="_blank"
            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-slate-100 text-[11px] font-bold text-[#0F3D2E] shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Xem phiếu ĐK
          </Link>
        )}
      </div>

      {/* 1. Toggle switch */}
      <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-bold text-[#0F172A]">
            Hiển thị thông tin đóng phí trên phiếu đăng ký
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {paymentEnabled
              ? 'Đang bật — VĐV mở link đăng ký sẽ thấy thẻ QR & STK đóng lệ phí.'
              : 'Đang tắt — Chỉ hiện ô tải ảnh biên lai (nếu có).'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={paymentEnabled}
          data-testid="btc-payment-enabled-toggle"
          onClick={() => {
            setPaymentEnabled((v) => !v);
            setFeedback(null);
          }}
          className={cn(
            'relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none',
            paymentEnabled ? 'bg-[#0F3D2E]' : 'bg-slate-300',
          )}
        >
          <span
            className={cn(
              'pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out',
              paymentEnabled ? 'translate-x-5' : 'translate-x-0',
            )}
          />
        </button>
      </div>

      {/* 2. Autofill from Club Payment Channel */}
      {hasClub && (
        <Button
          type="button"
          variant="outline"
          disabled={fetchingClubChannel}
          onClick={() => void handleAutofillFromClub()}
          data-testid="btc-payment-autofill-club-btn"
          className="w-full min-h-[44px] rounded-xl border-[#C9A227]/60 bg-amber-50/50 hover:bg-amber-100/60 text-[#0F3D2E] text-xs font-bold"
        >
          {fetchingClubChannel ? (
            <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
          ) : (
            <Download className="w-4 h-4 mr-1.5 text-[#C9A227]" />
          )}
          Lấy nhanh từ cấu hình CLB
        </Button>
      )}

      {/* 3. Bank / Account / Fee / Memo fields (16px text-base to prevent iOS auto-zoom) */}
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-[#0F3D2E]" />
              Chọn nhanh ngân hàng (VietQR)
            </span>
            <select
              value={selectedPresetBin}
              onChange={(e) => handleSelectBankPreset(e.target.value)}
              data-testid="btc-payment-bank-preset"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            >
              <option value="">-- Chọn ngân hàng hoặc nhập tay --</option>
              {VIETNAM_POPULAR_BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>
                  {b.shortName}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700">
              Tên Ngân hàng / Ví điện tử
            </span>
            <input
              type="text"
              value={bankName}
              onChange={(e) => {
                const val = e.target.value;
                setBankName(val);
                const inferred = inferBankBinFromName(val);
                if (inferred) setBankBin(inferred);
                else if (val.toLowerCase().includes('momo')) setBankBin('');
              }}
              placeholder="VD: MB Bank, Vietcombank, Ví MoMo..."
              data-testid="btc-payment-bank-name"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700">Số tài khoản</span>
            <input
              type="text"
              inputMode="text"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder="VD: 0905123456 hoặc STK ngân hàng"
              data-testid="btc-payment-account-number"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>

          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700">Tên chủ tài khoản</span>
            <input
              type="text"
              value={accountHolder}
              onChange={(e) => setAccountHolder(e.target.value)}
              placeholder="VD: NGUYEN VAN A"
              data-testid="btc-payment-account-holder"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1 block">
            <span className="text-xs font-semibold text-slate-700 flex items-center justify-between gap-1">
              <span>Mức lệ phí / VĐV (VNĐ)</span>
              {parsedFeeAmount !== null && parsedFeeAmount > 0 && (
                <span className="text-[11px] font-bold text-[#165B43]">
                  {parsedFeeAmount.toLocaleString('vi-VN')}đ
                </span>
              )}
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={feeInput}
              onChange={(e) => setFeeInput(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="VD: 300000 (để trống nếu miễn phí)"
              data-testid="btc-payment-fee-amount"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-700">
                Cú pháp chuyển khoản
              </span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleAppendVariable('{ten_vdv}')}
                  className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0F3D2E] hover:bg-emerald-100"
                >
                  + {'{ten_vdv}'}
                </button>
                <button
                  type="button"
                  onClick={() => handleAppendVariable('{noidung}')}
                  className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                >
                  + {'{noidung}'}
                </button>
              </div>
            </div>
            <input
              type="text"
              value={memoTemplate}
              onChange={(e) => setMemoTemplate(e.target.value)}
              placeholder="VD: DK {ten_vdv} {noidung}"
              data-testid="btc-payment-memo-template"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
            />
          </div>
        </div>

        <label className="space-y-1 block">
          <span className="text-xs font-semibold text-slate-700">
            Ghi chú đóng phí cho VĐV (tùy chọn)
          </span>
          <input
            type="text"
            value={paymentNote}
            onChange={(e) => setPaymentNote(e.target.value)}
            placeholder="VD: Chuyển khoản trước khi bốc thăm để BTC chốt danh sách."
            data-testid="btc-payment-note"
            className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/25"
          />
        </label>

        {/* QR Upload & Live VietQR Preview */}
        <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3.5 flex flex-col sm:flex-row items-center gap-3.5">
          <div className="w-32 h-32 rounded-2xl border-2 border-[#C9A227]/60 bg-white flex items-center justify-center overflow-hidden shrink-0 p-1.5 shadow-2xs">
            {previewQr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewQr.url}
                alt="Xem trước mã QR đóng phí"
                data-testid="btc-payment-qr-preview-img"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="text-center text-slate-400 space-y-1 px-2">
                <QrCode className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-[10px] leading-tight">Chưa có mã QR</p>
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2 w-full">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-[#0F172A]">
                Ảnh mã QR chuyển khoản
              </span>
              {previewQr?.source === 'vietqr' && (
                <span className="rounded-full bg-emerald-100 text-[#0F3D2E] px-2 py-0.5 text-[10px] font-bold">
                  Tự tạo VietQR chuẩn
                </span>
              )}
              {previewQr?.source === 'uploaded' && (
                <span className="rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[10px] font-bold">
                  Ảnh QR tải lên
                </span>
              )}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Nhập Ngân hàng + Số tài khoản để hệ thống tự tạo mã <strong>VietQR</strong>, hoặc tải lên ảnh mã QR riêng (MoMo / QR cá nhân).
            </p>

            <input
              ref={qrFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadQrImage(file);
                e.target.value = '';
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={uploadingQr}
                onClick={() => qrFileInputRef.current?.click()}
                data-testid="btc-payment-upload-qr-btn"
                className="min-h-[40px] rounded-xl border-[#0F3D2E]/30 bg-white text-[#0F3D2E] text-xs font-semibold"
              >
                {uploadingQr ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <ImagePlus className="w-4 h-4 mr-1.5" />
                )}
                {paymentQrUrl ? 'Đổi ảnh QR khác' : 'Tải ảnh QR từ máy'}
              </Button>

              {paymentQrUrl && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleClearUploadedQr}
                  className="min-h-[40px] rounded-xl text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  Dùng VietQR tự động
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          data-testid="btc-payment-feedback"
          className={cn(
            'rounded-xl px-3 py-2.5 text-xs font-semibold border',
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
              : 'bg-rose-50 border-rose-200 text-rose-700',
          )}
        >
          {feedback.text}
        </div>
      )}

      <Button
        type="button"
        disabled={saving || uploadingQr}
        onClick={() => void handleSavePaymentSettings()}
        data-testid="btc-payment-save-btn"
        className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
      >
        {saving ? (
          <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
        ) : (
          <Check className="w-4 h-4 mr-1.5" />
        )}
        Lưu thông tin thanh toán
      </Button>
    </section>
  );
}
