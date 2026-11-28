'use client';

import { useEffect, useState, useCallback } from 'react';
import { Wallet, QrCode, Scale, Plus, Loader2, CheckCircle2 } from 'lucide-react';
import {
  decodeEmvcoQr,
  computeClubFundBalance,
  buildVietQrUrl,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';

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

  // Channel form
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
  const [txRef, setTxRef] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  // Reconciliation form
  const [actualMomo, setActualMomo] = useState('');
  const [reconNote, setReconNote] = useState('');
  const [savingRecon, setSavingRecon] = useState(false);

  const loadData = useCallback(async () => {
    const [{ data: cData }, { data: eData }, { data: rData }] = await Promise.all([
      supabase.from('club_payment_channels').select('*').eq('club_id', clubId).order('created_at', { ascending: false }),
      supabase.from('club_fund_ledger').select('*').eq('club_id', clubId).order('occurred_at', { ascending: false }).limit(50),
      supabase.from('club_fund_reconciliations').select('*').eq('club_id', clubId).order('reconciled_at', { ascending: false }).limit(10),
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
      setMsg(`Giải mã EMVCo thành công: BIN ${decoded.bankBin ?? '?'} — STK ${decoded.accountNo ?? '?'}`);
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
    setMsg('Đã lưu kênh nhận tiền CLB.');
    void loadData();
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
        transaction_ref: txRef.trim() || null,
        recorded_by: user.id,
      });
    }
    setTitle('');
    setAmount('');
    setTxRef('');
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
    <div className="space-y-6">
      {/* Balance Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Tổng thu Quỹ CLB</p>
            <p className="text-xl font-bold text-green-700 mt-1">{formatVnd(summary.totalIncome)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Tổng chi Sinh hoạt</p>
            <p className="text-xl font-bold text-red-600 mt-1">{formatVnd(summary.totalExpense)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Số dư Sổ quỹ</p>
            <p className="text-xl font-bold text-gray-900 mt-1">{formatVnd(summary.ledgerBalance)}</p>
          </CardContent>
        </Card>
      </div>

      {msg && (
        <div className="flex items-center gap-2 text-xs p-3 rounded-lg bg-green-50 border border-green-200 text-green-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {msg}
        </div>
      )}

      {/* MoMo Group QR / Bank Channels */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <QrCode className="w-4 h-4 text-pink-600" />
            Kênh nhận tiền CLB (MoMo Group QR / VietQR)
          </CardTitle>
          <CardDescription>
            Dán chuỗi QR EMVCo để tự động tách Bank BIN &amp; STK hoặc nhập trực tiếp.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && (
            <form onSubmit={handleAddChannel} className="space-y-3 p-3 rounded-xl bg-gray-50 border">
              <div className="flex gap-2">
                <Input
                  placeholder="Dán chuỗi EMVCo QR (000201...) để giải mã tự động"
                  value={emvcoRaw}
                  onChange={(e) => setEmvcoRaw(e.target.value)}
                />
                <Button type="button" variant="outline" size="sm" onClick={handleDecodeQr}>
                  Giải mã QR
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={channelType}
                  onChange={(e) => setChannelType(e.target.value as typeof channelType)}
                  className="h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm"
                >
                  <option value="momo_group_qr">Quỹ Nhóm MoMo QR</option>
                  <option value="bank_vietqr">Ngân hàng VietQR</option>
                </select>
                <Input placeholder="Tên kênh *" value={label} onChange={(e) => setLabel(e.target.value)} required />
                <Input placeholder="Link Quỹ Nhóm MoMo (tùy chọn)" value={momoLink} onChange={(e) => setMomoLink(e.target.value)} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <Input placeholder="Mã BIN (VD: 970422)" value={bankBin} onChange={(e) => setBankBin(e.target.value)} />
                <Input placeholder="Số tài khoản" value={accountNo} onChange={(e) => setAccountNo(e.target.value)} />
                <Input placeholder="Chủ tài khoản" value={holderName} onChange={(e) => setHolderName(e.target.value)} />
                <Button type="submit" disabled={savingChannel}>
                  {savingChannel && <Loader2 className="w-4 h-4 animate-spin" />}
                  Lưu kênh
                </Button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <div key={ch.id} className="p-3 rounded-xl border bg-white flex items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-semibold text-sm">{ch.label}</div>
                    <Badge variant="purple">{ch.channel_type}</Badge>
                    {ch.decoded_account_no && (
                      <div className="text-xs text-gray-600">
                        BIN {ch.decoded_bank_bin} • STK: {ch.decoded_account_no}
                      </div>
                    )}
                    {ch.momo_group_link && (
                      <a href={ch.momo_group_link} target="_blank" rel="noreferrer" className="text-xs text-pink-600 hover:underline block">
                        Mở Quỹ Nhóm MoMo →
                      </a>
                    )}
                  </div>
                  {qr && <img src={qr} alt={ch.label} className="w-20 h-20 rounded border object-contain shrink-0" />}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Club Fund Ledger */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Wallet className="w-4 h-4 text-green-600" />
            Sổ Quỹ Sinh Hoạt CLB ({entries.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && (
            <form onSubmit={handleAddEntry} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'income' | 'expense')}
                className="h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm"
              >
                <option value="income">Thu quỹ</option>
                <option value="expense">Chi quỹ</option>
              </select>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm"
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
              <Input placeholder="Nội dung *" value={title} onChange={(e) => setTitle(e.target.value)} required />
              <Input type="number" placeholder="Số tiền *" value={amount} onChange={(e) => setAmount(e.target.value)} required />
              <Button type="submit" disabled={savingEntry}>
                {savingEntry ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Ghi quỹ
              </Button>
            </form>
          )}

          <div className="divide-y border rounded-lg max-h-72 overflow-y-auto">
            {entries.length === 0 ? (
              <p className="p-4 text-sm text-gray-500">Chưa có bút toán quỹ CLB nào.</p>
            ) : (
              entries.map((e) => (
                <div key={e.id} className="p-3 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-medium">{e.title}</div>
                    <Badge variant={e.direction === 'income' ? 'success' : 'danger'}>
                      {e.direction === 'income' ? 'Thu' : 'Chi'} • {e.entry_category}
                    </Badge>
                  </div>
                  <span className="font-bold">{formatVnd(Number(e.amount))}</span>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      {/* Balance Reconciliation */}
      {isAdmin && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-600" />
              Khớp số dư thực tế Quỹ Nhóm MoMo
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleReconcile} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input
                type="number"
                placeholder="Số dư thực tế trên MoMo (VNĐ)"
                value={actualMomo}
                onChange={(e) => setActualMomo(e.target.value)}
                required
              />
              <Input
                placeholder="Ghi chú đối soát"
                value={reconNote}
                onChange={(e) => setReconNote(e.target.value)}
              />
              <Button type="submit" disabled={savingRecon}>
                {savingRecon && <Loader2 className="w-4 h-4 animate-spin" />}
                Khớp số dư
              </Button>
            </form>
            {recons.length > 0 && (
              <div className="space-y-1 text-xs text-gray-600">
                {recons.slice(0, 3).map((r) => (
                  <div key={r.id} className="p-2 rounded bg-gray-50 border flex justify-between">
                    <span>
                      Sổ quỹ: {formatVnd(Number(r.ledger_balance))} | MoMo: {formatVnd(Number(r.actual_momo_balance))}
                    </span>
                    <span className="font-semibold">
                      Chênh lệch: {formatVnd(Number(r.difference_amount))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
