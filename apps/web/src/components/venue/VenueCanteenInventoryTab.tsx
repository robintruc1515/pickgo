'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  Loader2,
  PackageMinus,
  PackagePlus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  CANTEEN_CATEGORY_LABELS_VI,
  computeRestockConversion,
  type CanteenCategory,
  type StockRestockInputMode,
  type StockStatusKind,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

interface InventoryItemRow {
  id: string;
  name: string;
  category: CanteenCategory;
  price_vnd: number;
  unit_label: string;
  image_url: string | null;
  is_available: boolean;
  track_inventory: boolean;
  case_size: number;
  stock_qty: number;
  low_stock_threshold: number;
  stock_status: StockStatusKind | 'untracked';
  cost_price_vnd: number | null;
}

interface StockMovementRow {
  id: string;
  item_id: string;
  item_name: string;
  unit_label: string;
  movement_type: string;
  qty_delta: number;
  qty_after: number;
  unit_cost_vnd: number | null;
  total_cost_vnd: number | null;
  payment_method: string | null;
  note: string | null;
  actor_name: string;
  created_at: string;
}

interface InventoryOverviewPayload {
  is_read_only: boolean;
  can_see_cost: boolean;
  summary: {
    tracked_items_count: number;
    low_stock_count: number;
    negative_stock_count: number;
    inventory_value_vnd: number | null;
  };
  items: InventoryItemRow[];
  recent_movements: StockMovementRow[];
}

const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  restock: 'Nhập kho',
  sale: 'Bán hàng',
  sale_cancel_return: 'Hoàn đơn hủy',
  internal_use: 'Nhân viên dùng',
  damage_loss: 'Hư hỏng / Vỡ',
  guest_comp: 'Mời khách',
  shift_count_adjust: 'Cân bằng kiểm tủ',
  manual_adjust: 'Chỉnh tay',
};

function formatVnShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

interface VenueCanteenInventoryTabProps {
  clubId: string;
  canRestock: boolean;
  hasVenueFeature: boolean;
  onInventoryChanged?: () => void;
}

export function VenueCanteenInventoryTab({
  clubId,
  canRestock,
  hasVenueFeature,
  onInventoryChanged,
}: VenueCanteenInventoryTabProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<InventoryOverviewPayload | null>(null);
  const [showUntracked, setShowUntracked] = useState(false);
  const [showMovements, setShowMovements] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Restock sheet
  const [restockItem, setRestockItem] = useState<InventoryItemRow | null>(null);
  const [restockMode, setRestockMode] = useState<StockRestockInputMode>('cases');
  const [restockQty, setRestockQty] = useState('1');
  const [restockTotalCost, setRestockTotalCost] = useState('');
  const [restockUpdateCost, setRestockUpdateCost] = useState(true);
  const [restockMethod, setRestockMethod] = useState<'cash' | 'bank_transfer' | 'unspecified'>(
    'cash',
  );
  const [restockNote, setRestockNote] = useState('');
  const [restockBusy, setRestockBusy] = useState(false);

  // Stock-out sheet
  const [stockOutItem, setStockOutItem] = useState<InventoryItemRow | null>(null);
  const [stockOutType, setStockOutType] = useState<
    'internal_use' | 'damage_loss' | 'guest_comp' | 'manual_adjust'
  >('internal_use');
  const [stockOutQty, setStockOutQty] = useState('1');
  const [stockOutNote, setStockOutNote] = useState('');
  const [stockOutBusy, setStockOutBusy] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    const { data: res, error } = await db.rpc('get_club_canteen_inventory_overview', {
      p_club_id: clubId,
    });
    setLoading(false);
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    setData(res as InventoryOverviewPayload);
  }, [clubId, db]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const isReadOnly = !hasVenueFeature || Boolean(data?.is_read_only);
  const canSeeCost = Boolean(data?.can_see_cost);

  const openRestock = (item: InventoryItemRow) => {
    setRestockItem(item);
    setRestockMode(item.case_size > 1 ? 'cases' : 'units');
    setRestockQty('1');
    setRestockTotalCost('');
    setRestockUpdateCost(true);
    setRestockMethod('cash');
    setRestockNote('');
    setNotice(null);
  };

  const openStockOut = (item: InventoryItemRow) => {
    setStockOutItem(item);
    setStockOutType('internal_use');
    setStockOutQty('1');
    setStockOutNote('');
    setNotice(null);
  };

  const restockPreview = useMemo(() => {
    if (!restockItem) return null;
    const qtyNum = Number(restockQty.replace(/\D/g, '')) || 0;
    if (qtyNum < 1) return null;
    const costNum =
      restockTotalCost.trim() !== '' ? Number(restockTotalCost.replace(/\D/g, '')) : null;
    try {
      return computeRestockConversion({
        inputMode: restockMode,
        qtyInput: qtyNum,
        caseSize: Math.max(1, restockItem.case_size || 1),
        totalCostVnd: costNum,
      });
    } catch {
      return null;
    }
  }, [restockItem, restockMode, restockQty, restockTotalCost]);

  const handleConfirmRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockItem || restockBusy || isReadOnly) return;
    const qtyNum = Math.max(0, Number(restockQty.replace(/\D/g, '')) || 0);
    if (qtyNum < 1) {
      setNotice({ type: 'err', text: 'Số lượng nhập phải lớn hơn hoặc bằng 1.' });
      return;
    }
    const totalCostNum =
      canSeeCost && restockTotalCost.trim() !== ''
        ? Math.max(0, Number(restockTotalCost.replace(/\D/g, '')) || 0)
        : null;

    setRestockBusy(true);
    setNotice(null);
    const { data: res, error } = await db.rpc('restock_canteen_item', {
      p_item_id: restockItem.id,
      p_input_mode: restockMode,
      p_qty_input: qtyNum,
      p_total_cost_vnd: totalCostNum,
      p_update_unit_cost: restockUpdateCost,
      p_payment_method: restockMethod,
      p_note: restockNote.trim() || null,
    });
    setRestockBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: error.message.includes('FEATURE_REQUIRES_PRO')
          ? 'Tính năng nhập kho yêu cầu gói CLB Pro còn hạn.'
          : error.message,
      });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã nhập +${res?.units_added ?? 0} ${restockItem.unit_label} cho "${restockItem.name}". Tồn mới: ${res?.stock_qty ?? 0}.`,
    });
    setRestockItem(null);
    await loadOverview();
    onInventoryChanged?.();
  };

  const handleConfirmStockOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockOutItem || stockOutBusy || isReadOnly) return;
    const rawQty =
      stockOutType === 'manual_adjust'
        ? parseInt(stockOutQty.replace(/[^\d-]/g, ''), 10) || 0
        : Math.max(0, Number(stockOutQty.replace(/\D/g, '')) || 0);
    if (rawQty === 0) {
      setNotice({ type: 'err', text: 'Vui lòng nhập số lượng khác 0.' });
      return;
    }
    if (!stockOutNote.trim()) {
      setNotice({ type: 'err', text: 'Bắt buộc nhập lý do xuất / hỏng / điều chỉnh.' });
      return;
    }
    setStockOutBusy(true);
    setNotice(null);
    const { data: res, error } = await db.rpc('record_canteen_stock_out', {
      p_item_id: stockOutItem.id,
      p_movement_type: stockOutType,
      p_qty: rawQty,
      p_note: stockOutNote.trim(),
    });
    setStockOutBusy(false);
    if (error) {
      setNotice({
        type: 'err',
        text: error.message.includes('FEATURE_REQUIRES_PRO')
          ? 'Tính năng xuất kho yêu cầu gói CLB Pro còn hạn.'
          : error.message,
      });
      return;
    }
    setNotice({
      type: 'ok',
      text: `Đã ghi nhận ${MOVEMENT_TYPE_LABELS[stockOutType]} (${rawQty > 0 && stockOutType === 'manual_adjust' ? `+${rawQty}` : `-${Math.abs(rawQty)}`} ${stockOutItem.unit_label}). Tồn mới: ${res?.stock_qty ?? 0}.`,
    });
    setStockOutItem(null);
    await loadOverview();
    onInventoryChanged?.();
  };

  const visibleItems = useMemo(() => {
    const list = data?.items ?? [];
    if (showUntracked) return list;
    const tracked = list.filter((x) => x.track_inventory);
    return tracked.length > 0 ? tracked : list;
  }, [data?.items, showUntracked]);

  const trackedCount = data?.summary.tracked_items_count ?? 0;

  return (
    <div className="space-y-3" data-testid="venue-canteen-inventory-tab">
      {isReadOnly && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950">
          Chế độ chỉ xem: Gói CLB Pro đã hết hạn — gia hạn để tiếp tục nhập/xuất kho mới.
        </div>
      )}

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Summary KPIs */}
      <div className={cn('grid gap-2', canSeeCost ? 'grid-cols-3' : 'grid-cols-2')}>
        <div
          className={cn(
            'rounded-2xl border p-3 space-y-0.5',
            (data?.summary.low_stock_count ?? 0) > 0
              ? 'border-amber-300 bg-amber-50'
              : 'border-slate-200 bg-white',
          )}
        >
          <p className="text-[10.5px] font-bold text-slate-600">Sắp hết</p>
          <p className="text-lg font-black text-amber-900 tabular-nums">
            {data?.summary.low_stock_count ?? 0}
          </p>
        </div>
        <div
          className={cn(
            'rounded-2xl border p-3 space-y-0.5',
            (data?.summary.negative_stock_count ?? 0) > 0
              ? 'border-rose-300 bg-rose-50'
              : 'border-slate-200 bg-white',
          )}
        >
          <p className="text-[10.5px] font-bold text-slate-600">Tồn âm</p>
          <p className="text-lg font-black text-[#C81E3A] tabular-nums">
            {data?.summary.negative_stock_count ?? 0}
          </p>
        </div>
        {canSeeCost && (
          <div className="rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3 space-y-0.5">
            <p className="text-[10.5px] font-bold text-[#0F3D2E]">Giá trị tồn</p>
            <p className="text-sm sm:text-base font-black text-[#0F3D2E] tabular-nums leading-tight">
              {formatVnd(data?.summary.inventory_value_vnd ?? 0)}
            </p>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {trackedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowUntracked((v) => !v)}
              className={cn(
                'min-h-[38px] rounded-full border px-3 text-xs font-bold',
                showUntracked
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-white text-slate-700 border-slate-200',
              )}
            >
              {showUntracked ? 'Đang hiện tất cả' : `Chỉ món theo dõi (${trackedCount})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMovements((v) => !v)}
            className={cn(
              'min-h-[38px] rounded-full border px-3 text-xs font-bold',
              showMovements
                ? 'bg-[#C9A227]/20 text-[#0F3D2E] border-[#C9A227]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            Sổ kho ({data?.recent_movements.length ?? 0})
          </button>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="min-h-[38px] min-w-[38px] rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-600"
          aria-label="Làm mới tồn kho"
        >
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </button>
      </div>

      {/* Item List */}
      {loading && !data ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin mx-auto mb-1 text-[#0F3D2E]" />
          Đang tải tồn kho...
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-1.5">
          <Boxes className="h-6 w-6 mx-auto text-slate-300" />
          <p className="text-sm font-bold text-slate-800">Chưa có món nào trong quầy</p>
          <p className="text-xs text-slate-500">
            Vào tab con <strong>Menu quầy</strong> để thêm món và bật{' '}
            <strong>Theo dõi tồn kho</strong>.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {trackedCount === 0 && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 font-semibold">
              Chưa bật theo dõi tồn kho cho món nào. Nhấn <strong>+ Nhập kho</strong> để tự động
              bật, hoặc chỉnh trong <strong>Menu quầy</strong>.
            </div>
          )}
          {visibleItems.map((item) => {
            const isNeg = item.track_inventory && item.stock_status === 'negative';
            const isLow = item.track_inventory && item.stock_status === 'low';
            return (
              <article
                key={item.id}
                data-testid={`inventory-item-${item.id}`}
                className={cn(
                  'rounded-2xl border bg-white p-3.5 space-y-2.5 shadow-xs',
                  isNeg
                    ? 'border-rose-300'
                    : isLow
                      ? 'border-amber-300'
                      : 'border-slate-200',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-extrabold text-[#0F172A] truncate">
                        {item.name}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                        {CANTEEN_CATEGORY_LABELS_VI[item.category] ?? item.category}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      Giá bán: <strong className="text-[#0F3D2E]">{formatVnd(item.price_vnd)}</strong>
                      /{item.unit_label}
                      {item.case_size > 1 && ` • ${item.case_size} ${item.unit_label}/thùng`}
                      {canSeeCost && item.cost_price_vnd !== null && (
                        <>
                          {' '}
                          • Vốn: <strong>{formatVnd(item.cost_price_vnd)}</strong>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    {item.track_inventory ? (
                      <>
                        <p
                          className={cn(
                            'text-lg font-black tabular-nums leading-none',
                            isNeg
                              ? 'text-[#C81E3A]'
                              : isLow
                                ? 'text-amber-700'
                                : 'text-[#0F3D2E]',
                          )}
                        >
                          {item.stock_qty}{' '}
                          <span className="text-xs font-bold">{item.unit_label}</span>
                        </p>
                        {isNeg && (
                          <span className="mt-1 inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-[#C81E3A]">
                            <AlertTriangle className="h-3 w-3" />
                            Tồn âm
                          </span>
                        )}
                        {isLow && (
                          <span className="mt-1 inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                            ⚠️ Sắp hết
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-bold text-slate-500">
                        Không theo dõi
                      </span>
                    )}
                  </div>
                </div>

                {!isReadOnly && (
                  <div className="grid grid-cols-2 gap-2">
                    {canRestock && (
                      <button
                        type="button"
                        onClick={() => openRestock(item)}
                        className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                      >
                        <PackagePlus className="h-4 w-4 text-[#C9A227]" />
                        <span>+ Nhập kho</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openStockOut(item)}
                      className={cn(
                        'min-h-[44px] rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[#C81E3A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5',
                        !canRestock && 'col-span-2',
                      )}
                    >
                      <PackageMinus className="h-4 w-4" />
                      <span>− Xuất / Hỏng</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Recent Stock Movements */}
      {showMovements && data && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
          <h4 className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
            Nhật ký xuất / nhập kho gần nhất
          </h4>
          {data.recent_movements.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">Chưa có biến động kho nào.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.recent_movements.map((m) => (
                <div key={m.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                  <div className="flex items-start gap-2 min-w-0">
                    {m.qty_delta >= 0 ? (
                      <ArrowDownCircle className="h-4 w-4 text-[#165B43] shrink-0 mt-0.5" />
                    ) : (
                      <ArrowUpCircle className="h-4 w-4 text-[#C81E3A] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {m.item_name}{' '}
                        <span className="font-semibold text-slate-500">
                          • {MOVEMENT_TYPE_LABELS[m.movement_type] ?? m.movement_type}
                        </span>
                      </p>
                      <p className="text-[10.5px] text-slate-500">
                        {m.note ? `${m.note} • ` : ''}
                        {m.actor_name} • {formatVnShort(m.created_at)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p
                      className={cn(
                        'font-extrabold',
                        m.qty_delta >= 0 ? 'text-[#0F3D2E]' : 'text-[#C81E3A]',
                      )}
                    >
                      {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta} {m.unit_label}
                    </p>
                    <p className="text-[10.5px] text-slate-400">
                      Tồn: {m.qty_after}
                      {canSeeCost && m.total_cost_vnd !== null && m.total_cost_vnd > 0
                        ? ` • ${formatVnd(m.total_cost_vnd)}`
                        : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Restock Modal */}
      {restockItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => setRestockItem(null)}
        >
          <form
            onSubmit={handleConfirmRestock}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-base font-extrabold text-[#0F3D2E]">
                  + Nhập kho: {restockItem.name}
                </h4>
                <p className="text-xs text-slate-500 tabular-nums">
                  Tồn hiện tại: {restockItem.stock_qty} {restockItem.unit_label}
                  {restockItem.case_size > 1 &&
                    ` • Quy cách: ${restockItem.case_size} ${restockItem.unit_label}/thùng`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestockItem(null)}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRestockMode('cases')}
                className={cn(
                  'min-h-[44px] rounded-xl border text-xs font-extrabold',
                  restockMode === 'cases'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200',
                )}
              >
                Nhập theo Thùng ({restockItem.case_size})
              </button>
              <button
                type="button"
                onClick={() => setRestockMode('units')}
                className={cn(
                  'min-h-[44px] rounded-xl border text-xs font-extrabold',
                  restockMode === 'units'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200',
                )}
              >
                Nhập Lẻ ({restockItem.unit_label})
              </button>
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>
                Số {restockMode === 'cases' ? 'thùng' : restockItem.unit_label} nhập thêm
              </span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value.replace(/\D/g, ''))}
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base font-extrabold tabular-nums"
              />
            </label>

            {canSeeCost && (
              <>
                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  <span>Tổng tiền lô nhập (đ, tùy chọn)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={restockTotalCost}
                    onChange={(e) => setRestockTotalCost(e.target.value.replace(/\D/g, ''))}
                    placeholder="VD: 480000"
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base font-bold tabular-nums"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={restockUpdateCost}
                    onChange={(e) => setRestockUpdateCost(e.target.checked)}
                    className="h-4 w-4 accent-[#0F3D2E]"
                  />
                  <span>Cập nhật giá vốn/{restockItem.unit_label} theo lô mới này</span>
                </label>
              </>
            )}

            {restockPreview && (
              <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E] tabular-nums">
                Quy đổi: +{restockPreview.unitsAdded} {restockItem.unit_label}
                {canSeeCost && restockPreview.derivedUnitCostVnd !== null && (
                  <>
                    {' '}
                    • Giá vốn mới: {formatVnd(restockPreview.derivedUnitCostVnd)}/
                    {restockItem.unit_label}
                  </>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { key: 'cash', label: 'Tiền mặt' },
                  { key: 'bank_transfer', label: 'Chuyển khoản' },
                  { key: 'unspecified', label: 'Khác' },
                ] as const
              ).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setRestockMethod(m.key)}
                  className={cn(
                    'min-h-[40px] rounded-xl border text-[11px] font-bold',
                    restockMethod === m.key
                      ? 'bg-[#C9A227]/20 border-[#C9A227] text-[#0F3D2E]'
                      : 'bg-white border-slate-200 text-slate-600',
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={restockNote}
              onChange={(e) => setRestockNote(e.target.value)}
              placeholder="Ghi chú NCC / hóa đơn (tùy chọn)"
              className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3 text-base"
            />

            <button
              type="submit"
              disabled={restockBusy}
              className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {restockBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Xác nhận nhập kho</span>
            </button>
          </form>
        </div>
      )}

      {/* Stock-out Modal */}
      {stockOutItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          onClick={() => setStockOutItem(null)}
        >
          <form
            onSubmit={handleConfirmStockOut}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-base font-extrabold text-[#C81E3A]">
                − Xuất / Hỏng: {stockOutItem.name}
              </h4>
              <button
                type="button"
                onClick={() => setStockOutItem(null)}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: 'internal_use', label: 'Nhân viên dùng' },
                  { key: 'damage_loss', label: 'Hỏng / Vỡ' },
                  { key: 'guest_comp', label: 'Mời khách' },
                  ...(canRestock
                    ? ([{ key: 'manual_adjust', label: 'Chỉnh tay (+/-)' }] as const)
                    : []),
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setStockOutType(t.key)}
                  className={cn(
                    'min-h-[44px] rounded-xl border text-xs font-bold',
                    stockOutType === t.key
                      ? 'bg-rose-50 border-[#C81E3A] text-[#C81E3A]'
                      : 'bg-white border-slate-200 text-slate-700',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>
                Số lượng ({stockOutItem.unit_label})
                {stockOutType === 'manual_adjust' ? ' (dùng dấu - để giảm)' : ''}
              </span>
              <input
                type="text"
                inputMode={stockOutType === 'manual_adjust' ? 'text' : 'numeric'}
                required
                value={stockOutQty}
                onChange={(e) =>
                  setStockOutQty(
                    stockOutType === 'manual_adjust'
                      ? e.target.value.replace(/[^\d-]/g, '')
                      : e.target.value.replace(/\D/g, ''),
                  )
                }
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base font-extrabold tabular-nums"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-slate-700">
              <span>Lý do (bắt buộc)</span>
              <input
                type="text"
                required
                value={stockOutNote}
                onChange={(e) => setStockOutNote(e.target.value)}
                placeholder="VD: Rơi vỡ khi bê ra sân 2..."
                className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3 text-base"
              />
            </label>

            <button
              type="submit"
              disabled={stockOutBusy}
              className="w-full min-h-[50px] rounded-2xl bg-[#C81E3A] hover:brightness-105 text-white text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {stockOutBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Xác nhận ghi xuất kho</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
