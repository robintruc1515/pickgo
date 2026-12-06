'use client';

import { useEffect, useState, useCallback } from 'react';
import { Wallet, Plus, QrCode, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import {
  computeGalaCostSplit,
  buildVietQrUrl,
  formatZaloRecapAndFeePost,
  type GalaTierPercent,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getCanonicalCurrentPageUrl } from '@/lib/app-url';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { CollapsibleCard } from '@/components/ui/collapsible-card';

interface LedgerRow {
  id: string;
  type: 'income' | 'expense';
  category: string;
  is_in_kind: boolean;
  amount: number;
  description: string;
  sponsor_name: string | null;
  created_at: string;
}

interface GalaSplitRow {
  id: string;
  title: string;
  total_bill: number;
  surplus_to_club_fund: number;
  bank_bin: string;
  bank_account: string;
  account_name: string;
  member_name: string;
  tier_percent: number;
  amount_due: number;
  amount_paid: number;
  status: string;
}

const BANKS = [
  { bin: '970415', name: 'VietinBank' },
  { bin: '970436', name: 'Vietcombank' },
  { bin: '970422', name: 'MBBank' },
  { bin: '970407', name: 'Techcombank' },
  { bin: '970418', name: 'BIDV' },
  { bin: '970416', name: 'ACB' },
];

const formatVnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export function FinanceGalaPanel({
  tournamentId,
  clubId,
  isAdmin,
}: {
  tournamentId: string;
  clubId: string | null;
  isAdmin: boolean;
}) {
  const supabase = createClient();
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [splits, setSplits] = useState<GalaSplitRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Ledger form
  const [entryType, setEntryType] = useState<'income' | 'expense'>('income');
  const [category, setCategory] = useState('entry_fee');
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [sponsorName, setSponsorName] = useState('');
  const [savingLedger, setSavingLedger] = useState(false);

  // Gala Split form
  const [galaTitle, setGalaTitle] = useState('Tiệc Gala Sau Giải');
  const [totalBill, setTotalBill] = useState('2000000');
  const [bankBin, setBankBin] = useState('970422');
  const [bankAccount, setBankAccount] = useState('');
  const [accountName, setAccountName] = useState('');
  const [membersText, setMembersText] = useState('Nguyễn Văn An | 100\nTrần Thị Bình | 50\nNhà tài trợ A | 0');
  const [savingGala, setSavingGala] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [{ data: lData }, { data: gData }] = await Promise.all([
      supabase
        .from('financial_ledger')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('created_at', { ascending: false }),
      supabase
        .from('gala_cost_splits')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('created_at', { ascending: true }),
    ]);
    setLedger((lData as LedgerRow[]) ?? []);
    setSplits((gData as GalaSplitRow[]) ?? []);
    setLoading(false);
  }, [supabase, tournamentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!desc.trim() || Number.isNaN(num) || num < 0) return;
    setSavingLedger(true);

    const isInKind = category === 'in_kind_sponsorship';
    await supabase.from('financial_ledger').insert({
      club_id: clubId,
      tournament_id: tournamentId,
      type: entryType,
      category,
      is_in_kind: isInKind,
      amount: Math.round(num),
      description: desc.trim(),
      sponsor_name: sponsorName.trim() || null,
    });

    setAmount('');
    setDesc('');
    setSponsorName('');
    setSavingLedger(false);
    void loadData();
  };

  const handleCreateGalaSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bill = Number(totalBill);
    if (Number.isNaN(bill) || bill <= 0) return;

    const parsedMembers = membersText
      .split(/\r?\n/)
      .map((line, idx) => {
        const [namePart, tierPart] = line.split('|').map((s) => s.trim());
        const tNum = Number(tierPart);
        const tierPercent: GalaTierPercent = tNum === 0 ? 0 : tNum === 50 ? 50 : 100;
        return { id: String(idx), name: namePart || `Thành viên ${idx + 1}`, tierPercent };
      })
      .filter((m) => m.name);

    if (parsedMembers.length === 0) return;
    setSavingGala(true);

    const computed = computeGalaCostSplit(bill, parsedMembers, 1000);

    await supabase.from('gala_cost_splits').insert(
      computed.members.map((m) => ({
        club_id: clubId,
        tournament_id: tournamentId,
        title: galaTitle.trim() || 'Tiệc Gala',
        total_bill: computed.totalBill,
        surplus_to_club_fund: computed.surplusToClubFund,
        bank_bin: bankBin,
        bank_account: bankAccount.trim(),
        account_name: accountName.trim(),
        member_name: m.name,
        tier_percent: m.tierPercent,
        amount_due: m.amountDue,
        amount_paid: m.amountDue === 0 ? 0 : 0,
      })),
    );

    setSavingGala(false);
    void loadData();
  };

  const handleMarkPaid = async (row: GalaSplitRow) => {
    await supabase
      .from('gala_cost_splits')
      .update({ amount_paid: row.amount_due })
      .eq('id', row.id);
    void loadData();
  };

  const handleDeleteLedger = async (id: string) => {
    await supabase.from('financial_ledger').delete().eq('id', id);
    void loadData();
  };

  const cashIncome = ledger
    .filter((r) => r.type === 'income' && !r.is_in_kind)
    .reduce((s, r) => s + r.amount, 0);
  const inKindTotal = ledger
    .filter((r) => r.is_in_kind)
    .reduce((s, r) => s + r.amount, 0);
  const expenseTotal = ledger
    .filter((r) => r.type === 'expense')
    .reduce((s, r) => s + r.amount, 0);
  const cashBalance = cashIncome - expenseTotal;

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-gray-500">
          Chỉ Quản trị viên / Chủ CLB mới có quyền xem sổ tài chính giải đấu.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Thu tiền mặt</p>
            <p className="text-lg font-bold text-green-700 mt-1">{formatVnd(cashIncome)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Tài trợ hiện vật</p>
            <p className="text-lg font-bold text-purple-700 mt-1">{formatVnd(inKindTotal)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Chi phí giải</p>
            <p className="text-lg font-bold text-red-600 mt-1">{formatVnd(expenseTotal)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-gray-500">Quỹ tiền mặt ròng</p>
            <p className={`text-lg font-bold mt-1 ${cashBalance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
              {formatVnd(cashBalance)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Financial Ledger */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Wallet className="w-4 h-4 text-green-600" />
            Sổ Thu – Chi Giải đấu
          </CardTitle>
          <CardDescription>
            Phân biệt rõ Tài trợ tiền mặt và Tài trợ hiện vật trực tiếp (sân, bóng, giải thưởng).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CollapsibleCard
            title="Ghi khoản Thu – Chi mới"
            subtitle="Thêm lệ phí, tài trợ tiền mặt/hiện vật hoặc chi phí sân"
          >
            <form onSubmit={handleAddLedger} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as 'income' | 'expense')}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
              >
                <option value="income">Khoản Thu</option>
                <option value="expense">Khoản Chi</option>
              </select>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
              >
                <option value="entry_fee">Lệ phí VĐV</option>
                <option value="cash_sponsorship">Tài trợ tiền mặt</option>
                <option value="in_kind_sponsorship">Tài trợ hiện vật</option>
                <option value="court_fee">Tiền sân</option>
                <option value="prize">Giải thưởng</option>
                <option value="gala">Gala</option>
                <option value="other">Khác</option>
              </select>
              <Input
                type="number"
                placeholder="Số tiền (VNĐ)"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <Input
                placeholder="Mô tả / Nhà tài trợ"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                required
              />
              <Button
                type="submit"
                disabled={savingLedger}
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-semibold"
              >
                {savingLedger ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Ghi sổ
              </Button>
            </form>
          </CollapsibleCard>

          {loading ? (
            <p className="text-sm text-gray-500">Đang tải sổ thu chi...</p>
          ) : ledger.length === 0 ? (
            <p className="text-sm text-gray-500">Chưa có giao dịch nào.</p>
          ) : (
            <div className="divide-y border rounded-lg">
              {ledger.map((row) => (
                <div key={row.id} className="p-3 flex items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium text-gray-900">{row.description}</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <Badge variant={row.type === 'income' ? 'success' : 'danger'}>
                        {row.type === 'income' ? 'Thu' : 'Chi'}
                      </Badge>
                      {row.is_in_kind && <Badge variant="purple">Hiện vật</Badge>}
                      {row.category === 'cash_sponsorship' && <Badge variant="info">Tài trợ tiền mặt</Badge>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold">{formatVnd(row.amount)}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteLedger(row.id)}
                      className="text-gray-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Gala Split + VietQR */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <QrCode className="w-4 h-4 text-green-600" />
            Chia tiền Gala (làm tròn 1.000đ) + Mã VietQR
          </CardTitle>
          <CardDescription>
            Tự động làm tròn lên bội số 1.000đ, phần dư cộng vào Quỹ CLB. Hỗ trợ tỷ lệ 0% / 50% / 100%.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleCreateGalaSplit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs">Tên buổi Gala</Label>
                <Input value={galaTitle} onChange={(e) => setGalaTitle(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Tổng hóa đơn (VNĐ)</Label>
                <Input
                  type="number"
                  value={totalBill}
                  onChange={(e) => setTotalBill(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label className="text-xs">Ngân hàng nhận</Label>
                <select
                  value={bankBin}
                  onChange={(e) => setBankBin(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base"
                >
                  {BANKS.map((b) => (
                    <option key={b.bin} value={b.bin}>
                      {b.name} ({b.bin})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Số tài khoản nhận</Label>
                <Input
                  placeholder="VD: 0901234567"
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                />
              </div>
              <div>
                <Label className="text-xs">Tên chủ tài khoản</Label>
                <Input
                  placeholder="VD: NGUYEN VAN AN"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Danh sách tham gia (Tên | Tỷ lệ 0, 50 hoặc 100)</Label>
              <textarea
                rows={3}
                value={membersText}
                onChange={(e) => setMembersText(e.target.value)}
                className="w-full rounded-lg border border-gray-300 p-2.5 text-sm"
              />
            </div>
            <Button type="submit" disabled={savingGala}>
              {savingGala && <Loader2 className="w-4 h-4 animate-spin" />}
              Tính chia tiền & Tạo mã VietQR
            </Button>
          </form>

          {splits.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-green-800 bg-green-50 border border-green-200 rounded-lg px-3 py-2">
                  Phần dư làm tròn vào Quỹ CLB: <strong>{formatVnd(splits[0]!.surplus_to_club_fund)}</strong>
                </div>
                <CopyZaloPostButton
                  label="Copy tin Thu quỹ Gala"
                  generateText={() =>
                    formatZaloRecapAndFeePost({
                      title: splits[0]!.title,
                      feeSummary: `Tổng bill ${formatVnd(splits[0]!.total_bill)} • Phần dư vào Quỹ CLB: ${formatVnd(splits[0]!.surplus_to_club_fund)}`,
                      unpaidMembers: splits
                        .filter((s) => s.status !== 'paid' && s.amount_due > 0)
                        .map((s) => ({ name: s.member_name, amountDue: s.amount_due })),
                      paymentUrl: getCanonicalCurrentPageUrl(),
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {splits.map((row) => {
                  const qrUrl =
                    row.bank_account && row.amount_due > 0
                      ? buildVietQrUrl({
                          bankBin: row.bank_bin,
                          accountNo: row.bank_account,
                          accountName: row.account_name,
                          amount: row.amount_due,
                          description: `Gala ${row.member_name}`,
                        })
                      : null;

                  return (
                    <div key={row.id} className="p-3 rounded-xl border bg-white flex items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="font-semibold text-sm">{row.member_name}</div>
                        <div className="text-xs text-gray-500">Mức đóng: {row.tier_percent}%</div>
                        <div className="text-sm font-bold text-gray-900">{formatVnd(row.amount_due)}</div>
                        <div className="flex items-center gap-2">
                          <Badge variant={row.status === 'paid' ? 'success' : 'warning'}>
                            {row.status === 'paid' ? 'Đã đóng' : 'Chờ đóng'}
                          </Badge>
                          {row.status !== 'paid' && (
                            <Button type="button" size="sm" variant="outline" onClick={() => handleMarkPaid(row)}>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Đã thu
                            </Button>
                          )}
                        </div>
                      </div>
                      {qrUrl && (
                        <img
                          src={qrUrl}
                          alt={`VietQR ${row.member_name}`}
                          className="w-24 h-24 rounded-lg border object-contain shrink-0"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
