'use client';

import { useMemo, useState } from 'react';
import { Loader2, Plus, Sparkles, X } from 'lucide-react';
import {
  CANTEEN_CATEGORY_LABELS_VI,
  type CanteenCategory,
  type CanteenItemLite,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

interface ClubCanteenMenuManagerProps {
  clubId: string;
  initialItems: CanteenItemLite[];
  isHost: boolean;
  canSeeCost?: boolean;
  onChanged?: () => void;
}

export function ClubCanteenMenuManager({
  clubId,
  initialItems,
  isHost,
  canSeeCost = false,
  onChanged,
}: ClubCanteenMenuManagerProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [items, setItems] = useState<CanteenItemLite[]>(initialItems);
  const [seeding, setSeeding] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CanteenItemLite | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<CanteenCategory>('drink');
  const [priceVnd, setPriceVnd] = useState('15000');
  const [unitLabel, setUnitLabel] = useState('chai');
  const [trackInventory, setTrackInventory] = useState(false);
  const [caseSize, setCaseSize] = useState('24');
  const [lowStockThreshold, setLowStockThreshold] = useState('6');
  const [costPriceVnd, setCostPriceVnd] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSeedDefaults = async () => {
    if (!isHost || seeding) return;
    setSeeding(true);
    setNotice(null);
    try {
      const { data, error } = await db.rpc('seed_default_canteen_menu', {
        p_club_id: clubId,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      if (Array.isArray(data?.items)) {
        setItems(data.items as CanteenItemLite[]);
      }
      setNotice({
        type: 'ok',
        text: 'Đã tạo nhanh 8 món chuẩn sân Pickleball! Chạm vào món để tùy chỉnh giá.',
      });
      onChanged?.();
    } finally {
      setSeeding(false);
    }
  };

  const handleToggleAvailable = async (item: CanteenItemLite) => {
    if (!isHost) return;
    const nextVal = !item.is_available;
    setItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, is_available: nextVal } : x)),
    );
    const { error } = await db.rpc('upsert_club_canteen_item', {
      p_club_id: clubId,
      p_item_id: item.id,
      p_name: item.name,
      p_category: item.category,
      p_price_vnd: item.price_vnd,
      p_unit_label: item.unit_label,
      p_is_available: nextVal,
      p_is_active: true,
    });
    if (error) {
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, is_available: item.is_available } : x)),
      );
      setNotice({ type: 'err', text: error.message });
    } else {
      onChanged?.();
    }
  };

  const openAdd = () => {
    setEditing(null);
    setName('');
    setCategory('drink');
    setPriceVnd('15000');
    setUnitLabel('chai');
    setTrackInventory(false);
    setCaseSize('24');
    setLowStockThreshold('6');
    setCostPriceVnd('');
    setModalOpen(true);
  };

  const openEdit = (item: CanteenItemLite) => {
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setPriceVnd(String(item.price_vnd));
    setUnitLabel(item.unit_label);
    setTrackInventory(Boolean(item.track_inventory));
    setCaseSize(String(item.case_size ?? 24));
    setLowStockThreshold(String(item.low_stock_threshold ?? 6));
    setCostPriceVnd(
      canSeeCost && item.cost_price_vnd !== undefined && item.cost_price_vnd !== null
        ? String(item.cost_price_vnd)
        : '',
    );
    setModalOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        p_club_id: clubId,
        p_item_id: editing?.id ?? null,
        p_name: name.trim(),
        p_category: category,
        p_price_vnd: Math.max(0, Number(priceVnd) || 0),
        p_unit_label: unitLabel.trim() || 'chai',
        p_is_available: editing ? editing.is_available : true,
        p_is_active: true,
        p_track_inventory: trackInventory,
        p_case_size: Math.min(200, Math.max(1, Number(caseSize) || 1)),
        p_low_stock_threshold: Math.max(0, Number(lowStockThreshold) || 0),
      };
      if (canSeeCost && costPriceVnd.trim() !== '') {
        payload.p_cost_price_vnd = Math.max(0, Number(costPriceVnd.replace(/\D/g, '')) || 0);
      }
      const { data, error } = await db.rpc('upsert_club_canteen_item', payload);
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      const saved = data as CanteenItemLite;
      setItems((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
      });
      setModalOpen(false);
      setNotice({ type: 'ok', text: `Đã lưu món "${saved.name}".` });
      onChanged?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="club-canteen-menu-manager">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-extrabold text-[#0F3D2E]">
            Menu Quầy Nước &amp; Phụ Kiện ({items.length} món)
          </h3>
          <p className="text-[11px] text-slate-500">
            Gạt nhanh Còn / Hết giữa ca. Giá luôn được tính trực tiếp từ server.
          </p>
        </div>

        {isHost && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4 text-[#C9A227]" />
            <span>Thêm món</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-semibold',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {notice.text}
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-3">
          <p className="text-sm font-bold text-slate-800">
            Quầy nước chưa có món nào
          </p>
          <p className="text-xs text-slate-500">
            Tạo nhanh 8 món chuẩn sân Pickleball (Nước suối, Revive, Pocari, Dừa tươi, Cà phê, Bóng lẻ...) chỉ với 1 chạm.
          </p>
          {isHost && (
            <button
              type="button"
              disabled={seeding}
              data-testid="seed-canteen-menu-btn"
              onClick={() => void handleSeedDefaults()}
              className="min-h-[46px] px-5 rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-2"
            >
              {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span>Tạo nhanh 8 món sân Pickleball mẫu</span>
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          {items.map((item) => (
            <div
              key={item.id}
              className="p-3 flex items-center justify-between gap-2.5"
            >
              <button
                type="button"
                disabled={!isHost}
                onClick={() => openEdit(item)}
                className="min-w-0 text-left flex-1"
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={cn(
                      'text-sm font-bold truncate',
                      item.is_available ? 'text-slate-900' : 'text-slate-400 line-through',
                    )}
                  >
                    {item.name}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-600">
                    {CANTEEN_CATEGORY_LABELS_VI[item.category] ?? item.category}
                  </span>
                </div>
                <div className="text-xs font-extrabold tabular-nums text-[#0F3D2E] mt-0.5">
                  {formatVnd(item.price_vnd)} / {item.unit_label}
                </div>
              </button>

              {isHost && (
                <button
                  type="button"
                  onClick={() => void handleToggleAvailable(item)}
                  className={cn(
                    'min-h-[38px] px-3 rounded-full border text-[11px] font-bold shrink-0 transition',
                    item.is_available
                      ? 'bg-[#ECFDF5] text-[#0F3D2E] border-emerald-200'
                      : 'bg-rose-50 text-[#C81E3A] border-rose-200',
                  )}
                >
                  {item.is_available ? 'Còn hàng' : 'Hết hàng'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveItem}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                {editing ? 'Sửa món' : 'Thêm món mới'}
              </h4>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Tên món</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Revive Chanh muối"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Nhóm món</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CanteenCategory)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
              >
                {Object.entries(CANTEEN_CATEGORY_LABELS_VI).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Giá (VND)</label>
                <input
                  type="number"
                  min="0"
                  step="1000"
                  inputMode="numeric"
                  required
                  value={priceVnd}
                  onChange={(e) => setPriceVnd(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Đơn vị</label>
                <input
                  type="text"
                  value={unitLabel}
                  onChange={(e) => setUnitLabel(e.target.value)}
                  placeholder="chai / lon / ly"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <span className="text-xs font-extrabold text-[#0F3D2E] block">
                    Theo dõi tồn kho
                  </span>
                  <span className="text-[10.5px] text-slate-500">
                    Bật cho nước đóng chai/lon, bóng, quấn cán
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={trackInventory}
                  onChange={(e) => setTrackInventory(e.target.checked)}
                  className="h-5 w-5 accent-[#0F3D2E]"
                />
              </label>

              {trackInventory && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">
                      Quy cách thùng
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="200"
                      inputMode="numeric"
                      value={caseSize}
                      onChange={(e) => setCaseSize(e.target.value)}
                      placeholder="24"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-bold tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">
                      Cảnh báo khi dưới
                    </label>
                    <input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={lowStockThreshold}
                      onChange={(e) => setLowStockThreshold(e.target.value)}
                      placeholder="6"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-bold tabular-nums"
                    />
                  </div>
                </div>
              )}

              {canSeeCost && (
                <div className="space-y-1 pt-1">
                  <label className="text-[11px] font-bold text-[#0F3D2E]">
                    Giá vốn / {unitLabel || 'đơn vị'} (đ — ẩn với phục vụ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={costPriceVnd}
                    onChange={(e) => setCostPriceVnd(e.target.value.replace(/\D/g, ''))}
                    placeholder="VD: 10000"
                    className="w-full min-h-[44px] rounded-xl border border-emerald-200 bg-white px-3 text-base font-bold tabular-nums"
                  />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[46px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Lưu món</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
