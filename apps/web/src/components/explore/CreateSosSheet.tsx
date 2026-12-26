'use client';

import { useState } from 'react';
import { AlertTriangle, Loader2, MapPin, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const TIER_OPTIONS = [
  { value: 1, label: '🥉 Đồng' },
  { value: 2, label: '🥈 Bạc' },
  { value: 3, label: '🥇 Vàng' },
  { value: 4, label: '💎 Bạch Kim' },
] as const;

export function CreateSosSheet({
  open,
  onClose,
  onCreated,
  defaultGps,
  defaultProvince,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  defaultGps?: { lat: number; lng: number } | null;
  defaultProvince?: string;
}) {
  const supabase = createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const todayIso = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [province, setProvince] = useState(defaultProvince ?? '');
  const [playDate, setPlayDate] = useState(todayIso);
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('20:00');
  const [neededSlots, setNeededSlots] = useState(1);
  const [tierMin, setTierMin] = useState(1);
  const [tierMax, setTierMax] = useState(4);
  const [feeShare, setFeeShare] = useState('50000');
  const [note, setNote] = useState('');
  const [useGps, setUseGps] = useState(Boolean(defaultGps));
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!venueName.trim()) {
      setErrorMsg('Vui lòng nhập tên sân cần gọi người.');
      return;
    }

    setSubmitting(true);
    try {
      const feeNum = Math.max(0, Number(feeShare.replace(/[^\d]/g, '')) || 0);
      const { error } = await db.rpc('create_court_sos_request', {
        p_venue_name: venueName.trim(),
        p_venue_address: venueAddress.trim() || null,
        p_province: province.trim() || null,
        p_lat: useGps && defaultGps ? defaultGps.lat : null,
        p_lng: useGps && defaultGps ? defaultGps.lng : null,
        p_play_date: playDate,
        p_start_time: startTime,
        p_end_time: endTime || null,
        p_needed_slots: neededSlots,
        p_skill_tier_min: Math.min(tierMin, tierMax),
        p_skill_tier_max: Math.max(tierMin, tierMax),
        p_fee_share_vnd: feeNum,
        p_note: note.trim() || null,
      });

      if (error) {
        if (String(error.message ?? '').includes('SOS_ACTIVE_LIMIT_REACHED')) {
          setErrorMsg('Bạn đang có tối đa 3 tin gọi người hoạt động. Hãy hủy bớt tin cũ trước khi đăng mới.');
        } else if (String(error.message ?? '').includes('AUTH_REQUIRED')) {
          setErrorMsg('Vui lòng đăng nhập để đăng tin gọi thiếu chân gấp.');
        } else {
          setErrorMsg(error.message || 'Không đăng được tin lúc này.');
        }
        return;
      }

      setVenueName('');
      setVenueAddress('');
      setNote('');
      onCreated();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-[#C81E3A] to-[#9F1239] px-4 py-3.5 text-white">
          <div>
            <h2 className="text-base font-black">🆘 Gọi thiếu chân gấp</h2>
            <p className="text-xs text-rose-100">Không lộ SĐT — chốt slot qua tin nhắn PickGo</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng biểu mẫu"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 p-4"
          style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
        >
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C81E3A]" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-bold text-[#0F3D2E]">
              Tên sân / Cụm sân *
            </label>
            <input
              type="text"
              required
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              placeholder="Ví dụ: Sân Pickleball 91 Club"
              className="min-h-[46px] w-full rounded-xl border border-slate-300 px-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Tỉnh / TP</label>
              <input
                type="text"
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                placeholder="Đà Nẵng, Hà Nội, TP.HCM..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Địa chỉ ngắn</label>
              <input
                type="text"
                value={venueAddress}
                onChange={(e) => setVenueAddress(e.target.value)}
                placeholder="Quận / đường..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-base text-slate-900"
              />
            </div>
          </div>

          {defaultGps && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-[#0F3D2E]">
              <input
                type="checkbox"
                checked={useGps}
                onChange={(e) => setUseGps(e.target.checked)}
                className="h-4 w-4 accent-[#0F3D2E]"
              />
              <MapPin className="h-4 w-4 text-[#C81E3A]" />
              Đính kèm vị trí GPS hiện tại để ưu tiên hiển thị cho người gần nhất
            </label>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Ngày</label>
              <input
                type="date"
                value={playDate}
                onChange={(e) => setPlayDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-2 text-base tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Bắt đầu</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-2 text-base tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Kết thúc</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-2 text-base tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Số người cần thêm</label>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setNeededSlots(n)}
                    className={cn(
                      'min-h-[44px] flex-1 rounded-xl border text-sm font-extrabold tabular-nums',
                      neededSlots === n
                        ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700',
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Góp tiền sân (VNĐ)</label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={5000}
                value={feeShare}
                onChange={(e) => setFeeShare(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-base tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Trình độ mong muốn
            </label>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={tierMin}
                onChange={(e) => setTierMin(Number(e.target.value))}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base"
              >
                {TIER_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    Từ {t.label}
                  </option>
                ))}
              </select>
              <select
                value={tierMax}
                onChange={(e) => setTierMax(Number(e.target.value))}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base"
              >
                {TIER_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    Đến {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Ghi chú (số sân, kèo vui vẻ, nước uống...)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Đánh sân 3 mái che, đã có 3 người trình Bạc – Vàng..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base text-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#C81E3A] px-5 text-sm font-black text-white shadow-md hover:bg-[#a91830] disabled:opacity-70"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Đăng tin gọi thiếu chân ngay
          </button>
        </form>
      </div>
    </div>
  );
}
