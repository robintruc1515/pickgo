import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDefaultTeamBattleMemoTemplate,
  computeRegistrationFeeSummary,
  computeTeamBattleFeeSummary,
  findBankByBin,
  formatVietnameseDate,
  hasDisplayableTournamentPaymentInfo,
  inferBankBinFromName,
  renderPaymentMemoTemplate,
  resolveTournamentPaymentQrImageUrl,
} from '../payment-qr';

describe('Tournament Fee Payment & QR Helpers', () => {
  it('resolves popular Vietnamese bank BINs by name or code without substring collisions', () => {
    expect(inferBankBinFromName('MB Bank')).toBe('970422');
    expect(inferBankBinFromName('MB')).toBe('970422');
    expect(inferBankBinFromName('Vietcombank')).toBe('970436');
    expect(inferBankBinFromName('Techcombank')).toBe('970407');
    expect(inferBankBinFromName('Sacombank')).toBe('970403');
    expect(inferBankBinFromName('Eximbank')).toBe('970431');
    expect(inferBankBinFromName('TCB')).toBe('970407');
    expect(inferBankBinFromName('Ví MoMo')).toBeNull();
    expect(findBankByBin('970422')?.shortName).toBe('MB Bank');
  });

  it('renders payment memo template with {ten_vdv} and {noidung} variables', () => {
    expect(
      renderPaymentMemoTemplate('DK {ten_vdv} - {noidung}', {
        playerName: 'Nguyễn Văn A',
        categoryName: 'Đôi Nam 5.5',
      }),
    ).toBe('DK Nguyễn Văn A - Đôi Nam 5.5');

    expect(
      renderPaymentMemoTemplate('DK {ten_vdv}', {
        playerName: '',
      }),
    ).toBe('DK Ten VDV');

    expect(
      renderPaymentMemoTemplate('[5H-S2] {ten_doi}', {
        teamName: 'Tuần Lộc Sông Hàn',
        playerName: 'Captain A',
      }),
    ).toBe('[5H-S2] Tuần Lộc Sông Hàn');

    expect(
      buildDefaultTeamBattleMemoTemplate('5H Dawn Cup – Season 2: Christmas Edition 2026'),
    ).toBe('[5H-S2] {ten_doi}');
    expect(buildDefaultTeamBattleMemoTemplate('Giải Mùa Xuân Đà Nẵng')).toBe(
      '[GIAI-MUA] {ten_doi}',
    );
  });

  it('formats ISO date strings as Vietnamese DD/MM/YYYY without timezone drift', () => {
    expect(formatVietnameseDate('2026-12-20')).toBe('20/12/2026');
    expect(formatVietnameseDate('2026-12-20T08:00:00Z')).toBe('20/12/2026');
    expect(formatVietnameseDate('20/12/2026')).toBe('20/12/2026');
    expect(formatVietnameseDate(null)).toBe('');
  });

  it('computes single vs pair-combined registration fee totals', () => {
    expect(
      computeRegistrationFeeSummary({
        baseFeeAmount: 300000,
        isDoublesPairCombined: false,
      }),
    ).toEqual({
      unitAmount: 300000,
      multiplier: 1,
      totalAmount: 300000,
    });

    expect(
      computeRegistrationFeeSummary({
        baseFeeAmount: 300000,
        isDoublesPairCombined: true,
      }),
    ).toEqual({
      unitAmount: 300000,
      multiplier: 2,
      totalAmount: 600000,
    });
  });

  it('computes Team Battle 4-player fee as per-player fee x rosterSize (200k x 4 = 800k)', () => {
    expect(
      computeTeamBattleFeeSummary({
        perPlayerFeeAmount: 200000,
        rosterSize: 4,
      }),
    ).toEqual({
      rosterSize: 4,
      perPlayerFee: 200000,
      teamFee: 800000,
    });

    expect(
      computeTeamBattleFeeSummary({
        perPlayerFeeAmount: 250000,
        configFeePerPlayer: 200000,
        configFeePerTeam: 800000,
        rosterSize: 4,
      }),
    ).toEqual({
      rosterSize: 4,
      perPlayerFee: 250000,
      teamFee: 1000000,
    });

    expect(
      computeTeamBattleFeeSummary({
        perPlayerFeeAmount: null,
        rosterSize: 4,
      }),
    ).toEqual({
      rosterSize: 4,
      perPlayerFee: 200000,
      teamFee: 800000,
    });
  });

  it('prioritizes uploaded QR image over auto-generated VietQR and checks visibility guard', () => {
    expect(
      hasDisplayableTournamentPaymentInfo({
        paymentEnabled: false,
        paymentBankName: 'MB Bank',
        paymentBankBin: '970422',
        paymentAccountNumber: '0905123456',
        paymentAccountHolder: 'CLB PICKGO',
        paymentFeeAmount: 300000,
        paymentMemoTemplate: 'DK {ten_vdv}',
        paymentQrUrl: null,
        paymentNote: null,
      }),
    ).toBe(false);

    const autoVietQr = resolveTournamentPaymentQrImageUrl(
      {
        paymentQrUrl: null,
        paymentBankBin: null,
        paymentBankName: 'MB Bank',
        paymentAccountNumber: '0905123456',
        paymentAccountHolder: 'Nguyễn Văn A',
      },
      {
        amount: 300000,
        memo: 'DK Nguyễn Văn A',
      },
    );

    expect(autoVietQr?.source).toBe('vietqr');
    expect(autoVietQr?.url).toContain('https://img.vietqr.io/image/970422-0905123456-compact2.png');
    expect(autoVietQr?.url).toContain('amount=300000');
    expect(autoVietQr?.url).toContain('addInfo=DK+Nguyen+Van+A');

    const uploadedQr = resolveTournamentPaymentQrImageUrl({
      paymentQrUrl: 'https://cdn.pickgo.live/public-assets/qr-custom.webp',
      paymentBankBin: '970422',
      paymentBankName: 'MB Bank',
      paymentAccountNumber: '0905123456',
      paymentAccountHolder: 'CLB PICKGO',
    });

    expect(uploadedQr).toEqual({
      url: 'https://cdn.pickgo.live/public-assets/qr-custom.webp',
      source: 'uploaded',
    });
  });

  it('enforces additive-only and BTC authorization invariants in Migration 123', () => {
    const migrationPath = path.resolve(
      process.cwd(),
      'supabase/migrations/20261208004500_123_tournament_payment_qr_settings.sql',
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS payment_enabled BOOLEAN NOT NULL DEFAULT false');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.update_tournament_payment_settings(');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.update_tournament_payment_settings(');
    expect(sql.trim().endsWith("NOTIFY pgrst, 'reload schema';")).toBe(true);
  });
});
