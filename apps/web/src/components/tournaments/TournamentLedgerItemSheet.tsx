'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Gift,
  Loader2,
  Receipt,
  Upload,
  X,
} from 'lucide-react';
import {
  formatLedgerVariancePreviewVi,
  getTournamentLedgerCategoryLabelVi,
  type TournamentLedgerDirection,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP } from '@/lib/image-compress';
import { cn } from '@/lib/utils';

export interface EditableLedgerItem {
  id: string;
  type: TournamentLedgerDirection;
  category: string;
  is_in_kind: boolean;
  description: string;
  sponsor_name: string | null;
  planned_amount: number;
  actual_amount: number | null;
  status: string;
  proof_url: string | null;
  note: string | null;
}

const EXPENSE_CATEGORIES = [
  'court_rental',
  'referee_fee',
  'trophy_medal',
  'balls_equipment',
  'water_fruit',
  'printing_backdrop',
  'medical_logistics',
  'cash_prize',
  'gala_party',
  'court_fee',
  'prize',
  'gala',
  'other',
];

const INCOME_CATEGORIES = [
  'entry_fee',
  'cash_sponsorship',
  'in_kind_sponsorship',
  'other',
];

function digitsOnly(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

function formatThousands(digits: string): string {
  if (!digits) return '';
  const n = Number(digits);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('vi-VN');
}

export function TournamentLedgerItemSheet({
  open,
  mode,
  tournamentId,
  clubId,
  initialItem,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'full' | 'quick_settle';
  tournamentId: string;
  clubId: string | null;
  initialItem: EditableLedgerItem | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const isEdit = Boolean(initialItem);
  const [entryType, setEntryType] = useState<TournamentLedgerDirection>('expense');
  const [category, setCategory] = useState('court_rental');
  const [description, setDescription] = useState('');
  const [sponsorName, setSponsorName] = useState('');
  const [isInKind, setIsInKind] = useState(false);
  const [plannedDigits, setPlannedDigits] = useState('');
  const [actualDigits, setActualDigits] = useState('');
  const [note, setNote] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setBillFile(null);
    if (initialItem) {
      setEntryType(initialItem.type);
      setCategory(initialItem.category);
      setDescription(initialItem.description);
      setSponsorName(initialItem.sponsor_name ?? '');
      setIsInKind(Boolean(initialItem.is_in_kind));
      setPlannedDigits(String(Math.round(Number(initialItem.planned_amount ?? 0))));
      if (mode === 'quick_settle') {
        const prefill =
          initialItem.actual_amount !== null
            ? Math.round(Number(initialItem.actual_amount))
            : Math.round(Number(initialItem.planned_amount ?? 0));
        setActualDigits(String(prefill));
      } else {
        setActualDigits(
          initialItem.actual_amount !== null
            ? String(Math.round(Number(initialItem.actual_amount)))
            : '',
        );
      }
      setNote(initialItem.note ?? '');
    } else {
      setEntryType('expense');
      setCategory('court_rental');
      setDescription('');
      setSponsorName('');
      setIsInKind(false);
      setPlannedDigits('');
      setActualDigits('');
      setNote('');
    }
  }, [open, initialItem, mode]);

  if (!open) return null;

  const plannedNum = plannedDigits === '' ? 0 : Number(plannedDigits);
  const actualNum = actualDigits === '' ? null : Number(actualDigits);
  const variancePreview = formatLedgerVariancePreviewVi(entryType, plannedNum, actualNum);
  const catOptions = entryType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!description.trim()) {
      setErrorMsg('Vui lòng nhập tên khoản mục.');
      return;
    }

    setSaving(true);
    try {
      let proofUrl = initialItem?.proof_url ?? null;
      if (billFile) {
        let uploadBlob: Blob = billFile;
        let ext = (billFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        let contentType = billFile.type || 'image/jpeg';
        if (billFile.type.startsWith('image/') && !billFile.type.includes('svg')) {
          try {
            uploadBlob = await compressImageToWebP(billFile, 1600, 0.82);
            ext = 'webp';
            contentType = 'image/webp';
          } catch {
            // fallback to original file
          }
        }
        const path = `tournament-bills/${tournamentId}/ledger-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || 'webp'}`;
        const { error: upErr } = await supabase.storage
          .from('private-financials')
          .upload(path, uploadBlob, { contentType, upsert: false });
        if (upErr) {
          setErrorMsg(`Không tải được ảnh hóa đơn: ${upErr.message}`);
          return;
        }
        proofUrl = path;
      }

      const payload = {
        club_id: clubId,
        tournament_id: tournamentId,
        type: entryType,
        category,
        is_in_kind: isInKind || category === 'in_kind_sponsorship',
        description: description.trim(),
        sponsor_name: sponsorName.trim() || null,
        planned_amount: Math.max(0, Math.round(plannedNum)),
        actual_amount: actualNum === null ? null : Math.max(0, Math.round(actualNum)),
        amount:
          actualNum === null
            ? Math.max(0, Math.round(plannedNum))
            : Math.max(0, Math.round(actualNum)),
        status: actualNum === null ? 'planned' : 'paid',
        proof_url: proofUrl,
        note: note.trim() || null,
      };

      if (isEdit && initialItem) {
        const { error } = await db
          .from('financial_ledger')
          .update(payload)
          .eq('id', initialItem.id);
        if (error) {
          setErrorMsg(error.message || 'Không cập nhật được khoản mục.');
          return;
        }
        onSaved(
          mode === 'quick_settle'
            ? `Đã chốt thực tế: ${description.trim()}`
            : `Đã cập nhật: ${description.trim()}`,
        );
      } else {
        const { error } = await db.from('financial_ledger').insert(payload);
        if (error) {
          setErrorMsg(error.message || 'Không thêm được khoản mục.');
          return;
        }
        onSaved(`Đã ghi sổ: ${description.trim()}`);
      }

      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-4 py-3.5 text-white">
          <div className="min-w-0">
            <h2 className="truncate text-base font-black">
              {mode === 'quick_settle'
                ? '✓ Chốt số tiền thực tế'
                : isEdit
                  ? 'Chỉnh sửa khoản Thu / Chi'
                  : 'Thêm khoản Thu / Chi mới'}
            </h2>
            <p className="truncate text-xs text-emerald-100/85">
              {mode === 'quick_settle'
                ? initialItem?.description
                : 'Tách bạch rõ Dự tính & Thực tế để theo dõi chênh lệch'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="space-y-4 p-4"
          style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
        >
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#C81E3A]"
            >
              {errorMsg}
            </div>
          )}

          {mode === 'full' && (
            <>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('expense');
                    if (!EXPENSE_CATEGORIES.includes(category)) setCategory('court_rental');
                  }}
                  className={cn(
                    'min-h-[42px] rounded-lg text-xs font-extrabold transition',
                    entryType === 'expense'
                      ? 'bg-[#C81E3A] text-white shadow-xs'
                      : 'text-slate-700',
                  )}
                >
                  📤 Khoản Chi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('income');
                    if (!INCOME_CATEGORIES.includes(category)) setCategory('entry_fee');
                  }}
                  className={cn(
                    'min-h-[42px] rounded-lg text-xs font-extrabold transition',
                    entryType === 'income'
                      ? 'bg-[#0F3D2E] text-white shadow-xs'
                      : 'text-slate-700',
                  )}
                >
                  📥 Khoản Thu
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Danh mục *
                  </label>
                  <select
                    value={category}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCategory(v);
                      if (v === 'in_kind_sponsorship') setIsInKind(true);
                    }}
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
                  >
                    {catOptions.map((c) => (
                      <option key={c} value={c}>
                        {getTournamentLedgerCategoryLabelVi(c)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    Tên khoản mục *
                  </label>
                  <input
                    type="text"
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="VD: Thuê 4 sân ngày 20/12"
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 px-3 text-base text-slate-900"
                  />
                </div>
              </div>

              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-purple-200 bg-purple-50/70 px-3 text-xs font-bold text-purple-900">
                <input
                  type="checkbox"
                  checked={isInKind}
                  onChange={(e) => setIsInKind(e.target.checked)}
                  className="h-4 w-4 accent-purple-700"
                />
                <Gift className="h-4 w-4 shrink-0 text-purple-700" />
                <span>Khoản hiện vật (không cộng/trừ vào dòng tiền mặt)</span>
              </label>
            </>
          )}

          {/* Dual Money Inputs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Số tiền Dự tính (đ)
              </label>
              <input
                type="text"
                inputMode="numeric"
                disabled={mode === 'quick_settle'}
                value={formatThousands(plannedDigits)}
                onChange={(e) => setPlannedDigits(digitsOnly(e.target.value))}
                placeholder="0 (nếu phát sinh mới)"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50/60 px-3 text-base font-bold tabular-nums text-slate-900 disabled:opacity-70"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#0F3D2E]">
                  Số tiền Thực tế (đ)
                </label>
                {plannedDigits !== '' && (
                  <button
                    type="button"
                    onClick={() => setActualDigits(plannedDigits)}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-[#0F3D2E] hover:bg-emerald-200"
                  >
                    <Copy className="h-3 w-3" />
                    = Dự tính
                  </button>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                value={formatThousands(actualDigits)}
                onChange={(e) => setActualDigits(digitsOnly(e.target.value))}
                placeholder="Để trống nếu chưa chi/thu"
                className="min-h-[48px] w-full rounded-xl border-2 border-[#0F3D2E]/40 bg-white px-3 text-base font-extrabold tabular-nums text-[#0F3D2E] focus:border-[#0F3D2E] focus:outline-none"
              />
            </div>
          </div>

          {/* Live Variance Preview */}
          <div
            className={cn(
              'rounded-xl border px-3 py-2 text-xs font-bold tabular-nums',
              variancePreview.tone === 'bad' && 'border-rose-200 bg-rose-50 text-[#C81E3A]',
              variancePreview.tone === 'good' && 'border-emerald-200 bg-emerald-50 text-[#0F3D2E]',
              variancePreview.tone === 'warn' && 'border-amber-200 bg-amber-50 text-amber-900',
              variancePreview.tone === 'muted' && 'border-slate-200 bg-slate-50 text-slate-600',
            )}
          >
            {variancePreview.text}
          </div>

          {/* Private Receipt Upload */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Ảnh hóa đơn / Biên lai (lưu riêng tư)
            </label>
            <label className="flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:border-[#0F3D2E] hover:bg-emerald-50/40">
              <Upload className="h-4 w-4 text-[#0F3D2E]" />
              <span className="truncate">
                {billFile
                  ? `Đã chọn: ${billFile.name}`
                  : initialItem?.proof_url
                    ? 'Đính kèm ảnh hóa đơn khác (thay thế bill cũ)'
                    : 'Tải lên ảnh hóa đơn / biên lai'}
              </span>
              <input
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {initialItem?.proof_url && !billFile && (
              <p className="flex items-center gap-1 text-[11px] font-semibold text-[#0F3D2E]">
                <Receipt className="h-3.5 w-3.5" />
                Khoản này đã có chứng từ lưu riêng tư trong hệ thống.
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Ghi chú (tùy chọn)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Số hóa đơn, người tạm ứng, lý do phát sinh..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base text-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-5 text-sm font-black text-white hover:bg-[#165B43] disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />
            )}
            {mode === 'quick_settle' ? 'Xác nhận chốt thực tế' : isEdit ? 'Lưu thay đổi' : 'Ghi vào sổ Thu – Chi'}
          </button>
        </form>
      </div>
    </div>
  );
}
