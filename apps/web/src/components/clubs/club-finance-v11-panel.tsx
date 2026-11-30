'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Plus, RotateCcw, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface FinanceTxRow {
  id: string;
  direction: string;
  amount: number;
  status: string;
  reference_code: string | null;
  reason: string | null;
  created_at: string;
  posted_at: string | null;
}

interface FinanceSummary {
  posted_income?: number;
  posted_expense?: number;
  closing_balance?: number;
  pending_count?: number;
  outstanding_dues?: number;
}

const formatVnd = (n: number) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;

export function ClubFinanceV11Panel({
  clubId,
  isAdmin,
}: {
  clubId: string;
  isAdmin: boolean;
}) {
  const supabase = createClient();
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [txs, setTxs] = useState<FinanceTxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [direction, setDirection] = useState<'income' | 'expense'>('income');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadFinance = useCallback(async () => {
    const [{ data: sumData }, { data: txRows }] = await Promise.all([
      supabase.rpc('get_club_finance_summary', { p_club_id: clubId }),
      supabase
        .from('club_finance_transactions')
        .select('id, direction, amount, status, reference_code, reason, created_at, posted_at')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    if (sumData && typeof sumData === 'object') {
      setSummary(sumData as FinanceSummary);
    }
    setTxs((txRows ?? []) as FinanceTxRow[]);
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadFinance();
  }, [loadFinance]);

  const handleSubmitTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setMsg('Vui lòng nhập số tiền hợp lệ (> 0).');
      return;
    }
    setSubmitting(true);
    setMsg(null);
    const { error } = await supabase.rpc('submit_finance_transaction', {
      p_club_id: clubId,
      p_direction: direction,
      p_amount: num,
      p_reason: notes.trim() || null,
    });
    setSubmitting(false);
    if (error) {
      setMsg(`Lỗi tạo giao dịch: ${error.message}`);
    } else {
      setAmount('');
      setNotes('');
      setShowCreate(false);
      setMsg('Đã gửi giao dịch chờ duyệt.');
      await loadFinance();
    }
  };

  const handleApprovePost = async (txId: string) => {
    setBusyId(txId);
    setMsg(null);
    const { error } = await supabase.rpc('approve_and_post_finance_transaction', {
      p_transaction_id: txId,
    });
    setBusyId(null);
    if (error) {
      setMsg(`Không thể duyệt/ghi sổ: ${error.message}`);
    } else {
      setMsg('Đã duyệt và ghi sổ cái append-only.');
      await loadFinance();
    }
  };

  const handleReverse = async (txId: string) => {
    const reason = window.prompt('Nhập lý do đảo giao dịch (ghi nhận vào sổ cái):');
    if (!reason || !reason.trim()) return;
    setBusyId(txId);
    setMsg(null);
    const { error } = await supabase.rpc('reverse_finance_transaction', {
      p_transaction_id: txId,
      p_reason: reason.trim(),
    });
    setBusyId(null);
    if (error) {
      setMsg(`Không thể đảo giao dịch: ${error.message}`);
    } else {
      setMsg('Đã tạo giao dịch đảo dấu (reversal) thành công.');
      await loadFinance();
    }
  };

  return (
    <Card className="border-[#E5E7EB]">
      <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base flex items-center gap-2 text-[#0F172A]">
          <ShieldCheck className="w-4 h-4 text-[#0F3D2E]" />
          Sổ Quỹ Chuẩn (Duyệt kép &amp; Đảo sổ)
        </CardTitle>
        {isAdmin && (
          <Button
            type="button"
            size="sm"
            onClick={() => setShowCreate((v) => !v)}
            className="min-h-[38px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white hover:bg-[#165B43]"
          >
            <Plus className="w-3.5 h-3.5 mr-1 text-[#C9A227]" />
            Lập phiếu
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {summary && (
          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3 text-center">
            <div>
              <p className="text-[11px] text-slate-500">Số dư đã ghi sổ</p>
              <p className="text-sm font-extrabold text-[#0F3D2E]">
                {formatVnd(summary.closing_balance ?? 0)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Chờ duyệt</p>
              <p className="text-sm font-extrabold text-amber-700">
                {summary.pending_count ?? 0} phiếu
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Công nợ hội phí</p>
              <p className="text-sm font-extrabold text-[#C81E3A]">
                {formatVnd(summary.outstanding_dues ?? 0)}
              </p>
            </div>
          </div>
        )}

        {showCreate && isAdmin && (
          <form onSubmit={handleSubmitTx} className="space-y-2.5 rounded-2xl border border-slate-200 p-3 bg-white">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDirection('income')}
                className={`min-h-[40px] rounded-xl text-xs font-bold border ${
                  direction === 'income'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                Phiếu Thu (+)
              </button>
              <button
                type="button"
                onClick={() => setDirection('expense')}
                className={`min-h-[40px] rounded-xl text-xs font-bold border ${
                  direction === 'expense'
                    ? 'border-[#C81E3A] bg-red-50 text-[#C81E3A]'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                Phiếu Chi (-)
              </button>
            </div>
            <Input
              type="number"
              min={1000}
              step={1000}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Số tiền (VNĐ)"
              required
              className="h-11 rounded-xl"
            />
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Nội dung thu/chi..."
              className="h-11 rounded-xl"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                Hủy
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={submitting}
                className="bg-[#0F3D2E] text-white hover:bg-[#165B43]"
              >
                {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Gửi duyệt
              </Button>
            </div>
          </form>
        )}

        {msg && (
          <p className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
            {msg}
          </p>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-4 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tải sổ quỹ...
          </div>
        ) : txs.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-500">
            Chưa có giao dịch sổ cái v1.1 nào.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {txs.map((tx) => (
              <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-extrabold ${
                        tx.direction === 'income' ? 'text-[#0F3D2E]' : 'text-[#C81E3A]'
                      }`}
                    >
                      {tx.direction === 'income' ? '+' : '-'}
                      {formatVnd(tx.amount)}
                    </span>
                    <Badge
                      variant={
                        tx.status === 'posted'
                          ? 'success'
                          : tx.status === 'reversed'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {tx.status}
                    </Badge>
                  </div>
                  <p className="truncate text-slate-600 mt-0.5">
                    {tx.reason || tx.reference_code || 'Giao dịch CLB'} •{' '}
                    {new Date(tx.created_at).toLocaleDateString('vi-VN')}
                  </p>
                </div>

                {isAdmin && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(tx.status === 'submitted' || tx.status === 'pending_approval') && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === tx.id}
                        onClick={() => void handleApprovePost(tx.id)}
                        className="h-8 rounded-lg bg-[#0F3D2E] px-2.5 text-[11px] font-bold text-white hover:bg-[#165B43]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        Duyệt &amp; Ghi sổ
                      </Button>
                    )}
                    {tx.status === 'posted' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === tx.id}
                        onClick={() => void handleReverse(tx.id)}
                        className="h-8 rounded-lg border-red-200 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5 mr-1" />
                        Đảo sổ
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
