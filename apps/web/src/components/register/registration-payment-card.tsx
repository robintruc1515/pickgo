'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  CreditCard,
  Download,
  Maximize2,
  QrCode,
  Settings,
  X,
} from 'lucide-react';
import {
  computeRegistrationFeeSummary,
  hasDisplayableTournamentPaymentInfo,
  renderPaymentMemoTemplate,
  resolveTournamentPaymentQrImageUrl,
  type TournamentPaymentConfig,
} from '@/lib/tournaments/payment-qr';

export function RegistrationPaymentCard({
  paymentConfig,
  playerName,
  teamName,
  categoryName,
  tournamentName,
  isDoublesPairCombined,
  title = '💳 Thông tin đóng lệ phí',
  feeUnitSuffix = null,
  feeBreakdownLabel = null,
  alwaysShowFallback = false,
  fallbackMessage = 'BTC chưa cập nhật STK/QR nhận lệ phí trên hệ thống — Đội trưởng vui lòng liên hệ BTC để nhận thông tin chuyển khoản.',
  canManagePayment = false,
  paymentSettingsHref = null,
}: {
  paymentConfig: TournamentPaymentConfig | null | undefined;
  playerName: string;
  teamName?: string | null;
  categoryName?: string | null;
  tournamentName: string;
  isDoublesPairCombined: boolean;
  title?: string;
  feeUnitSuffix?: string | null;
  feeBreakdownLabel?: string | null;
  alwaysShowFallback?: boolean;
  fallbackMessage?: string;
  canManagePayment?: boolean;
  paymentSettingsHref?: string | null;
}) {
  const [copiedField, setCopiedField] = useState<'account' | 'memo' | null>(null);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);

  const visible = hasDisplayableTournamentPaymentInfo(paymentConfig);

  const feeSummary = useMemo(
    () =>
      computeRegistrationFeeSummary({
        baseFeeAmount: paymentConfig?.paymentFeeAmount,
        isDoublesPairCombined,
      }),
    [paymentConfig?.paymentFeeAmount, isDoublesPairCombined],
  );

  const renderedMemo = useMemo(
    () =>
      renderPaymentMemoTemplate(paymentConfig?.paymentMemoTemplate, {
        playerName,
        teamName,
        categoryName,
        tournamentName,
      }),
    [paymentConfig?.paymentMemoTemplate, playerName, teamName, categoryName, tournamentName],
  );

  const qrResolved = useMemo(() => {
    if (!paymentConfig) return null;
    return resolveTournamentPaymentQrImageUrl(paymentConfig, {
      amount: feeSummary?.totalAmount ?? null,
      memo: renderedMemo,
    });
  }, [paymentConfig, feeSummary?.totalAmount, renderedMemo]);

  if (!visible || !paymentConfig) {
    if (!alwaysShowFallback) {
      return null;
    }

    return (
      <section
        data-testid="register-payment-fallback-card"
        className="rounded-2xl border border-[#C9A227]/45 bg-gradient-to-b from-[#FFFDF7] to-white p-3.5 sm:p-4 space-y-3 shadow-2xs"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#C9A227]/25 pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E] text-[#F4D77B] flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#0F3D2E] truncate">{title}</h3>
          </div>
          {feeSummary && (
            <div className="text-right shrink-0">
              <p
                data-testid="register-payment-total-amount"
                className="text-sm sm:text-base font-extrabold text-[#C81E3A] tabular-nums"
              >
                {feeSummary.totalAmount.toLocaleString('vi-VN')}đ{feeUnitSuffix ? ` ${feeUnitSuffix}` : ''}
              </p>
              {(feeBreakdownLabel || feeSummary.multiplier === 2) && (
                <p className="text-[10px] font-semibold text-slate-500 tabular-nums">
                  {feeBreakdownLabel ?? `${feeSummary.unitAmount.toLocaleString('vi-VN')}đ × 2 VĐV`}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950 leading-relaxed">
          {fallbackMessage}
        </div>

        {canManagePayment && paymentSettingsHref && (
          <Link
            href={paymentSettingsHref}
            data-testid="register-payment-btc-setup-link"
            className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
          >
            <Settings className="w-3.5 h-3.5 text-[#F4D77B]" />
            <span>⚙️ Cập nhật STK &amp; QR ngay →</span>
          </Link>
        )}
      </section>
    );
  }

  const handleCopy = async (field: 'account' | 'memo', text: string) => {
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((cur) => (cur === field ? null : cur));
      }, 2200);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  const handleDownloadQr = async (url: string) => {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('QR fetch failed');
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = 'pickgo-le-phi-qr.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <>
      <section
        data-testid="register-payment-info-card"
        className="rounded-2xl border border-[#C9A227]/50 bg-gradient-to-b from-[#FFFDF7] to-white p-3.5 sm:p-4 space-y-3.5 shadow-2xs"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#C9A227]/25 pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#0F3D2E] text-[#F4D77B] flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F3D2E] truncate">
                {title}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Quét mã QR hoặc sao chép STK bên dưới trước khi tải biên lai
              </p>
            </div>
          </div>
          {feeSummary && (
            <div className="text-right shrink-0">
              <p
                data-testid="register-payment-total-amount"
                className="text-sm sm:text-base font-extrabold text-[#C81E3A] tabular-nums"
              >
                {feeSummary.totalAmount.toLocaleString('vi-VN')}đ{feeUnitSuffix ? ` ${feeUnitSuffix}` : ''}
              </p>
              {(feeBreakdownLabel || feeSummary.multiplier === 2) && (
                <p className="text-[10px] font-semibold text-slate-500 tabular-nums">
                  {feeBreakdownLabel ?? `${feeSummary.unitAmount.toLocaleString('vi-VN')}đ × 2 VĐV`}
                </p>
              )}
            </div>
          )}
        </div>

        {/* QR Code + Account Info */}
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-3.5">
          {qrResolved && (
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="register-payment-qr-zoom-btn"
                onClick={() => setQrZoomOpen(true)}
                aria-label="Phóng to mã QR chuyển khoản"
                className="group relative w-40 h-40 rounded-2xl border-2 border-[#0F3D2E]/20 bg-white p-2 shadow-xs hover:border-[#0F3D2E] transition overflow-hidden flex items-center justify-center"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrResolved.url}
                  alt="Mã QR đóng lệ phí giải đấu"
                  data-testid="register-payment-qr-img"
                  className="w-full h-full object-contain"
                />
                <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-lg bg-[#0F3D2E]/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <Maximize2 className="w-3 h-3" />
                  Phóng to
                </span>
              </button>
              <span className="text-[11px] text-slate-500 font-medium">
                Chạm vào QR để phóng to quét
              </span>
            </div>
          )}

          <div className="flex-1 min-w-0 w-full space-y-2.5">
            {paymentConfig.paymentBankName && (
              <div className="rounded-xl bg-white border border-slate-200/90 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 shrink-0">Ngân hàng / Ví</span>
                <span
                  data-testid="register-payment-bank-name"
                  className="text-xs sm:text-sm font-bold text-[#0F172A] text-right truncate"
                >
                  {paymentConfig.paymentBankName}
                </span>
              </div>
            )}

            {paymentConfig.paymentAccountHolder && (
              <div className="rounded-xl bg-white border border-slate-200/90 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 shrink-0">Chủ tài khoản</span>
                <span
                  data-testid="register-payment-account-holder"
                  className="text-xs sm:text-sm font-bold text-[#0F172A] uppercase text-right truncate"
                >
                  {paymentConfig.paymentAccountHolder}
                </span>
              </div>
            )}

            {paymentConfig.paymentAccountNumber && (
              <div className="rounded-xl bg-white border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500">Số tài khoản</p>
                  <p
                    data-testid="register-payment-account-number"
                    className="text-sm sm:text-base font-extrabold text-[#0F3D2E] tracking-wide break-all"
                  >
                    {paymentConfig.paymentAccountNumber}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="register-copy-account-btn"
                  onClick={() =>
                    void handleCopy('account', paymentConfig.paymentAccountNumber!)
                  }
                  className="min-h-[44px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  {copiedField === 'account' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#F4D77B]" />
                      <span>Đã sao chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy STK</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Transfer Memo */}
            <div className="rounded-xl bg-white border border-amber-200 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Nội dung chuyển khoản</p>
                <p
                  data-testid="register-payment-memo"
                  className="text-xs sm:text-sm font-bold text-[#0F172A] break-words"
                >
                  {renderedMemo}
                </p>
              </div>
              <button
                type="button"
                data-testid="register-copy-memo-btn"
                onClick={() => void handleCopy('memo', renderedMemo)}
                className="min-h-[44px] px-3 rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5]/70 hover:bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                {copiedField === 'memo' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#165B43]" />
                    <span>Đã sao chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy nội dung</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {paymentConfig.paymentNote && (
          <div
            data-testid="register-payment-note"
            className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-xs text-amber-950 leading-relaxed"
          >
            <strong>Lưu ý từ BTC:</strong> {paymentConfig.paymentNote}
          </div>
        )}
      </section>

      {/* Fullscreen QR Lightbox Modal for easy phone scanning */}
      {qrZoomOpen && qrResolved && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mã QR chuyển khoản phóng to"
          data-testid="register-payment-qr-lightbox"
          className="fixed inset-0 z-[80] bg-black/85 flex flex-col items-center justify-center p-4"
          onClick={() => setQrZoomOpen(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-left min-w-0">
                <QrCode className="w-5 h-5 text-[#0F3D2E] shrink-0" />
                <h4 className="font-bold text-sm text-[#0F172A] truncate">
                  Quét mã QR đóng lệ phí
                </h4>
              </div>
              <button
                type="button"
                data-testid="register-payment-qr-lightbox-close"
                onClick={() => setQrZoomOpen(false)}
                aria-label="Đóng mã QR phóng to"
                className="min-w-[40px] min-h-[40px] rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl border-2 border-[#0F3D2E]/15 bg-white p-3 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrResolved.url}
                alt="Mã QR chuyển khoản lệ phí"
                className="w-full max-w-[280px] aspect-square object-contain"
              />
            </div>

            <div className="space-y-1 text-xs text-slate-600">
              {paymentConfig.paymentBankName && (
                <p className="font-bold text-slate-900">
                  {paymentConfig.paymentBankName}
                  {paymentConfig.paymentAccountNumber
                    ? ` • ${paymentConfig.paymentAccountNumber}`
                    : ''}
                </p>
              )}
              {paymentConfig.paymentAccountHolder && (
                <p className="uppercase font-semibold text-slate-700">
                  {paymentConfig.paymentAccountHolder}
                </p>
              )}
              {feeSummary && (
                <p className="text-sm font-extrabold text-[#C81E3A]">
                  Số tiền: {feeSummary.totalAmount.toLocaleString('vi-VN')}đ
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Nội dung: <strong className="text-slate-800">{renderedMemo}</strong>
              </p>
            </div>

            <button
              type="button"
              data-testid="register-payment-qr-download-btn"
              onClick={() => void handleDownloadQr(qrResolved.url)}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4 text-[#F4D77B]" />
              <span>Tải ảnh QR</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
