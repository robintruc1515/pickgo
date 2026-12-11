'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Image as ImageIcon,
  Loader2,
  Plus,
  QrCode,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  computeScarCostSplit,
  extractRotatingRankingConfig,
  formatScarZaloSummary,
  isScarRotationPairingMode,
  parseScarRotationConfig,
  rankRotatingPartnerTotals,
  ROTATING_RANKING_MODE_META,
  type ScarExpenseItem,
  type ScarHostBankInfo,
  type ScarRotationTopStandingItem,
  type ScarRoundingMode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { renderScarSettlementCardPng } from '@/lib/scar/export-card';
import {
  BANK_BIN_PRESETS,
  type ScarParticipantView,
  type ScarSessionRow,
} from '@/lib/scar/types';

export interface ScarSettlementSheetProps {
  open: boolean;
  onClose: () => void;
  session: ScarSessionRow;
  participants: ScarParticipantView[];
  totalCompletedMatches: number;
  isHost: boolean;
  onSettled: () => Promise<void> | void;
}

function formatVnd(v: number): string {
  return `${Math.round(v).toLocaleString('vi-VN')}đ`;
}

export function ScarSettlementSheet({
  open,
  onClose,
  session,
  participants,
  totalCompletedMatches,
  isHost,
  onSettled,
}: ScarSettlementSheetProps) {
  const supabase = useMemo(() => createClient(), []);

  const [itemizedMode, setItemizedMode] = useState(false);
  const [singleTotalVnd, setSingleTotalVnd] = useState('500000');
  const [expenseItems, setExpenseItems] = useState<ScarExpenseItem[]>([
    { label: 'Tiền sân', amountVnd: 400_000 },
    { label: 'Bóng & Nước', amountVnd: 100_000 },
  ]);

  const [optionsOpen, setOptionsOpen] = useState(false);
  const [baseFeeEnabled, setBaseFeeEnabled] = useState(false);
  const [baseFeeVnd, setBaseFeeVnd] = useState('30000');
  const [roundingMode, setRoundingMode] = useState<ScarRoundingMode>('host_absorbs');

  const [bankBin, setBankBin] = useState('970422');
  const [accountNo, setAccountNo] = useState('');
  const [accountName, setAccountName] = useState('');

  const [saving, setSaving] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [qrPreview, setQrPreview] = useState<{ name: string; url: string; memo: string; amount: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setCopiedZalo(false);

    if (session.total_cost_vnd > 0) {
      setSingleTotalVnd(String(session.total_cost_vnd));
      if (Array.isArray(session.expense_items) && session.expense_items.length > 1) {
        setItemizedMode(true);
        setExpenseItems(session.expense_items);
      } else {
        setItemizedMode(false);
      }
    } else {
      setSingleTotalVnd('500000');
      setItemizedMode(false);
    }

    if (session.base_fee_vnd > 0) {
      setBaseFeeEnabled(true);
      setBaseFeeVnd(String(session.base_fee_vnd));
    } else {
      setBaseFeeEnabled(false);
      setBaseFeeVnd('30000');
    }

    setRoundingMode(session.rounding_mode || 'host_absorbs');
    setBankBin(session.host_payment_info?.bankBin || '970422');
    setAccountNo(session.host_payment_info?.accountNo || '');
    setAccountName(session.host_payment_info?.accountName || '');
  }, [open, session]);

  const effectiveExpenses: ScarExpenseItem[] = useMemo(() => {
    if (!itemizedMode) {
      const total = Math.max(0, Math.round(Number(singleTotalVnd) || 0));
      return [{ label: 'Tổng chi phí sân bóng', amountVnd: total }];
    }
    return expenseItems.map((item) => ({
      label: item.label || 'Chi phí khác',
      amountVnd: Math.max(0, Math.round(Number(item.amountVnd) || 0)),
    }));
  }, [expenseItems, itemizedMode, singleTotalVnd]);

  const effectiveTotalCost = useMemo(
    () => effectiveExpenses.reduce((sum, e) => sum + e.amountVnd, 0),
    [effectiveExpenses],
  );

  const hostBank: ScarHostBankInfo | null = useMemo(() => {
    if (!accountNo.trim()) return null;
    return {
      bankBin: bankBin.trim() || '970422',
      accountNo: accountNo.trim(),
      accountName: accountName.trim() || undefined,
    };
  }, [accountName, accountNo, bankBin]);

  const splitResult = useMemo(
    () =>
      computeScarCostSplit({
        sessionTitle: session.title,
        location: session.location,
        totalCostVnd: effectiveTotalCost,
        expenseItems: effectiveExpenses,
        baseFeeVnd: baseFeeEnabled ? Math.max(0, Number(baseFeeVnd) || 0) : 0,
        roundingMode,
        hostBank,
        participants: participants.map((p) => ({
          playerId: p.player_id,
          name: p.name,
          rsvpStatus: p.rsvp_status,
          totalScars: p.total_scars,
          matchesPlayed: p.matches_played,
          matchesWon: p.matches_won,
          matchesLost: p.matches_lost,
          paymentStatus: p.payment_status,
        })),
      }),
    [baseFeeEnabled, baseFeeVnd, effectiveExpenses, effectiveTotalCost, hostBank, participants, roundingMode, session.location, session.title],
  );

  const isRotationMode = isScarRotationPairingMode(session.pairing_mode);
  const rotConfig = useMemo(
    () => (isRotationMode ? parseScarRotationConfig(session.rotation_config) : null),
    [isRotationMode, session.rotation_config],
  );
  const rankingConfig = useMemo(
    () => extractRotatingRankingConfig(null, session.rotation_config),
    [session.rotation_config],
  );
  const rankingMeta = ROTATING_RANKING_MODE_META[rankingConfig.mode];

  const rotationTopStandings: ScarRotationTopStandingItem[] = useMemo(() => {
    if (!isRotationMode) return [];
    const slotMap = new Map<string, string>();
    if (rotConfig?.slots) {
      for (const [code, s] of Object.entries(rotConfig.slots)) {
        if (s?.player_id) slotMap.set(s.player_id, code);
      }
    }
    const eligible = participants.filter((p) => p.rsvp_status !== 'declined');
    const ranked = rankRotatingPartnerTotals(
      eligible.map((p) => ({
        playerId: p.player_id,
        displayName: p.name,
        slotCode: slotMap.get(p.player_id) ?? null,
        played: p.matches_played,
        wins: p.matches_won,
        losses: p.matches_lost,
        pointsFor: p.points_for,
        pointsAgainst: p.points_against,
        totalScars: p.total_scars,
      })),
      {
        mode: rankingConfig.mode,
        customTieBreakNote: rankingConfig.customTieBreakNote,
      },
    );
    return ranked.slice(0, 3).map((r) => ({
      rank: r.rank,
      slotCode: r.slotCode,
      name: r.displayName,
      wins: r.wins,
      losses: r.losses,
      pointDiff: r.pointDifference,
      totalScars: r.totalScars,
      pointsFor: r.pointsFor,
      pointsAgainst: r.pointsAgainst,
    }));
  }, [isRotationMode, participants, rankingConfig.customTieBreakNote, rankingConfig.mode, rotConfig]);

  const rotationSubtitle = useMemo(() => {
    if (!isRotationMode || !rotConfig) return null;
    return `Xoay vòng ${rotConfig.player_count} người (${rotConfig.total_rounds} vòng • ${rankingMeta.shortTitle})`;
  }, [isRotationMode, rankingMeta.shortTitle, rotConfig]);

  if (!open) return null;

  const participantMap = new Map(participants.map((p) => [p.player_id, p]));

  const handleSaveSettlement = async () => {
    if (!isHost || saving || effectiveTotalCost <= 0) return;
    setSaving(true);
    setErrorMsg(null);

    const splitsPayload = splitResult.participants.map((p) => ({
      player_id: p.playerId,
      amount_due_vnd: p.amountDueVnd,
    }));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('settle_scar_session', {
      p_session_id: session.id,
      p_expense_items: effectiveExpenses,
      p_total_cost_vnd: effectiveTotalCost,
      p_base_fee_vnd: baseFeeEnabled ? Math.max(0, Number(baseFeeVnd) || 0) : 0,
      p_cost_per_scar_vnd: splitResult.costPerScarRoundedVnd,
      p_rounding_mode: roundingMode,
      p_splits: splitsPayload,
      p_host_payment_info: hostBank,
    });

    setSaving(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }

    const perUserAmountVnd: Record<string, number> = {};
    const perUserScars: Record<string, number> = {};
    splitResult.participants.forEach((sp) => {
      const part = participantMap.get(sp.playerId);
      if (part?.user_id) {
        perUserAmountVnd[part.user_id] = sp.amountDueVnd;
        perUserScars[part.user_id] = sp.totalScars;
      }
    });

    if (Object.keys(perUserAmountVnd).length > 0) {
      void fetch(`/api/scar-sessions/${session.id}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventKind: 'settled',
          perUserAmountVnd,
          perUserScars,
        }),
      }).catch(() => {});
    }

    await onSettled();
  };

  const handleTogglePaid = async (playerId: string) => {
    if (!isHost || markingId) return;
    const part = participantMap.get(playerId);
    if (!part) return;
    const nextStatus = part.payment_status === 'paid' ? 'unpaid' : 'paid';
    setMarkingId(playerId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('mark_scar_participant_paid', {
      p_session_id: session.id,
      p_player_id: playerId,
      p_payment_status: nextStatus,
    });
    setMarkingId(null);
    await onSettled();
  };

  const handleCopyZalo = async () => {
    const bankLabel = hostBank
      ? `${BANK_BIN_PRESETS.find((b) => b.bin === hostBank.bankBin)?.label ?? hostBank.bankBin} • ${hostBank.accountNo}${hostBank.accountName ? ` (${hostBank.accountName})` : ''}`
      : null;

    const text = formatScarZaloSummary({
      sessionTitle: session.title,
      location: session.location,
      playedDateLabel: new Date(session.scheduled_at).toLocaleDateString('vi-VN'),
      totalMatches: totalCompletedMatches,
      expenseItems: itemizedMode ? effectiveExpenses : undefined,
      split: splitResult,
      bankHint: bankLabel,
      sessionUrl: buildPublicAppUrl(`/scar-sessions/${session.id}`),
      rotationTopStandings,
      rotationSubtitle,
      rankingMode: isRotationMode ? rankingConfig.mode : null,
      rankingModeLabel: isRotationMode ? rankingMeta.shortTitle : null,
    });

    await navigator.clipboard.writeText(text);
    setCopiedZalo(true);
    setTimeout(() => setCopiedZalo(false), 2500);
  };

  const handleExportPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const blob = await renderScarSettlementCardPng({
        sessionTitle: session.title,
        location: session.location,
        playedDateLabel: new Date(session.scheduled_at).toLocaleDateString('vi-VN'),
        totalMatches: totalCompletedMatches,
        expenseItems: effectiveExpenses,
        split: splitResult,
        rotationTopStandings,
        rankingMode: isRotationMode ? rankingConfig.mode : null,
        rankingModeLabel: isRotationMode ? rankingMeta.shortTitle : null,
      });
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiem-seo-${session.invite_code.toLowerCase()}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chốt buổi & Chia chi phí theo sẹo"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A]">
              💰 Chia chi phí sân theo Sổ Sẹo
            </h2>
            <p className="text-[11px] text-slate-500">
              {splitResult.mode === 'even_fallback'
                ? 'Không có sẹo → Tự động chia đều'
                : `Tổng ${splitResult.totalScars} sẹo • Đơn giá ~${formatVnd(splitResult.costPerScarRoundedVnd)} / sẹo`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Expense Input (Host editable, Viewer readonly) */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0F172A]">
                Chi phí buổi giao lưu
              </span>
              {isHost && (
                <button
                  type="button"
                  onClick={() => setItemizedMode((v) => !v)}
                  className="text-xs font-bold text-[#0F3D2E] hover:underline"
                >
                  {itemizedMode ? 'Nhập 1 tổng nhanh' : '+ Tách mục (Sân, Bóng, Nước)'}
                </button>
              )}
            </div>

            {!itemizedMode ? (
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  step={1000}
                  inputMode="numeric"
                  disabled={!isHost}
                  value={singleTotalVnd}
                  onChange={(e) => setSingleTotalVnd(e.target.value)}
                  placeholder="500000"
                  aria-label="Tổng chi phí (VNĐ)"
                  data-testid="scar-settle-total-input"
                  className="w-full h-12 rounded-xl border border-slate-300 bg-white px-3.5 pr-14 text-lg font-extrabold text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  VNĐ
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {expenseItems.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      disabled={!isHost}
                      value={item.label}
                      onChange={(e) =>
                        setExpenseItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row)),
                        )
                      }
                      placeholder="Tên mục..."
                      className="flex-1 min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold"
                    />
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      inputMode="numeric"
                      disabled={!isHost}
                      value={item.amountVnd}
                      onChange={(e) =>
                        setExpenseItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, amountVnd: Number(e.target.value) || 0 } : row,
                          ),
                        )
                      }
                      className="w-28 min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-right text-base font-extrabold text-[#0F3D2E]"
                    />
                    {isHost && expenseItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpenseItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Xóa mục chi phí"
                        className="w-11 h-11 rounded-xl text-slate-400 hover:bg-red-50 hover:text-[#C81E3A] flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
                {isHost && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpenseItems((prev) => [...prev, { label: 'Ăn nhẹ / Nước', amountVnd: 0 }])
                    }
                    className="min-h-[44px] inline-flex items-center gap-1 text-xs font-bold text-[#0F3D2E] hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm mục chi phí</span>
                  </button>
                )}
              </div>
            )}

            {/* Optional Advanced Split Settings */}
            {isHost && (
              <div className="pt-1 border-t border-slate-200/80">
                <button
                  type="button"
                  data-testid="scar-settle-options-btn"
                  onClick={() => setOptionsOpen((v) => !v)}
                  className="w-full min-h-[44px] flex items-center justify-between text-xs font-bold text-slate-600 py-1"
                >
                  <span>Tùy chọn phụ (Phí sân tối thiểu, Làm tròn, VietQR)</span>
                  {optionsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {optionsOpen && (
                  <div className="mt-2 space-y-2.5 pt-2 border-t border-slate-200/60">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={baseFeeEnabled}
                          onChange={(e) => setBaseFeeEnabled(e.target.checked)}
                          className="h-4 w-4 accent-[#0F3D2E]"
                        />
                        <span>Phí sân tối thiểu / người</span>
                      </label>
                      {baseFeeEnabled && (
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          inputMode="numeric"
                          value={baseFeeVnd}
                          onChange={(e) => setBaseFeeVnd(e.target.value)}
                          className="w-28 min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-right text-base font-bold"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1">
                        Xử lý chênh lệch làm tròn 1.000đ
                      </label>
                      <select
                        value={roundingMode}
                        data-testid="scar-settle-rounding-select"
                        onChange={(e) => setRoundingMode(e.target.value as ScarRoundingMode)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base font-semibold text-[#0F172A]"
                      >
                        <option value="host_absorbs">Host bù/hưởng phần chênh lệch</option>
                        <option value="max_scar_player">Cân khớp 100% vào người nhiều sẹo nhất</option>
                        <option value="club_fund">Phần dư đưa vào Quỹ CLB</option>
                      </select>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <label className="block text-[11px] font-bold text-slate-500">
                        Tài khoản nhận chuyển khoản VietQR (tùy chọn)
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={bankBin}
                          onChange={(e) => setBankBin(e.target.value)}
                          className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base font-semibold"
                        >
                          {BANK_BIN_PRESETS.map((b) => (
                            <option key={b.bin} value={b.bin}>
                              {b.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={accountNo}
                          onChange={(e) => setAccountNo(e.target.value)}
                          placeholder="Số tài khoản..."
                          className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base font-semibold"
                        />
                      </div>
                      <input
                        type="text"
                        value={accountName}
                        onChange={(e) => setAccountName(e.target.value)}
                        placeholder="Tên chủ tài khoản (không bắt buộc)"
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Summary KPI strip */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">Tổng chi</div>
              <div className="text-sm font-extrabold text-[#0F172A] tabular-nums mt-0.5">
                {formatVnd(effectiveTotalCost)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">Đơn giá / sẹo</div>
              <div className="text-sm font-extrabold text-[#C81E3A] tabular-nums mt-0.5">
                {splitResult.mode === 'even_fallback'
                  ? 'Chia đều'
                  : formatVnd(splitResult.costPerScarRoundedVnd)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">Tổng thu dự kiến</div>
              <div
                data-testid="scar-settle-projected-total"
                className="text-sm font-extrabold text-[#0F3D2E] tabular-nums mt-0.5"
              >
                {formatVnd(splitResult.totalProjectedVnd)}
              </div>
            </div>
          </div>

          {splitResult.roundingDiffVnd !== 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900">
              Chênh lệch làm tròn 1.000đ: {splitResult.roundingDiffVnd > 0 ? '+' : ''}
              {formatVnd(splitResult.roundingDiffVnd)} (
              {roundingMode === 'club_fund' ? 'góp Quỹ CLB' : 'Host cân đối'}).
            </div>
          )}

          {/* Split Breakdown List */}
          <div className="space-y-2">
            {splitResult.participants.map((row) => {
              const part = participantMap.get(row.playerId);
              const isPaidOrWaived =
                row.amountDueVnd === 0 || part?.payment_status === 'paid' || part?.payment_status === 'waived';

              return (
                <div
                  key={row.playerId}
                  className="rounded-2xl border border-slate-200/80 bg-white p-3 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-[#0F172A] truncate">
                        {row.name}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold shrink-0 ${
                          row.totalScars === 0
                            ? 'bg-emerald-50 text-[#0F3D2E]'
                            : 'bg-red-50 text-[#C81E3A]'
                        }`}
                      >
                        {row.totalScars === 0 ? '🛡️ 0 sẹo' : `${row.totalScars} sẹo`}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {row.transferMemo}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-right">
                      <div
                        className={`text-sm font-extrabold tabular-nums ${
                          row.amountDueVnd === 0 ? 'text-[#0F3D2E]' : 'text-[#0F172A]'
                        }`}
                      >
                        {row.amountDueVnd === 0 ? '0đ' : formatVnd(row.amountDueVnd)}
                      </div>
                    </div>

                    {row.vietQrImageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setQrPreview({
                            name: row.name,
                            url: row.vietQrImageUrl!,
                            memo: row.transferMemo,
                            amount: row.amountDueVnd,
                          })
                        }
                        aria-label={`Mở QR của ${row.name}`}
                        className="w-11 h-11 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-[#0F3D2E]"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}

                    {row.amountDueVnd > 0 && (
                      <button
                        type="button"
                        disabled={!isHost || markingId === row.playerId}
                        onClick={() => void handleTogglePaid(row.playerId)}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-bold transition ${
                          isPaidOrWaived
                            ? 'bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        } disabled:opacity-70`}
                      >
                        {markingId === row.playerId ? '...' : isPaidOrWaived ? '✓ Đã đóng' : 'Đã đóng'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 space-y-2 shrink-0">
          {isHost && (
            <button
              type="button"
              disabled={saving || effectiveTotalCost <= 0}
              data-testid="scar-settle-save-btn"
              onClick={() => void handleSaveSettlement()}
              className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm flex items-center justify-center gap-2 transition disabled:opacity-45"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wallet className="w-4 h-4 text-[#F4D77B]" />
              )}
              <span>Lưu &amp; Gửi thông báo chia tiền cho nhóm</span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="scar-settle-copy-zalo-btn"
              onClick={() => void handleCopyZalo()}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F172A] flex items-center justify-center gap-1.5"
            >
              {copiedZalo ? <Check className="w-4 h-4 text-[#0F3D2E]" /> : <Copy className="w-4 h-4 text-[#0F3D2E]" />}
              <span>{copiedZalo ? 'Đã copy Zalo!' : 'Copy bảng chốt Zalo'}</span>
            </button>
            <button
              type="button"
              disabled={exportingPng}
              data-testid="scar-settle-export-png-btn"
              onClick={() => void handleExportPng()}
              className="min-h-[44px] rounded-xl border border-[#C9A227]/60 bg-[#FFFDF5] hover:bg-amber-50 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {exportingPng ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4 text-[#C9A227]" />}
              <span>Xuất ảnh 9:16</span>
            </button>
          </div>
        </div>
      </div>

      {/* Individual VietQR Modal */}
      {qrPreview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
          onClick={() => setQrPreview(null)}
        >
          <div
            className="w-full max-w-xs rounded-3xl bg-white p-5 text-center space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-[#0F172A]">{qrPreview.name}</span>
              <button
                type="button"
                onClick={() => setQrPreview(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={qrPreview.url}
              alt={`VietQR ${qrPreview.name}`}
              className="w-56 h-56 mx-auto rounded-xl border border-slate-200 object-contain bg-white"
            />
            <div className="text-lg font-extrabold text-[#0F3D2E]">
              {formatVnd(qrPreview.amount)}
            </div>
            <p className="text-xs font-mono bg-slate-100 rounded-lg py-1.5 px-2 text-slate-700">
              {qrPreview.memo}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
