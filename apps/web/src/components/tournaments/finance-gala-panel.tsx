'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardList,
  Download,
  Gift,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildTournamentBudgetCsv,
  buildVietQrUrl,
  calculateTournamentBudgetSummary,
  computeGalaCostSplit,
  evaluateTournamentLedgerRow,
  formatZaloRecapAndFeePost,
  type GalaTierPercent,
  type TournamentBudgetRowStatus,
  type TournamentLedgerDirection,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getCanonicalCurrentPageUrl } from '@/lib/app-url';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { EditableLedgerItem } from '@/components/tournaments/TournamentLedgerItemSheet';

const TournamentLedgerItemSheet = dynamic(
  () =>
    import('@/components/tournaments/TournamentLedgerItemSheet').then(
      (m) => m.TournamentLedgerItemSheet,
    ),
  { ssr: false },
);

interface LedgerRow {
  id: string;
  type: TournamentLedgerDirection;
  category: string;
  is_in_kind: boolean;
  amount: number;
  planned_amount: number;
  actual_amount: number | null;
  status: string;
  actual_paid_at: string | null;
  proof_url: string | null;
  note: string | null;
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

type FilterKey = 'all' | 'income' | 'expense' | 'pending' | 'variance';

const BANKS = [
  { bin: '970415', name: 'VietinBank' },
  { bin: '970436', name: 'Vietcombank' },
  { bin: '970422', name: 'MBBank' },
  { bin: '970407', name: 'Techcombank' },
  { bin: '970418', name: 'BIDV' },
  { bin: '970416', name: 'ACB' },
];

const formatVnd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

function compactVnd(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    const val = (abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1).replace('.', ',');
    return `${n < 0 ? '-' : ''}${val}tr`;
  }
  if (abs >= 1_000) {
    return `${n < 0 ? '-' : ''}${Math.round(abs / 1_000)}k`;
  }
  return `${Math.round(n)}đ`;
}

function statusBadgeStyle(status: TournamentBudgetRowStatus, type: TournamentLedgerDirection): string {
  if (status === 'pending_actual') return 'bg-slate-100 text-slate-700 border-slate-200';
  if (status === 'unplanned') return 'bg-amber-50 text-amber-900 border-amber-300';
  if (status === 'on_budget') return 'bg-emerald-50 text-[#0F3D2E] border-emerald-200';
  if (status === 'over_budget') {
    return type === 'expense'
      ? 'bg-rose-50 text-[#C81E3A] border-rose-200'
      : 'bg-emerald-50 text-[#0F3D2E] border-emerald-200';
  }
  return type === 'expense'
    ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
    : 'bg-amber-50 text-amber-900 border-amber-200';
}

function statusPrefixEmoji(status: TournamentBudgetRowStatus, type: TournamentLedgerDirection): string {
  if (status === 'pending_actual') return '⏳';
  if (status === 'unplanned') return '🟠';
  if (status === 'on_budget') return '🟢';
  if (status === 'over_budget') return type === 'expense' ? '🔴' : '🟢';
  return type === 'expense' ? '🟢' : '⚠️';
}

export function FinanceGalaPanel({
  tournamentId,
  clubId,
  isAdmin,
}: {
  tournamentId: string;
  clubId: string | null;
  isAdmin: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [splits, setSplits] = useState<GalaSplitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Lazy Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<'full' | 'quick_settle'>('full');
  const [sheetItem, setSheetItem] = useState<EditableLedgerItem | null>(null);
  const [billPreviewUrl, setBillPreviewUrl] = useState<string | null>(null);

  // Gala Split state
  const [galaCostSource, setGalaCostSource] = useState<'actual' | 'planned'>('actual');
  const [galaTitle, setGalaTitle] = useState('Tiệc Gala Sau Giải');
  const [totalBill, setTotalBill] = useState('2000000');
  const [bankBin, setBankBin] = useState('970422');
  const [bankAccount, setBankAccount] = useState('');
  const [accountName, setAccountName] = useState('');
  const [membersText, setMembersText] = useState(
    'Nguyễn Văn An | 100\nTrần Thị Bình | 50\nNhà tài trợ A | 0',
  );
  const [savingGala, setSavingGala] = useState(false);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [{ data: lData }, { data: gData }] = await Promise.all([
      db
        .from('financial_ledger')
        .select(
          'id, type, category, is_in_kind, amount, planned_amount, actual_amount, status, actual_paid_at, proof_url, note, description, sponsor_name, created_at',
        )
        .eq('tournament_id', tournamentId)
        .order('created_at', { ascending: false }),
      supabase
        .from('gala_cost_splits')
        .select('*')
        .eq('tournament_id', tournamentId)
        .order('created_at', { ascending: true }),
    ]);

    const normalized: LedgerRow[] = ((lData ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      type: r.type === 'income' ? 'income' : 'expense',
      category: String(r.category ?? 'other'),
      is_in_kind: Boolean(r.is_in_kind),
      amount: Number(r.amount ?? 0),
      planned_amount: Number(r.planned_amount ?? r.amount ?? 0),
      actual_amount:
        r.actual_amount === null || r.actual_amount === undefined
          ? null
          : Number(r.actual_amount),
      status: String(r.status ?? 'planned'),
      actual_paid_at: (r.actual_paid_at as string | null) ?? null,
      proof_url: (r.proof_url as string | null) ?? null,
      note: (r.note as string | null) ?? null,
      description: String(r.description ?? ''),
      sponsor_name: (r.sponsor_name as string | null) ?? null,
      created_at: String(r.created_at ?? ''),
    }));

    setLedger(normalized);
    setSplits((gData as GalaSplitRow[]) ?? []);
    setLoading(false);
  }, [db, supabase, tournamentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = useMemo(() => calculateTournamentBudgetSummary(ledger), [ledger]);

  const evaluatedPairs = useMemo(
    () =>
      ledger.map((row) => ({
        row,
        eval: evaluateTournamentLedgerRow(row),
      })),
    [ledger],
  );

  const filteredPairs = useMemo(() => {
    return evaluatedPairs.filter(({ row, eval: ev }) => {
      if (filter === 'income') return row.type === 'income';
      if (filter === 'expense') return row.type === 'expense';
      if (filter === 'pending') return ev.rowStatus === 'pending_actual';
      if (filter === 'variance') {
        return ev.rowStatus === 'over_budget' || ev.rowStatus === 'unplanned';
      }
      return true;
    });
  }, [evaluatedPairs, filter]);

  const hasExpenseItems = ledger.some((r) => r.type === 'expense');

  // Auto-sync Gala ledger totals helper
  const galaLedgerTotals = useMemo(() => {
    const galaRows = ledger.filter(
      (r) =>
        r.type === 'expense' &&
        !r.is_in_kind &&
        (r.category === 'gala' || r.category === 'gala_party'),
    );
    const actual = galaRows.reduce((s, r) => s + (r.actual_amount ?? 0), 0);
    const planned = galaRows.reduce((s, r) => s + r.planned_amount, 0);
    return { count: galaRows.length, actual, planned };
  }, [ledger]);

  const handleApplyGalaSource = (src: 'actual' | 'planned') => {
    setGalaCostSource(src);
    const target = src === 'actual' ? galaLedgerTotals.actual : galaLedgerTotals.planned;
    if (target > 0) {
      setTotalBill(String(Math.round(target)));
    }
  };

  const handleSeedBudgetTemplate = async () => {
    setBusyAction('seed');
    const { data, error } = await db.rpc('seed_tournament_budget_template', {
      p_tournament_id: tournamentId,
    });
    setBusyAction(null);
    if (error) {
      showToast(error.message || 'Không tạo được khung dự trù.', 'err');
      return;
    }
    const inserted = Number(data?.inserted_count ?? 0);
    showToast(
      inserted > 0
        ? `Đã tạo ${inserted} hạng mục chi phí dự trù mẫu!`
        : 'Các hạng mục dự trù mẫu đều đã có sẵn.',
    );
    void loadData();
  };

  const handleSyncEntryFee = async () => {
    setBusyAction('sync_fee');
    const { data, error } = await db.rpc('sync_tournament_entry_fee_ledger', {
      p_tournament_id: tournamentId,
    });
    setBusyAction(null);
    if (error) {
      showToast(error.message || 'Không đồng bộ được lệ phí VĐV.', 'err');
      return;
    }
    showToast(
      `Đã đồng bộ Lệ phí: ${Number(data?.paid_count ?? 0)}/${Number(data?.total_count ?? 0)} lượt đã đóng (TT ${formatVnd(Number(data?.actual_entry_fee ?? 0))}).`,
    );
    void loadData();
  };

  const handleExportCsv = () => {
    const csv = buildTournamentBudgetCsv(ledger);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `so-thu-chi-giai-${tournamentId.slice(0, 8)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Đã xuất file Excel (.csv) UTF-8!');
  };

  const handleViewBill = async (proofPath: string) => {
    setBusyAction(`bill-${proofPath}`);
    const { data, error } = await supabase.storage
      .from('private-financials')
      .createSignedUrl(proofPath, 300);
    setBusyAction(null);
    if (error || !data?.signedUrl) {
      showToast('Không mở được hóa đơn riêng tư lúc này.', 'err');
      return;
    }
    setBillPreviewUrl(data.signedUrl);
  };

  const handleDeleteLedger = async (id: string) => {
    setBusyAction(`del-${id}`);
    const { error } = await db.from('financial_ledger').delete().eq('id', id);
    setBusyAction(null);
    setConfirmDeleteId(null);
    if (error) {
      showToast(error.message || 'Không xóa được khoản mục.', 'err');
      return;
    }
    showToast('Đã xóa khoản mục khỏi sổ.');
    void loadData();
  };

  const handleTransferToClubFund = async () => {
    if (!clubId) return;
    setBusyAction('transfer');
    const { data, error } = await db.rpc('transfer_tournament_balance_to_club_fund', {
      p_tournament_id: tournamentId,
    });
    setBusyAction(null);
    if (error) {
      const msg = String(error.message ?? '');
      showToast(
        msg.includes('ZERO_ACTUAL_BALANCE')
          ? 'Số dư thực tế hiện bằng 0đ, chưa cần kết chuyển.'
          : msg || 'Không kết chuyển được sang Quỹ CLB.',
        'err',
      );
      return;
    }
    showToast(
      `Đã kết chuyển ${formatVnd(Number(data?.actual_balance ?? 0))} sang Sổ Quỹ CLB!`,
    );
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
        amount_paid: 0,
      })),
    );

    setSavingGala(false);
    showToast('Đã tạo bảng chia tiền Gala & mã VietQR!');
    void loadData();
  };

  const handleMarkPaid = async (row: GalaSplitRow) => {
    await supabase
      .from('gala_cost_splits')
      .update({ amount_paid: row.amount_due })
      .eq('id', row.id);
    void loadData();
  };

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-gray-500">
          Chỉ Ban Tổ Chức, Ban quản trị / Thủ quỹ CLB hoặc Super Admin mới có quyền xem sổ tài chính giải đấu.
        </CardContent>
      </Card>
    );
  }

  const openAddSheet = () => {
    setSheetItem(null);
    setSheetMode('full');
    setSheetOpen(true);
  };

  const openEditSheet = (row: LedgerRow) => {
    setSheetItem({
      id: row.id,
      type: row.type,
      category: row.category,
      is_in_kind: row.is_in_kind,
      description: row.description,
      sponsor_name: row.sponsor_name,
      planned_amount: row.planned_amount,
      actual_amount: row.actual_amount,
      status: row.status,
      proof_url: row.proof_url,
      note: row.note,
    });
    setSheetMode('full');
    setSheetOpen(true);
  };

  const openQuickSettleSheet = (row: LedgerRow) => {
    setSheetItem({
      id: row.id,
      type: row.type,
      category: row.category,
      is_in_kind: row.is_in_kind,
      description: row.description,
      sponsor_name: row.sponsor_name,
      planned_amount: row.planned_amount,
      actual_amount: row.actual_amount,
      status: row.status,
      proof_url: row.proof_url,
      note: row.note,
    });
    setSheetMode('quick_settle');
    setSheetOpen(true);
  };

  return (
    <div className="space-y-4">
      {toast && (
        <div
          role="status"
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-bold shadow-xs',
            toast.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {toast.text}
        </div>
      )}

      {/* 4 KPI Summary Cards (2×2 on mobile 390×844, 4 cols on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="rounded-2xl border border-emerald-200/80 bg-white p-3.5 shadow-xs space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Tổng Thu (Tiền mặt)
          </p>
          <p className="text-lg sm:text-xl font-black text-[#0F3D2E] tabular-nums leading-tight">
            {formatVnd(summary.actualIncome)}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
            Dự tính: {formatVnd(summary.plannedIncome)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Tổng Chi
            </p>
            {summary.actualExpense > 0 && summary.plannedExpense > 0 && summary.expenseVariance !== 0 && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                  summary.expenseVariance > 0
                    ? 'bg-rose-50 text-[#C81E3A]'
                    : 'bg-emerald-50 text-[#0F3D2E]',
                )}
              >
                {summary.expenseVariance > 0
                  ? `🔴 Vượt +${compactVnd(summary.expenseVariance)}`
                  : `🟢 Tiết kiệm ${compactVnd(summary.expenseVariance)}`}
              </span>
            )}
          </div>
          <p className="text-lg sm:text-xl font-black text-[#0F172A] tabular-nums leading-tight">
            {formatVnd(summary.actualExpense)}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
            Dự tính: {formatVnd(summary.plannedExpense)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Số Dư Thực Tế
          </p>
          <p
            className={cn(
              'text-lg sm:text-xl font-black tabular-nums leading-tight',
              summary.actualBalance >= 0 ? 'text-[#165B43]' : 'text-[#C81E3A]',
            )}
          >
            {formatVnd(summary.actualBalance)}
          </p>
          <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
            Dự kiến ban đầu: {formatVnd(summary.plannedBalance)}
          </p>
        </div>

        <div className="rounded-2xl border border-[#C9A227]/50 bg-gradient-to-br from-[#FFFDF5] to-white p-3.5 shadow-xs space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A6D0B]">
            Ước tính Kết Giải
          </p>
          <p
            className={cn(
              'text-lg sm:text-xl font-black tabular-nums leading-tight',
              summary.projectedFinalBalance >= 0 ? 'text-[#0F3D2E]' : 'text-[#C81E3A]',
            )}
          >
            {formatVnd(summary.projectedFinalBalance)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600 tabular-nums">
            {summary.pendingExpenseCount > 0
              ? `Còn ${summary.pendingExpenseCount} khoản chi chưa chốt TT`
              : 'Đã chốt đủ các khoản chi'}
          </p>
        </div>
      </div>

      {/* In-kind sponsorship isolation strip */}
      {(summary.inKindTotalPlanned > 0 || summary.inKindTotalActual > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-purple-200 bg-purple-50/70 px-3.5 py-2.5 text-xs text-purple-900">
          <span className="inline-flex items-center gap-1.5 font-extrabold">
            <Gift className="h-4 w-4 text-purple-700" />
            Tài trợ hiện vật (tách riêng, không tính tiền mặt)
          </span>
          <span className="font-bold tabular-nums">
            TT: {formatVnd(summary.inKindTotalActual)} • Dự tính: {formatVnd(summary.inKindTotalPlanned)}
          </span>
        </div>
      )}

      {/* Unplanned / pending warning strip */}
      {summary.unplannedExpenseTotal > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
          <span className="tabular-nums">
            Có khoản chi phát sinh ngoài dự tính: {formatVnd(summary.unplannedExpenseTotal)}
          </span>
        </div>
      )}

      {/* Ledger Card */}
      <Card className="border-slate-200 shadow-xs">
        <CardHeader className="pb-3 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2 text-[#0F3D2E]">
                <Wallet className="w-4 h-4 text-[#C9A227]" />
                Sổ Thu – Chi Giải đấu (Dự tính vs. Thực tế)
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Lập khung dự trù trước giải, chốt số thực tế &amp; đối soát chênh lệch sau giải.
              </CardDescription>
            </div>
          </div>

          {/* Quick Actions Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAddSheet}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43]"
            >
              <Plus className="h-4 w-4 text-[#C9A227]" />
              Thêm khoản Thu/Chi
            </button>

            <button
              type="button"
              disabled={busyAction === 'sync_fee'}
              onClick={() => void handleSyncEntryFee()}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-emerald-100 disabled:opacity-60"
            >
              {busyAction === 'sync_fee' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Đồng bộ Lệ phí VĐV
            </button>

            <button
              type="button"
              disabled={busyAction === 'seed'}
              onClick={() => void handleSeedBudgetTemplate()}
              className={cn(
                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold transition disabled:opacity-60',
                !hasExpenseItems
                  ? 'bg-[#C9A227] text-[#0F3D2E] shadow-xs hover:bg-[#dfb93a]'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
              )}
            >
              {busyAction === 'seed' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ClipboardList className="h-4 w-4" />
              )}
              Tạo khung dự trù
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4 text-[#0F3D2E]" />
              Xuất Excel (.csv)
            </button>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {[
              { id: 'all' as FilterKey, label: `Tất cả (${ledger.length})` },
              { id: 'income' as FilterKey, label: '📥 Khoản Thu' },
              { id: 'expense' as FilterKey, label: '📤 Khoản Chi' },
              {
                id: 'pending' as FilterKey,
                label: `⏳ Chưa chốt TT (${summary.pendingTotalCount})`,
              },
              {
                id: 'variance' as FilterKey,
                label: `🔴 Vượt / Phát sinh (${summary.overBudgetOrUnplannedCount})`,
              },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={cn(
                  'min-h-[38px] shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-bold transition tabular-nums',
                  filter === pill.id
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {loading ? (
            <p className="py-6 text-center text-sm text-slate-500">Đang tải sổ thu chi...</p>
          ) : filteredPairs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">
                {ledger.length === 0
                  ? 'Chưa có khoản Thu/Chi nào trong giải đấu'
                  : 'Không có khoản mục nào khớp bộ lọc hiện tại'}
              </p>
              {ledger.length === 0 && (
                <p className="text-xs text-slate-500">
                  Bấm <strong>Tạo khung dự trù</strong> để sinh sẵn 8 hạng mục chi phí tiêu chuẩn của giải.
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Mobile 2-tier Cards (< md) */}
              <div className="space-y-2.5 md:hidden">
                {filteredPairs.map(({ row, eval: ev }) => (
                  <article
                    key={row.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={row.type === 'income' ? 'success' : 'danger'}>
                          {row.type === 'income' ? 'Thu' : 'Chi'}
                        </Badge>
                        <span className="text-[11px] font-bold text-slate-500">
                          {ev.categoryLabelVi}
                        </span>
                        {row.is_in_kind && (
                          <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10px] font-extrabold text-purple-800">
                            🎁 Hiện vật
                          </span>
                        )}
                      </div>
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-extrabold tabular-nums',
                          statusBadgeStyle(ev.rowStatus, row.type),
                        )}
                      >
                        {statusPrefixEmoji(ev.rowStatus, row.type)} {ev.rowStatusLabelVi}
                        {ev.variance !== null && ev.variance !== 0
                          ? ` ${ev.variance > 0 ? '+' : ''}${compactVnd(ev.variance)}`
                          : ''}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm font-extrabold text-[#0F172A]">{row.description}</h3>
                      {row.note && (
                        <p className="mt-0.5 text-[11px] text-slate-500">{row.note}</p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F8FAFC] p-2.5 text-xs tabular-nums">
                      <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Dự tính</p>
                        <p className="font-bold text-slate-700">{formatVnd(ev.plannedAmount)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Thực tế</p>
                        <p
                          className={cn(
                            'font-extrabold',
                            ev.actualAmount === null ? 'text-slate-400 italic' : 'text-[#0F3D2E]',
                          )}
                        >
                          {ev.actualAmount === null ? '— Chưa nhập' : formatVnd(ev.actualAmount)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {ev.actualAmount === null && (
                        <button
                          type="button"
                          onClick={() => openQuickSettleSheet(row)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#C9A227]" />
                          Chốt thực tế
                        </button>
                      )}
                      {row.proof_url && (
                        <button
                          type="button"
                          onClick={() => void handleViewBill(row.proof_url!)}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold text-[#0F3D2E]"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          Xem bill
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditSheet(row)}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </button>
                      {confirmDeleteId === row.id ? (
                        <button
                          type="button"
                          disabled={busyAction === `del-${row.id}`}
                          onClick={() => void handleDeleteLedger(row.id)}
                          className="inline-flex min-h-[40px] items-center rounded-xl bg-[#C81E3A] px-2.5 text-xs font-bold text-white"
                        >
                          Xác nhận xóa
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(row.id)}
                          aria-label="Xóa khoản mục"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:border-rose-200 hover:text-[#C81E3A]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              {/* Desktop 5-column Table (md+) */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2.5">Khoản mục</th>
                      <th className="px-3 py-2.5 text-right">Dự tính</th>
                      <th className="px-3 py-2.5 text-right">Thực tế</th>
                      <th className="px-3 py-2.5">Chênh lệch &amp; Trạng thái</th>
                      <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {filteredPairs.map(({ row, eval: ev }) => (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={row.type === 'income' ? 'success' : 'danger'}>
                              {row.type === 'income' ? 'Thu' : 'Chi'}
                            </Badge>
                            <span className="font-bold text-[#0F172A]">{row.description}</span>
                            {row.is_in_kind && (
                              <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                                🎁 Hiện vật
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {ev.categoryLabelVi}
                            {row.note ? ` • ${row.note}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-700">
                          {formatVnd(ev.plannedAmount)}
                        </td>
                        <td className="px-3 py-3 text-right font-extrabold tabular-nums">
                          {ev.actualAmount === null ? (
                            <span className="text-slate-400 italic font-medium">— Chưa nhập</span>
                          ) : (
                            <span className="text-[#0F3D2E]">{formatVnd(ev.actualAmount)}</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                              statusBadgeStyle(ev.rowStatus, row.type),
                            )}
                          >
                            {statusPrefixEmoji(ev.rowStatus, row.type)} {ev.rowStatusLabelVi}
                            {ev.variance !== null && ev.variance !== 0
                              ? ` ${ev.variance > 0 ? '+' : ''}${formatVnd(ev.variance)}`
                              : ''}
                          </span>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {ev.actualAmount === null && (
                              <button
                                type="button"
                                onClick={() => openQuickSettleSheet(row)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#0F3D2E] px-2.5 text-[11px] font-bold text-white hover:bg-[#165B43]"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#C9A227]" />
                                Chốt TT
                              </button>
                            )}
                            {row.proof_url && (
                              <button
                                type="button"
                                onClick={() => void handleViewBill(row.proof_url!)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-[#0F3D2E]"
                              >
                                <Receipt className="h-3.5 w-3.5" />
                                Bill
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditSheet(row)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                              title="Chỉnh sửa"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {confirmDeleteId === row.id ? (
                              <button
                                type="button"
                                onClick={() => void handleDeleteLedger(row.id)}
                                className="min-h-[32px] rounded-lg bg-[#C81E3A] px-2 text-[11px] font-bold text-white"
                              >
                                Xóa?
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(row.id)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:text-[#C81E3A]"
                                title="Xóa"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Category Progress Breakdown */}
          {summary.byCategory.length > 0 && (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3.5 space-y-2.5">
              <p className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                Tiến độ dự toán theo hạng mục
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {summary.byCategory.map((cat) => {
                  const pct =
                    cat.plannedTotal > 0
                      ? Math.min(100, Math.round((cat.actualTotal / cat.plannedTotal) * 100))
                      : cat.actualTotal > 0
                        ? 100
                        : 0;
                  const isOver = cat.type === 'expense' && cat.plannedTotal > 0 && cat.actualTotal > cat.plannedTotal;
                  return (
                    <div
                      key={`${cat.type}:${cat.category}`}
                      className="rounded-xl border border-slate-200/80 bg-white p-2.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 truncate">
                          {cat.categoryLabelVi}
                        </span>
                        <span className="tabular-nums text-[11px] font-semibold text-slate-500 shrink-0">
                          {compactVnd(cat.actualTotal)} / {compactVnd(cat.plannedTotal)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            isOver
                              ? 'bg-[#C81E3A]'
                              : cat.type === 'income'
                                ? 'bg-[#0F3D2E]'
                                : 'bg-[#165B43]',
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Club Fund Settlement Card (only for club-linked tournaments) */}
          {clubId && (
            <div className="mt-4 rounded-2xl border border-[#C9A227]/45 bg-gradient-to-r from-[#FFFDF5] to-white p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-extrabold text-[#0F3D2E]">
                  Kết chuyển Số dư Thực tế sang Quỹ CLB
                </p>
                <p className="text-[11px] text-slate-600 tabular-nums">
                  Số dư thực tế hiện tại: <strong>{formatVnd(summary.actualBalance)}</strong>
                  {summary.pendingExpenseCount > 0 && (
                    <span className="ml-1.5 font-bold text-amber-800">
                      • Lưu ý: còn {summary.pendingExpenseCount} khoản chi chưa chốt thực tế
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction === 'transfer' || summary.actualBalance === 0}
                onClick={() => void handleTransferToClubFund()}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
              >
                {busyAction === 'transfer' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRightLeft className="h-3.5 w-3.5 text-[#C9A227]" />
                )}
                Kết chuyển Quỹ CLB
              </button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Gala Split + VietQR */}
      <Card className="border-slate-200 shadow-xs">
        <CardHeader className="pb-3 space-y-2">
          <CardTitle className="text-base flex items-center gap-2 text-[#0F3D2E]">
            <QrCode className="w-4 h-4 text-[#C9A227]" />
            Chia tiền Gala (làm tròn 1.000đ) + Mã VietQR
          </CardTitle>
          <CardDescription className="text-xs">
            Tự động làm tròn lên bội số 1.000đ, phần dư cộng vào Quỹ CLB. Hỗ trợ tỷ lệ 0% / 50% / 100%.
          </CardDescription>

          {/* Source toggle pulling from Gala ledger rows */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => handleApplyGalaSource('actual')}
              className={cn(
                'min-h-[38px] rounded-xl border px-3 text-xs font-bold transition tabular-nums',
                galaCostSource === 'actual'
                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                  : 'border-slate-200 bg-white text-slate-700',
              )}
            >
              Theo Chi phí Thực tế (Khuyên dùng)
              {galaLedgerTotals.count > 0 ? ` • ${compactVnd(galaLedgerTotals.actual)}` : ''}
            </button>
            <button
              type="button"
              onClick={() => handleApplyGalaSource('planned')}
              className={cn(
                'min-h-[38px] rounded-xl border px-3 text-xs font-bold transition tabular-nums',
                galaCostSource === 'planned'
                  ? 'border-[#C9A227] bg-[#FEF3C7] text-[#0F3D2E]'
                  : 'border-slate-200 bg-white text-slate-700',
              )}
            >
              Tạm tính theo Dự tính
              {galaLedgerTotals.count > 0 ? ` • ${compactVnd(galaLedgerTotals.planned)}` : ''}
            </button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <form onSubmit={handleCreateGalaSplit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs">Tên buổi Gala</Label>
                <Input
                  value={galaTitle}
                  onChange={(e) => setGalaTitle(e.target.value)}
                  className="text-base"
                />
              </div>
              <div>
                <Label className="text-xs">Tổng hóa đơn (VNĐ)</Label>
                <Input
                  type="number"
                  inputMode="numeric"
                  value={totalBill}
                  onChange={(e) => setTotalBill(e.target.value)}
                  className="text-base tabular-nums"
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
                  className="text-base"
                />
              </div>
              <div>
                <Label className="text-xs">Tên chủ tài khoản</Label>
                <Input
                  placeholder="VD: NGUYEN VAN AN"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  className="text-base"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Danh sách tham gia (Tên | Tỷ lệ 0, 50 hoặc 100)</Label>
              <textarea
                rows={3}
                value={membersText}
                onChange={(e) => setMembersText(e.target.value)}
                className="w-full rounded-xl border border-gray-300 p-2.5 text-base"
              />
            </div>
            <Button
              type="submit"
              disabled={savingGala}
              className="min-h-[46px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
            >
              {savingGala && <Loader2 className="w-4 h-4 animate-spin" />}
              Tính chia tiền &amp; Tạo mã VietQR
            </Button>
          </form>

          {splits.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-green-800 bg-green-50 border border-green-200 rounded-lg px-3 py-2 tabular-nums">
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
                    <div
                      key={row.id}
                      className="p-3 rounded-xl border bg-white flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="font-semibold text-sm">{row.member_name}</div>
                        <div className="text-xs text-gray-500">Mức đóng: {row.tier_percent}%</div>
                        <div className="text-sm font-bold text-gray-900 tabular-nums">
                          {formatVnd(row.amount_due)}
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={row.status === 'paid' ? 'success' : 'warning'}>
                            {row.status === 'paid' ? 'Đã đóng' : 'Chờ đóng'}
                          </Badge>
                          {row.status !== 'paid' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleMarkPaid(row)}
                            >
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

      {/* Lazy Add / Edit / Quick Settle Sheet */}
      {sheetOpen && (
        <TournamentLedgerItemSheet
          open={sheetOpen}
          mode={sheetMode}
          tournamentId={tournamentId}
          clubId={clubId}
          initialItem={sheetItem}
          onClose={() => setSheetOpen(false)}
          onSaved={(msg) => {
            showToast(msg);
            void loadData();
          }}
        />
      )}

      {/* Private Receipt Signed-URL Preview Modal */}
      {billPreviewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setBillPreviewUrl(null)}
        >
          <div
            className="relative max-w-lg w-full rounded-2xl bg-white p-3 shadow-2xl space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-extrabold text-[#0F3D2E]">
                Chứng từ hóa đơn (Signed URL 5 phút)
              </span>
              <button
                type="button"
                onClick={() => setBillPreviewUrl(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={billPreviewUrl}
              alt="Hóa đơn chứng từ"
              className="max-h-[75dvh] w-full rounded-xl object-contain bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
