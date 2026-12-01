'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Wallet,
  QrCode,
  Scale,
  Plus,
  Loader2,
  CheckCircle2,
  Copy,
  Download,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  decodeEmvcoQr,
  computeClubFundBalance,
  buildVietQrUrl,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { ClubFinanceV11Panel } from '@/components/clubs/club-finance-v11-panel';

interface ChannelRow {
  id: string;
  channel_type: string;
  label: string;
  decoded_bank_bin: string | null;
  decoded_account_no: string | null;
  account_holder_name: string | null;
  momo_group_link: string | null;
}

interface FundRow {
  id: string;
  direction: 'income' | 'expense';
  entry_category: string;
  title: string;
  amount: number;
  transaction_ref: string | null;
  occurred_at: string;
}

interface ReconRow {
  id: string;
  ledger_balance: number;
  actual_momo_balance: number;
  difference_amount: number;
  note: string | null;
  reconciled_at: string;
}

const formatVnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export function ClubFundPanel({
  clubId,
  isAdmin,
}: {
  clubId: string;
  isAdmin: boolean;
}) {
  const supabase = createClient();
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [entries, setEntries] = useState<FundRow[]>([]);
  const [recons, setRecons] = useState<ReconRow[]>([]);
  const [msg, setMsg] = useState('');
  const [channelSheetOpen, setChannelSheetOpen] = useState(false);

  // Channel form (inside Bottom Sheet)
  const [channelType, setChannelType] = useState<'momo_group_qr' | 'bank_vietqr'>('momo_group_qr');
  const [label, setLabel] = useState('Quỹ Nhóm MoMo CLB');
  const [emvcoRaw, setEmvcoRaw] = useState('');
  const [bankBin, setBankBin] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [holderName, setHolderName] = useState('');
  const [momoLink, setMomoLink] = useState('');
  const [savingChannel, setSavingChannel] = useState(false);

  // Ledger form
  const [direction, setDirection] = useState<'income' | 'expense'>('income');
  const [category, setCategory] = useState('monthly_dues');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  // Reconciliation form
  const [actualMomo, setActualMomo] = useState('');
  const [reconNote, setReconNote] = useState('');
  const [savingRecon, setSavingRecon] = useState(false);

  const loadData = useCallback(async () => {
    const [{ data: cData }, { data: eData }, { data: rData }] = await Promise.all([
      supabase
        .from('club_payment_channels')
        .select('*')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false }),
      supabase
        .from('club_fund_ledger')
        .select('*')
        .eq('club_id', clubId)
        .order('occurred_at', { ascending: false })
        .limit(50),
      supabase
        .from('club_fund_reconciliations')
        .select('*')
        .eq('club_id', clubId)
        .order('reconciled_at', { ascending: false })
        .limit(10),
    ]);
    setChannels((cData as ChannelRow[]) ?? []);
    setEntries((eData as FundRow[]) ?? []);
    setRecons((rData as ReconRow[]) ?? []);
  }, [supabase, clubId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = computeClubFundBalance(
    entries.map((e) => ({ direction: e.direction, amount: Number(e.amount) })),
  );

  const handleDecodeQr = () => {
    const decoded = decodeEmvcoQr(emvcoRaw);
    if (decoded.valid && (decoded.bankBin || decoded.accountNo)) {
      if (decoded.bankBin) setBankBin(decoded.bankBin);
      if (decoded.accountNo) setAccountNo(decoded.accountNo);
      if (decoded.merchantName) setHolderName(decoded.merchantName);
      setMsg(
        `Giải mã EMVCo thành công: BIN ${decoded.bankBin ?? '?'} — STK ${decoded.accountNo ?? '?'}`,
      );
    } else {
      setMsg('Không nhận diện được chuỗi EMVCo/VietQR hợp lệ. Bạn có thể nhập tay BIN & STK.');
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setSavingChannel(true);
    await supabase.from('club_payment_channels').insert({
      club_id: clubId,
      channel_type: channelType,
      label: label.trim(),
      decoded_bank_bin: bankBin.trim() || null,
      decoded_account_no: accountNo.trim() || null,
      account_holder_name: holderName.trim() || null,
      momo_group_link: momoLink.trim() || null,
    });
    setSavingChannel(false);
    setChannelSheetOpen(false);
    setMsg('Đã lưu kênh nhận tiền CLB.');
    void loadData();
  };

  const handleCopyAccount = async (stk: string) => {
    await navigator.clipboard.writeText(stk);
    setMsg(`Đã sao chép STK: ${stk}`);
  };

  const handleDownloadQr = async (qrUrl: string, fileLabel: string) => {
    try {
      const res = await fetch(qrUrl);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `qr-quy-${fileLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
    } catch {
      window.open(qrUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!title.trim() || Number.isNaN(num) || num < 0) return;
    setSavingEntry(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_fund_ledger').insert({
        club_id: clubId,
        direction,
        entry_category: category,
        title: title.trim(),
        amount: Math.round(num),
        recorded_by: user.id,
      });
    }
    setTitle('');
    setAmount('');
    setSavingEntry(false);
    void loadData();
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    const actual = Number(actualMomo);
    if (Number.isNaN(actual)) return;
    setSavingRecon(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_fund_reconciliations').insert({
        club_id: clubId,
        ledger_balance: summary.ledgerBalance,
        actual_momo_balance: Math.round(actual),
        note: reconNote.trim() || null,
        reconciled_by: user.id,
      });
    }
    setActualMomo('');
    setReconNote('');
    setSavingRecon(false);
    setMsg('Đã ghi nhận khớp số dư Quỹ Nhóm MoMo!');
    void loadData();
  };

  return (
    <div className="space-y-4">
      {/* 1. Unified Fund Overview Card */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">
            Số dư Sổ quỹ hiện tại
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {formatVnd(summary.ledgerBalance)}
          </p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
          <div>
            <p className="text-[11px] font-medium text-[#64748B]">Tổng thu</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-[#16A34A]">
              +{formatVnd(summary.totalIncome)}
            </p>
          </div>
          <div className="border-l border-slate-100 pl-3">
            <p className="text-[11px] font-medium text-[#64748B]">Tổng chi</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-[#C81E3A]">
              -{formatVnd(summary.totalExpense)}
            </p>
          </div>
        </div>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-[#ECFDF5] p-3 text-xs font-medium text-[#0F3D2E]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {/* 2. Payment Channel QR Area */}
      <Card className="rounded-2xl border-[#E5E7EB] shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
          <CardTitle className="flex items-center gap-2 text-base text-[#0F172A]">
            <QrCode className="h-4 w-4 text-[#0F3D2E]" />
            Kênh nhận tiền CLB
          </CardTitle>
          {isAdmin && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setChannelSheetOpen(true)}
              className="min-h-[40px] rounded-xl border-[#0F3D2E]/30 text-xs font-semibold text-[#0F3D2E] hover:bg-[#ECFDF5]"
            >
              <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
              Chỉnh sửa kênh nhận tiền
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {channels.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center">
              <p className="text-sm text-slate-600">Chưa cấu hình QR Quỹ CLB / MoMo.</p>
              {isAdmin && (
                <Button
                  type="button"
                  onClick={() => setChannelSheetOpen(true)}
                  className="mt-3 min-h-[48px] rounded-xl bg-[#0F3D2E] px-4 text-sm font-semibold text-white hover:bg-[#165B43]"
                >
                  Cấu hình Kênh nhận tiền
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {channels.map((ch) => {
                const qr =
                  ch.decoded_bank_bin && ch.decoded_account_no
                    ? buildVietQrUrl({
                        bankBin: ch.decoded_bank_bin,
                        accountNo: ch.decoded_account_no,
                        accountName: ch.account_holder_name ?? undefined,
                        amount: 0,
                        description: 'Dong quy CLB',
                      })
                    : null;
                return (
                  <div
                    key={ch.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F8F9FA] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-[#0F172A]">{ch.label}</span>
                        <Badge className="bg-[#ECFDF5] text-[#0F3D2E] border-emerald-200">
                          {ch.channel_type === 'momo_group_qr' ? 'MoMo QR' : 'VietQR'}
                        </Badge>
                      </div>
                      {ch.account_holder_name && (
                        <p className="text-xs font-semibold text-slate-700">
                          Chủ TK: {ch.account_holder_name}
                        </p>
                      )}
                      {ch.decoded_account_no && (
                        <p className="text-xs tabular-nums text-slate-600">
                          STK: <span className="font-bold">{ch.decoded_account_no}</span> • BIN{' '}
                          {ch.decoded_bank_bin}
                        </p>
                      )}
                      {ch.momo_group_link && (
                        <a
                          href={ch.momo_group_link}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-xs font-semibold text-[#C81E3A] hover:underline"
                        >
                          Mở Quỹ Nhóm MoMo →
                        </a>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1.5">
                        {ch.decoded_account_no && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleCopyAccount(ch.decoded_account_no!)}
                            className="h-9 rounded-lg text-xs"
                          >
                            <Copy className="mr-1.5 h-3.5 w-3.5" />
                            Sao chép STK
                          </Button>
                        )}
                        {qr && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleDownloadQr(qr, ch.label)}
                            className="h-9 rounded-lg text-xs"
                          >
                            <Download className="mr-1.5 h-3.5 w-3.5" />
                            Tải QR
                          </Button>
                        )}
                      </div>
                    </div>
                    {qr && (
                      <img
                        src={qr}
                        alt={ch.label}
                        className="h-28 w-28 shrink-0 self-center rounded-xl border border-slate-200 bg-white p-1 object-contain"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Club Fund Ledger */}
      <Card className="rounded-2xl border-[#E5E7EB] shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base text-[#0F172A]">
            <Wallet className="h-4 w-4 text-[#0F3D2E]" />
            Sổ Quỹ Sinh Hoạt ({entries.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && (
            <CollapsibleCard
              title="Ghi bút toán Thu – Chi mới"
              subtitle="Cập nhật sổ quỹ sinh hoạt CLB"
            >
              <form onSubmit={handleAddEntry} className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as 'income' | 'expense')}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
                >
                  <option value="income">Thu quỹ</option>
                  <option value="expense">Chi quỹ</option>
                </select>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
                >
                  <option value="monthly_dues">Quỹ tháng/quý</option>
                  <option value="guest_session_fee">Tiền sân vãng lai</option>
                  <option value="tournament_surplus">Kết chuyển dư giải</option>
                  <option value="interest_income">Tiền lời MoMo</option>
                  <option value="court_expense">Thuê sân định kỳ</option>
                  <option value="shuttlecock_water">Bóng &amp; Nước</option>
                  <option value="party_gift">Liên hoan / Quà</option>
                  <option value="balance_adjustment">Điều chỉnh số dư</option>
                  <option value="other">Khác</option>
                </select>
                <Input
                  placeholder="Nội dung *"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="min-h-[44px] rounded-xl"
                  required
                />
                <Input
                  type="number"
                  placeholder="Số tiền *"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="min-h-[44px] rounded-xl"
                  required
                />
                <Button
                  type="submit"
                  disabled={savingEntry}
                  className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-white hover:bg-[#165B43]"
                >
                  {savingEntry ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Ghi quỹ
                </Button>
              </form>
            </CollapsibleCard>
          )}

          <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {entries.length === 0 ? (
              <p className="p-4 text-center text-sm text-slate-500">
                Chưa có bút toán quỹ CLB nào.
              </p>
            ) : (
              entries.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#0F172A]">{e.title}</div>
                    <span
                      className={
                        e.direction === 'income'
                          ? 'text-[11px] font-semibold text-[#16A34A]'
                          : 'text-[11px] font-semibold text-[#C81E3A]'
                      }
                    >
                      {e.direction === 'income' ? 'Thu' : 'Chi'} • {e.entry_category}
                    </span>
                  </div>
                  <span
                    className={
                      e.direction === 'income'
                        ? 'shrink-0 font-bold tabular-nums text-[#16A34A]'
                        : 'shrink-0 font-bold tabular-nums text-[#C81E3A]'
                    }
                  >
                    {e.direction === 'income' ? '+' : '-'}
                    {formatVnd(Number(e.amount))}
                  </span>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      {/* 4. Reconciliation (Staff Only) */}
      {isAdmin && (
        <Card className="rounded-2xl border-[#E5E7EB] shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-[#0F172A]">
              <Scale className="h-4 w-4 text-[#0F3D2E]" />
              Khớp số dư thực tế Quỹ Nhóm MoMo
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleReconcile} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                type="number"
                placeholder="Số dư thực tế MoMo (VNĐ)"
                value={actualMomo}
                onChange={(e) => setActualMomo(e.target.value)}
                className="h-11 rounded-xl"
                required
              />
              <Input
                placeholder="Ghi chú đối soát"
                value={reconNote}
                onChange={(e) => setReconNote(e.target.value)}
                className="h-11 rounded-xl"
              />
              <Button
                type="submit"
                disabled={savingRecon}
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] text-white hover:bg-[#165B43]"
              >
                {savingRecon && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Khớp số dư
              </Button>
            </form>
            {recons.length > 0 && (
              <div className="space-y-1.5 text-xs text-slate-600">
                {recons.slice(0, 3).map((r) => (
                  <div
                    key={r.id}
                    className="flex justify-between rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  >
                    <span>
                      Sổ: {formatVnd(Number(r.ledger_balance))} | MoMo:{' '}
                      {formatVnd(Number(r.actual_momo_balance))}
                    </span>
                    <span className="font-bold tabular-nums">
                      Lệch: {formatVnd(Number(r.difference_amount))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Bottom Sheet: Cấu hình Kênh nhận tiền CLB */}
      {channelSheetOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">
                Cấu hình Kênh nhận tiền CLB
              </h3>
              <button
                type="button"
                onClick={() => setChannelSheetOpen(false)}
                aria-label="Đóng"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAddChannel} className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={channelType}
                  onChange={(e) => setChannelType(e.target.value as typeof channelType)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
                >
                  <option value="momo_group_qr">Quỹ Nhóm MoMo QR</option>
                  <option value="bank_vietqr">Ngân hàng VietQR</option>
                </select>
                <Input
                  placeholder="Tên kênh *"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="min-h-[44px] rounded-xl"
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  placeholder="Số tài khoản"
                  value={accountNo}
                  onChange={(e) => setAccountNo(e.target.value)}
                  className="min-h-[44px] rounded-xl"
                />
                <Input
                  placeholder="Tên chủ tài khoản"
                  value={holderName}
                  onChange={(e) => setHolderName(e.target.value)}
                  className="min-h-[44px] rounded-xl"
                />
              </div>

              <CollapsibleCard
                title="Tùy chọn nâng cao (EMVCo QR & Mã BIN)"
                subtitle="Giải mã nhanh từ chuỗi QR ngân hàng hoặc gắn link MoMo"
              >
                <div className="space-y-2.5">
                  <div className="flex gap-2">
                    <Input
                      placeholder="Dán chuỗi EMVCo QR (000201...)"
                      value={emvcoRaw}
                      onChange={(e) => setEmvcoRaw(e.target.value)}
                      className="min-h-[44px] rounded-xl"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleDecodeQr}
                      className="min-h-[44px] shrink-0 rounded-xl border-[#0F3D2E] text-[#0F3D2E]"
                    >
                      Giải mã QR
                    </Button>
                  </div>
                  <Input
                    placeholder="Mã BIN ngân hàng (VD: 970422)"
                    value={bankBin}
                    onChange={(e) => setBankBin(e.target.value)}
                    className="min-h-[44px] rounded-xl"
                  />
                  <Input
                    placeholder="Link Quỹ Nhóm MoMo (tùy chọn)"
                    value={momoLink}
                    onChange={(e) => setMomoLink(e.target.value)}
                    className="min-h-[44px] rounded-xl"
                  />
                </div>
              </CollapsibleCard>

              <Button
                type="submit"
                disabled={savingChannel}
                className="mt-2 min-h-[48px] w-full rounded-xl bg-[#0F3D2E] text-sm font-bold text-white hover:bg-[#165B43]"
              >
                {savingChannel && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Lưu kênh nhận tiền
              </Button>
            </form>
          </div>
        </div>
      )}
      <ClubFinanceV11Panel clubId={clubId} isAdmin={isAdmin} />
    </div>
  );
}
